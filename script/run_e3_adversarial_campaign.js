"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ethers } = require("hardhat");
const { SCALE, projectWeightsFixed } = require("./lib/canonical-fixed-actor");
const {
    vectorHash, buildInferenceTrace, buildActionChallenge, withFraudulentAction,
} = require("./lib/optimistic-fixed-inference");
const { buildAvailabilityArtifact } = require("./lib/inference-data-availability");

const ROOT = path.resolve(__dirname, "..");

function argument(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function writeJson(file, value) {
    fs.writeFileSync(file, JSON.stringify(value,
        (_, item) => typeof item === "bigint" ? item.toString() : item, 2) + "\n");
}

function sha256File(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function csv(rows) {
    if (!rows.length) return "";
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const encoded = Array.isArray(value) || (value && typeof value === "object")
            ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(encoded) ? `"${encoded.replace(/"/g, '""')}"` : encoded;
    };
    return [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))]
        .join("\n") + "\n";
}

function writeChecksums(directory, runId) {
    const files = [];
    const visit = current => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const absolute = path.join(current, entry.name);
            if (entry.isDirectory()) visit(absolute);
            else if (entry.name !== "SHA256SUMS.json") files.push(absolute);
        }
    };
    visit(directory);
    writeJson(path.join(directory, "SHA256SUMS.json"), {
        schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(),
        files: files.sort().map(file => ({ path: path.relative(directory, file).replace(/\\/g, "/"),
            bytes: fs.statSync(file).size, sha256: sha256File(file) })),
    });
}

function errorText(error) {
    return [error?.shortMessage, error?.reason, error?.message, error?.revert?.name,
        error?.errorName].filter(Boolean).join(" | ");
}

async function signQuorum(digest, signers) {
    const pairs = [];
    for (const signer of signers) pairs.push({ address: signer.address.toLowerCase(),
        signature: await signer.signMessage(ethers.getBytes(digest)) });
    pairs.sort((left, right) => BigInt(left.address) < BigInt(right.address) ? -1 : 1);
    return pairs.map(pair => pair.signature);
}

async function expectReject(rows, id, stage, expected, operation, stateCheck = null) {
    let actual = "NO_REVERT";
    let rejected = false;
    try {
        await operation();
    } catch (error) {
        actual = errorText(error);
        rejected = actual.includes(expected);
    }
    const statePreserved = stateCheck ? await stateCheck() : true;
    rows.push({ case_id: id, stage, expected, actual, rejected: Number(rejected),
        state_preserved: Number(statePreserved), passed: Number(rejected && statePreserved) });
    if (!rejected || !statePreserved) throw new Error(`E3 case ${id} failed: ${actual}`);
}

function receiptRow(operation, receipt, extra = {}) {
    return { operation, transactionHash: receipt.hash, gasUsed: receipt.gasUsed, ...extra };
}

function proposalInput({ model, trace, availability, label, current, projected, acceptedWeights,
    holdScore, proposedScore, degradation, accepted }) {
    return {
        canonicalModelCommitment: `0x${model.modelCommitmentSha256}`,
        canonicalInferenceHash: ethers.id(`E3:${label}:canonical`),
        contextualInferenceHash: ethers.id(`E3:${label}:contextual`),
        observationVectorHash: trace.observationHash,
        layerOutputHashes: trace.layerOutputHashes,
        actionVectorHash: trace.actionVectorHash,
        currentWeightHash: vectorHash(current),
        projectedWeightHash: vectorHash(projected),
        acceptedWeightHash: vectorHash(acceptedWeights),
        holdExpectedScore: holdScore,
        proposedExpectedScore: proposedScore,
        maximumDegradation: degradation,
        accepted,
        dataArtifactHash: availability.artifactHash,
        dataChunkRoot: availability.root,
        dataChunkCount: availability.chunkCount,
        dataByteLength: availability.byteLength,
    };
}

async function submitProposal(registry, proposer, input, bond) {
    const proposalId = await registry.connect(proposer).propose.staticCall(input, { value: bond });
    const receipt = await (await registry.connect(proposer).propose(input, { value: bond })).wait();
    return { proposalId, receipt };
}

