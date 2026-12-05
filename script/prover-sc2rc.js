/**
 * Prover SC→RC: Listens for SourceApp events, selects optimal relay via AI + Softmax,
 * generates Poseidon Merkle Tree ZKP, sends batch to selected Relay Chain.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '../.env') });
const { init: initRNG, getSeed } = require("./rng");
initRNG(); // Seed Math.random() for reproducibility (use --seed CLI arg)
const fs = require("fs");
const { ethers } = require("ethers");
const snarkjs = require("snarkjs");
const { default: PQueue } = require('p-queue');
const { buildPoseidon } = require("circomlibjs");
const { logCost } = require("./cost-logger");
const { createStageLogger, messageCorrelationKey } = require("./lib/pipeline-stage-log");

const BATCH_SIZE = 10;
const BATCH_TIMEOUT = Number(process.env.SC2RC_BATCH_TIMEOUT_MS || 5000);
const POLL_INTERVAL = Number(process.env.SC2RC_POLL_INTERVAL_MS || 5000);
const MAX_RANGE = Number(process.env.SC2RC_MAX_BLOCK_RANGE || 5);
const wasmPath = path.join(__dirname, "../build/zkp/proof_js/proof.wasm");
const zkeyPath = path.join(__dirname, "../build/zkp/proof_final.zkey");

const SourceABI = require("../artifacts/contracts/SourceApp.sol/SourceApp.json").abi;
const RelayABI = require("../artifacts/contracts/RelayRegistry.sol/RelayRegistry.json").abi;
const NewRegABI = require("../artifacts/contracts/NewRelayRegistry.sol/NewRelayRegistry.json").abi;

// === LOGGING (absolute paths) ===
// Real E2E runs isolate operational logs from canonical synthetic metrics.
const METRICS_DIR = process.env.EXPERIMENT_OUTPUT_DIR
    ? path.resolve(process.env.EXPERIMENT_OUTPUT_DIR)
    : path.join(__dirname, '../metrics');
const ACTIVE_SEED = getSeed().replace(/[^a-zA-Z0-9_-]/g, "_");
const STAGE_LOGGER = createStageLogger("prover_sc2rc", METRICS_DIR, process.env.EXPERIMENT_RUN_ID || ACTIVE_SEED);
const PIPE_LOG = path.join(METRICS_DIR, `pipeline_log_seed${ACTIVE_SEED}.csv`);
const SC1_LOG = path.join(METRICS_DIR, `scenario1_charon_routing_seed${ACTIVE_SEED}.csv`);
if (!fs.existsSync(METRICS_DIR)) fs.mkdirSync(METRICS_DIR, { recursive: true });
function logPipeline(e) {
    const line = [ACTIVE_SEED,"EMULATED_LOCAL",e.txId,e.source,e.relay,e.T1,e.T2,e.T4,((e.T2-e.T1)/1000).toFixed(3),((e.T4-e.T2)/1000).toFixed(3),((e.T4-e.T1)/1000).toFixed(3),e.gasPrice,e.gasUsed,e.totalCost].join(",")+"\n";
    if(!fs.existsSync(PIPE_LOG))fs.writeFileSync(PIPE_LOG,"seed,provenance,tx_id,source,relay,T1,T2,T4,proof_latency,relay_latency,total,gas_price_wei,gas_used,total_cost_wei\n");
    fs.appendFileSync(PIPE_LOG,line);
}
function logSc1(e) {
    const qDepth = (sendQueues[e.relay] && typeof sendQueues[e.relay].size === 'number') ? sendQueues[e.relay].size : 0;
    if(!fs.existsSync(SC1_LOG))fs.writeFileSync(SC1_LOG,"timestamp,seed,provenance,tx_id,selected_relay,e2e_latency_ms,queue_depth\n");
    fs.appendFileSync(SC1_LOG,`${Date.now()},${ACTIVE_SEED},EMULATED_LOCAL,${e.txId},${e.relay},${e.e2e_ms},${qDepth}\n`);
}

// === RELAY SETUP ===
const REG_ADDR = process.env.LOCAL_REGISTRY_ADDRESS;
const LOCAL_RPC = "http://127.0.0.1:8545";
const PORTS = [8545,8546,8547,8553,8554,8566,8567,8568,8569,8570];
const RELAY_SIGNERS = PORTS.map((p,i) => {
    const keyName = `RELAYER_KEY_ON_RC${i+1}`;
    const key = process.env[keyName];
    const prov = new ethers.JsonRpcProvider(`http://127.0.0.1:${p}`);
    return { name:`RC${i+1}`, signer: key ? new ethers.Wallet(key,prov) : null, provider: prov };
});

const sendQueues = {};
RELAY_SIGNERS.forEach(r => { sendQueues[r.name] = new PQueue({concurrency:1}); });

function getRegAddr(name) {
    try {
        const folder = name.replace("RC","relayChain");
        return require(`../deployments/${folder}/RelayRegistry.json`).address;
    } catch { return null; }
}
function getTargetAddr(name) {
    try {
        const folder = name.replace("RC","relayChain");
        return require(`../deployments/${folder}/TargetApp.json`).address;
    } catch { return null; }
}

let txBuffer = [], poseidon = null, batchSequence = 0;

// === ZKP ===
async function genBatchProof(batch) {
    if(!poseidon) poseidon = await buildPoseidon();
    const F = poseidon.F, D = 20;
    const leaves = batch.map(tx => {
        const dh = BigInt(ethers.keccak256(tx.data));
        return poseidon([BigInt(tx.source),BigInt(tx.to),dh,BigInt(tx.nonce)]);
    });
    const pad = [...leaves];
    while(pad.length<16) pad.push(poseidon([0,0,0,0]));
    const zeros = [poseidon([0,0,0,0])];
    for(let i=1;i<D;i++) zeros.push(poseidon([zeros[i-1],zeros[i-1]]));
    const layers = [pad];
    while(layers[layers.length-1].length>1){
        const prev=layers[layers.length-1], next=[];
        for(let i=0;i<prev.length;i+=2)next.push(poseidon([prev[i],prev[i+1]]));
        layers.push(next);
    }
    let root=layers[layers.length-1][0];
    for(let i=layers.length-1;i<D;i++) root=poseidon([root,zeros[i]]);
    const pE=[], pI=[];
    for(let i=0;i<BATCH_SIZE;i++){
        const pe=[],pi=[]; let ci=i;
        for(let l=0;l<layers.length-1;l++){
            const layer=layers[l],isR=ci%2===1,si=isR?ci-1:ci+1;
            pe.push(F.toString(layer[si]||zeros[l]));
            pi.push(isR?1:0); ci=Math.floor(ci/2);
        }
        for(let l=layers.length-1;l<D;l++){pe.push(F.toString(zeros[l]));pi.push(0);}
        pE.push(pe); pI.push(pi);
    }
    const input = { merkleRoot:F.toString(root), leaves:pad.slice(0,BATCH_SIZE).map(l=>F.toString(l)), pathElements:pE, pathIndices:pI };
    const{proof,publicSignals}=await snarkjs.groth16.fullProve(input,wasmPath,zkeyPath);
    const cd=await snarkjs.groth16.exportSolidityCallData(proof,publicSignals);
    const ca=JSON.parse("["+cd+"]");
    return {
        pA:[BigInt(ca[0][0]).toString(),BigInt(ca[0][1]).toString()],
        pB:[[BigInt(ca[1][0][0]).toString(),BigInt(ca[1][0][1]).toString()],[BigInt(ca[1][1][0]).toString(),BigInt(ca[1][1][1]).toString()]],
        pC:[BigInt(ca[2][0]).toString(),BigInt(ca[2][1]).toString()],
        publicSignals:ca[3].map(s=>BigInt(s).toString())
    };
}

// === AI RELAY SELECTION (Softmax) ===
async function getBestRelay(localProvider) {
    if(!REG_ADDR) return null;
    try {
        const reg = new ethers.Contract(REG_ADDR, NewRegABI, localProvider);
        let wS=20,wL=20,wC=20,wLd=20,wR=20;
        try { const bf=path.join(METRICS_DIR,"brain_Main_Watchtower.json"); if(fs.existsSync(bf)){[wS,wL,wC,wLd,wR]=JSON.parse(fs.readFileSync(bf,"utf8")).weights;} } catch{}
        const scores = [];
        for(const r of RELAY_SIGNERS){
            const rid=ethers.id(r.name);
            try {
                const rd=await reg.getRelay(rid); const m=rd.metrics;
                if(Number(m.transactionCost)===0)continue;
                const lat=Number(m.latency),cost=Number(m.transactionCost),load=Number(m.load)/100;
                const sec=Number(m.security||100),rel=Number(m.reliability||100);
                const nS=sec/100,nL=Math.max(0,5000-lat)/5000,nC=Math.max(0,10-cost)/10,nLd=Math.max(0,100-load)/100,nR=rel/100;
                scores.push({relay:r,name:r.name,score:(wS*nS)+(wL*nL)+(wC*nC)+(wLd*nLd)+(wR*nR),raw:m});
            } catch {}
        }
        if(!scores.length) return null;
        // Softmax selection
        const maxSc=Math.max(...scores.map(s=>s.score)), T=5.0;
        let totExp=0;
        const exp=scores.map(s=>{const e=Math.exp((s.score-maxSc)/T);totExp+=e;return{...s,expVal:e};});
        const rnd=Math.random()*totExp; let cum=0, sel=exp[0];
        for(const s of exp){cum+=s.expVal;if(cum>=rnd){sel=s;break;}}
        console.log(`   🧠 AI→${sel.name} (Score:${sel.score.toFixed(2)})`);
        return sel.relay;
    } catch(e){console.error("   ❌ Relay selection:",e.message);return null;}
}

// === PAD BATCH TO FIXED CIRCUIT SIZE ===
function padBatch(rawBatch, targetAddr) {
    const padded = [...rawBatch];
    while (padded.length < BATCH_SIZE) {
        padded.push({
            source: ethers.ZeroAddress,
            to: targetAddr || ethers.ZeroAddress,
            data: "0x",
            nonce: 0,
            T1_Start: Date.now()
        });
    }
    return padded;
}

// === PROCESS BATCH ===
async function processBatch() {
    if(!txBuffer.length)return;
    const rawBatch = txBuffer.splice(0, BATCH_SIZE);
    try {
        const hub = new ethers.JsonRpcProvider(LOCAL_RPC);
        const relay = await getBestRelay(hub);
        if(!relay) throw new Error("No relay selected");
        const target = getTargetAddr(relay.name);
        if(!target) throw new Error(`No TargetApp for ${relay.name}`);
        rawBatch.forEach(tx=>{tx.to=target;});
        const batch = padBatch(rawBatch, target);
        const batchId = `sc2rc_${ACTIVE_SEED}_${++batchSequence}`;
        const correlationKeys = rawBatch.map(tx => messageCorrelationKey(tx.data, tx.nonce));
        console.log(`\n📦 Batch ${rawBatch.length} txs (padded to ${batch.length}) → ${relay.name}`);
        const memBefore = process.memoryUsage();
        const tProofStart = Date.now();
        STAGE_LOGGER.write("proof_started", { batchId, relay: relay.name, messageCount: rawBatch.length, correlationKeys });
        const zk = await genBatchProof(batch);
        const tProof = Date.now();
        const memAfter = process.memoryUsage();
        const proofTimeMs = tProof - tProofStart;
        const ramDeltaMB = ((memAfter.heapUsed - memBefore.heapUsed) / 1024 / 1024).toFixed(2);
        const peakRSSMB = (memAfter.rss / 1024 / 1024).toFixed(2);
        STAGE_LOGGER.write("proof_completed", { batchId, relay: relay.name, messageCount: rawBatch.length, correlationKeys, durationMs: proofTimeMs, ramDeltaMB, peakRSSMB });
        console.log(`   🧠 ZKP: ${proofTimeMs}ms | RAM Δ${ramDeltaMB}MB | Peak RSS: ${peakRSSMB}MB`);
        const regAddr = getRegAddr(relay.name);
        const reg = new ethers.Contract(regAddr, RelayABI, relay.signer);
        const q = sendQueues[relay.name];
        q.add(async()=>{
            try {
                const n = await relay.signer.getNonce("pending");
                const sources=batch.map(t=>t.source),datas=batch.map(t=>t.data),nonces=batch.map(t=>t.nonce);
                STAGE_LOGGER.write("relay_submission_started", { batchId, relay: relay.name, messageCount: rawBatch.length, correlationKeys });
                const tx = await reg.relayBatchFromSourceWithZKP(zk.pA,zk.pB,zk.pC,zk.publicSignals,sources,target,datas,nonces,{nonce:n,gasLimit:10000000});
                const rc = await tx.wait(); const tConf=Date.now();
                STAGE_LOGGER.write("relay_confirmed", { batchId, relay: relay.name, messageCount: rawBatch.length, correlationKeys, transactionHash: tx.hash, blockNumber: rc.blockNumber, gasUsed: rc.gasUsed.toString() });
                console.log(`   ✅ ${relay.name} Hash:${tx.hash}`);
                rawBatch.forEach(ti=>{
                    logSc1({txId:`ctx_${ti.nonce}`,relay:relay.name,e2e_ms:tConf-ti.T1_Start});
                    logPipeline({txId:`ctx_${ti.nonce}`,source:"baseSepolia",relay:relay.name,T1:ti.T1_Start,T2:tProof,T4:tConf,gasPrice:0,gasUsed:Number(rc.gasUsed)/rawBatch.length,totalCost:"0"});
                });
            } catch(e){console.error(`   ❌ Send to ${relay.name}:`,e.shortMessage||e.message);}
        });
    } catch(e){console.error("❌ Batch error:",e.message);txBuffer.unshift(...rawBatch);}
}

let isProcessing = false;
async function drainBuffer(forceAll = false) {
    if (isProcessing) return;
    isProcessing = true;
    try {
        while (txBuffer.length >= BATCH_SIZE || (forceAll && txBuffer.length > 0)) {
            await processBatch();
        }
    } finally {
        isProcessing = false;
    }
}

// === MAIN ===
async function main() {
    const rpc = process.env.CHARON_SOURCE_RPC_URL || process.env.BASE_SEPOLIA_RPC_URL;
    if (!rpc) throw new Error("Missing source RPC URL");
    if (process.env.LOCAL_E2E_MODE === "1") {
        for (const relay of RELAY_SIGNERS) {
            if (!relay.signer) relay.signer = await relay.provider.getSigner(0);
        }
    }
    const srcProv = new ethers.JsonRpcProvider(rpc);
    const SRC_ADDR = process.env.SOURCE_APP_ADDRESS;
    if(!SRC_ADDR) throw new Error("Missing SOURCE_APP_ADDRESS");
    const srcApp = new ethers.Contract(SRC_ADDR, SourceABI, srcProv);
    poseidon = await buildPoseidon();
    console.log("---------------------------------------------------------");
    console.log("📡 Prover SC→RC | Source:", SRC_ADDR);

    setInterval(()=>{if(txBuffer.length>0){console.log("⏰ Timeout flush");drainBuffer(true);}}, BATCH_TIMEOUT);

    let lastBlock = await srcProv.getBlockNumber();
    console.log(`🔄 Polling from Block ${lastBlock}`);
    setInterval(async()=>{
        try {
            const cur = await srcProv.getBlockNumber();
            if(cur<=lastBlock)return;
            let to=cur;if(cur-lastBlock>MAX_RANGE)to=lastBlock+MAX_RANGE;
            const events = await srcApp.queryFilter("ContextSent",lastBlock+1,to);
            if(events.length>0){
                console.log(`\n🔔 ${events.length} events (${lastBlock+1}→${to})`);
                for(const ev of events){
                    const{to,data,nonce}=ev.args;
                    const observedAt = Date.now();
                    const key = messageCorrelationKey(data, nonce);
                    STAGE_LOGGER.write("source_event_observed", { correlationKey: key, sourceNonce: nonce.toString(), sourceTransactionHash: ev.transactionHash, sourceBlockNumber: ev.blockNumber });
                    txBuffer.push({source:SRC_ADDR,to,data,nonce:Number(nonce),T1_Start:observedAt});
                }
                drainBuffer(false);
            }
            lastBlock=to;
        }catch(e){console.error("⚠️ Poll:",e.shortMessage||e.message);}
    }, POLL_INTERVAL);
}
main().catch(console.error);
