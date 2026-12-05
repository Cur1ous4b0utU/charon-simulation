"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });
const { ethers } = require("ethers");
const {
    buildInferenceTrace, liftIntrinsic, vectorHash, canonicalInferenceHash,
    contextualInferenceHash, candidateSnapshotRoot, buildAvailabilityArtifact,
    buildPolicyDecision,
} = require("./lib/intrinsic-four-trust-v1");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "intrinsic-four-public-hyperlane-base-ethereum-v1.json");
function loadArtifacts() {
    return {
        registry: require("../artifacts/contracts/IntrinsicFourTrustRegistryV1.sol/IntrinsicFourTrustRegistryV1.json"),
        router: require("../artifacts/contracts/IntrinsicFourCandidateRouterV1.sol/IntrinsicFourCandidateRouterV1.json"),
        adapter: require("../artifacts/contracts/CanonicalHyperlaneAdapter.sol/CanonicalHyperlaneAdapter.json"),
        destination: require("../artifacts/contracts/CanonicalHyperlaneDestination.sol/CanonicalHyperlaneDestination.json"),
    };
}
const MAILBOX_ABI = ["function delivered(bytes32 messageId) view returns (bool)"];
const SCALE = 1_000_000_000n;

function parseArgs(argv) {
    const options = { config: DEFAULT_CONFIG, deployment: null, runId: null,
        send: false, resume: false, timeoutSeconds: 7200, pollMs: 10_000 };
    for (let index = 0; index < argv.length; index++) {
        if (argv[index] === "--config") options.config = path.resolve(argv[++index]);
        else if (argv[index] === "--deployment") options.deployment = path.resolve(argv[++index]);
        else if (argv[index] === "--run-id") options.runId = argv[++index];
        else if (argv[index] === "--send") options.send = true;
        else if (argv[index] === "--resume") options.resume = true;
        else if (argv[index] === "--timeout-seconds") options.timeoutSeconds = Number(argv[++index]);
        else if (argv[index] === "--poll-ms") options.pollMs = Number(argv[++index]);
        else throw new Error(`Unknown argument: ${argv[index]}`);
    }
    if (!Number.isInteger(options.timeoutSeconds) || options.timeoutSeconds < 120 || options.timeoutSeconds > 14_400) {
        throw new Error("--timeout-seconds must be 120..14400");
    }
    return options;
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function writeJson(file, value) {
    fs.writeFileSync(file, JSON.stringify(value,
        (_, item) => typeof item === "bigint" ? item.toString() : item, 2) + "\n");
}
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function safeRunId(value) {
    if (!value || !/^[A-Za-z0-9._-]+$/.test(value)) throw new Error("A safe --run-id is required");
    return value;
}
function rpcProvider(url, chainId) {
    const request = new ethers.FetchRequest(url); request.timeout = 20_000;
    return new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
}
function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
async function requireCode(provider, address, label) {
    if (!ethers.isAddress(address) || await provider.getCode(address) === "0x") {
        throw new Error(`${label}: missing bytecode at ${address}`);
    }
}
async function blockRecord(provider, receipt) {
    let block = await provider.getBlock(receipt.blockNumber);
    for (let attempt = 0; !block && attempt < 6; attempt++) { await delay(1000); block = await provider.getBlock(receipt.blockNumber); }
    return { transactionHash: receipt.hash, status: Number(receipt.status), blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash, blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed, gasPriceWei: receipt.gasPrice || 0n,
        costWei: receipt.gasUsed * (receipt.gasPrice || 0n) };
}
function errorName(contract, error) {
    const values = [error?.data, error?.error?.data, error?.info?.error?.data, error?.info?.error?.data?.data, error?.revert?.data];
    for (const value of values) {
        if (typeof value !== "string" || !value.startsWith("0x")) continue;
        try { return contract.interface.parseError(value)?.name || null; } catch { /* continue */ }
    }
    return error?.revert?.name || error?.reason || error?.shortMessage || error?.message || "UNKNOWN_REVERT";
}
async function expectRevert(contract, action, expected) {
    try { await action(); } catch (error) {
        const actual = errorName(contract, error);
        if (!String(actual).includes(expected)) throw new Error(`Expected ${expected}, received ${actual}`);
        return { expected, actual: expected, pass: true };
    }
    throw new Error(`Expected ${expected}, call succeeded`);
}
async function waitFinalizable(registry, proposalId, deadline, pollMs) {
    let lastLog = 0;
    while (Date.now() < deadline) {
        try { await registry.finalize.staticCall(proposalId); return; } catch (error) {
            if (!String(errorName(registry, error)).includes("ChallengeWindowOpen")) throw error;
        }
        if (Date.now() - lastLog > 30_000) {
            const proposal = await registry.getProposal(proposalId);
            console.log(`  Waiting Trust V1 challenge window; contract deadline=${proposal.challengeDeadlineBlock}`);
            lastLog = Date.now();
        }
        await delay(pollMs);
    }
    throw new Error("Trust V1 challenge-window timeout");
}
async function waitBlock(provider, target, deadline, pollMs, label) {
    let current = await provider.getBlockNumber();
    while (current <= target && Date.now() < deadline) {
        console.log(`  Waiting ${label}: ${current}/${target + 1}`);
        await delay(pollMs); current = await provider.getBlockNumber();
    }
    if (current <= target) throw new Error(`${label} timeout`);
}
async function waitAvailabilityExpirable(registry, proposalId, challengeId, deadline, pollMs) {
    let lastLog = 0;
    while (Date.now() < deadline) {
        try { await registry.expireAvailability.staticCall(proposalId, challengeId); return; } catch (error) {
            if (!String(errorName(registry, error)).includes("ResponseWindowOpen")) throw error;
        }
        if (Date.now() - lastLog > 30_000) {
            console.log("  Waiting missed-DA response window using the contract's EVM block clock...");
            lastLog = Date.now();
        }
        await delay(pollMs);
    }
    throw new Error("missed-DA response-window timeout");
}
async function waitFor(label, probe, deadline, pollMs) {
    while (Date.now() < deadline) {
        const value = await probe(); if (value) return value;
        console.log(`  Waiting ${label}...`); await delay(pollMs);
    }
    throw new Error(`${label} timeout`);
}
function buildCandidates(adapterId, routeEpoch) {
    return [
        { relayId: ethers.id("INTRINSIC4:PUBLIC:RELAY:A"), adapterId, securityBps: 9200,
            latencyMs: 170, costGwei: 32, loadBps: 2600, reliabilityBps: 9820, metricEpoch: routeEpoch - 1, eligible: true },
        { relayId: ethers.id("INTRINSIC4:PUBLIC:RELAY:B"), adapterId, securityBps: 8600,
            latencyMs: 95, costGwei: 44, loadBps: 1900, reliabilityBps: 9680, metricEpoch: routeEpoch - 1, eligible: true },
        { relayId: ethers.id("INTRINSIC4:PUBLIC:RELAY:C"), adapterId, securityBps: 9750,
            latencyMs: 430, costGwei: 18, loadBps: 4300, reliabilityBps: 9930, metricEpoch: routeEpoch - 1, eligible: true },
    ].sort((left, right) => BigInt(left.relayId) < BigInt(right.relayId) ? -1 : 1);
}
function buildObservation(candidates) {
    const mean = key => candidates.reduce((sum, item) => sum + Number(item[key]), 0) / candidates.length;
    const observation = [
        mean("securityBps") / 10_000, mean("latencyMs") / 2_000, 0.16,
        mean("loadBps") / 10_000, 0, mean("costGwei") / 200,
        mean("reliabilityBps") / 10_000, 0.75, 1, 0.08,
        0.2, 0.28, 0.28, 0.12, 0.12,
        0.15, 0.2, 0.05, 0.9, 0.4, 0.1, 0.7, 0.3, 0.2, 0.6, 0.5,
    ];
    if (observation.length !== 26 || observation.some(value => !Number.isFinite(value))) throw new Error("Invalid integration observation");
    return observation;
}
function makeInput(trace, decision, availability, routeEpoch, contextNonce, chainId, registryAddress, overrides = {}) {
    const input = {
        canonicalModelCommitment: trace.modelTree.canonicalModelCommitment,
        modelBindingHash: trace.modelTree.modelBindingHash,
        canonicalInferenceHash: ethers.ZeroHash, contextualInferenceHash: ethers.ZeroHash,
        contextNonce, observationHash: trace.observationHash,
        layerOutputHashes: [...trace.layerOutputHashes], rawActionHash: trace.rawActionHash,
        centeredActionHash: trace.centeredActionHash,
        currentWeightHash: vectorHash(decision.currentWeights), projectedWeightHash: vectorHash(decision.projectedWeights),
        acceptedWeightHash: vectorHash(decision.acceptedWeights), holdExpectedScore: decision.holdExpectedScore,
        proposedExpectedScore: decision.proposedExpectedScore, maximumDegradation: decision.maximumDegradation,
        accepted: decision.accepted, candidateSnapshotRoot: decision.candidateSnapshotRoot, routeEpoch,
        dataArtifactHash: availability.artifactHash, dataChunkRoot: availability.root,
        dataChunkCount: availability.chunkCount, dataByteLength: availability.byteLength,
        ...overrides,
    };
    input.canonicalInferenceHash = canonicalInferenceHash(input);
    input.contextualInferenceHash = contextualInferenceHash(input.canonicalInferenceHash, chainId, registryAddress, input.contextNonce);
    return input;
}
function writeChecksums(directory, runId) {
    const files = fs.readdirSync(directory).filter(name => name !== "SHA256SUMS.json")
        .map(name => path.join(directory, name)).filter(file => fs.statSync(file).isFile()).sort();
    writeJson(path.join(directory, "SHA256SUMS.json"), { schemaVersion: 1, runId,
        createdAtUtc: new Date().toISOString(), files: files.map(file => ({ path: path.basename(file),
            bytes: fs.statSync(file).size, sha256: sha256File(file) })) });
}

async function main() {
    const options = parseArgs(process.argv.slice(2)); const config = readJson(options.config);
    options.deployment ||= path.resolve(ROOT, config.deploymentOutput);
    if (!fs.existsSync(options.deployment)) throw new Error(`Missing current deployment ${options.deployment}`);
    const deployment = readJson(options.deployment);
    if (deployment.profile !== config.profile || deployment.actor.parameterCount !== 21_000
        || deployment.actor.actionCoordinates !== 4) throw new Error("Deployment is not the intrinsic-four Trust V1 public stack");
    const runId = safeRunId(options.runId || "intrinsic-four-public-hyperlane-canonical-01");
    const outputDir = path.join(ROOT, "evidence", "intrinsic-four-public", runId);
    const checkpointFile = path.join(outputDir, "checkpoint.json");
    if (options.resume && !fs.existsSync(checkpointFile)) throw new Error("--resume requires checkpoint.json");
    if (!options.resume && options.send && fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    const required = [config.source.rpcEnv, config.destination.rpcEnv, "MY_PRIVATE_KEY"];
    const missing = required.filter(name => !process.env[name]);
    if (missing.length) throw new Error(`Missing .env values: ${missing.join(", ")}`);
    const sourceProvider = rpcProvider(process.env[config.source.rpcEnv], config.source.chainId);
    const destinationProvider = rpcProvider(process.env[config.destination.rpcEnv], config.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const outsider = ethers.Wallet.createRandom().connect(sourceProvider);
    const { registry: registryAddress, router: routerAddress, adapter: adapterAddress } = deployment.source;
    const destinationAddress = deployment.destination.receiver;
    await Promise.all([requireCode(sourceProvider, registryAddress, "Trust V1 registry"), requireCode(sourceProvider, routerAddress, "Trust V1 router"),
        requireCode(sourceProvider, adapterAddress, "Hyperlane adapter"), requireCode(destinationProvider, destinationAddress, "destination")]);
    const ARTIFACTS = loadArtifacts();
    const registry = new ethers.Contract(registryAddress, ARTIFACTS.registry.abi, sourceSigner);
    const router = new ethers.Contract(routerAddress, ARTIFACTS.router.abi, sourceSigner);
    const adapter = new ethers.Contract(adapterAddress, ARTIFACTS.adapter.abi, sourceSigner);
    const destination = new ethers.Contract(destinationAddress, ARTIFACTS.destination.abi, destinationProvider);
    const sourceMailbox = new ethers.Contract(config.source.mailbox, MAILBOX_ABI, sourceProvider);
    const destinationMailbox = new ethers.Contract(config.destination.mailbox, MAILBOX_ABI, destinationProvider);
    const bindings = {
        registryVerifier: await registry.verifier(), routerRegistry: await router.registry(),
        authorizedModelRoot: await registry.authorizedModelRoots(deployment.actor.canonicalModelCommitment),
        authorizedModelBinding: await registry.authorizedModelBindings(deployment.actor.canonicalModelCommitment),
        authorizedAdapter: await router.authorizedAdapters(deployment.source.adapterId),
        adapterRouter: await adapter.router(), destinationSourceAdapter: await destination.sourceAdapter(),
    };
    const bindingChecks = {
        registryVerifier: bindings.registryVerifier.toLowerCase() === deployment.source.verifier.toLowerCase(),
        routerRegistry: bindings.routerRegistry.toLowerCase() === registryAddress.toLowerCase(),
        modelRoot: bindings.authorizedModelRoot === deployment.actor.modelNeuronRoot,
        modelBinding: bindings.authorizedModelBinding === deployment.actor.modelBindingHash,
        adapter: bindings.authorizedAdapter.toLowerCase() === adapterAddress.toLowerCase(),
        adapterRouter: bindings.adapterRouter.toLowerCase() === routerAddress.toLowerCase(),
        destinationSourceAdapter: bindings.destinationSourceAdapter.toLowerCase() === ethers.zeroPadValue(adapterAddress, 32).toLowerCase(),
    };
    if (Object.values(bindingChecks).some(value => !value)) throw new Error("On-chain intrinsic-four binding mismatch");
    const checkpoint = options.resume ? readJson(checkpointFile) : { schemaVersion: 1, runId,
        createdAtUtc: new Date().toISOString(), stage: "PREFLIGHT", routeEpoch: Math.floor(Date.now() / 1000),
        transactions: [], negativeChecks: [] };
    const model = readJson(path.resolve(ROOT, config.actor.frozenActor));
    const candidates = buildCandidates(deployment.source.adapterId, checkpoint.routeEpoch);
    const observation = buildObservation(candidates); const trace = buildInferenceTrace(model, observation);
    if (trace.modelTree.modelBindingHash !== deployment.actor.modelBindingHash) throw new Error("Frozen actor binding drift");
    const metadata = { substrateAdapterId: deployment.source.adapterId, version: 1,
        sourceChainId: config.source.chainId, destinationChainId: config.destination.chainId,
        validFrom: checkpoint.routeEpoch - 10, validUntil: checkpoint.routeEpoch + 14_400, maximumStaleness: 30 };
    const snapshot = candidateSnapshotRoot(candidates, metadata);
    const snapshotId = ethers.sha256(ethers.AbiCoder.defaultAbiCoder().encode(["string", "bytes32"], [runId, snapshot.root]));
    const currentWeights = [20n, 28n, 28n, 12n, 12n].map(value => value * SCALE);
    const preliminary = buildPolicyDecision(currentWeights, trace.rawAction,
        { holdExpectedScore: 0n, proposedExpectedScore: 0n, maximumDegradation: 1n }, snapshot.root);
    console.log(`CHARON intrinsic-four Trust V1 public evidence preflight for ${runId}`);
    console.log(`  Actor:       seed=${config.actor.algorithmSeed}; 21,000 parameters; model=${deployment.actor.canonicalModelCommitment}`);
    console.log(`  Binding:     ${deployment.actor.modelBindingHash}`);
    console.log(`  Source:      ${config.source.network}; registry=${registryAddress}; router=${routerAddress}`);
    console.log(`  Provider:    Hyperlane adapter=${adapterAddress}`);
    console.log(`  Destination: ${config.destination.network}; receiver=${destinationAddress}`);
    console.log(`  Resume:      ${options.resume}; stage=${checkpoint.stage}`);
    console.log("  Negative:    fraudulent action challenge + DA reveal + missed-reveal slash + route/receipt rejection checks");
    if (!options.send) { console.log("Preflight passed. No transaction was sent (add --send and a fresh --run-id)."); return; }
    fs.mkdirSync(outputDir, { recursive: true });
    const save = () => writeJson(checkpointFile, checkpoint);
    const deadline = Date.now() + options.timeoutSeconds * 1000;
    const record = async (component, receipt) => {
        checkpoint.transactions.push({ component, ...(await blockRecord(sourceProvider, receipt)) }); save();
    };
    if (checkpoint.stage === "PREFLIGHT") {
        const tx = await router.authorizeSnapshot(snapshotId, { root: snapshot.root, ...metadata, authorized: true });
        await record("snapshot_authorization", await tx.wait(1)); checkpoint.stage = "SNAPSHOT_AUTHORIZED"; save();
    }
    const [holdExpectedScore] = await router.bestScore(snapshotId, candidates, currentWeights, checkpoint.routeEpoch);
    const [proposedExpectedScore] = await router.bestScore(snapshotId, candidates, preliminary.projectedWeights, checkpoint.routeEpoch);
    const decision = buildPolicyDecision(currentWeights, trace.rawAction,
        { holdExpectedScore, proposedExpectedScore, maximumDegradation: 5_000_000n }, snapshot.root);
    const availability = buildAvailabilityArtifact(model, trace, decision);
    const network = await sourceProvider.getNetwork();
    const input = label => makeInput(trace, decision, availability, checkpoint.routeEpoch,
        ethers.id(`${runId}:${label}`), network.chainId, registryAddress);
    if (checkpoint.stage === "SNAPSHOT_AUTHORIZED") {
        const proposalBond = await registry.proposerBond();
        const valid = input("wrong-model"); valid.canonicalModelCommitment = ethers.id("UNAUTHORIZED_INTRINSIC_FOUR_MODEL");
        valid.canonicalInferenceHash = canonicalInferenceHash(valid);
        valid.contextualInferenceHash = contextualInferenceHash(valid.canonicalInferenceHash,
            network.chainId, registryAddress, valid.contextNonce);
        checkpoint.negativeChecks.push(await expectRevert(registry,
            () => registry.propose.staticCall(valid, { value: proposalBond }), "UnknownModel"));
        const badRaw = [...trace.rawAction]; badRaw[0] += 1n;
        const badCentered = liftIntrinsic(badRaw);
        const badInput = makeInput(trace, decision, availability, checkpoint.routeEpoch,
            ethers.id(`${runId}:bad-action`), network.chainId, registryAddress,
            { rawActionHash: vectorHash(badRaw), centeredActionHash: vectorHash(badCentered) });
        const bond = await registry.proposerBond();
        const badProposalId = await registry.propose.staticCall(badInput, { value: bond });
        await record("fraudulent_action_proposal", await (await registry.propose(badInput, { value: bond })).wait(1));
        const challengeBond = await registry.challengerBond();
        await record("fraudulent_action_challenge", await (await registry.challengeAction(badProposalId,
            { linearOutput: trace.layerOutputs[2], intrinsicAction: badRaw, mappedAction: badCentered },
            { value: challengeBond })).wait(1));
        if (Number((await registry.getProposal(badProposalId)).status) !== 2) throw new Error("Fraudulent action was not rejected");
        checkpoint.badActionProposalId = badProposalId; checkpoint.stage = "BAD_ACTION_REJECTED"; save();
    }
    if (checkpoint.stage === "BAD_ACTION_REJECTED") {
        const missedInput = input("missed-da"); const bond = await registry.proposerBond();
        const proposalId = await registry.propose.staticCall(missedInput, { value: bond });
        await record("missed_da_proposal", await (await registry.propose(missedInput, { value: bond })).wait(1));
        const challengeBond = await registry.challengerBond();
        const challengeId = await registry.requestAvailability.staticCall(proposalId, 0, { value: challengeBond });
        const requestReceipt = await (await registry.requestAvailability(proposalId, 0,
            { value: challengeBond })).wait(1);
        await record("missed_da_request", requestReceipt);
        checkpoint.missedDaProposalId = proposalId; checkpoint.missedDaChallengeId = challengeId; checkpoint.stage = "MISSED_DA_PENDING"; save();
        checkpoint.missedDaResponseDeadlineBlock = requestReceipt.blockNumber + Number(await registry.availabilityResponseBlocks()); save();
    }
    if (checkpoint.stage === "MISSED_DA_PENDING") {
        const challengeId = checkpoint.missedDaChallengeId;
        await waitAvailabilityExpirable(registry, checkpoint.missedDaProposalId,
            challengeId, deadline, options.pollMs);
        await record("missed_da_slash", await (await registry.expireAvailability(checkpoint.missedDaProposalId, challengeId)).wait(1));
        if (Number((await registry.getProposal(checkpoint.missedDaProposalId)).status) !== 2) throw new Error("Missed reveal was not slashed");
        checkpoint.stage = "MISSED_DA_SLASHED"; save();
    }
    if (checkpoint.stage === "MISSED_DA_SLASHED") {
        const validInput = input("valid"); const bond = await registry.proposerBond();
        const proposalId = await registry.propose.staticCall(validInput, { value: bond });
        await record("valid_proposal", await (await registry.propose(validInput, { value: bond })).wait(1));
        checkpoint.validInput = validInput; checkpoint.proposalId = proposalId; checkpoint.stage = "VALID_PROPOSED"; save();
    }
    if (checkpoint.stage === "VALID_PROPOSED") {
        const replayBond = await registry.proposerBond();
        checkpoint.negativeChecks.push(await expectRevert(registry,
            () => registry.propose.staticCall(checkpoint.validInput, { value: replayBond }), "StatementAlreadyUsed"));
        const proof = availability.challenge(Math.floor(availability.chunkCount / 2));
        const challengeBond = await registry.challengerBond();
        const challengeId = await registry.requestAvailability.staticCall(checkpoint.proposalId,
            proof.chunkIndex, { value: challengeBond });
        await record("valid_da_request", await (await registry.requestAvailability(checkpoint.proposalId,
            proof.chunkIndex, { value: challengeBond })).wait(1));
        await record("valid_da_reveal", await (await registry.respondAvailability(checkpoint.proposalId,
            challengeId, proof.chunk, proof.proof)).wait(1));
        checkpoint.stage = "VALID_DA_REVEALED"; save();
    }
    if (checkpoint.stage === "VALID_DA_REVEALED") {
        await waitFinalizable(registry, checkpoint.proposalId, deadline, options.pollMs);
        await record("valid_finalization", await (await registry.finalize(checkpoint.proposalId)).wait(1));
        checkpoint.stage = "VALID_FINALIZED"; save();
    }
    const acceptedWeights = decision.accepted ? decision.projectedWeights : currentWeights;
    const [, bestIndexRaw] = await router.bestScore(snapshotId, candidates, acceptedWeights, checkpoint.routeEpoch);
    const selected = candidates[Number(bestIndexRaw)];
    if (checkpoint.stage === "VALID_FINALIZED") {
        const mutated = candidates.map(item => ({ ...item })); mutated[0].latencyMs += 1;
        checkpoint.negativeChecks.push(await expectRevert(router,
            () => router.bestScore.staticCall(snapshotId, mutated, currentWeights, checkpoint.routeEpoch), "InvalidCandidateMaterial"));
        checkpoint.negativeChecks.push(await expectRevert(router,
            () => router.selectRoute.staticCall(checkpoint.proposalId, snapshotId, candidates,
                currentWeights, decision.projectedWeights, ethers.id("WRONG_RELAY"), selected.adapterId), "WrongRelayOrAdapter"));
        const routeDecisionHash = await router.selectRoute.staticCall(checkpoint.proposalId, snapshotId, candidates,
            currentWeights, decision.projectedWeights, selected.relayId, selected.adapterId);
        await record("route_selection", await (await router.selectRoute(checkpoint.proposalId, snapshotId, candidates,
            currentWeights, decision.projectedWeights, selected.relayId, selected.adapterId)).wait(1));
        checkpoint.routeDecisionHash = routeDecisionHash; checkpoint.stage = "ROUTE_SELECTED"; save();
    }
    const payloadHash = ethers.id(`${runId}:DESTINATION_PAYLOAD`);
    if (checkpoint.stage === "ROUTE_SELECTED") {
        checkpoint.negativeChecks.push(await expectRevert(router,
            () => router.connect(outsider).dispatch.staticCall(checkpoint.routeDecisionHash, payloadHash), "UnauthorizedLifecycleCaller"));
        if (config.failureCampaign?.publicUnderfundedDispatchRetry === true) {
            checkpoint.providerFailureCampaign ||= {};
            let adapterBalance = await sourceProvider.getBalance(adapterAddress);
            if (!checkpoint.providerFailureCampaign.fundsWithdrawn) {
                if (adapterBalance > 0n) {
                    const receipt = await (await adapter.withdraw(sourceSigner.address, adapterBalance)).wait(1);
                    await record("provider_fee_withdrawal_for_failure_injection", receipt);
                }
                checkpoint.providerFailureCampaign.fundsWithdrawn = true;
                checkpoint.providerFailureCampaign.balanceAfterWithdrawalWei
                    = (await sourceProvider.getBalance(adapterAddress)).toString();
                save();
            }
            if (!checkpoint.providerFailureCampaign.rejectionObserved) {
                checkpoint.negativeChecks.push(await expectRevert(adapter,
                    () => router.dispatch.staticCall(checkpoint.routeDecisionHash, payloadHash),
                    "InsufficientProviderFee"));
                checkpoint.providerFailureCampaign.rejectionObserved = true;
                save();
            }
            if (!checkpoint.providerFailureCampaign.refundedForRetry) {
                const quote = await adapter.quote(checkpoint.routeDecisionHash, payloadHash);
                const configured = ethers.parseEther(config.failureCampaign.retryFundingEther || "0.0005");
                const retryFunding = configured > quote ? configured : quote * 2n;
                const receipt = await (await sourceSigner.sendTransaction({
                    to: adapterAddress, value: retryFunding
                })).wait(1);
                await record("provider_fee_refund_for_retry", receipt);
                checkpoint.providerFailureCampaign.refundedForRetry = true;
                checkpoint.providerFailureCampaign.quotedFeeWei = quote.toString();
                checkpoint.providerFailureCampaign.retryFundingWei = retryFunding.toString();
                save();
            }
        }
        const messageId = await router.dispatch.staticCall(checkpoint.routeDecisionHash, payloadHash);
        await record("provider_dispatch", await (await router.dispatch(checkpoint.routeDecisionHash, payloadHash)).wait(1));
        checkpoint.messageId = messageId; checkpoint.payloadHash = payloadHash; checkpoint.stage = "DISPATCHED"; save();
    }
    const providerMessageId = (await adapter.getMessage(checkpoint.messageId)).providerMessageId;
    checkpoint.providerMessageId = providerMessageId; save();
    try {
        const route = await router.getRoute(checkpoint.routeDecisionHash);
        if (Number(route.status) === 2) await record("source_provider_confirmation",
            await (await adapter.confirmProviderDispatch(checkpoint.messageId)).wait(1));
    } catch (error) {
        if (!String(errorName(adapter, error)).includes("InvalidStatus")) throw error;
    }
    await waitFor("Hyperlane forward delivery", () => destinationMailbox.delivered(providerMessageId), deadline, options.pollMs);
    await waitFor("destination application", async () =>
        (await destination.appliedPayloads(checkpoint.messageId)) === payloadHash, deadline, options.pollMs);
    const acknowledgementProviderMessageId = await waitFor("Hyperlane acknowledgement dispatch", async () => {
        const value = await destination.acknowledgementProviderMessages(checkpoint.messageId);
        return value === ethers.ZeroHash ? null : value;
    }, deadline, options.pollMs);
    checkpoint.acknowledgementProviderMessageId = acknowledgementProviderMessageId; save();
    await waitFor("Hyperlane acknowledgement delivery", () => sourceMailbox.delivered(acknowledgementProviderMessageId), deadline, options.pollMs);
    const finalRoute = await waitFor("source lifecycle finalization", async () => {
        const route = await router.getRoute(checkpoint.routeDecisionHash); return Number(route.status) === 5 ? route : null;
    }, deadline, options.pollMs);
    const finalProposal = await registry.getProposal(checkpoint.proposalId);
    const evidence = {
        schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(), profile: config.profile,
        deployment: { path: path.relative(ROOT, options.deployment).replace(/\\/g, "/"), sha256: sha256File(options.deployment) },
        actor: deployment.actor, proofMigration: deployment.proofMigration,
        bindingChecks, bindings, observation: { values: observation,
            provenance: "Deterministic public-integration fixture derived from the committed candidate snapshot; not a performance-evaluation sample." },
        proposal: { proposalId: checkpoint.proposalId, status: Number(finalProposal.status),
            contextualInferenceHash: finalProposal.contextualInferenceHash,
            dataArtifactHash: finalProposal.dataArtifactHash, dataChunkRoot: finalProposal.dataChunkRoot },
        route: { routeDecisionHash: checkpoint.routeDecisionHash, relayId: finalRoute.relayId,
            adapterId: finalRoute.adapterId, acceptedWeightHash: finalRoute.acceptedWeightHash,
            messageId: finalRoute.messageId, payloadHash: finalRoute.payloadHash,
            sourceReceiptHash: finalRoute.sourceReceiptHash,
            destinationReceiptHash: finalRoute.destinationReceiptHash,
            finalityReceiptHash: finalRoute.finalityReceiptHash, status: Number(finalRoute.status) },
        provider: { name: "Hyperlane Mailbox", providerMessageId, acknowledgementProviderMessageId,
            forwardDelivered: true, acknowledgementDelivered: true,
            destinationMatched: (await destination.appliedPayloads(checkpoint.messageId)) === payloadHash },
        failureCampaign: {
            publicUnderfundedDispatchRejected: checkpoint.providerFailureCampaign?.rejectionObserved === true,
            retryAfterProviderFeeRecoverySucceeded: checkpoint.providerFailureCampaign?.refundedForRetry === true
                && Number(finalRoute.status) === 5,
            controlledProviderUnavailableRetryCoveredLocally: true,
            publicReorgExperimentPerformed: false,
            controlledLocalReorgRollbackAndReplayCovered: true,
            finalityEvidence: "public Hyperlane forward and acknowledgement delivery receipts",
            liquiditySemantics: "not_applicable_message_transport_no_liquidity_pool"
        },
        negativeLifecycle: { checks: checkpoint.negativeChecks, badActionProposalId: checkpoint.badActionProposalId,
            badActionRejected: Number((await registry.getProposal(checkpoint.badActionProposalId)).status) === 2,
            missedDaProposalId: checkpoint.missedDaProposalId,
            missedDaSlashed: Number((await registry.getProposal(checkpoint.missedDaProposalId)).status) === 2 },
        transactions: checkpoint.transactions, governance: config.governance, claimScope: config.claimScope,
        decision: "INTRINSIC_FOUR_V1_PUBLIC_TRUST_AND_HYPERLANE_VERTICAL_SLICE_PASS",
    };
    if (config.failureCampaign?.publicUnderfundedDispatchRetry === true
        && (!evidence.failureCampaign.publicUnderfundedDispatchRejected
            || !evidence.failureCampaign.retryAfterProviderFeeRecoverySucceeded)) {
        throw new Error("Predeclared public provider-fee failure/retry campaign did not complete");
    }
    writeJson(path.join(outputDir, "evidence.json"), evidence); checkpoint.stage = "COMPLETE"; save();
    writeChecksums(outputDir, runId);
    console.log(`Intrinsic-four public evidence written to ${outputDir}`);
    console.log(`  Proposal: ${checkpoint.proposalId}; route status=${evidence.route.status}`);
    console.log(`  Hyperlane: ${providerMessageId} -> ack ${acknowledgementProviderMessageId}`);
    console.log(`  Negative lifecycle: action=${evidence.negativeLifecycle.badActionRejected}; missed-DA=${evidence.negativeLifecycle.missedDaSlashed}`);
    console.log(`  Decision: ${evidence.decision}`);
}

if (require.main === module) {
    main().catch(error => {
        console.error(`Intrinsic-four public collector failed: ${error.shortMessage || error.message || String(error)}`);
        if (error.stack) console.error(error.stack);
        process.exitCode = 1;
    });
}

module.exports = {
    readJson, writeJson, sha256File, safeRunId, rpcProvider, delay, requireCode, blockRecord,
    errorName, expectRevert, waitFinalizable, waitFor, buildCandidates, buildObservation, makeInput,
    writeChecksums,
};
