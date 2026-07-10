/**
 * Burst Sender - Stress test: sends 1000 transactions to SourceApp on Base Sepolia.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '../.env') });
const { ethers } = require("ethers");

const SourceABI = require("../artifacts/contracts/SourceApp.sol/SourceApp.json").abi;

const NUM_TX = 1000;
const DELAY_MS = 2000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
    const prov = new ethers.JsonRpcProvider(process.env.BASE_SEPOLIA_RPC_URL);
    const signer = new ethers.Wallet(process.env.MY_PRIVATE_KEY, prov);
    const srcApp = new ethers.Contract(process.env.SOURCE_APP_ADDRESS, SourceABI, signer);
    const targetAddr = process.env.TARGET_RECEIVER_ADDRESS;

    console.log(`🔥 Burst: ${NUM_TX} txs → ${process.env.SOURCE_APP_ADDRESS}`);
    console.log(`   Signer: ${signer.address}`);

    const latest = await prov.getTransactionCount(signer.address, "latest");
    const pending = await prov.getTransactionCount(signer.address, "pending");
    let nonce = Math.max(latest, pending);
    console.log(`   Starting nonce: ${nonce}`);

    const promises = [];
    for (let i = 0; i < NUM_TX; i++) {
        try {
            const fee = await prov.getFeeData();
            const maxFee = fee.maxFeePerGas ? (fee.maxFeePerGas * 150n) / 100n : undefined;
            const maxPrio = fee.maxPriorityFeePerGas ? (fee.maxPriorityFeePerGas * 150n) / 100n : undefined;

            console.log(`   Sending ${i + 1}/${NUM_TX} (nonce: ${nonce + i})`);
            const msg = `Burst ${i + 1}/${NUM_TX} - ${Date.now()}`;
            const p = srcApp.sendContext(targetAddr, ethers.toUtf8Bytes(msg), {
                nonce: nonce + i, maxFeePerGas: maxFee, maxPriorityFeePerGas: maxPrio
            });
            promises.push(p);
            await sleep(DELAY_MS);
        } catch (e) { console.error(`   ❌ tx ${i + 1}:`, e.message); }
    }

    console.log(`\n🔥 Sent ${promises.length} txs. Waiting...`);
    const results = await Promise.allSettled(promises);
    let ok = 0;
    results.forEach((r, i) => {
        if (r.status === 'fulfilled') { console.log(`   ✅ ${nonce + i}: ${r.value.hash}`); ok++; }
        else { console.error(`   ❌ ${nonce + i}: ${r.reason?.message}`); }
    });
    console.log(`\n🎉 Done! ${ok}/${NUM_TX} successful.`);
}

main().catch(console.error);
