const path = require("path");
const fs = require("fs");
const { ethers } = require("ethers");
const snarkjs = require("snarkjs");
const { buildPoseidon } = require("circomlibjs");

const BATCH_SIZE = 10;
const wasmPath = path.join(__dirname, "../build/zkp/proof_js/proof.wasm");
const zkeyPath = path.join(__dirname, "../build/zkp/proof_final.zkey");
const vKeyPath = path.join(__dirname, "../build/zkp/proof_vkey.json");

async function test() {
    const poseidon = await buildPoseidon();
    const F = poseidon.F, D = 20;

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
    console.log("Proof generated!");

    const vKey = JSON.parse(fs.readFileSync(vKeyPath, "utf8"));
    const snarkjsResult = await snarkjs.groth16.verify(vKey, publicSignals, proof);
    console.log("snarkjs.groth16.verify result:", snarkjsResult);
}
test().catch(console.error);
