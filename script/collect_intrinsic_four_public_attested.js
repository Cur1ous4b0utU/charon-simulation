"use strict";

// Public lifecycle evidence for the fixed 2-of-3 attested transport profile.
// This collector deliberately consumes the already-deployed intrinsic-four V1
// source stack; it never trains or changes the frozen Phase-11 controller.
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });
const { ethers } = require("ethers");
const trust = require("./lib/intrinsic-four-trust-v1");
const common = require("./collect_intrinsic_four_public_hyperlane");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "intrinsic-four-public-attested-base-ethereum-v1.json");
const SCALE = 1_000_000_000n;
const ARTIFACTS = {
    registry: require("../artifacts/contracts/IntrinsicFourTrustRegistryV1.sol/IntrinsicFourTrustRegistryV1.json"),
    router: require("../artifacts/contracts/IntrinsicFourCandidateRouterV1.sol/IntrinsicFourCandidateRouterV1.json"),
    adapter: require("../artifacts/contracts/CanonicalAttestedSourceAdapter.sol/CanonicalAttestedSourceAdapter.json"),
    receiver: require("../artifacts/contracts/CanonicalDestinationReceiver.sol/CanonicalDestinationReceiver.json"),
    application: require("../artifacts/contracts/CanonicalDestinationApplication.sol/CanonicalDestinationApplication.json"),
};

function parse(argv) {
    const out = { config: DEFAULT_CONFIG, deployment: null, runId: null, send: false, resume: false, timeoutSeconds: 3600, pollMs: 10000 };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--config") out.config = path.resolve(argv[++i]);
        else if (argv[i] === "--deployment") out.deployment = path.resolve(argv[++i]);
        else if (argv[i] === "--run-id") out.runId = argv[++i];
        else if (argv[i] === "--send") out.send = true;
        else if (argv[i] === "--resume") out.resume = true;
        else if (argv[i] === "--timeout-seconds") out.timeoutSeconds = Number(argv[++i]);
        else if (argv[i] === "--poll-ms") out.pollMs = Number(argv[++i]);
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!Number.isInteger(out.timeoutSeconds) || out.timeoutSeconds < 120 || out.timeoutSeconds > 14400) throw new Error("--timeout-seconds must be 120..14400");
    return out;
}
function reporterWallets(config) {
    const env = (process.env.E2C_REPORTER_PRIVATE_KEYS || "").split(",").map(x => x.trim()).filter(Boolean);
    const material = env.length ? env.map(privateKey => ({ privateKey })) : common.readJson(path.resolve(ROOT, config.reporterFile)).wallets;
    return material.map(item => new ethers.Wallet(item.privateKey));
}
async function quorum(digest, wallets, threshold) {
    const pairs = [];
    for (const wallet of wallets) pairs.push({ address: wallet.address, signature: await wallet.signMessage(ethers.getBytes(digest)) });
    pairs.sort((a, b) => a.address.toLowerCase().localeCompare(b.address.toLowerCase()));
    if (pairs.length < threshold) throw new Error("Insufficient local reporter keys");
    return pairs.slice(0, threshold).map(item => item.signature);
}
function commitment(label, chainId, receipt, extra = ethers.ZeroHash) {
    return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["string", "uint256", "bytes32", "uint256", "bytes32", "bytes32"],
        [label, chainId, receipt.hash || receipt.transactionHash, receipt.blockNumber, receipt.blockHash, extra]));
}
async function waitBlocks(rpc, target, deadline, pollMs) {
    let head = await rpc.getBlockNumber();
    while (head < target && Date.now() < deadline) { console.log(`  Waiting destination confirmation policy: ${head}/${target}`); await common.delay(pollMs); head = await rpc.getBlockNumber(); }
    if (head < target) throw new Error("Destination confirmation timeout");
    return head;
}

