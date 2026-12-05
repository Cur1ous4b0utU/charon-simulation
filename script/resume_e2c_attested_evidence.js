"use strict";

/**
 * Resume an interrupted canonical E2C public-testnet evidence run.
 *
 * This command never creates another snapshot or inference proposal. It
 * recovers those immutable values from the existing checkpoint and chain,
 * checkpoints every newly submitted transaction before waiting for a receipt,
 * and treats already-completed lifecycle transitions as idempotent success.
 */
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { ethers } = require("ethers");
const { SCALE, projectWeightsFixed } = require("./lib/canonical-fixed-actor");
const { vectorHash } = require("./lib/optimistic-fixed-inference");
const { sanitizeRpcUrl } = require("./lib/e2e-evidence");
const shared = require("./collect_e2c_attested_evidence");

function parseArgs(argv) {
    const options = { send: false, runId: "e2c-public-vertical-slice-01",
        deployment: shared.DEFAULT_DEPLOYMENT, timeoutSeconds: 2400, pollMs: 4000 };
    for (let index = 0; index < argv.length; index++) {
        if (argv[index] === "--send") options.send = true;
        else if (argv[index] === "--run-id") options.runId = argv[++index];
        else if (argv[index] === "--deployment") options.deployment = path.resolve(argv[++index]);
        else if (argv[index] === "--timeout-seconds") options.timeoutSeconds = Number(argv[++index]);
        else if (argv[index] === "--poll-ms") options.pollMs = Number(argv[++index]);
        else throw new Error(`Unknown argument: ${argv[index]}`);
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(options.runId)) throw new Error("Unsafe --run-id");
    if (!Number.isInteger(options.timeoutSeconds) || options.timeoutSeconds < 60
        || options.timeoutSeconds > 7200) throw new Error("Invalid --timeout-seconds");
    return options;
}

function asPlainSnapshot(snapshot) {
    return { root: snapshot.root, substrateAdapterId: snapshot.substrateAdapterId,
        version: snapshot.version, sourceChainId: snapshot.sourceChainId,
        destinationChainId: snapshot.destinationChainId, validFrom: snapshot.validFrom,
        validUntil: snapshot.validUntil, maximumStaleness: snapshot.maximumStaleness,
        authorized: snapshot.authorized };
}

function findTransaction(state, operation) {
    return state.transactions.find(item => item.operation === operation) || null;
}

function upsertTransaction(state, operation, value) {
    const index = state.transactions.findIndex(item => item.operation === operation);
    if (index < 0) state.transactions.push({ operation, ...value });
    else state.transactions[index] = { ...state.transactions[index], ...value };
}

async function getRouteOrNull(router, routeDecisionHash) {
    try { return await router.getRoute(routeDecisionHash); }
    catch (error) {
        const detail = error.shortMessage || error.message || "";
        if (/InvalidRouteStatus|execution reverted/i.test(detail)) return null;
        throw error;
    }
}

async function getMessageOrNull(adapter, messageId) {
    try { return await adapter.getMessage(messageId); }
    catch (error) {
        const detail = error.shortMessage || error.message || "";
        if (/InvalidStatus|execution reverted/i.test(detail)) return null;
        throw error;
    }
}

async function receiptForStage(provider, state, operation, timeoutMs) {
    const stage = state.resumeStages[operation];
    const known = stage?.transactionHash || findTransaction(state, operation)?.transactionHash;
    if (!known) return null;
    return await provider.getTransactionReceipt(known)
        || await provider.waitForTransaction(known, 1, timeoutMs);
}