async function main() {
    const shouldRun = process.argv.includes("--run");
    const protocolFile = path.resolve(argument("config", path.join(ROOT, "configs", "e3-adversarial-campaign-v1.json")));
    const protocol = readJson(protocolFile);
    if (protocol.protocolVersion !== "charon-e3-adversarial-campaign-v1"
        || protocol.status !== "predeclared-before-first-canonical-campaign") {
        throw new Error("Expected the predeclared canonical E3 protocol");
    }
    const runId = argument("run-id", "e3-adversarial-local-canonical-01");
    const outputDir = path.resolve(argument("output-dir", path.join(ROOT, "evidence", "e2e-e3", runId)));
    const actorFile = path.join(ROOT, "evidence", "e2e-e0", protocol.source.e0RunId,
        "models", `algorithm-seed-${protocol.source.actorSeed}.fixed.json`);
    const sourceArtifactFile = path.resolve(ROOT, protocol.source.e1DataAvailabilityArtifact);
    if (!fs.existsSync(actorFile)) throw new Error(`Missing E0-r2 actor ${actorFile}`);
    if (!fs.existsSync(sourceArtifactFile)) throw new Error(`Missing E1 availability source ${sourceArtifactFile}`);
    const model = readJson(actorFile);

    console.log(`CHARON E3 canonical adversarial campaign preflight for ${runId}`);
    console.log(`  Runtime:     local Hardhat; ${protocol.cases.length} predeclared cases`);
    console.log(`  Actor:       seed=${model.sourceAlgorithmSeed}; commitment=${model.modelCommitmentSha256}`);
    console.log(`  Trust path:  model -> action -> weights -> candidate root -> relay -> receipt/finality`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Public gas:  none; this campaign sends no public-testnet transaction");
    if (!shouldRun) {
        console.log("Preflight passed. No local contract was deployed (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite E3 evidence: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const oldArtifact = readJson(sourceArtifactFile);
    const observation = oldArtifact.observation.map(value => Number(value) / Number(SCALE));
    const trace = buildInferenceTrace(model, observation);
    const availability = buildAvailabilityArtifact(model, trace);
    const [owner, proposer, challenger, reporter1, reporter2, reporter3, outsider] = await ethers.getSigners();
    const proposerBond = ethers.parseEther("0.01");
    const challengerBond = ethers.parseEther("0.001");
    const challengeBlocks = 300;
    const receipts = [];
    const cases = [];

    const inference = await (await ethers.getContractFactory("FixedPointInferenceVerifier")).deploy();
    const policy = await (await ethers.getContractFactory("FixedPointPolicyVerifier")).deploy();
    const registry = await (await ethers.getContractFactory("OptimisticInferenceRegistryV2")).deploy(
        inference.target, policy.target, proposerBond, challengerBond, challengeBlocks, 20);
    const router = await (await ethers.getContractFactory("CanonicalCandidateRouter")).deploy(registry.target);
    await Promise.all([inference.waitForDeployment(), policy.waitForDeployment(),
        registry.waitForDeployment(), router.waitForDeployment()]);
    receipts.push(receiptRow("authorize_model", await (await registry.connect(owner).authorizeModel(
        `0x${model.modelCommitmentSha256}`, trace.modelTree.modelNeuronRoot)).wait()));

    const adapterId = ethers.id("CHARON_E3_CANONICAL_ADAPTER");
    const relayAdapter = await (await ethers.getContractFactory("CanonicalRelayAdapterMock")).deploy(router.target);
    await relayAdapter.waitForDeployment();
    receipts.push(receiptRow("authorize_router_adapter", await (await router.authorizeAdapter(
        adapterId, relayAdapter.target)).wait()));
    const candidates = [
        { relayId: ethers.id("E3:relay-1"), adapterId, securityBps: 9900, latencyMs: 160,
            costGwei: 12, loadBps: 3000, reliabilityBps: 9950, metricEpoch: 9, eligible: true },
        { relayId: ethers.id("E3:relay-2"), adapterId, securityBps: 9700, latencyMs: 90,
            costGwei: 28, loadBps: 4200, reliabilityBps: 9900, metricEpoch: 9, eligible: true },
        { relayId: ethers.id("E3:relay-3"), adapterId, securityBps: 9950, latencyMs: 330,
            costGwei: 8, loadBps: 2200, reliabilityBps: 9970, metricEpoch: 9, eligible: true },
    ].sort((left, right) => BigInt(left.relayId) < BigInt(right.relayId) ? -1 : 1);
    const snapshotId = ethers.id("CHARON_E3_CANONICAL_SNAPSHOT");
    const routeEpoch = 10;
    const recordRoot = await router.candidateRecordRoot(candidates);
    const snapshot = { root: ethers.ZeroHash, substrateAdapterId: adapterId, version: 1,
        sourceChainId: protocol.execution.sourceChainId,
        destinationChainId: protocol.execution.destinationChainId,
        validFrom: 1, validUntil: 100, maximumStaleness: 5, authorized: true };
    snapshot.root = await router.computeSnapshotRoot(recordRoot, snapshot.substrateAdapterId,
        snapshot.version, snapshot.sourceChainId, snapshot.destinationChainId,
        snapshot.validFrom, snapshot.validUntil, snapshot.maximumStaleness);
    receipts.push(receiptRow("authorize_snapshot", await (await router.authorizeSnapshot(snapshotId, snapshot)).wait()));

    const current = [20n,28n,28n,12n,12n].map(value => value * SCALE);
    const projected = projectWeightsFixed(current.map(value => Number(value) / Number(SCALE)), trace.action)
        .quantizedWeights;
    const [holdScore] = await router.bestScore(snapshotId, candidates, current, routeEpoch);
    const [proposedScore] = await router.bestScore(snapshotId, candidates, projected, routeEpoch);
    const degradation = 5_000_000n;
    const accepted = proposedScore >= holdScore - degradation;
    const acceptedWeights = accepted ? projected : current;
    const base = proposalInput({ model, trace, availability, label: "valid", current, projected,
        acceptedWeights, holdScore, proposedScore, degradation, accepted });

    await expectReject(cases, "wrong_model_hash", "model", "UnknownModel", () =>
        registry.connect(proposer).propose.staticCall({ ...base,
            canonicalModelCommitment: ethers.id("E3:unauthorized-model"),
            contextualInferenceHash: ethers.id("E3:wrong-model:contextual") }, { value: proposerBond }));

    const fraudulentActionTrace = withFraudulentAction(trace, 2, 1n);
    const fraudulentActionAvailability = buildAvailabilityArtifact(model, fraudulentActionTrace);
    const fraudulentActionInput = proposalInput({ model, trace: fraudulentActionTrace,
        availability: fraudulentActionAvailability, label: "wrong-action", current, projected,
        acceptedWeights, holdScore, proposedScore, degradation, accepted });
    const actionProposal = await submitProposal(registry, proposer, fraudulentActionInput, proposerBond);
    receipts.push(receiptRow("propose_wrong_action", actionProposal.receipt, { proposalId: actionProposal.proposalId }));
    const actionChallenge = buildActionChallenge(fraudulentActionTrace);
    const actionFraud = await registry.connect(challenger).challengeAction.staticCall(actionProposal.proposalId,
        actionChallenge.linearOutput, actionChallenge.action, { value: challengerBond });
    const actionChallengeReceipt = await (await registry.connect(challenger).challengeAction(actionProposal.proposalId,
        actionChallenge.linearOutput, actionChallenge.action, { value: challengerBond })).wait();
    const actionRejected = Number((await registry.getProposal(actionProposal.proposalId)).status) === 2;
    cases.push({ case_id: "wrong_action", stage: "inference", expected: "fraud challenge succeeds",
        actual: `fraudulent=${actionFraud}; rejected=${actionRejected}`, rejected: Number(actionFraud),
        state_preserved: Number(actionRejected), passed: Number(actionFraud && actionRejected) });

    const wrongProjected = [...projected];
    wrongProjected[0] += 1n; wrongProjected[1] -= 1n;
    const wrongWeightInput = proposalInput({ model, trace, availability, label: "wrong-weights", current,
        projected: wrongProjected, acceptedWeights: wrongProjected, holdScore, proposedScore,
        degradation, accepted: true });
    const weightProposal = await submitProposal(registry, proposer, wrongWeightInput, proposerBond);
    receipts.push(receiptRow("propose_wrong_weights", weightProposal.receipt, { proposalId: weightProposal.proposalId }));
    const policyChallenge = { currentWeights: current, action: trace.action,
        projectedWeights: wrongProjected, acceptedWeights: wrongProjected };
    const weightFraud = await registry.connect(challenger).challengePolicy.staticCall(weightProposal.proposalId,
        policyChallenge, { value: challengerBond });
    const weightChallengeReceipt = await (await registry.connect(challenger).challengePolicy(weightProposal.proposalId,
        policyChallenge, { value: challengerBond })).wait();
    const weightRejected = Number((await registry.getProposal(weightProposal.proposalId)).status) === 2;
    cases.push({ case_id: "wrong_projected_weights", stage: "policy", expected: "fraud challenge succeeds",
        actual: `fraudulent=${weightFraud}; rejected=${weightRejected}`, rejected: Number(weightFraud),
        state_preserved: Number(weightRejected), passed: Number(weightFraud && weightRejected) });
    receipts.push(receiptRow("challenge_wrong_action", actionChallengeReceipt, { fraudulent: actionFraud }));
    receipts.push(receiptRow("challenge_wrong_weights", weightChallengeReceipt, { fraudulent: weightFraud }));

    const validProposal = await submitProposal(registry, proposer, base, proposerBond);
    receipts.push(receiptRow("propose_valid_control", validProposal.receipt, { proposalId: validProposal.proposalId }));
    await expectReject(cases, "proposal_replay", "inference", "StatementAlreadyUsed", () =>
        registry.connect(proposer).propose.staticCall(base, { value: proposerBond }));
    await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
    receipts.push(receiptRow("finalize_valid_control", await (await registry.finalize(validProposal.proposalId)).wait()));

    const mutatedCandidates = candidates.map(candidate => ({ ...candidate }));
    mutatedCandidates[0].latencyMs += 1;
    await expectReject(cases, "wrong_candidate_root", "routing", "InvalidCandidateMaterial", () =>
        router.bestScore.staticCall(snapshotId, mutatedCandidates, acceptedWeights, routeEpoch));
    const selected = await router.connect(proposer).selectRoute.staticCall(validProposal.proposalId,
        snapshotId, candidates, current, projected, routeEpoch);
    receipts.push(receiptRow("select_valid_control", await (await router.connect(proposer).selectRoute(
        validProposal.proposalId, snapshotId, candidates, current, projected, routeEpoch)).wait(),
    { routeDecisionHash: selected.routeDecisionHash, relayId: selected.relayId }));
    const wrongRelay = candidates.find(candidate => candidate.relayId !== selected.relayId);
    const fakeRouteHash = ethers.sha256(ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32","bytes32","bytes32","bytes32","bytes32","bytes32","int256","uint64"],
        [await router.ROUTE_DOMAIN(), validProposal.proposalId, snapshotId, vectorHash(acceptedWeights),
            wrongRelay.relayId, wrongRelay.adapterId, selected.selectedScore, routeEpoch]));
    await expectReject(cases, "wrong_selected_relay", "routing", "InvalidRouteStatus", () =>
        router.connect(proposer).dispatch.staticCall(fakeRouteHash, ethers.id("E3:payload")));

    const reporters = [reporter1.address, reporter2.address, reporter3.address];
    const receiver = await (await ethers.getContractFactory("CanonicalDestinationReceiver")).deploy(
        protocol.execution.sourceChainId, reporters, protocol.execution.reporterThreshold);
    await receiver.waitForDeployment();
    const harness = await (await ethers.getContractFactory("AttestedAdapterRouterHarness")).deploy(
        protocol.execution.destinationChainId, receiver.target, reporters,
        protocol.execution.reporterThreshold, protocol.execution.minimumDestinationConfirmations);
    await harness.waitForDeployment();
    const attestedAdapter = await ethers.getContractAt("CanonicalAttestedSourceAdapter", await harness.adapter());
    receipts.push(receiptRow("bind_destination_receiver", await (await receiver.bindSourceAdapter(
        attestedAdapter.target)).wait()));
    const app = await (await ethers.getContractFactory("CanonicalDestinationApplication")).deploy(receiver.target);
    await app.waitForDeployment();
    const requestKey = ethers.id("E3:destination-request");
    const value = ethers.id("E3:destination-value");
    const payload = app.interface.encodeFunctionData("applyValue", [requestKey, value]);
    const routeHash = ethers.id("E3:attested-route");
    const messageId = await harness.dispatch.staticCall(routeHash, ethers.keccak256(payload));
    receipts.push(receiptRow("dispatch_attested_control", await (await harness.dispatch(
        routeHash, ethers.keccak256(payload))).wait(), { messageId }));

    const sourceReceipt = ethers.id("E3:source-receipt");
    const sourceBlock = 100;
    const sourceDigest = await attestedAdapter.sourceAttestationDigest(messageId, sourceReceipt, sourceBlock);
    const insufficientSourceSignatures = await signQuorum(sourceDigest, [reporter1]);
    await expectReject(cases, "insufficient_reporter_quorum", "source_receipt", "InvalidAttestation", () =>
        attestedAdapter.confirmSource.staticCall(messageId, sourceReceipt, sourceBlock,
            insufficientSourceSignatures), async () => Number(await harness.status()) === 1);
    const sourceSignatures = await signQuorum(sourceDigest, [reporter1, reporter2]);
    await expectReject(cases, "wrong_source_receipt_binding", "source_receipt", "InvalidAttestation", () =>
        attestedAdapter.confirmSource.staticCall(messageId, ethers.id("E3:wrong-source-receipt"),
            sourceBlock, sourceSignatures), async () => Number(await harness.status()) === 1);
    receipts.push(receiptRow("confirm_valid_source", await (await attestedAdapter.confirmSource(
        messageId, sourceReceipt, sourceBlock, sourceSignatures)).wait()));

    const revertingPayload = app.interface.encodeFunctionData("applyValue", [ethers.ZeroHash, value]);
    const revertingDigest = await receiver.executionDigest(messageId, routeHash, app.target,
        ethers.keccak256(revertingPayload), sourceReceipt);
    const revertingSignatures = await signQuorum(revertingDigest, [reporter1, reporter2]);
    await expectReject(cases, "destination_revert", "destination_execution", "TargetExecutionFailed", () =>
        receiver.execute.staticCall(messageId, routeHash, app.target, revertingPayload,
            sourceReceipt, revertingSignatures), async () => (await receiver.executionReceipts(messageId)) === ethers.ZeroHash);

    const receiverDigest = await receiver.executionDigest(messageId, routeHash, app.target,
        ethers.keccak256(payload), sourceReceipt);
    const receiverSignatures = await signQuorum(receiverDigest, [reporter1, reporter3]);
    receipts.push(receiptRow("execute_valid_destination", await (await receiver.execute(
        messageId, routeHash, app.target, payload, sourceReceipt, receiverSignatures)).wait()));
    await expectReject(cases, "destination_replay", "destination_execution", "AlreadyExecuted", () =>
        receiver.execute.staticCall(messageId, routeHash, app.target, payload, sourceReceipt, receiverSignatures),
    async () => Number(await app.appliedCount()) === 1);

    const executionReceipt = await receiver.executionReceipts(messageId);
    const executionBlock = 200;
    const executionDigest = await attestedAdapter.destinationExecutionDigest(messageId,
        executionReceipt, executionBlock);
    const executionSignatures = await signQuorum(executionDigest, [reporter2, reporter3]);
    await expectReject(cases, "wrong_destination_receipt_binding", "destination_receipt",
        "InvalidAttestation", () => attestedAdapter.confirmDestinationExecution.staticCall(messageId,
            ethers.id("E3:wrong-destination-receipt"), executionBlock, executionSignatures),
    async () => Number(await harness.status()) === 2);
    receipts.push(receiptRow("confirm_valid_destination_execution",
        await (await attestedAdapter.confirmDestinationExecution(messageId, executionReceipt,
            executionBlock, executionSignatures)).wait()));

    const finalityReceipt = ethers.id("E3:destination-finality");
    const insufficient = protocol.execution.minimumDestinationConfirmations - 1;
    const insufficientDigest = await attestedAdapter.destinationFinalityDigest(messageId,
        finalityReceipt, executionBlock, insufficient);
    const insufficientSignatures = await signQuorum(insufficientDigest, [reporter1, reporter2]);
    await expectReject(cases, "insufficient_finality_depth", "destination_finality",
        "InsufficientFinality", () => attestedAdapter.confirmDestinationFinality.staticCall(messageId,
            finalityReceipt, executionBlock, insufficient, insufficientSignatures),
    async () => Number(await harness.status()) === 3);
    const finalityDigest = await attestedAdapter.destinationFinalityDigest(messageId,
        finalityReceipt, executionBlock, protocol.execution.minimumDestinationConfirmations);
    receipts.push(receiptRow("confirm_valid_destination_finality",
        await (await attestedAdapter.confirmDestinationFinality(messageId, finalityReceipt,
            executionBlock, protocol.execution.minimumDestinationConfirmations,
            await signQuorum(finalityDigest, [reporter1, reporter2]))).wait()));

    const expectedCases = protocol.cases.map(item => item.id);
    const observedCases = cases.map(item => item.case_id);
    const coverageComplete = expectedCases.length === observedCases.length
        && expectedCases.every(id => observedCases.includes(id));
    const allPassed = coverageComplete && cases.every(item => item.passed === 1)
        && Number(await harness.status()) === 4;
    const evidence = {
        schemaVersion: 1, protocolVersion: protocol.protocolVersion, runId,
        createdAtUtc: new Date().toISOString(),
        execution: { ...protocol.execution, actualChainId: Number((await ethers.provider.getNetwork()).chainId) },
        source: { protocolFile: path.relative(ROOT, protocolFile), protocolSha256: sha256File(protocolFile),
            actorFile: path.relative(ROOT, actorFile), actorSha256: sha256File(actorFile),
            modelCommitmentSha256: model.modelCommitmentSha256,
            e0Audit: path.join("evidence", "e2e-e0", protocol.source.e0RunId, "audit.json") },
        contracts: { inference: inference.target, policy: policy.target, registry: registry.target,
            router: router.target, relayAdapter: relayAdapter.target, receiver: receiver.target,
            attestedAdapter: attestedAdapter.target, destinationApplication: app.target },
        positiveControl: { finalizedInferenceProposal: validProposal.proposalId,
            selectedRelay: selected.relayId, routeDecisionHash: selected.routeDecisionHash,
            destinationMessageId: messageId, destinationApplicationAppliedCount: await app.appliedCount(),
            destinationLifecycleStatus: await harness.status() },
        cases, receipts,
        checks: { coverageComplete, allCasesPassed: cases.every(item => item.passed === 1),
            positiveControlFinalized: Number(await harness.status()) === 4 },
        decision: allPassed ? "E3_CANONICAL_ADVERSARIAL_CAMPAIGN_PASS"
            : "E3_CANONICAL_ADVERSARIAL_CAMPAIGN_FAIL",
        trustBoundary: "Receipt mismatches are rejected because signatures bind the expected digest. A threshold of colluding authorized reporters can still attest a false external fact; this profile is not a light client.",
    };
    fs.writeFileSync(path.join(outputDir, "cases.csv"), csv(cases));
    writeJson(path.join(outputDir, "receipts.json"), receipts);
    writeJson(path.join(outputDir, "evidence.json"), evidence);
    writeChecksums(outputDir, runId);
    console.log(`E3 evidence written to ${outputDir}`);
    for (const item of cases) console.log(`  ${item.case_id}: ${item.passed ? "PASS" : "FAIL"}`);
    console.log(`  Decision: ${evidence.decision}`);
    if (!allPassed) process.exitCode = 2;
}

main().catch(error => {
    console.error(`E3 adversarial campaign failed: ${error.stack || error.message}`);
    process.exitCode = 1;
});
