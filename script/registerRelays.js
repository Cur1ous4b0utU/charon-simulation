/**
 * Register and activate 10 relay chains in NewRelayRegistry.
 * Usage: npx hardhat run script/registerRelays.js --network relayChain1
 */
require("dotenv").config();
const hre = require("hardhat");

async function main() {
    const RegistryABI = require("../artifacts/contracts/NewRelayRegistry.sol/NewRelayRegistry.json").abi;
    const registryAddress = process.env.LOCAL_REGISTRY_ADDRESS;
    const operatorAddress = new hre.ethers.Wallet(process.env.MY_PRIVATE_KEY).address;

    if (!registryAddress) {
        console.error("❌ Missing LOCAL_REGISTRY_ADDRESS in .env");
        return;
    }

    const [deployer] = await hre.ethers.getSigners();
    console.log("Governor:", deployer.address);
    console.log("Registry:", registryAddress);

    const registry = new hre.ethers.Contract(registryAddress, RegistryABI, deployer);
    const NUM_RELAYS = 10;

    try {
        // Register relays
        console.log(`\n📝 Registering ${NUM_RELAYS} relays...`);
        for (let i = 1; i <= NUM_RELAYS; i++) {
            const name = `RC${i}`;
            const id = hre.ethers.id(name);
            const stake = hre.ethers.parseEther((100 + i * 10).toString());

            console.log(` -> ${name} (Stake: ${hre.ethers.formatEther(stake)} ETH)`);
            const tx = await registry.registerRelay(
                id, operatorAddress, `http://rc${i}.charon.local`, stake
            );
            await tx.wait(1);
            console.log(`    ✅ Registered`);
        }

        // Activate relays
        console.log(`\n⚡ Activating ${NUM_RELAYS} relays...`);
        for (let i = 1; i <= NUM_RELAYS; i++) {
            const name = `RC${i}`;
            const id = hre.ethers.id(name);

            const info = await registry.getRelay(id);
            if (!info.active) {
                const tx = await registry.activateRelay(id, { gasLimit: 150000 });
                await tx.wait(1);
                console.log(` -> ${name} activated ✅`);
            } else {
                console.log(` -> ${name} already active`);
            }
        }

        // Verify
        const activeIds = await registry.getActiveRelayIds();
        console.log(`\n🎉 ${activeIds.length} relays active!`);

    } catch (error) {
        console.error("❌ Error:", error.message);
        process.exitCode = 1;
    }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
