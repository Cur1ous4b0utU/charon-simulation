"use strict";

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
const DEFAULT_CONFIG = path.join(ROOT, "configs",
    "e4b-hyperlane-base-ethereum-sepolia-atomic-ack.json");
const DEFAULT_DEPLOYMENT = path.join(ROOT, "deployments", "e4b",
    "baseSepolia-ethereumSepolia-hyperlane-atomic-ack.json");
const ACTOR_FILE = path.join(ROOT, "evidence", "e2e-e0",
    "e0-fixed-actor-decision-equivalence-canonical-01", "models", "algorithm-seed-351.fixed.json");
const SOURCE_ARTIFACT_FILE = path.join(ROOT, "evidence", "e2e-e1b",
    "e1b-optimistic-inference-local-02", "data-availability-artifact.json");
const WORKLOAD_CONFIG_FILE = path.join(ROOT, "configs", "protocol-v2.9.4-locked-final-evaluation.json");

const RegistryArtifact = require("../artifacts/contracts/OptimisticInferenceRegistryV2.sol/OptimisticInferenceRegistryV2.json");
const RouterArtifact = require("../artifacts/contracts/CanonicalCandidateRouter.sol/CanonicalCandidateRouter.json");
const AdapterArtifact = require("../artifacts/contracts/CanonicalHyperlaneAdapter.sol/CanonicalHyperlaneAdapter.json");
const DestinationArtifact = require("../artifacts/contracts/CanonicalHyperlaneDestination.sol/CanonicalHyperlaneDestination.json");
const IGP_ABI = [
    "function quoteGasPayment(uint32 destinationDomain,uint256 gasAmount) view returns(uint256)",
    "function payForGas(bytes32 messageId,uint32 destinationDomain,uint256 gasAmount,address refundAddress) payable",
];
const MAILBOX_DELIVERY_ABI = ["function delivered(bytes32 messageId) view returns(bool)"];

