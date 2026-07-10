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

const BATCH_SIZE = 10, BATCH_TIMEOUT = 10000;
const wasmPath = path.join(__dirname, "../build/zkp/proof_js/proof.wasm");
const zkeyPath = path.join(__dirname, "../build/zkp/proof_final.zkey");

const RelayABI = require("../artifacts/contracts/RelayRegistry.sol/RelayRegistry.json").abi;
const TargetABI = require("../artifacts/contracts/TargetReceiver.sol/TargetReceiver.json").abi;

// === DESTINATION CHAIN ===
const dcProv = new ethers.JsonRpcProvider(process.env.ETHEREUM_SEPOLIA_RPC_URL);
const dcSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, dcProv);
let targetAddr;
try { targetAddr = require("../deployments/ethereumSepolia/TargetReceiver.json").address; }
catch { targetAddr = process.env.DC_TARGET_RECEIVER_ADDRESS || process.env.TARGET_RECEIVER_ADDRESS; }
const receiver = new ethers.Contract(targetAddr, TargetABI, dcSigner);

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

let txBuffer = [], poseidon = null, globalNonce = null;
const sendQueue = new PQueue({concurrency:1});

// === ZKP ===
async function genProof(batch) {
    if(!poseidon) poseidon=await buildPoseidon();
    const F=poseidon.F, D=20;
    const leaves=batch.map(tx=>{const dh=BigInt(ethers.keccak256(tx.data));return poseidon([BigInt(tx.source),BigInt(tx.target),dh,BigInt(tx.nonce)]);});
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

// === PROCESS BATCH ===
async function processBatch() {
    if(!txBuffer.length)return;
    const batch = txBuffer.splice(0, BATCH_SIZE);
    console.log(`\n📦 [Prover 2] Batch ${batch.length} txs → DC`);
    try {
        const zk = await genProof(batch);
        sendQueue.add(async()=>{
            try {
                if(globalNonce===null) globalNonce=await dcProv.getTransactionCount(dcSigner.address,"pending");
                const sources=batch.map(t=>t.source),datas=batch.map(t=>t.data),nonces=batch.map(t=>t.nonce);
                const tx=await receiver.receiveBatchRelayWithZKP(zk.pA,zk.pB,zk.pC,[zk.publicSignals[0]],sources,datas,nonces,{nonce:globalNonce++,gasLimit:8000000});
                const rc=await tx.wait();
                console.log(`   ✅ DC Hash:${tx.hash} Gas:${rc.gasUsed}`);
                logCost({txId:`batch_${Date.now()}`,component:'destination_chain',costWei:(rc.gasUsed*rc.gasPrice).toString(),gasUsed:rc.gasUsed.toString(),gasPriceWei:rc.gasPrice.toString()});
            }catch(e){
                console.error("❌ DC send:",e.shortMessage||e.message);
                // Reset nonce from chain after any failure
                globalNonce = await dcProv.getTransactionCount(dcSigner.address,"pending");
            }
        });
    }catch(e){console.error("❌ ZKP gen:",e.message);txBuffer.unshift(...batch);}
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
                console.log(`📥 [P2] ${name} Nonce:${Number(nonce)}`);
                txBuffer.push({source,target,data,nonce:Number(nonce)});
                drainBuffer(false);
            });
            console.log(`   ✅ Connected ${name} :${port}`);
        }catch{console.error(`   ❌ ${name} :${port} offline`);}
    }
}
main().catch(console.error);
