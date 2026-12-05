/** Deploy only SourceApp to the selected network. */
const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
    const [deployer] = await hre.ethers.getSigners();
    const Source = await hre.ethers.getContractFactory("SourceApp");
    const source = await Source.deploy();
    await source.waitForDeployment();
    const deploymentTx = source.deploymentTransaction();
    const receipt = await deploymentTx.wait();
    const network = await hre.ethers.provider.getNetwork();
    const block = await hre.ethers.provider.getBlock(receipt.blockNumber);
    const gasPrice = receipt.gasPrice || 0n;
    const outputDir = path.join(__dirname, "..", "deployments", hre.network.name);
    fs.mkdirSync(outputDir, { recursive: true });
    const record = {
        schemaVersion: 2,
        address: await source.getAddress(),
        network: hre.network.name,
        chainId: Number(network.chainId),
        deploymentTransactionHash: receipt.hash,
        deployer: deployer.address,
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed.toString(),
        effectiveGasPriceWei: gasPrice.toString(),
        transactionCostWei: (receipt.gasUsed * gasPrice).toString()
    };
    fs.writeFileSync(path.join(outputDir, "SourceApp.json"), JSON.stringify(record, null, 2));
    console.log(`SourceApp deployed to ${hre.network.name}: ${record.address}`);
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
