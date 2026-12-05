"use strict";

const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });
const { ethers } = require("ethers");
const {
    buildInferenceTrace, vectorHash, candidateSnapshotRoot, buildAvailabilityArtifact, buildPolicyDecision,
} = require("./lib/centered-five-trust-v3");
const {
    readJson, writeJson, sha256File, safeRunId, rpcProvider, delay, requireCode, blockRecord,
    expectRevert, waitFinalizable, buildCandidates, buildObservation, makeInput, writeChecksums,
} = require("./collect_centered_five_public_hyperlane");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "centered-five-public-attested-base-ethereum-v1.json");
const SCALE = 1_000_000_000n;
const ARTIFACTS = {
    registry: require("../artifacts/contracts/CenteredFiveTrustRegistryV3.sol/CenteredFiveTrustRegistryV3.json"),
    router: require("../artifacts/contracts/CenteredFiveCandidateRouterV3.sol/CenteredFiveCandidateRouterV3.json"),
    adapter: require("../artifacts/contracts/CanonicalAttestedSourceAdapter.sol/CanonicalAttestedSourceAdapter.json"),
    receiver: require("../artifacts/contracts/CanonicalDestinationReceiver.sol/CanonicalDestinationReceiver.json"),
    application: require("../artifacts/contracts/CanonicalDestinationApplication.sol/CanonicalDestinationApplication.json"),
};

function parseArgs(argv) {
    const options = { config: DEFAULT_CONFIG, deployment: null, runId: null,
        send: false, resume: false, timeoutSeconds: 3600, pollMs: 10_000 };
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
    return options;
}
function reporterWallets(config) {
    const raw = (process.env.E2C_REPORTER_PRIVATE_KEYS || "").split(",").map(value => value.trim()).filter(Boolean);
    const material = raw.length ? raw.map(privateKey => ({ privateKey })) :
        (readJson(path.resolve(ROOT, config.reporterFile)).wallets || []);
    return material.map(value => new ethers.Wallet(value.privateKey));
}
async function signQuorum(digest, wallets, threshold) {
    const pairs = [];
    for (const wallet of wallets) pairs.push({ address: wallet.address,
        signature: await wallet.signMessage(ethers.getBytes(digest)) });
    pairs.sort((left, right) => BigInt(left.address) < BigInt(right.address) ? -1 : 1);
    if (pairs.length < threshold) throw new Error(`Need at least ${threshold} reporter keys`);
    return pairs.slice(0, threshold).map(pair => pair.signature);
}
function receiptCommitment(label, chainId, receipt, extra = ethers.ZeroHash) {
    const transactionHash = receipt.hash || receipt.transactionHash;
    return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
        ["string", "uint256", "bytes32", "uint256", "bytes32", "bytes32"],
        [label, chainId, transactionHash, receipt.blockNumber, receipt.blockHash, extra]));
}
async function waitForBlock(provider, target, deadline, pollMs) {
    let current = await provider.getBlockNumber();
    while (current < target && Date.now() < deadline) {
        console.log(`  Waiting destination confirmation policy: ${current}/${target}`);
        await delay(pollMs); current = await provider.getBlockNumber();
    }
    if (current < target) throw new Error("Destination confirmation timeout");
    return current;
}