async function submitCheckpointed({ operation, provider, state, save, submit, metadata = {} }) {
    let stage = state.resumeStages[operation];
    let receipt = await receiptForStage(provider, state, operation, state.timeoutMs);
    if (receipt && Number(receipt.status) !== 1) {
        throw new Error(`${operation} transaction reverted: ${receipt.hash}`);
    }
    if (!receipt) {
        if (stage?.transactionHash) {
            throw new Error(`${operation} remains pending or unavailable: ${stage.transactionHash}`);
        }
        const tx = await submit();
        stage = state.resumeStages[operation] = {
            status: "SUBMITTED", transactionHash: tx.hash,
            submittedAtUtc: new Date().toISOString()
        };
        save(`${operation.toUpperCase()}_SUBMITTED`);
        receipt = await tx.wait(1);
        if (!receipt || Number(receipt.status) !== 1) throw new Error(`${operation} reverted`);
    }
    const summary = await shared.receiptSummary(provider, receipt);
    state.resumeStages[operation] = { ...stage, status: "CONFIRMED",
        transactionHash: receipt.hash, confirmedAtUtc: new Date().toISOString() };
    upsertTransaction(state, operation, { ...metadata, ...summary });
    save(`${operation.toUpperCase()}_CONFIRMED`);
    return receipt;
}

async function recoverSubmittedStage(provider, state, operation, save, metadata = {}) {
    if (findTransaction(state, operation)) return null;
    const receipt = await receiptForStage(provider, state, operation, state.timeoutMs);
    if (!receipt) return null;
    if (Number(receipt.status) !== 1) throw new Error(`${operation} transaction reverted: ${receipt.hash}`);
    upsertTransaction(state, operation, { ...metadata,
        recoveredFromCheckpoint: true, ...await shared.receiptSummary(provider, receipt) });
    state.resumeStages[operation] = { ...state.resumeStages[operation], status: "CONFIRMED",
        transactionHash: receipt.hash, confirmedAtUtc: new Date().toISOString() };
    save(`${operation.toUpperCase()}_RECOVERED`);
    return receipt;
}

