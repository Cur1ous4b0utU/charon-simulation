/**
 * Charon Cross-Chain Transaction Sender
 *
 * Sends cross-chain messages from Source Chain (Base Sepolia) → SourceApp contract.
 * The Prover SC→RC pipeline will pick these up, batch them with ZKP,
 * select optimal relay via AI, and forward to Destination Chain.
 *
 * Usage:
 *   node script/send_cross_chain.js                     # Send 1 message
 *   node script/send_cross_chain.js 10                  # Send 10 messages
 *   node script/send_cross_chain.js 100 --burst         # Burst 100 messages (fast)
 *   node script/send_cross_chain.js 5 --watch           # Send 5 and watch pipeline
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '../.env') });
const { ethers } = require("ethers");

const SourceABI = require("../artifacts/contracts/SourceApp.sol/SourceApp.json").abi;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
    const args = process.argv.slice(2);
    const count = parseInt(args[0]) || 1;
    const isBurst = args.includes('--burst');
    const isWatch = args.includes('--watch');
    const DELAY = isBurst ? 500 : 3000;

    // Setup
    const prov = new ethers.JsonRpcProvider(process.env.BASE_SEPOLIA_RPC_URL);
    const signer = new ethers.Wallet(process.env.MY_PRIVATE_KEY, prov);
    const srcApp = new ethers.Contract(process.env.SOURCE_APP_ADDRESS, SourceABI, signer);
    const targetAddr = process.env.TARGET_RECEIVER_ADDRESS;

    console.log("══════════════════════════════════════════");
    console.log("  CHARON CROSS-CHAIN TRANSACTION SENDER");
    console.log("══════════════════════════════════════════");
    console.log(`  Source App:  ${process.env.SOURCE_APP_ADDRESS}`);
    console.log(`  Target:      ${targetAddr}`);
    console.log(`  Signer:      ${signer.address}`);
    console.log(`  Count:       ${count}`);
    console.log(`  Mode:        ${isBurst ? 'BURST (fast)' : 'NORMAL'}`);

    const balance = await prov.getBalance(signer.address);
    console.log(`  Balance:     ${ethers.formatEther(balance)} ETH`);
    console.log("══════════════════════════════════════════\n");

    if (balance < ethers.parseEther("0.001")) {
        console.error("❌ Insufficient balance for transactions");
        process.exit(1);
    }

    let nonce = await prov.getTransactionCount(signer.address, "pending");
    let successCount = 0;
    const startTime = Date.now();

    for (let i = 1; i <= count; i++) {
        try {
            const fee = await prov.getFeeData();
            const maxFee = fee.maxFeePerGas ? (fee.maxFeePerGas * 150n) / 100n : undefined;
            const maxPrio = fee.maxPriorityFeePerGas ? (fee.maxPriorityFeePerGas * 150n) / 100n : undefined;

            const message = JSON.stringify({
                type: "cross_chain_transfer",
                from: signer.address,
                to: targetAddr,
                amount: (Math.random() * 10).toFixed(4),
                token: "ETH",
                timestamp: Date.now(),
                nonce: i
            });

            console.log(`📤 [${i}/${count}] Sending cross-chain message...`);
            const tx = await srcApp.sendContext(
                targetAddr,
                ethers.toUtf8Bytes(message),
                { nonce: nonce++, maxFeePerGas: maxFee, maxPriorityFeePerGas: maxPrio }
            );

            console.log(`   ⏳ Hash: ${tx.hash}`);
            const receipt = await tx.wait(1);
            const gasUsed = receipt.gasUsed;
            console.log(`   ✅ Confirmed! Block: ${receipt.blockNumber} | Gas: ${gasUsed}`);
            successCount++;

            if (i < count) await sleep(DELAY);

        } catch (e) {
            console.error(`   ❌ Failed: ${e.shortMessage || e.message}`);
            nonce = await prov.getTransactionCount(signer.address, "pending");
        }
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log("\n══════════════════════════════════════════");
    console.log(`  ✅ ${successCount}/${count} transactions sent in ${elapsed}s`);
    console.log(`  TPS: ${(successCount / (elapsed || 1)).toFixed(2)}`);
    console.log("══════════════════════════════════════════");

    if (isWatch) {
        console.log("\n👀 Watching pipeline... (Ctrl+C to stop)");
        console.log("   Events from SourceApp will be picked up by prover-sc2rc.js");
        console.log("   → Batched with ZKP → Routed to optimal relay via AI → Forwarded to DC\n");

        srcApp.on("ContextSent", (from, to, data, nonce) => {
            console.log(`   🔔 ContextSent: nonce=${nonce} from=${from.slice(0,10)}...`);
        });

        // Keep process alive
        await new Promise(() => {});
    }
}

main().catch(console.error);