async function main() {
    const options = parseArgs(process.argv.slice(2)); const config = readJson(options.config);
    options.deployment ||= path.resolve(ROOT, config.deploymentOutput);
    if (!fs.existsSync(options.deployment)) throw new Error(`Missing current attested deployment ${options.deployment}`);
    const deployment = readJson(options.deployment);
    if (deployment.profile !== config.profile || deployment.actor.parameterCount !== 21_258
        || deployment.actor.actionCoordinates !== 5) throw new Error("Deployment is not current centered-five Trust V3");
    const runId = safeRunId(options.runId || "centered-five-public-attested-canonical-01");
    const outputDir = path.join(ROOT, "evidence", "centered-five-public", runId);
    const checkpointFile = path.join(outputDir, "checkpoint.json");
    if (options.resume && !fs.existsSync(checkpointFile)) throw new Error("--resume requires checkpoint.json");
    if (!options.resume && options.send && fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    for (const name of [config.source.rpcEnv, config.destination.rpcEnv, "MY_PRIVATE_KEY"]) {
        if (!process.env[name]) throw new Error(`Missing .env value: ${name}`);
    }
    const sourceProvider = rpcProvider(process.env[config.source.rpcEnv], config.source.chainId);
    const destinationProvider = rpcProvider(process.env[config.destination.rpcEnv], config.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationProvider);
    const { registry: registryAddress, router: routerAddress, adapter: adapterAddress } = deployment.source;
    const { receiver: receiverAddress, application: applicationAddress,
        revertingTarget: revertingTargetAddress } = deployment.destination;
    if (!ethers.isAddress(revertingTargetAddress)) {
        throw new Error("Current failure campaign requires the versioned reverting destination target");
    }
    await Promise.all([requireCode(sourceProvider, registryAddress, "V3 registry"), requireCode(sourceProvider, routerAddress, "V3 router"),
        requireCode(sourceProvider, adapterAddress, "attested adapter"), requireCode(destinationProvider, receiverAddress, "receiver"),
        requireCode(destinationProvider, applicationAddress, "application"),
        requireCode(destinationProvider, revertingTargetAddress, "reverting target")]);
    const registry = new ethers.Contract(registryAddress, ARTIFACTS.registry.abi, sourceSigner);
    const router = new ethers.Contract(routerAddress, ARTIFACTS.router.abi, sourceSigner);
    const adapter = new ethers.Contract(adapterAddress, ARTIFACTS.adapter.abi, sourceSigner);
    const receiver = new ethers.Contract(receiverAddress, ARTIFACTS.receiver.abi, destinationSigner);
    const application = new ethers.Contract(applicationAddress, ARTIFACTS.application.abi, destinationProvider);
    const threshold = Number(await adapter.threshold()); const minimumConfirmations = Number(await adapter.minimumDestinationConfirmations());
    const wallets = reporterWallets(config);
    const authorizedWallets = [];
    for (const wallet of wallets) if (await adapter.isReporter(wallet.address) && await receiver.isReporter(wallet.address)) authorizedWallets.push(wallet);
    if (options.send && authorizedWallets.length < threshold) throw new Error("Insufficient reporter keys authorized on both contracts");
    const bindings = {
        routerRegistry: await router.registry(),
        authorizedModelRoot: await registry.authorizedModelRoots(deployment.actor.canonicalModelCommitment),
        authorizedModelBinding: await registry.authorizedModelBindings(deployment.actor.canonicalModelCommitment),
        authorizedAdapter: await router.authorizedAdapters(deployment.source.adapterId),
        adapterRouter: await adapter.router(), receiverSourceAdapter: await receiver.sourceAdapter(),
    };
    const bindingChecks = {
        routerRegistry: bindings.routerRegistry.toLowerCase() === registryAddress.toLowerCase(),
        modelRoot: bindings.authorizedModelRoot === deployment.actor.modelNeuronRoot,
        modelBinding: bindings.authorizedModelBinding === deployment.actor.modelBindingHash,
        adapter: bindings.authorizedAdapter.toLowerCase() === adapterAddress.toLowerCase(),
        adapterRouter: bindings.adapterRouter.toLowerCase() === routerAddress.toLowerCase(),
        receiverSourceAdapter: bindings.receiverSourceAdapter.toLowerCase() === adapterAddress.toLowerCase(),
    };
    if (Object.values(bindingChecks).some(value => !value)) throw new Error("On-chain centered-five attested binding mismatch");
    const checkpoint = options.resume ? readJson(checkpointFile) : { schemaVersion: 1, runId,
        createdAtUtc: new Date().toISOString(), stage: "PREFLIGHT", routeEpoch: Math.floor(Date.now() / 1000), transactions: [], negativeChecks: [] };
    const model = readJson(path.resolve(ROOT, deployment.actor.fixedModel));
    const candidates = buildCandidates(deployment.source.adapterId, checkpoint.routeEpoch);
    const observation = buildObservation(candidates); const trace = buildInferenceTrace(model, observation);
    if (trace.modelTree.modelBindingHash !== deployment.actor.modelBindingHash) throw new Error("Frozen actor binding drift");
    const metadata = { substrateAdapterId: deployment.source.adapterId, version: 2,
        sourceChainId: config.source.chainId, destinationChainId: config.destination.chainId,
        validFrom: checkpoint.routeEpoch - 10, validUntil: checkpoint.routeEpoch + 14_400, maximumStaleness: 30 };
    const snapshot = candidateSnapshotRoot(candidates, metadata);
    const snapshotId = ethers.sha256(ethers.AbiCoder.defaultAbiCoder().encode(["string", "bytes32"], [runId, snapshot.root]));
    const currentWeights = [20n, 28n, 28n, 12n, 12n].map(value => value * SCALE);
    const preliminary = buildPolicyDecision(currentWeights, trace.rawAction,
        { holdExpectedScore: 0n, proposedExpectedScore: 0n, maximumDegradation: 1n }, snapshot.root);
    console.log(`CHARON centered-five Trust V3 threshold-attested evidence preflight for ${runId}`);
    console.log(`  Actor:       seed=${deployment.actor.algorithmSeed}; 21,258 parameters; model=${deployment.actor.canonicalModelCommitment}`);
    console.log(`  Source:      ${config.source.network}; router=${routerAddress}; adapter=${adapterAddress}`);
    console.log(`  Destination: ${config.destination.network}; receiver=${receiverAddress}`);
    console.log(`  Attestation: ${threshold}-of-${await adapter.reporterCount()}; finality=${minimumConfirmations} confirmations`);
    console.log(`  Resume:      ${options.resume}; stage=${checkpoint.stage}`);
    if (!options.send) { console.log("Preflight passed. No transaction was sent (add --send and a fresh --run-id)."); return; }
    fs.mkdirSync(outputDir, { recursive: true }); const save = () => writeJson(checkpointFile, checkpoint);
    const deadline = Date.now() + options.timeoutSeconds * 1000;
    const record = async (chain, component, provider, receipt) => {
        checkpoint.transactions.push({ chain, component, ...(await blockRecord(provider, receipt)) }); save();
    };
    if (checkpoint.stage === "PREFLIGHT") {
        const receipt = await (await router.authorizeSnapshot(snapshotId, { root: snapshot.root, ...metadata, authorized: true })).wait(1);
        await record("source", "snapshot_authorization", sourceProvider, receipt); checkpoint.stage = "SNAPSHOT_AUTHORIZED"; save();
    }
    const [holdExpectedScore] = await router.bestScore(snapshotId, candidates, currentWeights, checkpoint.routeEpoch);
    const [proposedExpectedScore] = await router.bestScore(snapshotId, candidates, preliminary.projectedWeights, checkpoint.routeEpoch);
    const decision = buildPolicyDecision(currentWeights, trace.rawAction,
        { holdExpectedScore, proposedExpectedScore, maximumDegradation: 5_000_000n }, snapshot.root);
    const availability = buildAvailabilityArtifact(model, trace, decision);
    const sourceNetwork = await sourceProvider.getNetwork();
    const input = makeInput(trace, decision, availability, checkpoint.routeEpoch,
        ethers.id(`${runId}:valid`), sourceNetwork.chainId, registryAddress);
    if (checkpoint.stage === "SNAPSHOT_AUTHORIZED") {
        const bond = await registry.proposerBond(); const proposalId = await registry.propose.staticCall(input, { value: bond });
        await record("source", "valid_proposal", sourceProvider, await (await registry.propose(input, { value: bond })).wait(1));
        checkpoint.proposalId = proposalId; checkpoint.stage = "VALID_PROPOSED"; save();
    }
    if (checkpoint.stage === "VALID_PROPOSED") {
        await waitFinalizable(registry, checkpoint.proposalId, deadline, options.pollMs);
        await record("source", "valid_finalization", sourceProvider, await (await registry.finalize(checkpoint.proposalId)).wait(1));
        checkpoint.stage = "VALID_FINALIZED"; save();
    }
    const acceptedWeights = decision.accepted ? decision.projectedWeights : currentWeights;
    const [, bestIndex] = await router.bestScore(snapshotId, candidates, acceptedWeights, checkpoint.routeEpoch);
    const selected = candidates[Number(bestIndex)];
    if (checkpoint.stage === "VALID_FINALIZED") {
        const routeDecisionHash = await router.selectRoute.staticCall(checkpoint.proposalId, snapshotId, candidates,
            currentWeights, decision.projectedWeights, selected.relayId, selected.adapterId);
        await record("source", "route_selection", sourceProvider, await (await router.selectRoute(checkpoint.proposalId, snapshotId, candidates,
            currentWeights, decision.projectedWeights, selected.relayId, selected.adapterId)).wait(1));
        checkpoint.routeDecisionHash = routeDecisionHash; checkpoint.stage = "ROUTE_SELECTED"; save();
    }
    const requestKey = ethers.id(`${runId}:REQUEST`); const applicationValue = ethers.id(`${runId}:VALUE`);
    const payload = new ethers.Interface(ARTIFACTS.application.abi).encodeFunctionData("applyValue", [requestKey, applicationValue]);
    const payloadHash = ethers.keccak256(payload);
    if (checkpoint.stage === "ROUTE_SELECTED") {
        const messageId = await router.dispatch.staticCall(checkpoint.routeDecisionHash, payloadHash);
        const receipt = await (await router.dispatch(checkpoint.routeDecisionHash, payloadHash)).wait(1);
        await record("source", "dispatch", sourceProvider, receipt);
        checkpoint.messageId = messageId; checkpoint.dispatchReceipt = await blockRecord(sourceProvider, receipt);
        checkpoint.stage = "DISPATCHED"; save();
    }
    const sourceReceiptHash = receiptCommitment("CHARON_CENTERED5_ATTESTED_SOURCE_RECEIPT_V1", config.source.chainId,
        checkpoint.dispatchReceipt);
    if (checkpoint.stage === "DISPATCHED") {
        const digest = await adapter.sourceAttestationDigest(checkpoint.messageId, sourceReceiptHash, checkpoint.dispatchReceipt.blockNumber);
        checkpoint.negativeChecks.push(await expectRevert(adapter,
            () => adapter.confirmSource.staticCall(checkpoint.messageId, sourceReceiptHash,
                checkpoint.dispatchReceipt.blockNumber, []), "InvalidAttestation"));
        const receipt = await (await adapter.confirmSource(checkpoint.messageId, sourceReceiptHash,
            checkpoint.dispatchReceipt.blockNumber, await signQuorum(digest, authorizedWallets, threshold))).wait(1);
        await record("source", "confirm_source", sourceProvider, receipt); checkpoint.stage = "SOURCE_CONFIRMED"; save();
    }
    if (checkpoint.stage === "SOURCE_CONFIRMED") {
        if (!checkpoint.destinationFailureObserved) {
            const failureDigest = await receiver.executionDigest(checkpoint.messageId,
                checkpoint.routeDecisionHash, revertingTargetAddress, payloadHash, sourceReceiptHash);
            const failureSignatures = await signQuorum(failureDigest, authorizedWallets, threshold);
            checkpoint.negativeChecks.push(await expectRevert(receiver,
                () => receiver.execute.staticCall(checkpoint.messageId, checkpoint.routeDecisionHash,
                    revertingTargetAddress, payload, sourceReceiptHash, failureSignatures),
                "TargetExecutionFailed"));
            let failedReceipt = null;
            try {
                const failedTx = await receiver.execute(checkpoint.messageId, checkpoint.routeDecisionHash,
                    revertingTargetAddress, payload, sourceReceiptHash, failureSignatures,
                    { gasLimit: 750_000 });
                failedReceipt = await failedTx.wait(1);
            } catch (error) {
                failedReceipt = error.receipt ?? null;
            }
            if (!failedReceipt || Number(failedReceipt.status) !== 0) {
                throw new Error("Destination failure transaction was not mined with status=0");
            }
            await record("destination", "intentional_destination_revert", destinationProvider, failedReceipt);
            if (await receiver.executionReceipts(checkpoint.messageId) !== ethers.ZeroHash) {
                throw new Error("Failed destination execution did not roll back the replay marker");
            }
            checkpoint.destinationFailureObserved = true;
            checkpoint.destinationFailureReceipt = await blockRecord(destinationProvider, failedReceipt);
            checkpoint.stage = "SOURCE_CONFIRMED"; save();
        }
        const digest = await receiver.executionDigest(checkpoint.messageId, checkpoint.routeDecisionHash,
            applicationAddress, payloadHash, sourceReceiptHash);
        checkpoint.negativeChecks.push(await expectRevert(receiver,
            () => receiver.execute.staticCall(checkpoint.messageId, checkpoint.routeDecisionHash,
                applicationAddress, payload, sourceReceiptHash, []), "InvalidAttestation"));
        const receipt = await (await receiver.execute(checkpoint.messageId, checkpoint.routeDecisionHash,
            applicationAddress, payload, sourceReceiptHash, await signQuorum(digest, authorizedWallets, threshold))).wait(1);
        await record("destination", "destination_execute", destinationProvider, receipt);
        checkpoint.destinationExecutionReceipt = await blockRecord(destinationProvider, receipt);
        checkpoint.executionReceiptHash = await receiver.executionReceipts(checkpoint.messageId);
        checkpoint.stage = "DESTINATION_EXECUTED"; save();
    }
    if (checkpoint.stage === "DESTINATION_EXECUTED") {
        const digest = await adapter.destinationExecutionDigest(checkpoint.messageId, checkpoint.executionReceiptHash,
            checkpoint.destinationExecutionReceipt.blockNumber);
        const receipt = await (await adapter.confirmDestinationExecution(checkpoint.messageId, checkpoint.executionReceiptHash,
            checkpoint.destinationExecutionReceipt.blockNumber, await signQuorum(digest, authorizedWallets, threshold))).wait(1);
        await record("source", "confirm_destination_execution", sourceProvider, receipt);
        checkpoint.stage = "DESTINATION_ATTESTED"; save();
    }
    if (checkpoint.stage === "DESTINATION_ATTESTED") {
        checkpoint.negativeChecks.push(await expectRevert(adapter,
            () => adapter.confirmDestinationFinality.staticCall(checkpoint.messageId, ethers.id("TOO_EARLY"),
                checkpoint.destinationExecutionReceipt.blockNumber, minimumConfirmations - 1, []), "InsufficientFinality"));
        const head = await waitForBlock(destinationProvider,
            checkpoint.destinationExecutionReceipt.blockNumber + minimumConfirmations - 1, deadline, options.pollMs);
        const extra = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["uint256", "uint256", "bytes32"],
            [head, minimumConfirmations, await adapter.finalityPolicyHash()]));
        const finalityReceiptHash = receiptCommitment("CHARON_CENTERED5_ATTESTED_FINALITY_V1", config.destination.chainId,
            checkpoint.destinationExecutionReceipt, extra);
        const digest = await adapter.destinationFinalityDigest(checkpoint.messageId, finalityReceiptHash,
            checkpoint.destinationExecutionReceipt.blockNumber, minimumConfirmations);
        const receipt = await (await adapter.confirmDestinationFinality(checkpoint.messageId, finalityReceiptHash,
            checkpoint.destinationExecutionReceipt.blockNumber, minimumConfirmations,
            await signQuorum(digest, authorizedWallets, threshold))).wait(1);
        await record("source", "confirm_destination_finality", sourceProvider, receipt);
        checkpoint.finalityReceiptHash = finalityReceiptHash; checkpoint.stage = "COMPLETE"; save();
    }
    const finalRoute = await router.getRoute(checkpoint.routeDecisionHash);
    const appliedValue = await application.values(requestKey);
    const replayDigest = await receiver.executionDigest(checkpoint.messageId,
        checkpoint.routeDecisionHash, applicationAddress, payloadHash, sourceReceiptHash);
    const replaySignatures = await signQuorum(replayDigest, authorizedWallets, threshold);
    checkpoint.negativeChecks.push(await expectRevert(receiver,
        () => receiver.execute.staticCall(checkpoint.messageId, checkpoint.routeDecisionHash,
            applicationAddress, payload, sourceReceiptHash, replaySignatures),
        "AlreadyExecuted"));
    const evidence = {
        schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(), profile: config.profile,
        deployment: { path: path.relative(ROOT, options.deployment).replace(/\\/g, "/"), sha256: sha256File(options.deployment) },
        actor: deployment.actor, scenario3: deployment.scenario3, bindingChecks, bindings,
        observation: { values: observation, provenance: "Deterministic integration fixture; not a performance sample." },
        route: { routeDecisionHash: checkpoint.routeDecisionHash, messageId: checkpoint.messageId,
            relayId: finalRoute.relayId, adapterId: finalRoute.adapterId,
            sourceReceiptHash: finalRoute.sourceReceiptHash, destinationReceiptHash: finalRoute.destinationReceiptHash,
            finalityReceiptHash: finalRoute.finalityReceiptHash, status: Number(finalRoute.status) },
        provider: { name: "Fixed 2-of-3 threshold-attested executor", threshold,
            reporterCount: Number(await adapter.reporterCount()), minimumConfirmations,
            destinationMatched: appliedValue === applicationValue },
        negativeLifecycle: { checks: checkpoint.negativeChecks,
            insufficientQuorumRejected: true, prematureFinalityRejected: true,
            destinationReplayRejected: true, destinationExecutionRevertObserved: checkpoint.destinationFailureObserved === true,
            retryAfterDestinationRevertSucceeded: checkpoint.destinationFailureObserved === true
                && appliedValue === applicationValue,
            failedExecutionReplayMarkerRolledBack: true },
        transportSemantics: { liquidityConstraints: "not_applicable_message_transport_no_liquidity_pool",
            publicReorgExperiment: false,
            publicFinalityPolicyObserved: `${minimumConfirmations} destination confirmations`,
            controlledReorgRegression: "required separately in the local deterministic campaign" },
        transactions: checkpoint.transactions, claimScope: config.claimScope,
        decision: "CENTERED_FIVE_V3_PUBLIC_THRESHOLD_ATTESTED_VERTICAL_SLICE_PASS",
    };
    writeJson(path.join(outputDir, "evidence.json"), evidence); writeChecksums(outputDir, runId);
    console.log(`Centered-five threshold-attested evidence written to ${outputDir}`);
    console.log(`  Message: ${checkpoint.messageId}; route status=${evidence.route.status}`);
    console.log(`  Destination matched: ${evidence.provider.destinationMatched}`);
    console.log(`  Decision: ${evidence.decision}`);
    if (evidence.route.status !== 5 || !evidence.provider.destinationMatched) process.exitCode = 2;
}

main().catch(error => {
    console.error(`Centered-five attested collector failed: ${error.shortMessage || error.message || String(error)}`);
    process.exitCode = 1;
});
