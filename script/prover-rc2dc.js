/**
 * Prover RC→DC: Listens for RelayedFromSource on all 10 local relays,
 * batches transactions, generates ZKP, sends to TargetReceiver on Ethereum Sepolia.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '../.env') });
const { ethers } = require("ethers");
const snarkjs = require("snarkjs");
const { default: PQueue } = require('p-queue');
const { buildPoseidon } = require("circomlibjs");
const { logCost } = require("./cost-logger");
const { createStageLogger, messageCorrelationKey } = require("./lib/pipeline-stage-log");

const BATCH_SIZE = 10;
const BATCH_TIMEOUT = Number(process.env.RC2DC_BATCH_TIMEOUT_MS || 10000);
const DESTINATION_SEND_MAX_ATTEMPTS = Number(process.env.DESTINATION_SEND_MAX_ATTEMPTS || 3);
const DESTINATION_RETRY_DELAY_MS = Number(process.env.DESTINATION_RETRY_DELAY_MS || 2000);
const DESTINATION_RECOVERY_POLLS = Number(process.env.DESTINATION_RECOVERY_POLLS || 5);
const DESTINATION_EVENT_LOOKBACK_BLOCKS = Number(process.env.DESTINATION_EVENT_LOOKBACK_BLOCKS || 2000);
const wasmPath = path.join(__dirname, "../build/zkp/proof_js/proof.wasm");
const zkeyPath = path.join(__dirname, "../build/zkp/proof_final.zkey");

const RelayABI = require("../artifacts/contracts/RelayRegistry.sol/RelayRegistry.json").abi;
const TargetABI = require("../artifacts/contracts/TargetReceiver.sol/TargetReceiver.json").abi;

// === DESTINATION CHAIN ===
const destinationRpc = process.env.CHARON_DESTINATION_RPC_URL || process.env.ETHEREUM_SEPOLIA_RPC_URL;
const dcProv = new ethers.JsonRpcProvider(destinationRpc);
let dcSigner = null;
let targetAddr;
if (process.env.DC_TARGET_RECEIVER_ADDRESS || process.env.TARGET_RECEIVER_ADDRESS) {
    targetAddr = process.env.DC_TARGET_RECEIVER_ADDRESS || process.env.TARGET_RECEIVER_ADDRESS;
} else {
    try { targetAddr = require("../deployments/ethereumSepolia/TargetReceiver.json").address; }
    catch { targetAddr = null; }
}
let receiver = null;

const METRICS_DIR = process.env.EXPERIMENT_OUTPUT_DIR
    ? path.resolve(process.env.EXPERIMENT_OUTPUT_DIR)
    : path.join(__dirname, "../metrics");
const ACTIVE_RUN = (process.env.EXPERIMENT_RUN_ID || process.env.EXPERIMENT_SEED || "untracked").replace(/[^a-zA-Z0-9_-]/g, "_");
const STAGE_LOGGER = createStageLogger("prover_rc2dc", METRICS_DIR, ACTIVE_RUN);

// === RELAY CHAIN CONFIG ===
const PORT_MAP = {
    RelayChain1:8545,RelayChain2:8546,RelayChain3:8547,
    RelayChain4:8553,RelayChain5:8554,RelayChain6:8566,
    RelayChain7:8567,RelayChain8:8568,RelayChain9:8569,RelayChain10:8570
};
const regAddrs = {};
for(let i=1;i<=10;i++){
    try { regAddrs[`RelayChain${i}`]=require(`../deployments/relayChain${i}/RelayRegistry.json`).address; } catch{}
}
const CHAIN_NAMES = Object.keys(regAddrs);

let txBuffer = [], poseidon = null, globalNonce = null, batchSequence = 0;
const sendQueue = new PQueue({concurrency:1});

const FIELD_SIZE = BigInt("21888242871839275222246405745257275088548364400416034343698204186575808495617");

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function findConfirmedDestinationBatch(correlationKeys) {
    const expected = new Set(correlationKeys);
    const latest = await dcProv.getBlockNumber();
    const fromBlock = Math.max(0, latest - DESTINATION_EVENT_LOOKBACK_BLOCKS);
    const events = await receiver.queryFilter("MessageReceived", fromBlock, latest);
    const matched = new Map();
    for (const event of events) {
        const key = messageCorrelationKey(event.args.data, event.args.nonce);
        if (expected.has(key)) matched.set(key, event);
    }
    if (matched.size !== expected.size) return null;
    const transactionHashes = [...new Set([...matched.values()].map(event => event.transactionHash))];
    if (transactionHashes.length !== 1) {
        throw new Error(`Destination batch appeared in ${transactionHashes.length} transactions; possible duplicate delivery`);
    }
    const receipt = await dcProv.getTransactionReceipt(transactionHashes[0]);
    if (!receipt || Number(receipt.status) !== 1) return null;
    return receipt;
}

async function recoverAmbiguousDestinationSubmission(correlationKeys) {
    for (let poll = 0; poll < DESTINATION_RECOVERY_POLLS; poll++) {
        await delay(DESTINATION_RETRY_DELAY_MS);
        try {
            const receipt = await findConfirmedDestinationBatch(correlationKeys);
            if (receipt) return receipt;
        } catch (error) {
            if (/possible duplicate delivery/.test(error.message)) throw error;
        }
    }
    return null;
}

// === ZKP ===
async function genProof(batch) {
    if(!poseidon) poseidon=await buildPoseidon();
    const F=poseidon.F, D=20;
    const leaves=batch.map(tx=>{
        const dh=BigInt(ethers.keccak256(tx.data)) % FIELD_SIZE;
        return poseidon([BigInt(tx.source),BigInt(tx.target),dh,BigInt(tx.nonce)]);
    });
    const pad=[...leaves];while(pad.length<16)pad.push(poseidon([0,0,0,0]));
    const zeros=[poseidon([0,0,0,0])];for(let i=1;i<D;i++)zeros.push(poseidon([zeros[i-1],zeros[i-1]]));
    const layers=[pad];
    while(layers[layers.length-1].length>1){const prev=layers[layers.length-1],next=[];for(let i=0;i<prev.length;i+=2)next.push(poseidon([prev[i],prev[i+1]]));layers.push(next);}
    let root=layers[layers.length-1][0];for(let i=layers.length-1;i<D;i++)root=poseidon([root,zeros[i]]);
    const pE=[],pI=[];
    for(let i=0;i<BATCH_SIZE;i++){const pe=[],pi=[];let ci=i;
        for(let l=0;l<layers.length-1;l++){const lr=layers[l],isR=ci%2===1,si=isR?ci-1:ci+1;pe.push(F.toString(lr[si]||zeros[l]));pi.push(isR?1:0);ci=Math.floor(ci/2);}
        for(let l=layers.length-1;l<D;l++){pe.push(F.toString(zeros[l]));pi.push(0);}
        pE.push(pe);pI.push(pi);
    }
    const input={merkleRoot:F.toString(root),leaves:pad.slice(0,BATCH_SIZE).map(l=>F.toString(l)),pathElements:pE,pathIndices:pI};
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

// === PAD BATCH TO FIXED CIRCUIT SIZE ===
function padBatch(rawBatch) {
    const padded = [...rawBatch];
    while (padded.length < BATCH_SIZE) {
        padded.push({
            source: ethers.ZeroAddress,
            target: targetAddr || ethers.ZeroAddress,
            data: "0x",
            nonce: 0
        });
    }
    return padded;
}

async function submitDestinationBatchWithRetry({
    zk, sources, datas, nonces, batchId, correlationKeys, messageCount, destinationNonce
}) {
    for (let attempt = 1; attempt <= DESTINATION_SEND_MAX_ATTEMPTS; attempt++) {
        try {
            STAGE_LOGGER.write("destination_submission_started", {
                batchId, messageCount, correlationKeys, attempt, destinationNonce
            });
            const tx = await receiver.receiveBatchRelayWithZKP(
                zk.pA, zk.pB, zk.pC, [zk.publicSignals[0]], sources, datas, nonces,
                { nonce: destinationNonce, gasLimit: 8000000 }
            );
            const rc = await tx.wait();
            return { tx, rc, recoveredAfterRpcError: false };
        } catch (error) {
            const reason = error.reason || (error.info && error.info.error && error.info.error.message) || error.shortMessage || error.message;
            STAGE_LOGGER.write("destination_submission_failed", {
                batchId, messageCount, correlationKeys, attempt, destinationNonce, reason
            });
            const recovered = await recoverAmbiguousDestinationSubmission(correlationKeys);
            if (recovered) {
                return { tx: { hash: recovered.hash }, rc: recovered, recoveredAfterRpcError: true };
            }
            if (attempt === DESTINATION_SEND_MAX_ATTEMPTS) throw error;
            console.warn(`Destination RPC attempt ${attempt}/${DESTINATION_SEND_MAX_ATTEMPTS} failed; retrying nonce ${destinationNonce}: ${reason}`);
        }
    }
    throw new Error(`Destination batch ${batchId} exhausted retries`);
}

// === PROCESS BATCH ===
async function processBatch() {
    if(!txBuffer.length)return;
    const rawBatch = txBuffer.splice(0, BATCH_SIZE);
    const batch = padBatch(rawBatch);
    const batchId = `rc2dc_${ACTIVE_RUN}_${++batchSequence}`;
    const correlationKeys = rawBatch.map(tx => messageCorrelationKey(tx.data, tx.nonce));
    console.log(`\n📦 [Prover 2] Batch ${rawBatch.length} txs (padded to ${batch.length}) → DC`);
    try {
        const proofStartedAt = Date.now();
        STAGE_LOGGER.write("proof_started", { batchId, messageCount: rawBatch.length, correlationKeys });
        const zk = await genProof(batch);
        STAGE_LOGGER.write("proof_completed", { batchId, messageCount: rawBatch.length, correlationKeys, durationMs: Date.now() - proofStartedAt });
        sendQueue.add(async()=>{
            try {
                if(globalNonce===null) globalNonce=await dcProv.getTransactionCount(dcSigner.address,"pending");
                const sources=batch.map(t=>t.source),datas=batch.map(t=>t.data),nonces=batch.map(t=>t.nonce);
                const destinationNonce = globalNonce++;
                const { tx, rc, recoveredAfterRpcError } = await submitDestinationBatchWithRetry({
                    zk, sources, datas, nonces, batchId, correlationKeys,
                    messageCount: rawBatch.length,
                    destinationNonce
                });
                const tConf = Date.now();
                STAGE_LOGGER.write("destination_confirmed", { batchId, messageCount: rawBatch.length, correlationKeys, transactionHash: tx.hash, blockNumber: rc.blockNumber, gasUsed: rc.gasUsed.toString(), recoveredAfterRpcError });
                console.log(`   ✅ DC Confirmed Hash:${tx.hash} Gas:${rc.gasUsed}`);
                logCost({txId:`batch_${Date.now()}`,component:'destination_chain',costWei:(rc.gasUsed*rc.gasPrice).toString(),gasUsed:rc.gasUsed.toString(),gasPriceWei:rc.gasPrice.toString()});
            }catch(e){
                const detailedReason = e.reason || (e.info && e.info.error && e.info.error.message) || e.shortMessage || e.message;
                console.error("❌ DC send:", detailedReason, e.data ? `Data: ${e.data}` : "");
                // Reset nonce from chain after any failure
                globalNonce = await dcProv.getTransactionCount(dcSigner.address,"pending");
            }
        });
    }catch(e){console.error("❌ ZKP gen:",e.message);txBuffer.unshift(...rawBatch);}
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
    if (!destinationRpc) throw new Error("Missing destination RPC URL");
    if (!targetAddr) throw new Error("Missing destination TargetReceiver address");
    if (process.env.LOCAL_E2E_MODE === "1") {
        dcSigner = await dcProv.getSigner(Number(process.env.LOCAL_DESTINATION_SIGNER_INDEX || 1));
    } else {
        const key = process.env.CHARON_DESTINATION_PRIVATE_KEY || process.env.MY_PRIVATE_KEY;
        if (!key) throw new Error("Missing destination signer key");
        dcSigner = new ethers.Wallet(key, dcProv);
    }
    receiver = new ethers.Contract(targetAddr, TargetABI, dcSigner);
    console.log("🔍 [Prover 2] Listening to all local relays → DC");
    poseidon = await buildPoseidon();
    setInterval(()=>{if(txBuffer.length>0){console.log("⏰ Timeout");drainBuffer(true);}}, BATCH_TIMEOUT);

    for(const name of CHAIN_NAMES){
        const port=PORT_MAP[name]; if(!port)continue;
        const prov=new ethers.JsonRpcProvider(`http://127.0.0.1:${port}`);
        const addr=regAddrs[name]; if(!addr)continue;
        try {
            await prov.getNetwork();
            const reg=new ethers.Contract(addr,RelayABI,prov);
            reg.on("RelayedFromSource",(source,target,data,nonce)=>{
                // Padding is identified by its zero source. Nonce 0 is a valid
                // first SourceApp message and must continue through the pipeline.
                if (source === ethers.ZeroAddress) return;
                const key = messageCorrelationKey(data, nonce);
                STAGE_LOGGER.write("relay_event_observed", { correlationKey: key, sourceNonce: nonce.toString(), relay: name });
                console.log(`📥 [P2] ${name} Nonce:${Number(nonce)}`);
                txBuffer.push({source,target,data,nonce:Number(nonce)});
                drainBuffer(false);
            });
            console.log(`   ✅ Connected ${name} :${port}`);
        }catch{console.error(`   ❌ ${name} :${port} offline`);}
    }
}
main().catch(console.error);