async function recoverEventReceipt(contract, filter, provider, fromBlock, operation, state, save) {
    if (findTransaction(state, operation)) return;
    const latest = await provider.getBlockNumber();
    // Alchemy's free tier limits eth_getLogs to ten blocks. Search forward in
    // bounded windows and stop as soon as the unique lifecycle event appears.
    let recovered = null;
    for (let start = fromBlock; start <= latest && !recovered; start += 10) {
        const events = await contract.queryFilter(filter, start, Math.min(start + 9, latest));
        if (events.length) recovered = events[events.length - 1];
    }
    if (!recovered) return;
    const receipt = await provider.getTransactionReceipt(recovered.transactionHash);
    if (!receipt || Number(receipt.status) !== 1) return;
    upsertTransaction(state, operation, { recoveredFromChain: true,
        ...await shared.receiptSummary(provider, receipt) });
    save(`${operation.toUpperCase()}_RECOVERED`);
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const outputDir = path.join(shared.ROOT, "evidence", "e2c-public", options.runId);
    const checkpointFile = path.join(outputDir, "checkpoint.json");
    if (fs.existsSync(path.join(outputDir, "SHA256SUMS.json"))) {
        throw new Error(`Evidence is frozen and cannot be resumed: ${outputDir}`);
    }
    if (!fs.existsSync(checkpointFile)) throw new Error(`Missing checkpoint: ${checkpointFile}`);
    if (!fs.existsSync(options.deployment)) throw new Error(`Missing deployment: ${options.deployment}`);
    for (const name of [shared.PROFILE.source.rpcEnv, shared.PROFILE.destination.rpcEnv, "MY_PRIVATE_KEY"]) {
        if (!process.env[name]) throw new Error(`Missing .env value: ${name}`);
    }

    const deployment = shared.readJson(options.deployment);
    const state = shared.readJson(checkpointFile);
    state.transactions = Array.isArray(state.transactions) ? state.transactions : [];
    state.resumeStages = state.resumeStages || {};
    state.context = state.context || {};
    state.timeoutMs = options.timeoutSeconds * 1000;
    const save = status => {
        state.schemaVersion = 2; state.runId = options.runId; state.status = status;
        state.updatedAtUtc = new Date().toISOString();
        state.warning = "Resumable checkpoint: rerun only resume:e2c-evidence with this run ID.";
        const serializable = { ...state }; delete serializable.timeoutMs;
        shared.writeJson(checkpointFile, serializable);
    };

    const sourceProvider = shared.rpcProvider(process.env[shared.PROFILE.source.rpcEnv],
        shared.PROFILE.source.chainId);
    const destinationProvider = shared.rpcProvider(process.env[shared.PROFILE.destination.rpcEnv],
        shared.PROFILE.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationProvider);
    const addresses = { registry: deployment.source.sourceStack.inferenceRegistry,
        router: deployment.source.router.address, adapter: deployment.source.adapter.address,
        receiver: deployment.destination.receiver.address,
        application: deployment.destination.application.address };
    await Promise.all([
        shared.checkCode(sourceProvider, addresses.registry, "source registry"),
        shared.checkCode(sourceProvider, addresses.router, "source router"),
        shared.checkCode(sourceProvider, addresses.adapter, "source adapter"),
        shared.checkCode(destinationProvider, addresses.receiver, "destination receiver"),
        shared.checkCode(destinationProvider, addresses.application, "destination application")
    ]);
    const registry = new ethers.Contract(addresses.registry, shared.RegistryArtifact.abi, sourceSigner);
    const router = new ethers.Contract(addresses.router, shared.RouterArtifact.abi, sourceSigner);
    const adapter = new ethers.Contract(addresses.adapter, shared.AdapterArtifact.abi, sourceSigner);
    const receiver = new ethers.Contract(addresses.receiver, shared.ReceiverArtifact.abi, destinationSigner);
    const application = new ethers.Contract(addresses.application, shared.ApplicationArtifact.abi,
        destinationProvider);
    const threshold = Number(await adapter.threshold());
    const minimumConfirmations = Number(await adapter.minimumDestinationConfirmations());
    const wallets = shared.reporterWallets();
    if (wallets.length < threshold) throw new Error(`Need at least ${threshold} reporter keys`);

    const snapshotId = ethers.id(`CHARON_E2C_SNAPSHOT:${options.runId}`);
    const chainSnapshot = await router.snapshots(snapshotId);
    if (!chainSnapshot.authorized || chainSnapshot.root === ethers.ZeroHash) {
        throw new Error("The checkpoint snapshot is not authorized on chain");
    }
    const routeEpoch = Number(chainSnapshot.validFrom);
    const adapterId = deployment.adapterId;
    const material = shared.buildCanonicalMaterial(adapterId, routeEpoch);
    const recordRoot = await router.candidateRecordRoot(material.candidates);
    const recomputedRoot = await router.computeSnapshotRoot(recordRoot, adapterId,
        chainSnapshot.version, chainSnapshot.sourceChainId, chainSnapshot.destinationChainId,
        chainSnapshot.validFrom, chainSnapshot.validUntil, chainSnapshot.maximumStaleness);
    if (recomputedRoot.toLowerCase() !== chainSnapshot.root.toLowerCase()) {
        throw new Error("Recovered candidate material does not match the authorized snapshot root");
    }
    console.log("  Recovery check: snapshot and candidate root match");

    const proposalTransaction = findTransaction(state, "propose_inference");
    const proposalId = proposalTransaction?.proposalId;
    if (!proposalId) throw new Error("Checkpoint has no inference proposal ID");
    let proposal = await registry.getProposal(proposalId);
    if (![1, 3].includes(Number(proposal.status))) {
        throw new Error(`Proposal ${proposalId} cannot be resumed (status=${proposal.status})`);
    }
    if (Number(proposal.status) === 3) {
        console.log("  Recovery check: proposal is finalized");
        await recoverEventReceipt(registry, registry.filters.InferenceFinalized(proposalId),
            sourceProvider, Number(proposal.challengeDeadlineBlock), "finalize_inference", state, save);
    } else {
        console.log(`  Recovery check: proposal is pending until block ${proposal.challengeDeadlineBlock}`);
    }

    const current = [20n, 28n, 28n, 12n, 12n].map(value => value * SCALE);
    const projected = projectWeightsFixed(current.map(value => Number(value) / Number(SCALE)),
        material.trace.action).quantizedWeights;
    let decision = await registry.getDecisionBinding(proposalId);
    if (decision.currentWeightHash.toLowerCase() !== vectorHash(current).toLowerCase()
        || decision.projectedWeightHash.toLowerCase() !== vectorHash(projected).toLowerCase()) {
        throw new Error("Recovered weights do not match the finalized inference binding");
    }
    const acceptedWeights = decision.accepted ? projected : current;

    console.log(`Canonical E2C resume preflight for ${options.runId}`);
    console.log(`  Proposal:    ${proposalId} (finalized)`);
    console.log(`  Snapshot:    ${snapshotId}; routeEpoch=${routeEpoch}`);
    console.log(`  Progress:    ${state.transactions.length} confirmed transaction record(s)`);
    console.log(`  Continuation: withdraw bond if needed -> route -> dispatch -> destination -> finality`);
    if (!options.send) {
        console.log("Resume preflight passed. No transaction was sent (add --send).");
        return;
    }

    if (Number(proposal.status) === 1) {
        await shared.waitForBlock(sourceProvider, Number(proposal.challengeDeadlineBlock) + 1,
            state.timeoutMs, options.pollMs, "inference challenge window");
        await submitCheckpointed({ operation: "finalize_inference", provider: sourceProvider,
            state, save, submit: () => registry.finalize(proposalId) });
        proposal = await registry.getProposal(proposalId);
        if (Number(proposal.status) !== 3) throw new Error("Inference did not finalize");
        decision = await registry.getDecisionBinding(proposalId);
    }

    const credit = await registry.credits(sourceSigner.address);
    if (credit > 0n) {
        await submitCheckpointed({ operation: "withdraw_proposer_bond", provider: sourceProvider,
            state, save, metadata: { refundedWei: credit }, submit: () => registry.withdraw() });
    } else if (!findTransaction(state, "withdraw_proposer_bond")) {
        await recoverSubmittedStage(sourceProvider, state, "withdraw_proposer_bond", save);
    }
    if (credit === 0n && !findTransaction(state, "withdraw_proposer_bond")) {
        upsertTransaction(state, "withdraw_proposer_bond", {
            skipped: true, reason: "credit_already_zero_on_resume"
        });
        save("BOND_ALREADY_WITHDRAWN_OR_ZERO");
    }

    let selected = state.context.selected || null;
    let route = selected ? await getRouteOrNull(router, selected.routeDecisionHash) : null;
    if (route) await recoverSubmittedStage(sourceProvider, state, "select_route", save, selected);
    if (!route) {
        const result = await router.selectRoute.staticCall(proposalId, snapshotId,
            material.candidates, current, projected, routeEpoch);
        selected = { relayId: result.relayId, adapterId: result.adapterId,
            selectedScore: result.selectedScore, routeDecisionHash: result.routeDecisionHash };
        state.context.selected = selected; save("ROUTE_SELECTION_PREPARED");
        await submitCheckpointed({ operation: "select_route", provider: sourceProvider,
            state, save, metadata: selected, submit: () => router.selectRoute(proposalId,
                snapshotId, material.candidates, current, projected, routeEpoch) });
        route = await router.getRoute(selected.routeDecisionHash);
    }

    const requestKey = ethers.id(`CHARON_E2C_REQUEST:${options.runId}`);
    const applicationValue = ethers.id(`CHARON_E2C_VALUE:${options.runId}`);
    const payload = new ethers.Interface(shared.ApplicationArtifact.abi)
        .encodeFunctionData("applyValue", [requestKey, applicationValue]);
    const payloadHash = ethers.keccak256(payload);
    let messageId = route.messageId;
    if (Number(route.status) === 1) {
        messageId = await router.dispatch.staticCall(selected.routeDecisionHash, payloadHash);
        state.context.messageId = messageId; save("DISPATCH_PREPARED");
        await submitCheckpointed({ operation: "dispatch", provider: sourceProvider,
            state, save, metadata: { messageId },
            submit: () => router.dispatch(selected.routeDecisionHash, payloadHash) });
        route = await router.getRoute(selected.routeDecisionHash);
    } else {
        messageId = route.messageId || state.context.messageId;
        await recoverSubmittedStage(sourceProvider, state, "dispatch", save, { messageId });
    }
    if (!messageId || messageId === ethers.ZeroHash) throw new Error("Unable to recover message ID");

    const dispatchReceipt = await receiptForStage(sourceProvider, state, "dispatch", state.timeoutMs);
    if (!dispatchReceipt) throw new Error("Unable to recover the dispatch receipt");
    const sourceReceiptHash = shared.receiptCommitment("CHARON_E2C_SOURCE_TX_RECEIPT_V1",
        shared.PROFILE.source.chainId, dispatchReceipt);
    let message = await getMessageOrNull(adapter, messageId);
    if (!message) throw new Error("Adapter has no dispatched message record");
    if (Number(message.status) >= 2) {
        await recoverSubmittedStage(sourceProvider, state, "confirm_source", save,
            { attestedReceiptHash: sourceReceiptHash });
    }
    if (Number(message.status) === 1) {
        const digest = await adapter.sourceAttestationDigest(messageId, sourceReceiptHash,
            dispatchReceipt.blockNumber);
        await submitCheckpointed({ operation: "confirm_source", provider: sourceProvider,
            state, save, metadata: { attestedReceiptHash: sourceReceiptHash },
            submit: async () => adapter.confirmSource(messageId, sourceReceiptHash,
                dispatchReceipt.blockNumber, await shared.signQuorum(digest, wallets, threshold)) });
        message = await adapter.getMessage(messageId);
    }

    let executionReceiptHash = await receiver.executionReceipts(messageId);
    let destinationExecutionReceipt = await receiptForStage(destinationProvider, state,
        "destination_execute", state.timeoutMs);
    if (executionReceiptHash !== ethers.ZeroHash) {
        destinationExecutionReceipt = destinationExecutionReceipt
            || await recoverSubmittedStage(destinationProvider, state, "destination_execute", save,
                { executionReceiptHash });
    }
    if (executionReceiptHash === ethers.ZeroHash) {
        const digest = await receiver.executionDigest(messageId, selected.routeDecisionHash,
            addresses.application, payloadHash, sourceReceiptHash);
        destinationExecutionReceipt = await submitCheckpointed({ operation: "destination_execute",
            provider: destinationProvider, state, save,
            submit: async () => receiver.execute(messageId, selected.routeDecisionHash,
                addresses.application, payload, sourceReceiptHash,
                await shared.signQuorum(digest, wallets, threshold)) });
        executionReceiptHash = await receiver.executionReceipts(messageId);
        upsertTransaction(state, "destination_execute", { executionReceiptHash });
        save("DESTINATION_EXECUTED");
    }
    if (!destinationExecutionReceipt) {
        throw new Error("Destination executed, but its transaction receipt is absent from the checkpoint");
    }

    message = await adapter.getMessage(messageId);
    if (Number(message.status) >= 3) {
        await recoverSubmittedStage(sourceProvider, state, "confirm_destination_execution", save,
            { executionReceiptHash });
    }
    if (Number(message.status) === 2) {
        const digest = await adapter.destinationExecutionDigest(messageId, executionReceiptHash,
            destinationExecutionReceipt.blockNumber);
        await submitCheckpointed({ operation: "confirm_destination_execution",
            provider: sourceProvider, state, save, metadata: { executionReceiptHash },
            submit: async () => adapter.confirmDestinationExecution(messageId, executionReceiptHash,
                destinationExecutionReceipt.blockNumber,
                await shared.signQuorum(digest, wallets, threshold)) });
        message = await adapter.getMessage(messageId);
    }

    const destinationHead = await shared.waitForBlock(destinationProvider,
        destinationExecutionReceipt.blockNumber + minimumConfirmations - 1,
        state.timeoutMs, options.pollMs, "destination confirmation policy");
    const finalityExtra = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint256", "uint256", "bytes32"],
        [destinationHead, minimumConfirmations, await adapter.finalityPolicyHash()]));
    const finalityReceiptHash = shared.receiptCommitment("CHARON_E2C_FINALITY_OBSERVATION_V1",
        shared.PROFILE.destination.chainId, destinationExecutionReceipt, finalityExtra);
    if (Number(message.status) >= 4) {
        await recoverSubmittedStage(sourceProvider, state, "confirm_destination_finality", save,
            { finalityReceiptHash, observedDestinationHead: destinationHead,
                confirmations: minimumConfirmations });
    }
    if (Number(message.status) === 3) {
        const digest = await adapter.destinationFinalityDigest(messageId, finalityReceiptHash,
            destinationExecutionReceipt.blockNumber, minimumConfirmations);
        await submitCheckpointed({ operation: "confirm_destination_finality",
            provider: sourceProvider, state, save,
            metadata: { finalityReceiptHash, observedDestinationHead: destinationHead,
                confirmations: minimumConfirmations },
            submit: async () => adapter.confirmDestinationFinality(messageId, finalityReceiptHash,
                destinationExecutionReceipt.blockNumber, minimumConfirmations,
                await shared.signQuorum(digest, wallets, threshold)) });
    }

    const finalRoute = await router.getRoute(selected.routeDecisionHash);
    const appliedValue = await application.values(requestKey);
    const pass = Number(finalRoute.status) === 5 && appliedValue === applicationValue;
    const evidence = { schemaVersion: 2, protocolVersion: "charon-e2c-attested-v1",
        runId: options.runId, createdAtUtc: new Date().toISOString(), resumed: true,
        status: pass ? "E2C_PUBLIC_VERTICAL_SLICE_PASS" : "E2C_PUBLIC_VERTICAL_SLICE_FAIL",
        claimScope: shared.PROFILE.claimScope, trustStatement: shared.PROFILE.trustStatement,
        deploymentFile: path.relative(shared.ROOT, options.deployment),
        deploymentFileSha256: shared.sha256File(options.deployment),
        rpcProviders: { source: sanitizeRpcUrl(process.env[shared.PROFILE.source.rpcEnv]),
            destination: sanitizeRpcUrl(process.env[shared.PROFILE.destination.rpcEnv]) },
        actor: { file: path.relative(shared.ROOT, shared.ACTOR_FILE),
            fileSha256: shared.sha256File(shared.ACTOR_FILE),
            seed: material.model.sourceAlgorithmSeed, parameterCount: material.model.parameterCount,
            modelCommitment: proposal.canonicalModelCommitment },
        inference: { proposalId, currentWeights: current, projectedWeights: projected,
            acceptedWeights, holdScore: decision.holdExpectedScore,
            proposedScore: decision.proposedExpectedScore,
            degradation: decision.maximumDegradation, accepted: decision.accepted,
            challengeBlocks: Number(await registry.challengeWindowBlocks()) },
        candidateSnapshot: { snapshotId, recordRoot, snapshot: asPlainSnapshot(chainSnapshot),
            candidates: material.candidates },
        route: { ...selected, messageId, finalStatus: Number(finalRoute.status) },
        destinationApplication: { requestKey, expectedValue: applicationValue, appliedValue },
        attestation: { threshold, reporterCount: Number(await adapter.reporterCount()),
            minimumConfirmations, sourceReceiptHash, executionReceiptHash, finalityReceiptHash },
        verifiedDeploymentBindings: addresses, transactions: state.transactions };
    shared.writeJson(path.join(outputDir, "evidence.json"), evidence);
    save(evidence.status);
    console.log(`E2C evidence written to ${outputDir}`);
    console.log(`  Message ${messageId}; final route status=${finalRoute.status}`);
    console.log(`  Destination application state matched: ${appliedValue === applicationValue}`);
    console.log(`  Decision: ${evidence.status}`);
    if (!pass) process.exitCode = 2;
}

main().catch(error => {
    const detail = error.shortMessage || error.message || error.code || String(error);
    console.error(`E2C evidence resume failed: ${detail}`);
    if (error.cause?.message) console.error(`  Cause: ${error.cause.message}`);
    if (error.info?.error?.message) console.error(`  RPC: ${error.info.error.message}`);
    if (process.env.CHARON_DEBUG_RESUME === "1" && error.stack) console.error(error.stack);
    process.exitCode = 1;
});
