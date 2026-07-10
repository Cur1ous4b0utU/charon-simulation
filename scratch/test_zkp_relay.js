const path = require("path");
const { ethers } = require("ethers");
const snarkjs = require("snarkjs");
const { buildPoseidon } = require("circomlibjs");

const BATCH_SIZE = 10;
const wasmPath = path.join(__dirname, "../build/zkp/proof_js/proof.wasm");
const zkeyPath = path.join(__dirname, "../build/zkp/proof_final.zkey");
const VerifierABI = require("../artifacts/contracts/Verifier.sol/Groth16Verifier.json").abi;
const RelayABI = require("../artifacts/contracts/RelayRegistry.sol/RelayRegistry.json").abi;

async function test() {
    console.log("🔍 Testing ZKP generation and verification on RC5...");
    const poseidon = await buildPoseidon();
    const F = poseidon.F, D = 20;

    // Create a dummy batch of 2 transactions
    const batch = [
        { source: "0x71dc3Dd62f755a8762DFE4F467cc0eE14EFe2eE8", to: "0x3Bf9d3C0D5BAb03e286947041fb035e9936BD960", data: "0x1234", nonce: 1 },
        { source: "0x71dc3Dd62f755a8762DFE4F467cc0eE14EFe2eE8", to: "0x3Bf9d3C0D5BAb03e286947041fb035e9936BD960", data: "0x5678", nonce: 2 }
    ];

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
    
    console.log("Generating snarkjs proof...");
    const {proof,publicSignals} = await snarkjs.groth16.fullProve(input,wasmPath,zkeyPath);
    const cd = await snarkjs.groth16.exportSolidityCallData(proof,publicSignals);
    const ca = JSON.parse("["+cd+"]");
    const zk = {
        pA:[BigInt(ca[0][0]).toString(),BigInt(ca[0][1]).toString()],
        pB:[[BigInt(ca[1][0][0]).toString(),BigInt(ca[1][0][1]).toString()],[BigInt(ca[1][1][0]).toString(),BigInt(ca[1][1][1]).toString()]],
        pC:[BigInt(ca[2][0]).toString(),BigInt(ca[2][1]).toString()],
        publicSignals:ca[3].map(s=>BigInt(s).toString())
    };

    console.log("Proof generated! Public signal (merkleRoot):", zk.publicSignals[0]);

    // Connect to RC5
    const prov = new ethers.JsonRpcProvider("http://127.0.0.1:8554");
    const verifierAddr = require("../deployments/relayChain5/Groth16Verifier.json").address;
    const regAddr = require("../deployments/relayChain5/RelayRegistry.json").address;
    console.log("RC5 Verifier Address:", verifierAddr);
    console.log("RC5 RelayRegistry Address:", regAddr);

    const verifier = new ethers.Contract(verifierAddr, VerifierABI, prov);
    try {
        const res = await verifier.verifyProof(zk.pA, zk.pB, zk.pC, zk.publicSignals);
        console.log("Direct Verifier verifyProof result:", res);
    } catch (e) {
        console.error("Direct Verifier verifyProof ERROR:", e.message);
    }

    const key = process.env.RELAYER_KEY_ON_RC5 || "0xc526ee95bf44d8fc405a158bb884d9d1238d99f0612e9f33d006bb0789009aaa";
    const signer = new ethers.Wallet(key, prov);
    const reg = new ethers.Contract(regAddr, RelayABI, signer);
    try {
        console.log("Calling RelayRegistry.relayBatchFromSourceWithZKP (staticCall)...");
        await reg.relayBatchFromSourceWithZKP.staticCall(
            zk.pA, zk.pB, zk.pC, zk.publicSignals,
            batch.map(t=>t.source), "0x3Bf9d3C0D5BAb03e286947041fb035e9936BD960",
            batch.map(t=>t.data), batch.map(t=>t.nonce)
        );
        console.log("staticCall SUCCEEDED!");
    } catch (e) {
        console.error("staticCall FAILED:", e.shortMessage || e.message);
        if (e.data) console.error("Revert data:", e.data);
    }
}
test().catch(console.error);
