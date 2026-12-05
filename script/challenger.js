/**
 * Challenger (Fisherman) - Monitors OptimisticModelRegistry for proposals,
 * probabilistically challenges fraudulent ones, auto-finalizes valid ones.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '../.env') });
const { ethers } = require("ethers");

const CHALLENGE_PROB = 0.1;
const FINALIZE_DELAY = 130000;

const prov = new ethers.JsonRpcProvider(process.env.LOCAL_RPC_URL || "http://127.0.0.1:8545");
const key = process.env.PRIVATE_KEY_SC10;
if (!key) throw new Error("Missing PRIVATE_KEY_SC10 in .env");
const wallet = new ethers.Wallet(key, prov);

const ABI = require("../artifacts/contracts/OptimisticModelRegistry.sol/OptimisticModelRegistry.json").abi;
const addr = process.env.OPTIMISTIC_REGISTRY_ADDRESS;
const contract = new ethers.Contract(addr, ABI, wallet);
const processed = new Set();

async function main() {
    console.log("==========================================");
    console.log("👮 CHALLENGER (FISHERMAN) ACTIVE");
    console.log(`   Wallet: ${wallet.address}`);
    console.log(`   Contract: ${addr}`);
    console.log("==========================================");

    contract.on("ModelProposed", async (id, proposer, weights) => {
        const idStr = id.toString();
        if (processed.has(idStr)) return;
        processed.add(idStr);

        console.log(`\n🔔 Proposal #${idStr}: [${weights.join(",")}]`);
        const isFraud = Math.random() < CHALLENGE_PROB;

        if (isFraud) {
            console.log("   ⚠️  FRAUD DETECTED! Challenging...");
            try {
                const func = ABI.find(f => f.name === 'challengeModel');
                const opts = { gasLimit: 500000 };
                if (func?.stateMutability === 'payable') {
                    let bond = 0n;
                    try { bond = await contract.BOND(); } catch {}
                    if (!bond) bond = ethers.parseEther("0.1");
                    opts.value = bond;
                }
                const modelSize = await contract.MODEL_SIZE();
                const coordinate = Number(id % modelSize);
                try { await contract.challengeModel.staticCall(id, coordinate, opts); }
                catch (e) { console.log(`   ❌ Would revert: ${e.reason || e.message}`); return; }
                const tx = await contract.challengeModel(id, coordinate, opts);
                await tx.wait(1);
                console.log(`   ⚔️  CHALLENGED! Hash: ${tx.hash}`);
            } catch (e) { console.error("   ❌ Challenge failed:", e.message); }
        } else {
            console.log(`   ✅ Valid. Auto-finalize in ${FINALIZE_DELAY / 1000}s`);
            setTimeout(async () => {
                try {
                    const p = await contract.proposals(id);
                    if (p.status !== 0n) { console.log(`   Proposal #${idStr} is no longer pending`); return; }
                    const tx = await contract.finalizeModel(id, { gasLimit: 500000 });
                    await tx.wait(1);
                    console.log(`   🎉 FINALIZED #${idStr}!`);
                } catch (e) {}
            }, FINALIZE_DELAY);
        }
    });
}

main().catch(e => { console.error(e); process.exit(1); });
