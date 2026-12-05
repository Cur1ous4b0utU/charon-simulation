"use strict";

/**
 * Canonical E2C public-testnet evidence collector.
 * Safe default: preflight only. --send authorizes the routed experiment and
 * requires a fresh run ID. Deployment is handled separately.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { ethers } = require("ethers");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { SCALE, projectWeightsFixed } = require("./lib/canonical-fixed-actor");
const { vectorHash, buildInferenceTrace } = require("./lib/optimistic-fixed-inference");
const { buildAvailabilityArtifact } = require("./lib/inference-data-availability");
const { sanitizeRpcUrl } = require("./lib/e2e-evidence");

const ROOT = path.resolve(__dirname, "..");
const PROFILE = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "e2c-base-ethereum-sepolia-attested.json"), "utf8"));
const DEFAULT_DEPLOYMENT = path.join(ROOT, "deployments", "e2c",
    "baseSepolia-ethereumSepolia-attested.json");
const ACTOR_FILE = path.join(ROOT, "evidence", "e2e-e0", "e0-fixed-actor-canonical-01",
    "models", "algorithm-seed-351.fixed.json");
const SOURCE_ARTIFACT_FILE = path.join(ROOT, "evidence", "e2e-e1b",
    "e1b-optimistic-inference-local-02", "data-availability-artifact.json");
const WORKLOAD_CONFIG_FILE = path.join(ROOT, "configs", "protocol-v2.9.4-locked-final-evaluation.json");
const DEFAULT_REPORTER_FILE = path.join(ROOT, ".run", "e2c-reporters.local.json");

const RegistryArtifact = require("../artifacts/contracts/OptimisticInferenceRegistryV2.sol/OptimisticInferenceRegistryV2.json");
const RouterArtifact = require("../artifacts/contracts/CanonicalCandidateRouter.sol/CanonicalCandidateRouter.json");
const AdapterArtifact = require("../artifacts/contracts/CanonicalAttestedSourceAdapter.sol/CanonicalAttestedSourceAdapter.json");
const ReceiverArtifact = require("../artifacts/contracts/CanonicalDestinationReceiver.sol/CanonicalDestinationReceiver.json");
const ApplicationArtifact = require("../artifacts/contracts/CanonicalDestinationApplication.sol/CanonicalDestinationApplication.json");

function parseArgs(argv) {
    const options = { send: false, runId: null, deployment: DEFAULT_DEPLOYMENT,
        timeoutSeconds: 1800, pollMs: 4000 };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--send") options.send = true;
        else if (argv[i] === "--run-id") options.runId = argv[++i];
        else if (argv[i] === "--deployment") options.deployment = path.resolve(argv[++i]);
        else if (argv[i] === "--timeout-seconds") options.timeoutSeconds = Number(argv[++i]);
        else if (argv[i] === "--poll-ms") options.pollMs = Number(argv[++i]);
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!Number.isInteger(options.timeoutSeconds) || options.timeoutSeconds < 60 || options.timeoutSeconds > 7200) {
        throw new Error("--timeout-seconds must be an integer from 60 to 7200");
    }
    if (!Number.isInteger(options.pollMs) || options.pollMs < 1000 || options.pollMs > 60000) {
        throw new Error("--poll-ms must be an integer from 1000 to 60000");
    }
    return options;
}

function safeId(value) {
    if (!value) return null;
    const safe = value.replace(/[^a-zA-Z0-9_-]/g, "_");
    if (!safe) throw new Error("Run ID must contain a safe character");
    return safe;
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function writeJson(file, value) {
    fs.writeFileSync(file, JSON.stringify(value,
        (_, item) => typeof item === "bigint" ? item.toString() : item, 2) + "\n");
}
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function bps(value) { return Math.max(0, Math.min(10_000, Math.round(value * 10_000))); }
function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

function rpcProvider(url, chainId) {
    const request = new ethers.FetchRequest(url); request.timeout = 15_000;
    return new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
}

async function checkCode(provider, address, label) {
    if (!ethers.isAddress(address) || await provider.getCode(address) === "0x") {
        throw new Error(`${label}: missing bytecode at ${address}`);
    }
}

function reporterWallets() {
    const raw = process.env.E2C_REPORTER_PRIVATE_KEYS || "";
    const values = raw.split(",").map(value => value.trim()).filter(Boolean);
    if (values.length) return values.map(value => new ethers.Wallet(value));
    const reporterFile = path.resolve(process.env.E2C_REPORTER_FILE || DEFAULT_REPORTER_FILE);
    if (!fs.existsSync(reporterFile)) return [];
    const material = readJson(reporterFile);
    return (material.wallets || []).map(wallet => new ethers.Wallet(wallet.privateKey));
}

async function signQuorum(digest, wallets, threshold) {
    const pairs = [];
    for (const wallet of wallets) pairs.push({ address: wallet.address.toLowerCase(),
        signature: await wallet.signMessage(ethers.getBytes(digest)) });
    pairs.sort((a, b) => BigInt(a.address) < BigInt(b.address) ? -1 : 1);
    if (pairs.length < threshold) throw new Error(`Need ${threshold} reporter private keys`);
    return pairs.slice(0, threshold).map(pair => pair.signature);
}

function receiptCommitment(label, chainId, receipt, extra = ethers.ZeroHash) {
    return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "uint256", "bytes32", "bytes32", "uint256", "uint256", "bytes32"],
        [ethers.id(label), chainId, receipt.hash, receipt.blockHash,
            receipt.blockNumber, Number(receipt.status), extra]
    ));
}

async function receiptSummary(provider, receipt) {
    let block = null;
    for (let attempt = 0; attempt < 8 && !block; attempt++) {
        block = await provider.getBlock(receipt.blockNumber);
        if (!block) await delay(1000);
    }
    const network = await provider.getNetwork();
    const explorers = { 84532: "https://sepolia.basescan.org/tx/",
        11155111: "https://sepolia.etherscan.io/tx/" };
    const chainId = Number(network.chainId);
    return { chainId, transactionHash: receipt.hash,
        explorerUrl: explorers[chainId] ? `${explorers[chainId]}${receipt.hash}` : null,
        status: Number(receipt.status), blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed.toString(), gasPriceWei: (receipt.gasPrice || 0n).toString(),
        costWei: (receipt.gasUsed * (receipt.gasPrice || 0n)).toString() };
}

async function waitForBlock(provider, target, timeoutMs, pollMs, label) {
    const deadline = Date.now() + timeoutMs;
    let latest = await provider.getBlockNumber();
    while (latest < target && Date.now() < deadline) {
        console.log(`  Waiting ${label}: block ${latest}/${target}`);
        await delay(pollMs); latest = await provider.getBlockNumber();
    }
    if (latest < target) throw new Error(`${label} timeout at block ${latest}/${target}`);
    return latest;
}

function buildCanonicalMaterial(adapterId, recoveredRouteEpoch = null) {
    const model = readJson(ACTOR_FILE); const oldArtifact = readJson(SOURCE_ARTIFACT_FILE);
    const trace = buildInferenceTrace(model, oldArtifact.observation.map(value => Number(value) / Number(SCALE)));
    const availability = buildAvailabilityArtifact(model, trace);
    const config = loadProtocolConfig(WORKLOAD_CONFIG_FILE, ROOT);
    const v27 = readJson(path.join(ROOT, config.sourceGateProtocol));
    const workload = generateV27Workload(v27, "E2C-PUBLIC:501", "persistent_blocks",
        "trace_grounded", 1600, 100);
    const routeEpoch = recoveredRouteEpoch === null
        ? Math.floor(Date.now() / 1000) : Number(recoveredRouteEpoch);
    const candidates = workload.requests[100].relays.map(relay => ({
        relayId: ethers.id(`CHARON_RELAY:${relay.name}`), adapterId,
        securityBps: bps(relay.security), latencyMs: Math.round(relay.latencyMs),
        costGwei: Math.round(relay.gasGwei), loadBps: bps(relay.load),
        reliabilityBps: bps(relay.reliability), metricEpoch: routeEpoch - 1,
        eligible: relay.registered && relay.heartbeatValid
            && relay.administrativelyEnabled && relay.telemetryAvailable
    })).sort((a, b) => BigInt(a.relayId) < BigInt(b.relayId) ? -1 : 1);
    return { model, trace, availability, routeEpoch, candidates };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    if (!fs.existsSync(options.deployment)) throw new Error(`Missing deployment evidence: ${options.deployment}`);
    for (const name of [PROFILE.source.rpcEnv, PROFILE.destination.rpcEnv, "MY_PRIVATE_KEY"]) {
        if (!process.env[name]) throw new Error(`Missing .env value: ${name}`);
    }
    const deployment = readJson(options.deployment);
    if (!deployment.source?.sourceStack?.inferenceRegistry
        || !deployment.source?.router?.address || !deployment.source?.adapter?.address
        || !deployment.destination?.receiver?.address || !deployment.destination?.application?.address) {
        throw new Error("Deployment evidence does not contain a complete E1B/E2/E2C stack");
    }
    const sourceProvider = rpcProvider(process.env[PROFILE.source.rpcEnv], PROFILE.source.chainId);
    const destinationProvider = rpcProvider(process.env[PROFILE.destination.rpcEnv], PROFILE.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationProvider);
    const addresses = {
        registry: deployment.source.sourceStack.inferenceRegistry,
        router: deployment.source.router.address,
        adapter: deployment.source.adapter.address,
        receiver: deployment.destination.receiver.address,
        application: deployment.destination.application.address
    };
    await Promise.all([
        checkCode(sourceProvider, addresses.registry, "source registry"),
        checkCode(sourceProvider, addresses.router, "source router"),
        checkCode(sourceProvider, addresses.adapter, "source adapter"),
        checkCode(destinationProvider, addresses.receiver, "destination receiver"),
        checkCode(destinationProvider, addresses.application, "destination application")
    ]);
    const registry = new ethers.Contract(addresses.registry, RegistryArtifact.abi, sourceSigner);
    const router = new ethers.Contract(addresses.router, RouterArtifact.abi, sourceSigner);
    const adapter = new ethers.Contract(addresses.adapter, AdapterArtifact.abi, sourceSigner);
    const receiver = new ethers.Contract(addresses.receiver, ReceiverArtifact.abi, destinationSigner);
    const application = new ethers.Contract(addresses.application, ApplicationArtifact.abi, destinationProvider);
    const threshold = Number(await adapter.threshold());
    const minimumConfirmations = Number(await adapter.minimumDestinationConfirmations());
    const adapterId = deployment.adapterId;
    const material = buildCanonicalMaterial(adapterId);
    const modelCommitment = material.model.modelCommitmentSha256.startsWith("0x")
        ? material.model.modelCommitmentSha256 : `0x${material.model.modelCommitmentSha256}`;
    const expectedModelRoot = deployment.source.sourceStack.modelNeuronRoot;
    const bindings = {
        routerRegistry: await router.inferenceRegistry(),
        authorizedAdapter: await router.authorizedAdapters(adapterId),
        authorizedModelRoot: await registry.authorizedModelRoots(modelCommitment),
        adapterRouter: await adapter.router(),
        adapterDestinationChainId: Number(await adapter.destinationChainId()),
        adapterDestinationReceiver: await adapter.destinationReceiver(),
        receiverSourceChainId: Number(await receiver.sourceChainId()),
        receiverSourceAdapter: await receiver.sourceAdapter(),
        receiverThreshold: Number(await receiver.threshold()),
        applicationReceiver: await application.receiver()
    };
    const equalAddress = (left, right) => left.toLowerCase() === right.toLowerCase();
    if (!equalAddress(bindings.routerRegistry, addresses.registry)
        || !equalAddress(bindings.authorizedAdapter, addresses.adapter)
        || bindings.authorizedModelRoot.toLowerCase() !== expectedModelRoot.toLowerCase()
        || !equalAddress(bindings.adapterRouter, addresses.router)
        || bindings.adapterDestinationChainId !== PROFILE.destination.chainId
        || !equalAddress(bindings.adapterDestinationReceiver, addresses.receiver)
        || bindings.receiverSourceChainId !== PROFILE.source.chainId
        || !equalAddress(bindings.receiverSourceAdapter, addresses.adapter)
        || bindings.receiverThreshold !== threshold
        || !equalAddress(bindings.applicationReceiver, addresses.receiver)) {
        throw new Error("On-chain E1B/E2/E2C deployment bindings do not match the frozen manifest");
    }
    const wallets = reporterWallets();
    if (options.send) {
        if (wallets.length < threshold) throw new Error(`E2C_REPORTER_PRIVATE_KEYS requires at least ${threshold} keys`);
        for (const wallet of wallets) {
            if (!await adapter.isReporter(wallet.address) || !await receiver.isReporter(wallet.address)) {
                throw new Error(`Reporter ${wallet.address} is not authorized on both contracts`);
            }
        }
    }
    const [sourceBalance, destinationBalance] = await Promise.all([
        sourceProvider.getBalance(sourceSigner.address), destinationProvider.getBalance(destinationSigner.address)
    ]);
    console.log("Canonical E2C public-testnet evidence preflight");
    console.log(`  Source:       Base Sepolia router=${addresses.router}`);
    console.log(`  Destination:  Ethereum Sepolia receiver=${addresses.receiver}`);
    console.log(`  Actor:        seed=${material.model.sourceAlgorithmSeed}; ${material.model.parameterCount} parameters`);
    console.log(`  Candidates:   ${material.candidates.length}; adapter=${adapterId}`);
    console.log(`  Attestation:  ${threshold}-of-${await adapter.reporterCount()}; finality=${minimumConfirmations} confirmations`);
    console.log(`  Signer funds: ${ethers.formatEther(sourceBalance)} source ETH; ${ethers.formatEther(destinationBalance)} destination ETH`);
    console.log(`  Trust scope:  ${PROFILE.trustStatement}`);
    if (!options.send) {
        console.log("Preflight passed. No transaction was sent (add --send and a fresh --run-id). ");
        return;
    }
    const runId = safeId(options.runId);
    if (!runId) throw new Error("--send requires a fresh --run-id");
    const outputDir = path.join(ROOT, "evidence", "e2c-public", runId);
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const transactions = []; const stages = [];
    const checkpoint = status => writeJson(path.join(outputDir, "checkpoint.json"), {
        schemaVersion: 1, runId, status, updatedAtUtc: new Date().toISOString(), transactions, stages,
        warning: "Preserve partial evidence after interruption; never rerun --send with this run ID."
    });
    checkpoint("STARTED_NO_TRANSACTION");

    const snapshotId = ethers.id(`CHARON_E2C_SNAPSHOT:${runId}`);
    const recordRoot = await router.candidateRecordRoot(material.candidates);
    const snapshot = { root: ethers.ZeroHash, substrateAdapterId: adapterId, version: 1,
        sourceChainId: PROFILE.source.chainId, destinationChainId: PROFILE.destination.chainId,
        validFrom: material.routeEpoch, validUntil: material.routeEpoch + 3600,
        maximumStaleness: 60, authorized: true };
    snapshot.root = await router.computeSnapshotRoot(recordRoot, adapterId, snapshot.version,
        snapshot.sourceChainId, snapshot.destinationChainId, snapshot.validFrom,
        snapshot.validUntil, snapshot.maximumStaleness);
    let tx = await router.authorizeSnapshot(snapshotId, snapshot); let receipt = await tx.wait(1);
    transactions.push({ operation: "authorize_snapshot", ...await receiptSummary(sourceProvider, receipt) });
    checkpoint("SNAPSHOT_AUTHORIZED");

    const current = [20n, 28n, 28n, 12n, 12n].map(value => value * SCALE);
    const projected = projectWeightsFixed(current.map(value => Number(value) / Number(SCALE)),
        material.trace.action).quantizedWeights;
    const [holdScore] = await router.bestScore(snapshotId, material.candidates, current, material.routeEpoch);
    const [proposedScore] = await router.bestScore(snapshotId, material.candidates, projected, material.routeEpoch);
    const degradation = 5_000_000n; const accepted = proposedScore >= holdScore - degradation;
    const acceptedWeights = accepted ? projected : current;
    const proposalInput = { canonicalModelCommitment: modelCommitment,
        canonicalInferenceHash: ethers.id(`E2C:CANONICAL:${runId}`),
        contextualInferenceHash: ethers.id(`E2C:CONTEXT:${runId}`),
        observationVectorHash: material.trace.observationHash,
        layerOutputHashes: material.trace.layerOutputHashes,
        actionVectorHash: material.trace.actionVectorHash,
        currentWeightHash: vectorHash(current), projectedWeightHash: vectorHash(projected),
        acceptedWeightHash: vectorHash(acceptedWeights), holdExpectedScore: holdScore,
        proposedExpectedScore: proposedScore, maximumDegradation: degradation, accepted,
        dataArtifactHash: material.availability.artifactHash,
        dataChunkRoot: material.availability.root,
        dataChunkCount: material.availability.chunkCount,
        dataByteLength: material.availability.byteLength };
    const proposerBond = await registry.proposerBond();
    const proposalId = await registry.propose.staticCall(proposalInput, { value: proposerBond });
    tx = await registry.propose(proposalInput, { value: proposerBond }); receipt = await tx.wait(1);
    transactions.push({ operation: "propose_inference", proposalId,
        ...await receiptSummary(sourceProvider, receipt) });
    checkpoint("INFERENCE_PROPOSED");
    const challengeBlocks = Number(await registry.challengeWindowBlocks());
    await waitForBlock(sourceProvider, receipt.blockNumber + challengeBlocks + 1,
        options.timeoutSeconds * 1000, options.pollMs, "inference challenge window");
    tx = await registry.finalize(proposalId); receipt = await tx.wait(1);
    transactions.push({ operation: "finalize_inference", ...await receiptSummary(sourceProvider, receipt) });
    const refundableCredit = await registry.credits(sourceSigner.address);
    if (refundableCredit < proposerBond) {
        throw new Error(`Finalization credit ${refundableCredit} is below proposer bond ${proposerBond}`);
    }
    tx = await registry.withdraw(); receipt = await tx.wait(1);
    transactions.push({ operation: "withdraw_proposer_bond", refundedWei: refundableCredit,
        ...await receiptSummary(sourceProvider, receipt) });
    checkpoint("INFERENCE_FINALIZED");

    const selected = await router.selectRoute.staticCall(proposalId, snapshotId,
        material.candidates, current, projected, material.routeEpoch);
    tx = await router.selectRoute(proposalId, snapshotId, material.candidates,
        current, projected, material.routeEpoch); receipt = await tx.wait(1);
    transactions.push({ operation: "select_route", routeDecisionHash: selected.routeDecisionHash,
        relayId: selected.relayId, score: selected.selectedScore,
        ...await receiptSummary(sourceProvider, receipt) });
    checkpoint("ROUTE_SELECTED");

    const requestKey = ethers.id(`CHARON_E2C_REQUEST:${runId}`);
    const applicationValue = ethers.id(`CHARON_E2C_VALUE:${runId}`);
    const payload = new ethers.Interface(ApplicationArtifact.abi)
        .encodeFunctionData("applyValue", [requestKey, applicationValue]);
    const payloadHash = ethers.keccak256(payload);
    const messageId = await router.dispatch.staticCall(selected.routeDecisionHash, payloadHash);
    tx = await router.dispatch(selected.routeDecisionHash, payloadHash); receipt = await tx.wait(1);
    const dispatchReceipt = receipt;
    transactions.push({ operation: "dispatch", messageId,
        ...await receiptSummary(sourceProvider, receipt) });
    checkpoint("DISPATCHED");

    const sourceReceiptHash = receiptCommitment("CHARON_E2C_SOURCE_TX_RECEIPT_V1",
        PROFILE.source.chainId, dispatchReceipt);
    let digest = await adapter.sourceAttestationDigest(messageId, sourceReceiptHash, dispatchReceipt.blockNumber);
    tx = await adapter.confirmSource(messageId, sourceReceiptHash, dispatchReceipt.blockNumber,
        await signQuorum(digest, wallets, threshold)); receipt = await tx.wait(1);
    transactions.push({ operation: "confirm_source", attestedReceiptHash: sourceReceiptHash,
        ...await receiptSummary(sourceProvider, receipt) });
    checkpoint("SOURCE_CONFIRMED");

    digest = await receiver.executionDigest(messageId, selected.routeDecisionHash,
        addresses.application, payloadHash, sourceReceiptHash);
    tx = await receiver.execute(messageId, selected.routeDecisionHash, addresses.application,
        payload, sourceReceiptHash, await signQuorum(digest, wallets, threshold));
    receipt = await tx.wait(1); const destinationExecutionReceipt = receipt;
    const executionReceiptHash = await receiver.executionReceipts(messageId);
    transactions.push({ operation: "destination_execute", executionReceiptHash,
        ...await receiptSummary(destinationProvider, receipt) });
    checkpoint("DESTINATION_EXECUTED");

    digest = await adapter.destinationExecutionDigest(messageId, executionReceiptHash,
        destinationExecutionReceipt.blockNumber);
    tx = await adapter.confirmDestinationExecution(messageId, executionReceiptHash,
        destinationExecutionReceipt.blockNumber, await signQuorum(digest, wallets, threshold));
    receipt = await tx.wait(1);
    transactions.push({ operation: "confirm_destination_execution", executionReceiptHash,
        ...await receiptSummary(sourceProvider, receipt) });
    checkpoint("DESTINATION_EXECUTION_ATTESTED");

    const destinationHead = await waitForBlock(destinationProvider,
        destinationExecutionReceipt.blockNumber + minimumConfirmations - 1,
        options.timeoutSeconds * 1000, options.pollMs, "destination confirmation policy");
    const finalityExtra = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint256", "uint256", "bytes32"],
        [destinationHead, minimumConfirmations, await adapter.finalityPolicyHash()]));
    const finalityReceiptHash = receiptCommitment("CHARON_E2C_FINALITY_OBSERVATION_V1",
        PROFILE.destination.chainId, destinationExecutionReceipt, finalityExtra);
    digest = await adapter.destinationFinalityDigest(messageId, finalityReceiptHash,
        destinationExecutionReceipt.blockNumber, minimumConfirmations);
    tx = await adapter.confirmDestinationFinality(messageId, finalityReceiptHash,
        destinationExecutionReceipt.blockNumber, minimumConfirmations,
        await signQuorum(digest, wallets, threshold)); receipt = await tx.wait(1);
    transactions.push({ operation: "confirm_destination_finality", finalityReceiptHash,
        observedDestinationHead: destinationHead, confirmations: minimumConfirmations,
        ...await receiptSummary(sourceProvider, receipt) });
    const finalRoute = await router.getRoute(selected.routeDecisionHash);
    const appliedValue = await application.values(requestKey);
    const evidence = { schemaVersion: 1, protocolVersion: "charon-e2c-attested-v1", runId,
        createdAtUtc: new Date().toISOString(), status: finalRoute.status === 5n
            && appliedValue === applicationValue ? "E2C_PUBLIC_VERTICAL_SLICE_PASS" : "E2C_PUBLIC_VERTICAL_SLICE_FAIL",
        claimScope: PROFILE.claimScope, trustStatement: PROFILE.trustStatement,
        deploymentFile: path.relative(ROOT, options.deployment), deploymentFileSha256: sha256File(options.deployment),
        rpcProviders: { source: sanitizeRpcUrl(process.env[PROFILE.source.rpcEnv]),
            destination: sanitizeRpcUrl(process.env[PROFILE.destination.rpcEnv]) },
        actor: { file: path.relative(ROOT, ACTOR_FILE), fileSha256: sha256File(ACTOR_FILE),
            seed: material.model.sourceAlgorithmSeed, parameterCount: material.model.parameterCount,
            modelCommitment },
        inference: { proposalId, currentWeights: current, projectedWeights: projected,
            acceptedWeights, holdScore, proposedScore, degradation, accepted, challengeBlocks },
        candidateSnapshot: { snapshotId, recordRoot, snapshot, candidates: material.candidates },
        route: { routeDecisionHash: selected.routeDecisionHash, relayId: selected.relayId,
            adapterId: selected.adapterId, selectedScore: selected.selectedScore,
            messageId, finalStatus: Number(finalRoute.status) },
        destinationApplication: { requestKey, expectedValue: applicationValue, appliedValue },
        attestation: { threshold, reporterCount: Number(await adapter.reporterCount()),
            minimumConfirmations, sourceReceiptHash, executionReceiptHash, finalityReceiptHash },
        verifiedDeploymentBindings: bindings,
        transactions };
    writeJson(path.join(outputDir, "evidence.json"), evidence);
    checkpoint(evidence.status);
    console.log(`E2C evidence written to ${outputDir}`);
    console.log(`  Message ${messageId}; final route status=${finalRoute.status}`);
    console.log(`  Destination application state matched: ${appliedValue === applicationValue}`);
    console.log(`  Decision: ${evidence.status}`);
    if (evidence.status !== "E2C_PUBLIC_VERTICAL_SLICE_PASS") process.exitCode = 2;
}

if (require.main === module) {
    main().catch(error => {
        const detail = error.shortMessage || error.message || error.code || String(error);
        console.error(`E2C evidence collector failed: ${detail}`);
        if (error.cause?.message) console.error(`  Cause: ${error.cause.message}`);
        process.exitCode = 1;
    });
}

module.exports = {
    ROOT, PROFILE, DEFAULT_DEPLOYMENT, ACTOR_FILE, SOURCE_ARTIFACT_FILE,
    RegistryArtifact, RouterArtifact, AdapterArtifact, ReceiverArtifact, ApplicationArtifact,
    readJson, writeJson, sha256File, rpcProvider, checkCode, reporterWallets,
    signQuorum, receiptCommitment, receiptSummary, waitForBlock, buildCanonicalMaterial
};
