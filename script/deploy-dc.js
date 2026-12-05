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
    await saveDeployment(dir, "Groth16Verifier", verifier);
    await saveDeployment(dir, "TargetReceiver", target);

    console.log(`\n🎉 Destination chain deployment complete!\n`);
}

async function saveDeployment(dir, name, contract) {
    const deploymentTx = contract.deploymentTransaction();
    const receipt = await deploymentTx.wait();
    const chain = await hre.ethers.provider.getNetwork();
    const block = await hre.ethers.provider.getBlock(receipt.blockNumber);
    const gasPrice = receipt.gasPrice || 0n;
    fs.writeFileSync(`${dir}/${name}.json`, JSON.stringify({
        schemaVersion: 2,
        address: await contract.getAddress(),
        network: hre.network.name,
        chainId: Number(chain.chainId),
        deploymentTransactionHash: receipt.hash,
        deployer: receipt.from,
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed.toString(),
        effectiveGasPriceWei: gasPrice.toString(),
        transactionCostWei: (receipt.gasUsed * gasPrice).toString()
    }, null, 2));
}

main().catch(e => { console.error(e); process.exitCode = 1; });
