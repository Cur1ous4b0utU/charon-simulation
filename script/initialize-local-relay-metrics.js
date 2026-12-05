/**
 * Seed the freshly deployed local routing registry with explicit synthetic
 * telemetry so the SC->RC prover has eligible relays before the first E2E send.
 */
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { ethers } = require("ethers");

const RegistryArtifact = require("../artifacts/contracts/NewRelayRegistry.sol/NewRelayRegistry.json");
const PROFILES = [
    [80, 4000, 40, 9900], [95, 3500, 42, 9850], [180, 5000, 5, 9700],
    [165, 1500, 6, 9800], [110, 1000, 30, 9950], [120, 2000, 28, 9920],
    [75, 6000, 15, 9750], [70, 7000, 16, 9650], [55, 500, 18, 9980],
    [60, 800, 17, 9970]
];

async function main() {
    const registryAddress = process.env.LOCAL_REGISTRY_ADDRESS;
    const privateKey = process.env.WATCHTOWER_PRIVATE_KEY;
    if (!registryAddress || !privateKey) throw new Error("Missing LOCAL_REGISTRY_ADDRESS or WATCHTOWER_PRIVATE_KEY");
    const provider = new ethers.JsonRpcProvider(process.env.LOCAL_RPC_URL || "http://127.0.0.1:8545");
    const signer = new ethers.Wallet(privateKey, provider);
    const registry = new ethers.Contract(registryAddress, RegistryArtifact.abi, signer);
    const chain = await provider.getNetwork();
    const records = [];
    let nonce = await provider.getTransactionCount(signer.address, "pending");

    for (let index = 0; index < PROFILES.length; index++) {
        const relay = `RC${index + 1}`;
        const [latencyMs, loadBps, costGwei, successRateBps] = PROFILES[index];
        const tx = await registry.updateRelayMetrics(
            ethers.id(relay), latencyMs, loadBps, costGwei, successRateBps,
            { nonce: nonce++, gasLimit: 250000 }
        );
        const receipt = await tx.wait(1);
        const block = await provider.getBlock(receipt.blockNumber);
        records.push({
            relay,
            provenance: "SYNTHETIC_INITIAL_TELEMETRY",
            latencyMs,
            loadBps,
            costGwei,
            successRateBps,
            chainId: Number(chain.chainId),
            registryAddress,
            transactionHash: receipt.hash,
            blockNumber: receipt.blockNumber,
            blockHash: receipt.blockHash,
            blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
            gasUsed: receipt.gasUsed.toString(),
            effectiveGasPriceWei: (receipt.gasPrice || 0n).toString()
        });
        console.log(`Initialized ${relay}: ${receipt.hash}`);
    }

    const outputDir = process.env.EXPERIMENT_OUTPUT_DIR
        ? path.resolve(process.env.EXPERIMENT_OUTPUT_DIR)
        : path.join(__dirname, "../evidence");
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(path.join(outputDir, "initial_relay_metrics.json"), JSON.stringify({
        schemaVersion: 1,
        provenance: "SYNTHETIC_INITIAL_TELEMETRY",
        warning: "Initialization values make relays eligible for routing; they are not measured network telemetry.",
        records
    }, null, 2));
}

main().catch(error => {
    console.error(error.shortMessage || error.message);
    process.exitCode = 1;
});
