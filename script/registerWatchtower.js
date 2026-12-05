/**
 * Register and fund the Watchtower address.
 * Usage: npx hardhat run script/registerWatchtower.js --network relayChain1
 */
require("dotenv").config();
const hre = require("hardhat");

async function main() {
    const RegistryABI = require("../artifacts/contracts/NewRelayRegistry.sol/NewRelayRegistry.json").abi;
    const registryAddress = process.env.LOCAL_REGISTRY_ADDRESS;
    const watchtowerAddress = new hre.ethers.Wallet(process.env.WATCHTOWER_PRIVATE_KEY).address;

    if (!registryAddress || !watchtowerAddress) {
        console.error("❌ Missing LOCAL_REGISTRY_ADDRESS or WATCHTOWER_PRIVATE_KEY");
        return;
    }

    const [deployer] = await hre.ethers.getSigners();
    console.log("Governor:", deployer.address);
    console.log("Registry:", registryAddress);
    console.log("Watchtower:", watchtowerAddress);

    const registry = new hre.ethers.Contract(registryAddress, RegistryABI, deployer);

    try {
        // 1. Whitelist watchtower
        console.log("\n1️⃣  Whitelisting watchtower...");
        const tx = await registry.setWatchtowerStatus(watchtowerAddress, true);
        await tx.wait(1);
        console.log("   ✅ Watchtower whitelisted");

        // 2. Fund watchtower if needed (local only)
        console.log("\n2️⃣  Checking watchtower balance...");
        const balance = await hre.ethers.provider.getBalance(watchtowerAddress);
        console.log(`   Balance: ${hre.ethers.formatEther(balance)} ETH`);

        if (balance < hre.ethers.parseEther("1.0")) {
            console.log("   ⚠️  Low balance. Funding 10 ETH...");
            const txSend = await deployer.sendTransaction({
                to: watchtowerAddress,
                value: hre.ethers.parseEther("10.0")
            });
            await txSend.wait(1);
            console.log("   ✅ Funded");
        }

    } catch (error) {
        console.error("❌ Error:", error.message);
        process.exitCode = 1;
    }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
