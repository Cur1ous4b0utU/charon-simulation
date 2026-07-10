/**
 * Deploy TargetReceiver to Ethereum Sepolia destination chain.
 * Usage: npx hardhat run script/deploy-dc.js --network ethereumSepolia
 */
const hre = require("hardhat");
const fs = require("fs");

async function main() {
    const [deployer] = await hre.ethers.getSigners();
    console.log(`\n📦 Deploying to Ethereum Sepolia (Destination Chain)`);
    console.log(`   Account: ${deployer.address}`);

    // 1. Deploy Verifier
    console.log("   Deploying Groth16Verifier...");
    const Verifier = await hre.ethers.getContractFactory("Groth16Verifier");
    const verifier = await Verifier.deploy();
    await verifier.waitForDeployment();
    console.log(`   ✅ Verifier: ${verifier.target}`);

    // 2. Deploy TargetReceiver
    console.log("   Deploying TargetReceiver...");
    const Target = await hre.ethers.getContractFactory("TargetReceiver");
    const target = await Target.deploy(verifier.target);
    await target.waitForDeployment();
    console.log(`   ✅ TargetReceiver: ${target.target}`);

    // Save
    const dir = `./deployments/${hre.network.name}`;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${dir}/Groth16Verifier.json`, JSON.stringify({ address: verifier.target }, null, 2));
    fs.writeFileSync(`${dir}/TargetReceiver.json`, JSON.stringify({ address: target.target }, null, 2));

    console.log(`\n🎉 Destination chain deployment complete!\n`);
}

main().catch(e => { console.error(e); process.exitCode = 1; });