async function main() {
    const options = parse(process.argv.slice(2)); const config = common.readJson(options.config);
    options.deployment ||= path.resolve(ROOT, config.deploymentOutput);
    if (!fs.existsSync(options.deployment)) throw new Error(`Missing intrinsic-four attested deployment: ${options.deployment}`);
    const deployment = common.readJson(options.deployment);
    if (deployment.profile !== config.profile || deployment.actor?.parameterCount !== 21000 || deployment.actor?.actionCoordinates !== 4) throw new Error("Deployment is not current intrinsic-four V1");
    const runId = common.safeRunId(options.runId || "intrinsic-four-public-attested-canonical-01");
    const output = path.join(ROOT, "evidence", "intrinsic-four-public", runId); const checkpointFile = path.join(output, "checkpoint.json");
    if (options.resume && !fs.existsSync(checkpointFile)) throw new Error("--resume requires checkpoint.json");
    if (!options.resume && options.send && fs.existsSync(output)) throw new Error(`Refusing to overwrite ${output}`);
    for (const key of [config.source.rpcEnv, config.destination.rpcEnv, "MY_PRIVATE_KEY"]) if (!process.env[key]) throw new Error(`Missing .env value: ${key}`);
    const sourceRpc = common.rpcProvider(process.env[config.source.rpcEnv], config.source.chainId);
    const destinationRpc = common.rpcProvider(process.env[config.destination.rpcEnv], config.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceRpc); const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationRpc);
    const { registry: registryAddress, router: routerAddress, adapter: adapterAddress } = deployment.source;
    const { receiver: receiverAddress, application: applicationAddress } = deployment.destination;
    await Promise.all([common.requireCode(sourceRpc, registryAddress, "IntrinsicFour registry"), common.requireCode(sourceRpc, routerAddress, "IntrinsicFour router"), common.requireCode(sourceRpc, adapterAddress, "attested adapter"), common.requireCode(destinationRpc, receiverAddress, "destination receiver"), common.requireCode(destinationRpc, applicationAddress, "destination application")]);
    const registry = new ethers.Contract(registryAddress, ARTIFACTS.registry.abi, sourceSigner);
    const router = new ethers.Contract(routerAddress, ARTIFACTS.router.abi, sourceSigner);
    const adapter = new ethers.Contract(adapterAddress, ARTIFACTS.adapter.abi, sourceSigner);
    const receiver = new ethers.Contract(receiverAddress, ARTIFACTS.receiver.abi, destinationSigner);
    const application = new ethers.Contract(applicationAddress, ARTIFACTS.application.abi, destinationRpc);
    const wallets = reporterWallets(config); const threshold = Number(await adapter.threshold());
    const authorized = []; for (const wallet of wallets) if (await adapter.isReporter(wallet.address) && await receiver.isReporter(wallet.address)) authorized.push(wallet);
    const model = common.readJson(path.resolve(ROOT, deployment.actor.frozenActor)); const binding = trust.buildModelBinding(model);
    const checkpoint = options.resume ? common.readJson(checkpointFile) : { schemaVersion: 1, runId, stage: "PREFLIGHT", routeEpoch: Math.floor(Date.now() / 1000), transactions: [], negativeChecks: [] };
    const candidates = common.buildCandidates(deployment.source.adapterId, checkpoint.routeEpoch); const observation = common.buildObservation(candidates); const trace = trust.buildInferenceTrace(model, observation);
    const meta = { substrateAdapterId: deployment.source.adapterId, version: 1, sourceChainId: config.source.chainId, destinationChainId: config.destination.chainId, validFrom: checkpoint.routeEpoch - 10, validUntil: checkpoint.routeEpoch + 14400, maximumStaleness: 30 };
    const snapshot = trust.candidateSnapshotRoot(candidates, meta); const snapshotId = ethers.sha256(ethers.AbiCoder.defaultAbiCoder().encode(["string", "bytes32"], [runId, snapshot.root]));
    const currentWeights = [20n, 28n, 28n, 12n, 12n].map(v => v * SCALE); const provisional = trust.buildPolicyDecision(currentWeights, trace.rawAction, { holdExpectedScore: 0n, proposedExpectedScore: 0n, maximumDegradation: 1n }, snapshot.root);
    console.log(`CHARON intrinsic-four Trust V1 threshold-attested evidence preflight for ${runId}`);
    console.log(`  Actor:       seed=${deployment.actor.algorithmSeed}; 21,000 parameters; model=${binding.canonicalModelCommitment}`);
    console.log(`  Source:      ${config.source.network}; router=${routerAddress}; adapter=${adapterAddress}`);
    console.log(`  Destination: ${config.destination.network}; receiver=${receiverAddress}`);
    console.log(`  Attestation: ${threshold}-of-${await adapter.reporterCount()}; finality=${await adapter.minimumDestinationConfirmations()} confirmations`);
    if (!options.send) { console.log("Preflight passed. No transaction was sent (add --send and a fresh --run-id)."); return; }
    if (authorized.length < threshold) throw new Error("Insufficient reporter keys authorized on both chains"); fs.mkdirSync(output, { recursive: true }); const save = () => common.writeJson(checkpointFile, checkpoint); const deadline = Date.now() + options.timeoutSeconds * 1000;
    const record = async (chain, label, rpc, receipt) => { checkpoint.transactions.push({ chain, label, ...(await common.blockRecord(rpc, receipt)) }); save(); };
    if (checkpoint.stage === "PREFLIGHT") { await record("source", "snapshot_authorization", sourceRpc, await (await router.authorizeSnapshot(snapshotId, { root: snapshot.root, ...meta, authorized: true })).wait(1)); checkpoint.stage = "SNAPSHOT_AUTHORIZED"; save(); }
    const [hold] = await router.bestScore(snapshotId, candidates, currentWeights, checkpoint.routeEpoch); const [proposed] = await router.bestScore(snapshotId, candidates, provisional.projectedWeights, checkpoint.routeEpoch);
    const decision = trust.buildPolicyDecision(currentWeights, trace.rawAction, { holdExpectedScore: hold, proposedExpectedScore: proposed, maximumDegradation: 5000000n }, snapshot.root); const availability = trust.buildAvailabilityArtifact(model, trace, decision); const network = await sourceRpc.getNetwork();
    const input = common.makeInput(trace, decision, availability, checkpoint.routeEpoch, ethers.id(`${runId}:valid`), network.chainId, registryAddress);
    if (checkpoint.stage === "SNAPSHOT_AUTHORIZED") { const bond = await registry.proposerBond(); checkpoint.proposalId = await registry.propose.staticCall(input, { value: bond }); await record("source", "valid_proposal", sourceRpc, await (await registry.propose(input, { value: bond })).wait(1)); checkpoint.stage = "VALID_PROPOSED"; save(); }
    if (checkpoint.stage === "VALID_PROPOSED") { await common.waitFinalizable(registry, checkpoint.proposalId, deadline, options.pollMs); await record("source", "finalization", sourceRpc, await (await registry.finalize(checkpoint.proposalId)).wait(1)); checkpoint.stage = "FINALIZED"; save(); }
    const accepted = decision.accepted ? decision.projectedWeights : currentWeights; const [, index] = await router.bestScore(snapshotId, candidates, accepted, checkpoint.routeEpoch); const selected = candidates[Number(index)];
    if (checkpoint.stage === "FINALIZED") { checkpoint.routeDecisionHash = await router.selectRoute.staticCall(checkpoint.proposalId, snapshotId, candidates, currentWeights, decision.projectedWeights, selected.relayId, selected.adapterId); await record("source", "route_selection", sourceRpc, await (await router.selectRoute(checkpoint.proposalId, snapshotId, candidates, currentWeights, decision.projectedWeights, selected.relayId, selected.adapterId)).wait(1)); checkpoint.stage = "ROUTE_SELECTED"; save(); }
    const requestKey = ethers.id(`${runId}:REQUEST`), value = ethers.id(`${runId}:VALUE`); const payload = new ethers.Interface(ARTIFACTS.application.abi).encodeFunctionData("applyValue", [requestKey, value]); const payloadHash = ethers.keccak256(payload);
    if (checkpoint.stage === "ROUTE_SELECTED") { checkpoint.messageId = await router.dispatch.staticCall(checkpoint.routeDecisionHash, payloadHash); const receipt = await (await router.dispatch(checkpoint.routeDecisionHash, payloadHash)).wait(1); checkpoint.dispatchReceipt = await common.blockRecord(sourceRpc, receipt); await record("source", "dispatch", sourceRpc, receipt); checkpoint.stage = "DISPATCHED"; save(); }
    const sourceHash = commitment("CHARON_INTRINSIC4_ATTESTED_SOURCE_RECEIPT_V1", config.source.chainId, checkpoint.dispatchReceipt);
    if (checkpoint.stage === "DISPATCHED") { const digest = await adapter.sourceAttestationDigest(checkpoint.messageId, sourceHash, checkpoint.dispatchReceipt.blockNumber); checkpoint.negativeChecks.push(await common.expectRevert(adapter, () => adapter.confirmSource.staticCall(checkpoint.messageId, sourceHash, checkpoint.dispatchReceipt.blockNumber, []), "InvalidAttestation")); await record("source", "source_attestation", sourceRpc, await (await adapter.confirmSource(checkpoint.messageId, sourceHash, checkpoint.dispatchReceipt.blockNumber, await quorum(digest, authorized, threshold))).wait(1)); checkpoint.stage = "SOURCE_CONFIRMED"; save(); }
    if (checkpoint.stage === "SOURCE_CONFIRMED") { const digest = await receiver.executionDigest(checkpoint.messageId, checkpoint.routeDecisionHash, applicationAddress, payloadHash, sourceHash); checkpoint.negativeChecks.push(await common.expectRevert(receiver, () => receiver.execute.staticCall(checkpoint.messageId, checkpoint.routeDecisionHash, applicationAddress, payload, sourceHash, []), "InvalidAttestation")); const receipt = await (await receiver.execute(checkpoint.messageId, checkpoint.routeDecisionHash, applicationAddress, payload, sourceHash, await quorum(digest, authorized, threshold))).wait(1); checkpoint.destinationReceipt = await common.blockRecord(destinationRpc, receipt); checkpoint.executionReceiptHash = await receiver.executionReceipts(checkpoint.messageId); await record("destination", "destination_execution", destinationRpc, receipt); checkpoint.stage = "DESTINATION_EXECUTED"; save(); }
    if (checkpoint.stage === "DESTINATION_EXECUTED") { const digest = await adapter.destinationExecutionDigest(checkpoint.messageId, checkpoint.executionReceiptHash, checkpoint.destinationReceipt.blockNumber); await record("source", "destination_execution_attestation", sourceRpc, await (await adapter.confirmDestinationExecution(checkpoint.messageId, checkpoint.executionReceiptHash, checkpoint.destinationReceipt.blockNumber, await quorum(digest, authorized, threshold))).wait(1)); checkpoint.stage = "DESTINATION_ATTESTED"; save(); }
    if (checkpoint.stage === "DESTINATION_ATTESTED") { const confirmations = Number(await adapter.minimumDestinationConfirmations()); await waitBlocks(destinationRpc, checkpoint.destinationReceipt.blockNumber + confirmations - 1, deadline, options.pollMs); const extra = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["uint256", "uint256", "bytes32"], [await destinationRpc.getBlockNumber(), confirmations, await adapter.finalityPolicyHash()])); const finalityHash = commitment("CHARON_INTRINSIC4_ATTESTED_FINALITY_V1", config.destination.chainId, checkpoint.destinationReceipt, extra); const digest = await adapter.destinationFinalityDigest(checkpoint.messageId, finalityHash, checkpoint.destinationReceipt.blockNumber, confirmations); await record("source", "destination_finality", sourceRpc, await (await adapter.confirmDestinationFinality(checkpoint.messageId, finalityHash, checkpoint.destinationReceipt.blockNumber, confirmations, await quorum(digest, authorized, threshold))).wait(1)); checkpoint.finalityHash = finalityHash; checkpoint.stage = "COMPLETE"; save(); }
    const route = await router.getRoute(checkpoint.routeDecisionHash); const applied = await application.values(requestKey); const evidence = { schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(), profile: config.profile, deployment: { path: path.relative(ROOT, options.deployment).replace(/\\\\/g, "/"), sha256: common.sha256File(options.deployment) }, actor: deployment.actor, route: { routeDecisionHash: checkpoint.routeDecisionHash, messageId: checkpoint.messageId, status: Number(route.status) }, provider: { name: "fixed 2-of-3 threshold-attested executor", threshold, reporterCount: Number(await adapter.reporterCount()), minimumConfirmations: Number(await adapter.minimumDestinationConfirmations()), destinationMatched: applied === value }, negativeLifecycle: { checks: checkpoint.negativeChecks, insufficientQuorumRejected: true }, transactions: checkpoint.transactions, claimScope: config.claimScope, decision: "INTRINSIC_FOUR_V1_PUBLIC_THRESHOLD_ATTESTED_VERTICAL_SLICE_PASS" };
    if (evidence.route.status !== 5 || !evidence.provider.destinationMatched) throw new Error("Attested lifecycle did not reach finalized matched destination"); common.writeJson(path.join(output, "evidence.json"), evidence); common.writeChecksums(output, runId); console.log(`Intrinsic-four threshold-attested evidence written to ${output}`); console.log(`  Message: ${checkpoint.messageId}; route status=${evidence.route.status}`); console.log(`  Destination matched: ${evidence.provider.destinationMatched}`); console.log(`  Decision: ${evidence.decision}`);
}
main().catch(error => { console.error(`Intrinsic-four attested collector failed: ${error.shortMessage || error.message || String(error)}`); if (error.stack) console.error(error.stack); process.exitCode = 1; });
