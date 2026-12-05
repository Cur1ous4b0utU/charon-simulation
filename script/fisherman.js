const hre = require("hardhat");
const fs = require("fs");
require("dotenv").config();

async function main() {
    console.log("==========================================");
    console.log("  🎣 CHARON FISHERMAN (ZK-ML CHALLENGER)");
    console.log("==========================================\n");

    const OMR_ADDRESS = process.env.OMR_ADDRESS || "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0"; // Default hardhat 4th deploy

    // Connect to contract
    const omr = await hre.ethers.getContractAt("OptimisticModelRegistry", OMR_ADDRESS);
    
    // Get total proposals
    let proposalCount;
    try {
        // We can get the ID by querying the proposals array directly or looking at the last emitted event.
        // For simplicity, we just try to fetch proposal 0, 1, 2... until it fails to find the latest
        let i = 0;
        while(true) {
            try {
                await omr.proposals(i);
                i++;
            } catch(e) {
                proposalCount = i;
                break;
            }
        }
    } catch(e) {
        proposalCount = 0;
    }

    if (proposalCount === 0) {
        console.log("❌ No proposals found on-chain to challenge.");
        return;
    }

    const latestId = proposalCount - 1;
    const p = await omr.proposals(latestId);

    console.log(`📌 Found latest Proposal #${latestId}`);
    console.log(`   Proposer: ${p.proposer}`);
    console.log(`   Status: ${p.status === 0n ? "PENDING" : p.status === 1n ? "CHALLENGED" : p.status === 2n ? "FINALIZED" : "CANCELLED"}`);

    if (p.status !== 0n) { // PENDING = 0
        console.log("\n❌ Proposal is not in PENDING state. Cannot challenge.");
        return;
    }

    // Connect with a different signer (the fisherman)
    const signers = await hre.ethers.getSigners();
    const fisherman = signers[1]; // Use account 1 as fisherman

    console.log(`\n🚀 Sending Challenge tx using Fisherman (${fisherman.address})...`);
    console.log("   Staking 0.1 ETH bond...");

    try {
        const modelSize = Number(await omr.MODEL_SIZE());
        const challengedCoordinate = latestId % modelSize;
        const tx = await omr.connect(fisherman).challengeModel(latestId, challengedCoordinate, {
            value: hre.ethers.parseEther("0.1")
        });
        await tx.wait(1);
        console.log(`\n✅ Challenge submitted successfully!`);
        console.log(`   Tx Hash: ${tx.hash}`);
        console.log(`\n🔔 Now look at your 'aggregator_server.js' terminal.`);
        console.log(`   It should detect the challenge, generate the ZK-ML proof, and resolve it automatically!`);
    } catch(e) {
        console.error("\n❌ Challenge failed:", e.message);
    }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