function parseArgs(argv) {
    const options = { send: false, resume: false, runId: null,
        config: DEFAULT_CONFIG, deployment: DEFAULT_DEPLOYMENT,
        timeoutSeconds: 3600, pollMs: 10000 };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--send") options.send = true;
        else if (argv[i] === "--resume") options.resume = true;
        else if (argv[i] === "--run-id") options.runId = argv[++i];
        else if (argv[i] === "--config") options.config = path.resolve(argv[++i]);
        else if (argv[i] === "--deployment") options.deployment = path.resolve(argv[++i]);
        else if (argv[i] === "--timeout-seconds") options.timeoutSeconds = Number(argv[++i]);
        else if (argv[i] === "--poll-ms") options.pollMs = Number(argv[++i]);
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!Number.isInteger(options.timeoutSeconds) || options.timeoutSeconds < 120
        || options.timeoutSeconds > 14400) throw new Error("--timeout-seconds must be 120..14400");
    if (!Number.isInteger(options.pollMs) || options.pollMs < 2000
        || options.pollMs > 60000) throw new Error("--poll-ms must be 2000..60000");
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
    const request = new ethers.FetchRequest(url); request.timeout = 20_000;
    return new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
}
async function checkCode(provider, address, label) {
    if (!ethers.isAddress(address) || await provider.getCode(address) === "0x") {
        throw new Error(`${label}: missing bytecode at ${address}`);
    }
}
async function receiptSummary(provider, receipt) {
    let block = await provider.getBlock(receipt.blockNumber);
    for (let attempt = 0; attempt < 6 && !block; attempt++) {
        await delay(1000); block = await provider.getBlock(receipt.blockNumber);
    }
    const chainId = Number((await provider.getNetwork()).chainId);
    const explorers = { 84532: "https://sepolia.basescan.org/tx/",
        11155111: "https://sepolia.etherscan.io/tx/", 421614: "https://sepolia.arbiscan.io/tx/" };
    return { chainId, transactionHash: receipt.hash,
        explorerUrl: explorers[chainId] ? `${explorers[chainId]}${receipt.hash}` : null,
        status: Number(receipt.status), blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed, gasPriceWei: receipt.gasPrice || 0n,
        costWei: receipt.gasUsed * (receipt.gasPrice || 0n) };
}
async function waitForBlock(provider, target, deadline, pollMs, label) {
    let latest = await provider.getBlockNumber();
    while (latest < target && Date.now() < deadline) {
        console.log(`  Waiting ${label}: block ${latest}/${target}`);
        await delay(pollMs); latest = await provider.getBlockNumber();
    }
    if (latest < target) throw new Error(`${label} timeout at block ${latest}/${target}`);
}
function customErrorName(contract, error) {
    const candidates = [error?.data, error?.error?.data, error?.info?.error?.data,
        error?.info?.error?.data?.data, error?.revert?.data];
    for (const candidate of candidates) {
        if (typeof candidate !== "string" || !candidate.startsWith("0x")) continue;
        try { return contract.interface.parseError(candidate)?.name || null; } catch { /* continue */ }
    }
    const message = String(error?.shortMessage || error?.message || "");
    const match = message.match(/execution reverted(?::\s*)?([A-Za-z0-9_]+)?\(?/i);
    return match?.[1] || null;
}
// `eth_blockNumber` is not portable as the clock for Solidity `block.number`.
// In particular, Arbitrum's JSON-RPC block number is the L2 block while the
// EVM opcode exposed to this registry follows Arbitrum's L1 block semantics.
// Probe the exact finalization transition instead of guessing from a receipt's
// RPC block number. This also works on L1 and OP-style chains.
async function waitForInferenceFinalizable(registry, proposalId, deadline, pollMs) {
    let lastLog = 0;
    while (Date.now() < deadline) {
        const proposal = await registry.getProposal(proposalId);
        if (Number(proposal.status) === 3) return proposal;
        try {
            await registry.finalize.staticCall(proposalId);
            return proposal;
        } catch (error) {
            const name = customErrorName(registry, error);
            if (name !== "ChallengeWindowOpen") throw error;
        }
        if (Date.now() - lastLog >= 30_000) {
            console.log(`  Waiting inference challenge window: contract deadline ${proposal.challengeDeadlineBlock}`);
            lastLog = Date.now();
        }
        await delay(pollMs);
    }
    throw new Error("inference challenge window timeout before finalize became callable");
}
async function waitFor(label, probe, deadline, pollMs) {
    while (Date.now() < deadline) {
        const value = await probe();
        if (value) return value;
        console.log(`  Waiting ${label}...`);
        await delay(pollMs);
    }
    throw new Error(`${label} timeout`);
}

// Some public RPC plans cap eth_getLogs at ten blocks. Search backwards so a
// resumed run can recover the delivery receipt without issuing an oversized
// query or scanning the entire deployment history before checking recent data.
async function findLatestEvent(contract, filter, earliestBlock, provider,
    maximumLookbackBlocks = 10_000) {
    const latest = await provider.getBlockNumber();
    const floor = Math.max(Number(earliestBlock), latest - maximumLookbackBlocks);
    for (let end = latest; end >= floor; end -= 10) {
        const start = Math.max(floor, end - 9);
        const events = await contract.queryFilter(filter, start, end);
        if (events.length) return events[events.length - 1];
    }
    return null;
}
function buildMaterial(adapterId, recoveredEpoch = null) {
    const model = readJson(ACTOR_FILE);
    const oldArtifact = readJson(SOURCE_ARTIFACT_FILE);
    const trace = buildInferenceTrace(model,
        oldArtifact.observation.map(value => Number(value) / Number(SCALE)));
    const availability = buildAvailabilityArtifact(model, trace);
    const config = loadProtocolConfig(WORKLOAD_CONFIG_FILE, ROOT);
    const v27 = readJson(path.join(ROOT, config.sourceGateProtocol));
    const workload = generateV27Workload(v27, "E4B-HYPERLANE:701",
        "persistent_blocks", "trace_grounded", 1600, 100);
    const routeEpoch = recoveredEpoch === null ? Math.floor(Date.now() / 1000) : Number(recoveredEpoch);
    const candidates = workload.requests[100].relays.map(relay => ({
        relayId: ethers.id(`CHARON_HYPERLANE_RELAY:${relay.name}`), adapterId,
        securityBps: bps(relay.security), latencyMs: Math.round(relay.latencyMs),
        costGwei: Math.round(relay.gasGwei), loadBps: bps(relay.load),
        reliabilityBps: bps(relay.reliability), metricEpoch: routeEpoch - 1,
        eligible: relay.registered && relay.heartbeatValid
            && relay.administrativelyEnabled && relay.telemetryAvailable,
    })).sort((left, right) => BigInt(left.relayId) < BigInt(right.relayId) ? -1 : 1);
    return { model, trace, availability, routeEpoch, candidates };
}
function writeChecksums(directory, runId) {
    const files = fs.readdirSync(directory).filter(name => name !== "SHA256SUMS.json")
        .map(name => path.join(directory, name)).filter(file => fs.statSync(file).isFile());
    writeJson(path.join(directory, "SHA256SUMS.json"), { schemaVersion: 1, runId,
        createdAtUtc: new Date().toISOString(), files: files.sort().map(file => ({
            path: path.basename(file), bytes: fs.statSync(file).size, sha256: sha256File(file),
        })) });
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const runId = safeId(options.runId);
    if (!fs.existsSync(options.config) || !fs.existsSync(options.deployment)) {
        throw new Error("Missing E4b config or deployment evidence");
    }
    const config = readJson(options.config);
    const deployment = readJson(options.deployment);
    const outputDir = runId ? path.join(ROOT, "evidence", "e4b-public", runId) : null;
    const checkpointFile = outputDir ? path.join(outputDir, "checkpoint.json") : null;
    if (options.resume && (!checkpointFile || !fs.existsSync(checkpointFile))) {
        throw new Error("--resume requires an existing checkpoint for --run-id");
    }
    if (!options.resume && options.send && outputDir && fs.existsSync(outputDir)) {
        throw new Error(`Refusing to overwrite ${outputDir}; use --resume or a fresh run ID`);
    }
    const required = [config.source.rpcEnv, config.destination.rpcEnv, "MY_PRIVATE_KEY"];
    const missing = required.filter(name => !process.env[name]);
    if (missing.length) throw new Error(`Missing .env values: ${missing.join(", ")}`);
    const sourceProvider = rpcProvider(process.env[config.source.rpcEnv], config.source.chainId);
    const destinationProvider = rpcProvider(process.env[config.destination.rpcEnv], config.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationProvider);
    const addresses = { registry: deployment.source.registry, router: deployment.source.router,
        adapter: deployment.source.adapter, destination: deployment.destination.receiver };
    await Promise.all([checkCode(sourceProvider, addresses.registry, "registry"),
        checkCode(sourceProvider, addresses.router, "router"),
        checkCode(sourceProvider, addresses.adapter, "Hyperlane adapter"),
        checkCode(destinationProvider, addresses.destination, "Hyperlane destination")]);
    const registry = new ethers.Contract(addresses.registry, RegistryArtifact.abi, sourceSigner);
    const router = new ethers.Contract(addresses.router, RouterArtifact.abi, sourceSigner);
    const adapter = new ethers.Contract(addresses.adapter, AdapterArtifact.abi, sourceSigner);
    const destination = new ethers.Contract(addresses.destination, DestinationArtifact.abi, destinationProvider);
    const adapterId = deployment.source.adapterId;
    const checkpoint = options.resume ? readJson(checkpointFile) : {
        schemaVersion: 1, runId, stage: "PREFLIGHT", routeEpoch: null,
        transactions: [], createdAtUtc: new Date().toISOString(),
    };
    const material = buildMaterial(adapterId, checkpoint.routeEpoch);
    checkpoint.routeEpoch = material.routeEpoch;
    const modelCommitment = `0x${material.model.modelCommitmentSha256.replace(/^0x/, "")}`;
    const bindings = { routerRegistry: await router.inferenceRegistry(),
        authorizedAdapter: await router.authorizedAdapters(adapterId),
        authorizedModelRoot: await registry.authorizedModelRoots(modelCommitment),
        adapterRouter: await adapter.router(), adapterMailbox: await adapter.mailbox(),
        adapterDestinationDomain: Number(await adapter.destinationDomain()),
        adapterDestinationReceiver: await adapter.destinationReceiver(),
        destinationMailbox: await destination.mailbox(),
        destinationSourceDomain: Number(await destination.sourceDomain()),
        destinationSourceAdapter: await destination.sourceAdapter() };
    const equal = (left, right) => left.toLowerCase() === right.toLowerCase();
    if (!equal(bindings.routerRegistry, addresses.registry)
        || !equal(bindings.authorizedAdapter, addresses.adapter)
        || !equal(bindings.adapterRouter, addresses.router)
        || !equal(bindings.adapterMailbox, config.source.mailbox)
        || bindings.adapterDestinationDomain !== config.destination.domain
        || bindings.adapterDestinationReceiver.toLowerCase()
            !== ethers.zeroPadValue(addresses.destination, 32).toLowerCase()
        || !equal(bindings.destinationMailbox, config.destination.mailbox)
        || bindings.destinationSourceDomain !== config.source.domain
        || bindings.destinationSourceAdapter.toLowerCase()
            !== ethers.zeroPadValue(addresses.adapter, 32).toLowerCase()
        || bindings.authorizedModelRoot === ethers.ZeroHash) {
        throw new Error("E4b deployment bindings are incomplete or inconsistent");
    }
    const sourceBalance = await sourceProvider.getBalance(sourceSigner.address);
    const adapterBalance = await sourceProvider.getBalance(addresses.adapter);
    const destinationBalance = await destinationProvider.getBalance(addresses.destination);
    console.log(`CHARON E4b Hyperlane public evidence preflight for ${runId || "<no-run-id>"}`);
    console.log(`  Path:       ${config.source.network} -> ${config.destination.network}`);
    console.log(`  Router:     ${addresses.router}`);
    console.log(`  Provider:   Hyperlane ${config.source.mailbox} -> ${config.destination.mailbox}`);
    console.log(`  Adapter:    ${addresses.adapter}; balance=${ethers.formatEther(adapterBalance)} ETH`);
    console.log(`  Receiver:   ${addresses.destination}; ack balance=${ethers.formatEther(destinationBalance)} ETH`);
    console.log(`  Actor:      seed=${material.model.sourceAlgorithmSeed}; ${material.model.parameterCount} parameters`);
    console.log(`  Resume:     ${options.resume}; stage=${checkpoint.stage}`);
    console.log(`  Signer:     ${sourceSigner.address}; balance=${ethers.formatEther(sourceBalance)} ETH`);
    if (!options.send) {
        console.log("Preflight passed. No transaction was sent (add --send with a fresh --run-id).");
        return;
    }
    if (!runId) throw new Error("--send requires --run-id");
    if (!options.resume) fs.mkdirSync(outputDir, { recursive: true });
    const checkpointWrite = stage => { checkpoint.stage = stage; checkpoint.updatedAtUtc = new Date().toISOString();
        writeJson(checkpointFile, checkpoint); };
    const recordTx = async (operation, receipt, provider, extra = {}) => {
        checkpoint.transactions.push({ operation, ...extra, ...await receiptSummary(provider, receipt) });
        checkpointWrite(checkpoint.stage); return receipt;
    };
    const deadline = Date.now() + options.timeoutSeconds * 1000;

    const snapshotId = checkpoint.snapshotId || ethers.id(`CHARON_E4B_SNAPSHOT:${runId}`);
    const recordRoot = await router.candidateRecordRoot(material.candidates);
    const snapshot = { root: ethers.ZeroHash, substrateAdapterId: adapterId, version: 1,
        sourceChainId: config.source.chainId, destinationChainId: config.destination.chainId,
        validFrom: material.routeEpoch, validUntil: material.routeEpoch + 14400,
        maximumStaleness: 60, authorized: true };
    snapshot.root = await router.computeSnapshotRoot(recordRoot, adapterId, 1,
        snapshot.sourceChainId, snapshot.destinationChainId, snapshot.validFrom,
        snapshot.validUntil, snapshot.maximumStaleness);
    if (checkpoint.stage === "PREFLIGHT") {
        const receipt = await (await router.authorizeSnapshot(snapshotId, snapshot)).wait(1);
        checkpoint.snapshotId = snapshotId; checkpointWrite("SNAPSHOT_AUTHORIZED");
        await recordTx("authorize_snapshot", receipt, sourceProvider, { snapshotId });
    }

    const current = [20n, 28n, 28n, 12n, 12n].map(value => value * SCALE);
    const projected = projectWeightsFixed(current.map(value => Number(value) / Number(SCALE)),
        material.trace.action).quantizedWeights;
    const [holdScore] = await router.bestScore(snapshotId, material.candidates, current, material.routeEpoch);
    const [proposedScore] = await router.bestScore(snapshotId, material.candidates, projected, material.routeEpoch);
    const degradation = 5_000_000n;
    const accepted = proposedScore >= holdScore - degradation;
    const acceptedWeights = accepted ? projected : current;
    const proposalInput = { canonicalModelCommitment: modelCommitment,
        canonicalInferenceHash: ethers.id(`E4B:CANONICAL:${runId}`),
        contextualInferenceHash: ethers.id(`E4B:CONTEXT:${runId}`),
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
    if (checkpoint.stage === "SNAPSHOT_AUTHORIZED") {
        const proposerBond = await registry.proposerBond();
        const proposalId = await registry.propose.staticCall(proposalInput, { value: proposerBond });
        const receipt = await (await registry.propose(proposalInput, { value: proposerBond })).wait(1);
        checkpoint.proposalId = proposalId; checkpoint.proposalBlock = receipt.blockNumber;
        checkpointWrite("INFERENCE_PROPOSED");
        await recordTx("propose_inference", receipt, sourceProvider, { proposalId });
    }
    if (checkpoint.stage === "INFERENCE_PROPOSED") {
        const proposal = await waitForInferenceFinalizable(registry,
            checkpoint.proposalId, deadline, options.pollMs);
        if (Number(proposal.status) !== 3) {
            const receipt = await (await registry.finalize(checkpoint.proposalId)).wait(1);
            await recordTx("finalize_inference", receipt, sourceProvider);
        }
        const credit = await registry.credits(sourceSigner.address);
        if (credit > 0n) {
            const receipt = await (await registry.withdraw()).wait(1);
            await recordTx("withdraw_proposer_bond", receipt, sourceProvider, { refundedWei: credit });
        }
        checkpointWrite("INFERENCE_FINALIZED");
    }
    if (checkpoint.stage === "INFERENCE_FINALIZED") {
        const selected = await router.selectRoute.staticCall(checkpoint.proposalId, snapshotId,
            material.candidates, current, projected, material.routeEpoch);
        const receipt = await (await router.selectRoute(checkpoint.proposalId, snapshotId,
            material.candidates, current, projected, material.routeEpoch)).wait(1);
        checkpoint.routeDecisionHash = selected.routeDecisionHash;
        checkpoint.relayId = selected.relayId; checkpoint.selectedScore = selected.selectedScore;
        checkpointWrite("ROUTE_SELECTED");
        await recordTx("select_route", receipt, sourceProvider,
            { routeDecisionHash: selected.routeDecisionHash, relayId: selected.relayId });
    }
    const payloadHash = checkpoint.payloadHash || ethers.keccak256(ethers.toUtf8Bytes(
        `CHARON_E4B_HYPERLANE_PAYLOAD:${runId}`));
    checkpoint.payloadHash = payloadHash;
    // A public relayer can deliver the forward message before the process that
    // submitted router.dispatch completes its follow-up RPC reads. If that read
    // fails, the checkpoint may still say ROUTE_SELECTED although the on-chain
    // route and adapter message already exist. Reconcile instead of dispatching
    // a duplicate canonical message on resume.
    if (checkpoint.stage === "ROUTE_SELECTED") {
        const onchainRoute = await router.getRoute(checkpoint.routeDecisionHash);
        if (Number(onchainRoute.status) >= 2 && onchainRoute.messageId !== ethers.ZeroHash) {
            const message = await adapter.getMessage(onchainRoute.messageId);
            const dispatchEvent = await findLatestEvent(adapter,
                adapter.filters.HyperlaneMessageDispatched(
                    checkpoint.routeDecisionHash, null, null),
                deployment.transactions.adapterDeployment.blockNumber, sourceProvider);
            if (!dispatchEvent) throw new Error("Existing Hyperlane dispatch event was not found");
            const receipt = await dispatchEvent.getTransactionReceipt();
            checkpoint.messageId = onchainRoute.messageId;
            checkpoint.providerMessageId = message.providerMessageId;
            checkpoint.dispatchBlock = receipt.blockNumber;
            checkpoint.forwardQuoteWei = dispatchEvent.args.providerFee;
            checkpointWrite("DISPATCHED");
            if (!checkpoint.transactions.some(item => item.operation === "dispatch_hyperlane")) {
                await recordTx("dispatch_hyperlane", receipt, sourceProvider,
                    { messageId: checkpoint.messageId,
                        providerMessageId: checkpoint.providerMessageId,
                        quoteWei: checkpoint.forwardQuoteWei, recoveredFromChain: true });
            }
            console.log(`  Recovered existing Hyperlane dispatch ${checkpoint.providerMessageId}`);
        }
    }
    if (checkpoint.stage === "ROUTE_SELECTED") {
        const quote = await adapter.quote(checkpoint.routeDecisionHash, payloadHash);
        if (await sourceProvider.getBalance(addresses.adapter) < quote) {
            throw new Error(`Adapter balance is below Hyperlane forward quote ${quote}`);
        }
        const messageId = await router.dispatch.staticCall(checkpoint.routeDecisionHash, payloadHash);
        const receipt = await (await router.dispatch(checkpoint.routeDecisionHash, payloadHash)).wait(1);
        const dispatchLog = receipt.logs.map(log => {
            try { return adapter.interface.parseLog(log); } catch { return null; }
        }).find(log => log?.name === "HyperlaneMessageDispatched");
        if (!dispatchLog) throw new Error("HyperlaneMessageDispatched was not found in dispatch receipt");
        if (dispatchLog.args.messageId.toLowerCase() !== messageId.toLowerCase()) {
            throw new Error("Static and mined canonical message IDs differ");
        }
        checkpoint.messageId = dispatchLog.args.messageId;
        checkpoint.providerMessageId = dispatchLog.args.providerMessageId;
        checkpoint.dispatchBlock = receipt.blockNumber; checkpoint.forwardQuoteWei = quote;
        checkpointWrite("DISPATCHED");
        await recordTx("dispatch_hyperlane", receipt, sourceProvider,
            { messageId: checkpoint.messageId,
                providerMessageId: checkpoint.providerMessageId, quoteWei: quote });
    }
    if (checkpoint.stage === "DISPATCHED") {
        const message = await adapter.getMessage(checkpoint.messageId);
        if (Number(message.status) === 1) {
            const receipt = await (await adapter.confirmProviderDispatch(checkpoint.messageId)).wait(1);
            checkpointWrite("SOURCE_CONFIRMED");
            await recordTx("confirm_provider_dispatch", receipt, sourceProvider);
        } else if (Number(message.status) >= 2) {
            checkpointWrite("SOURCE_CONFIRMED");
        } else {
            throw new Error(`Unexpected adapter message status ${message.status}`);
        }
    }
    if (checkpoint.stage === "SOURCE_CONFIRMED") {
        const destinationReceiptHash = await waitFor("Hyperlane forward delivery",
            async () => { const value = await destination.destinationReceipts(checkpoint.messageId);
                return value === ethers.ZeroHash ? null : value; }, deadline, options.pollMs);
        const acknowledgementProviderMessageId = await destination
            .acknowledgementProviderMessages(checkpoint.messageId);
        checkpoint.destinationReceiptHash = destinationReceiptHash;
        checkpoint.acknowledgementProviderMessageId = acknowledgementProviderMessageId;
        const destinationEvent = await findLatestEvent(destination,
            destination.filters.DestinationApplied(checkpoint.messageId),
            deployment.transactions.destinationDeployment.blockNumber, destinationProvider);
        if (destinationEvent) {
            const receipt = await destinationEvent.getTransactionReceipt();
            await recordTx("hyperlane_destination_delivery", receipt, destinationProvider,
                { destinationReceiptHash, acknowledgementProviderMessageId });
        }
        const acknowledgementTopUpGas = Number(
            config.automaticAcknowledgementTopUpGasAmount
            ?? (config.profile === "hyperlane_bidirectional_ack_v1"
                ? config.acknowledgementRecoveryGasAmount : 0)
            ?? 0);
        const acknowledgementTopUpRecorded = checkpoint.transactions.some(item =>
            item.operation === "hyperlane_acknowledgement_gas_topup");
        const sourceMailbox = new ethers.Contract(config.source.mailbox,
            MAILBOX_DELIVERY_ABI, sourceProvider);
        const acknowledgementAlreadyDelivered = await sourceMailbox.delivered(
            acknowledgementProviderMessageId);
        if (acknowledgementAlreadyDelivered) {
            console.log("  Hyperlane acknowledgement is already delivered; skipping gas top-up.");
        } else if (acknowledgementTopUpGas > 0 && !acknowledgementTopUpRecorded) {
            if (!config.destination.interchainGasPaymaster) {
                throw new Error("Missing destination interchainGasPaymaster for acknowledgement recovery");
            }
            const igp = new ethers.Contract(config.destination.interchainGasPaymaster,
                IGP_ABI, destinationSigner);
            const quote = await igp.quoteGasPayment(config.source.domain, acknowledgementTopUpGas);
            console.log(`  Topping up Hyperlane acknowledgement by ${acknowledgementTopUpGas} gas (${quote} wei)...`);
            await igp.payForGas.staticCall(acknowledgementProviderMessageId,
                config.source.domain, acknowledgementTopUpGas, destinationSigner.address,
                { value: quote });
            const topUpReceipt = await (await igp.payForGas(acknowledgementProviderMessageId,
                config.source.domain, acknowledgementTopUpGas, destinationSigner.address,
                { value: quote })).wait(1);
            await recordTx("hyperlane_acknowledgement_gas_topup", topUpReceipt,
                destinationProvider, { acknowledgementProviderMessageId,
                    gasAmount: acknowledgementTopUpGas, paymentWei: quote,
                    igp: config.destination.interchainGasPaymaster });
        }
        checkpointWrite("DESTINATION_APPLIED");
    }
    if (checkpoint.stage === "DESTINATION_APPLIED") {
        await waitFor("Hyperlane acknowledgement delivery", async () => {
            const message = await adapter.getMessage(checkpoint.messageId);
            return Number(message.status) === 3 ? message : null;
        }, deadline, options.pollMs);
        const acknowledgementEvent = await findLatestEvent(adapter,
            adapter.filters.HyperlaneAcknowledged(checkpoint.messageId),
            checkpoint.dispatchBlock, sourceProvider);
        if (acknowledgementEvent) {
            const receipt = await acknowledgementEvent.getTransactionReceipt();
            await recordTx("hyperlane_acknowledgement_delivery", receipt, sourceProvider,
                { acknowledgementProviderMessageId: checkpoint.acknowledgementProviderMessageId });
        }
        checkpointWrite("COMPLETE");
    }

    const route = await router.getRoute(checkpoint.routeDecisionHash);
    const message = await adapter.getMessage(checkpoint.messageId);
    const appliedPayload = await destination.appliedPayloads(checkpoint.messageId);
    const complete = Number(route.status) === 5 && Number(message.status) === 3
        && appliedPayload.toLowerCase() === payloadHash.toLowerCase();
    const totalGas = checkpoint.transactions.reduce((sum, item) => sum + BigInt(item.gasUsed), 0n);
    const lifecycleStart = checkpoint.transactions.find(item => item.operation === "propose_inference");
    const lifecycleEnd = checkpoint.transactions.find(item => item.operation === "hyperlane_acknowledgement_delivery");
    const routeStart = checkpoint.transactions.find(item => item.operation === "dispatch_hyperlane");
    const destinationTx = checkpoint.transactions.find(item => item.operation === "hyperlane_destination_delivery");
    const evidence = {
        schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(),
        profile: config.profile, claimScope: config.claimScope, trustStatement: config.trustStatement,
        sources: { config: path.relative(ROOT, options.config).replace(/\\/g, "/"),
            configSha256: sha256File(options.config), deployment: path.relative(ROOT, options.deployment).replace(/\\/g, "/"),
            deploymentSha256: sha256File(options.deployment), actor: path.relative(ROOT, ACTOR_FILE).replace(/\\/g, "/"),
            actorSha256: sha256File(ACTOR_FILE), rpc: { source: sanitizeRpcUrl(process.env[config.source.rpcEnv]),
                destination: sanitizeRpcUrl(process.env[config.destination.rpcEnv]) } },
        chains: { source: { network: config.source.network, chainId: config.source.chainId,
            domain: config.source.domain, mailbox: config.source.mailbox },
            destination: { network: config.destination.network, chainId: config.destination.chainId,
                domain: config.destination.domain, mailbox: config.destination.mailbox } },
        contracts: addresses, bindings,
        actor: { seed: material.model.sourceAlgorithmSeed, parameterCount: material.model.parameterCount,
            modelCommitment },
        inference: { proposalId: checkpoint.proposalId, currentWeights: current,
            projectedWeights: projected, acceptedWeights, holdScore, proposedScore,
            degradation, accepted },
        route: { snapshotId, routeDecisionHash: checkpoint.routeDecisionHash,
            relayId: checkpoint.relayId, adapterId, selectedScore: checkpoint.selectedScore,
            messageId: checkpoint.messageId, payloadHash, finalStatus: Number(route.status) },
        provider: { name: "Hyperlane", forwardProviderMessageId: checkpoint.providerMessageId,
            acknowledgementProviderMessageId: checkpoint.acknowledgementProviderMessageId,
            adapterStatus: Number(message.status), destinationReceiptHash: checkpoint.destinationReceiptHash,
            destinationStateMatched: appliedPayload.toLowerCase() === payloadHash.toLowerCase() },
        transactions: checkpoint.transactions,
        summary: { transactionCount: checkpoint.transactions.length, totalGas,
            totalLifecycleSeconds: lifecycleStart && lifecycleEnd
                ? (Date.parse(lifecycleEnd.blockTimestampUtc) - Date.parse(lifecycleStart.blockTimestampUtc)) / 1000 : null,
            routeToDestinationSeconds: routeStart && destinationTx
                ? (Date.parse(destinationTx.blockTimestampUtc) - Date.parse(routeStart.blockTimestampUtc)) / 1000 : null },
        checks: { complete, routerDestinationFinalized: Number(route.status) === 5,
            adapterAcknowledged: Number(message.status) === 3,
            destinationStateMatched: appliedPayload.toLowerCase() === payloadHash.toLowerCase(),
            independentFromCharonReporterQuorum: true },
        decision: complete ? "E4B_PUBLIC_HYPERLANE_VERTICAL_SLICE_PASS"
            : "E4B_PUBLIC_HYPERLANE_VERTICAL_SLICE_FAIL",
    };
    writeJson(path.join(outputDir, "evidence.json"), evidence);
    writeJson(path.join(outputDir, "transactions.json"), checkpoint.transactions);
    writeChecksums(outputDir, runId);
    console.log(`E4b Hyperlane evidence written to ${outputDir}`);
    console.log(`  Provider message: ${checkpoint.providerMessageId}`);
    console.log(`  Ack message:      ${checkpoint.acknowledgementProviderMessageId}`);
    console.log(`  Router status:    ${route.status}; destination matched=${evidence.provider.destinationStateMatched}`);
    console.log(`  Decision:         ${evidence.decision}`);
    if (!complete) process.exitCode = 2;
}

main().catch(error => {
    console.error(`E4b Hyperlane collector failed: ${error.shortMessage || error.message || error.code || String(error)}`);
    if (error.cause) console.error(`  Cause: ${error.cause.message || error.cause}`);
    process.exitCode = 1;
});
