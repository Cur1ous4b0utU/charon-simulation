"use strict";

/** Re-fetch and verify every public-testnet receipt before evidence freezing. */
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { ethers } = require("ethers");
const shared = require("./collect_e2c_attested_evidence");

function parseArgs(argv) {
    const options = { runId: null, refresh: false, deployment: shared.DEFAULT_DEPLOYMENT };
    for (let index = 0; index < argv.length; index++) {
        if (argv[index] === "--run-id") options.runId = argv[++index];
        else if (argv[index] === "--refresh") options.refresh = true;
        else if (argv[index] === "--deployment") options.deployment = path.resolve(argv[++index]);
        else throw new Error(`Unknown argument: ${argv[index]}`);
    }
    if (!options.runId || !/^[a-zA-Z0-9_-]+$/.test(options.runId)) throw new Error("Safe --run-id is required");
    return options;
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const directory = path.join(shared.ROOT, "evidence", "e2c-public", options.runId);
    const evidenceFile = path.join(directory, "evidence.json");
    const checkpointFile = path.join(directory, "checkpoint.json");
    if (options.refresh && fs.existsSync(path.join(directory, "SHA256SUMS.json"))) {
        throw new Error(`Evidence is already frozen and cannot be refreshed: ${directory}`);
    }
    if (!fs.existsSync(evidenceFile) || !fs.existsSync(checkpointFile)) {
        throw new Error(`Incomplete E2C evidence directory: ${directory}`);
    }
    const evidence = shared.readJson(evidenceFile);
    const checkpoint = shared.readJson(checkpointFile);
    const deployment = shared.readJson(options.deployment);
    if (evidence.status !== "E2C_PUBLIC_VERTICAL_SLICE_PASS"
        || checkpoint.status !== "E2C_PUBLIC_VERTICAL_SLICE_PASS") {
        throw new Error("Evidence and checkpoint must both be PASS");
    }
    const sourceProvider = shared.rpcProvider(process.env[shared.PROFILE.source.rpcEnv],
        shared.PROFILE.source.chainId);
    const destinationProvider = shared.rpcProvider(process.env[shared.PROFILE.destination.rpcEnv],
        shared.PROFILE.destination.chainId);
    const providers = new Map([[shared.PROFILE.source.chainId, sourceProvider],
        [shared.PROFILE.destination.chainId, destinationProvider]]);
    const refreshed = [];
    for (const item of evidence.transactions) {
        if (item.skipped) { refreshed.push(item); continue; }
        const provider = providers.get(Number(item.chainId));
        if (!provider || !ethers.isHexString(item.transactionHash, 32)) {
            throw new Error(`Invalid transaction evidence for ${item.operation}`);
        }
        const receipt = await provider.getTransactionReceipt(item.transactionHash);
        if (!receipt || Number(receipt.status) !== 1 || !receipt.blockNumber
            || receipt.blockHash === ethers.ZeroHash) {
            throw new Error(`Unconfirmed or malformed receipt for ${item.operation}: ${item.transactionHash}`);
        }
        refreshed.push({ ...item, ...await shared.receiptSummary(provider, receipt) });
    }
    const operations = new Set(refreshed.map(item => item.operation));
    const required = ["authorize_snapshot", "propose_inference", "finalize_inference",
        "withdraw_proposer_bond", "select_route", "dispatch", "confirm_source",
        "destination_execute", "confirm_destination_execution", "confirm_destination_finality"];
    const missing = required.filter(operation => !operations.has(operation));
    if (missing.length) throw new Error(`Missing lifecycle receipt(s): ${missing.join(", ")}`);

    const registry = new ethers.Contract(deployment.source.sourceStack.inferenceRegistry,
        shared.RegistryArtifact.abi, sourceProvider);
    const router = new ethers.Contract(deployment.source.router.address,
        shared.RouterArtifact.abi, sourceProvider);
    const application = new ethers.Contract(deployment.destination.application.address,
        shared.ApplicationArtifact.abi, destinationProvider);
    const [proposal, route, appliedValue] = await Promise.all([
        registry.getProposal(evidence.inference.proposalId),
        router.getRoute(evidence.route.routeDecisionHash),
        application.values(evidence.destinationApplication.requestKey)
    ]);
    if (Number(proposal.status) !== 3 || Number(route.status) !== 5
        || appliedValue.toLowerCase() !== evidence.destinationApplication.expectedValue.toLowerCase()) {
        throw new Error("Final on-chain state no longer matches the PASS evidence");
    }
    const gasByChain = {};
    for (const item of refreshed) {
        if (item.skipped) continue;
        gasByChain[item.chainId] = (BigInt(gasByChain[item.chainId] || 0) + BigInt(item.gasUsed)).toString();
    }
    const verification = { schemaVersion: 1, runId: options.runId,
        verifiedAtUtc: new Date().toISOString(), status: "VERIFIED_FOR_FREEZE",
        receiptCount: refreshed.filter(item => !item.skipped).length,
        requiredOperations: required, proposalStatus: Number(proposal.status),
        routeStatus: Number(route.status), destinationApplicationMatched: true,
        gasByChain, evidenceSha256BeforeRefresh: shared.sha256File(evidenceFile) };
    if (options.refresh) {
        evidence.transactions = refreshed;
        evidence.reverifiedAtUtc = verification.verifiedAtUtc;
        checkpoint.transactions = refreshed;
        checkpoint.reverifiedAtUtc = verification.verifiedAtUtc;
        shared.writeJson(evidenceFile, evidence);
        shared.writeJson(checkpointFile, checkpoint);
        verification.evidenceSha256AfterRefresh = shared.sha256File(evidenceFile);
    }
    shared.writeJson(path.join(directory, "verification.json"), verification);
    console.log(`E2C evidence verified for ${options.runId}`);
    console.log(`  Receipts: ${verification.receiptCount}/${required.length}; proposal=3; route=5; app=true`);
    console.log(`  Gas: Base Sepolia=${gasByChain[84532]}; Ethereum Sepolia=${gasByChain[11155111]}`);
    console.log(`  Decision: ${verification.status}${options.refresh ? "_AND_REFRESHED" : ""}`);
}

main().catch(error => {
    console.error(`E2C evidence verification failed: ${error.shortMessage || error.message}`);
    process.exitCode = 1;
});
