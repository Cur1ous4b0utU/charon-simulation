"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ethers } = require("hardhat");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { SCALE, projectWeightsFixed } = require("./lib/canonical-fixed-actor");
const { vectorHash, buildInferenceTrace } = require("./lib/optimistic-fixed-inference");
const { buildAvailabilityArtifact } = require("./lib/inference-data-availability");

const ROOT = path.resolve(__dirname, "..");
function argument(name, fallback = null) { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; }
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function writeJson(file, value) { fs.writeFileSync(file, JSON.stringify(value, (_, x) => typeof x === "bigint" ? x.toString() : x, 2) + "\n"); }
function row(operation, receipt, extra = {}) { return { operation, gasUsed: receipt.gasUsed, transactionHash: receipt.hash, ...extra }; }
function bps(value) { return Math.max(0, Math.min(10_000, Math.round(value * 10_000))); }

async function main() {
    const shouldRun = process.argv.includes("--run"); const runId = argument("run-id", "e2-vertical-slice-local-canonical-01");
    const outputDir = path.resolve(argument("output-dir", path.join(ROOT, "evidence", "e2e-e2", runId)));
    const actorFile = path.join(ROOT, "evidence", "e2e-e0", "e0-fixed-actor-canonical-01", "models", "algorithm-seed-351.fixed.json");
    const sourceArtifactFile = path.join(ROOT, "evidence", "e2e-e1b", "e1b-optimistic-inference-local-02", "data-availability-artifact.json");
    const configFile = path.join(ROOT, "configs", "protocol-v2.9.4-locked-final-evaluation.json");
    const model = readJson(actorFile); const oldArtifact = readJson(sourceArtifactFile);
    const trace = buildInferenceTrace(model, oldArtifact.observation.map(value => Number(value) / Number(SCALE)));
    const availability = buildAvailabilityArtifact(model, trace);
    const config = loadProtocolConfig(configFile, ROOT); const v27 = readJson(path.join(ROOT, config.sourceGateProtocol));
    const workload = generateV27Workload(v27, "E2-CANONICAL:501", "persistent_blocks", "trace_grounded", 1600, 100);
    const routeEpoch = 10; const sourceRelays = workload.requests[100].relays;

    console.log(`CHARON E2 local vertical-slice preflight for ${runId}`);
    console.log(`  Actor:      seed=${model.sourceAlgorithmSeed}; ${model.parameterCount} parameters`);
    console.log(`  Candidates: ${sourceRelays.length} trace-grounded relays from diagnostic workload E2:501`);
    console.log("  Path:       finalized E1B decision -> candidate root -> causal gate -> route -> adapter -> finality");
    console.log(`  Output:     ${outputDir}`);
    if (!shouldRun) { console.log("Preflight passed. Add --run to execute the local contracts."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite E2 evidence: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const [owner, proposer] = await ethers.getSigners(); const proposerBond = ethers.parseEther("0.01");
    const inference = await (await ethers.getContractFactory("FixedPointInferenceVerifier")).deploy();
    const policy = await (await ethers.getContractFactory("FixedPointPolicyVerifier")).deploy();
    const registry = await (await ethers.getContractFactory("OptimisticInferenceRegistryV2")).deploy(
        inference.target, policy.target, proposerBond, ethers.parseEther("0.001"), 1000, 20);
    const router = await (await ethers.getContractFactory("CanonicalCandidateRouter")).deploy(registry.target);
    const adapter = await (await ethers.getContractFactory("CanonicalRelayAdapterMock")).deploy(router.target);
    await Promise.all([inference.waitForDeployment(), policy.waitForDeployment(), registry.waitForDeployment(),
        router.waitForDeployment(), adapter.waitForDeployment()]);
    const receipts = [];
    receipts.push(row("authorize_model", await (await registry.authorizeModel(
        `0x${model.modelCommitmentSha256}`, trace.modelTree.modelNeuronRoot)).wait()));
    const adapterId = ethers.id("CHARON_LOCAL_CANONICAL_ADAPTER_V1");
    receipts.push(row("authorize_adapter", await (await router.authorizeAdapter(adapterId, adapter.target)).wait()));

    const candidates = sourceRelays.map(relay => ({ relayId: ethers.id(`CHARON_RELAY:${relay.name}`), adapterId,
        securityBps: bps(relay.security), latencyMs: Math.round(relay.latencyMs), costGwei: Math.round(relay.gasGwei),
        loadBps: bps(relay.load), reliabilityBps: bps(relay.reliability), metricEpoch: routeEpoch - 1,
        eligible: relay.registered && relay.heartbeatValid && relay.administrativelyEnabled && relay.telemetryAvailable }))
        .sort((a,b) => BigInt(a.relayId) < BigInt(b.relayId) ? -1 : 1);
    const snapshotId = ethers.id("CHARON_E2_CANONICAL_SNAPSHOT_01");
    const recordRoot = await router.candidateRecordRoot(candidates);
    const snapshot = { root: ethers.ZeroHash, substrateAdapterId: adapterId, version: 1,
        sourceChainId: 84532, destinationChainId: 11155111, validFrom: 1, validUntil: 100,
        maximumStaleness: 5, authorized: true };
    snapshot.root = await router.computeSnapshotRoot(recordRoot, adapterId, 1, 84532, 11155111, 1, 100, 5);
    receipts.push(row("authorize_candidate_snapshot", await (await router.authorizeSnapshot(snapshotId, snapshot)).wait()));

    const current = [20n,28n,28n,12n,12n].map(value => value * SCALE);
    const projected = projectWeightsFixed(current.map(value => Number(value) / Number(SCALE)), trace.action).quantizedWeights;
    const [holdScore] = await router.bestScore(snapshotId, candidates, current, routeEpoch);
    const [proposedScore] = await router.bestScore(snapshotId, candidates, projected, routeEpoch);
    const degradation = 5_000_000n; const accepted = proposedScore >= holdScore - degradation;
    const acceptedWeights = accepted ? projected : current;
    const proposalInput = { canonicalModelCommitment: `0x${model.modelCommitmentSha256}`,
        canonicalInferenceHash: ethers.id("E2-CANONICAL-INFERENCE"), contextualInferenceHash: ethers.id("E2-CONTEXTUAL-INFERENCE"),
        observationVectorHash: trace.observationHash, layerOutputHashes: trace.layerOutputHashes,
        actionVectorHash: trace.actionVectorHash, currentWeightHash: vectorHash(current),
        projectedWeightHash: vectorHash(projected), acceptedWeightHash: vectorHash(acceptedWeights),
        holdExpectedScore: holdScore, proposedExpectedScore: proposedScore, maximumDegradation: degradation, accepted,
        dataArtifactHash: availability.artifactHash, dataChunkRoot: availability.root,
        dataChunkCount: availability.chunkCount, dataByteLength: availability.byteLength };
    const proposalId = await registry.connect(proposer).propose.staticCall(proposalInput, { value: proposerBond });
    receipts.push(row("propose_bound_inference", await (await registry.connect(proposer).propose(
        proposalInput, { value: proposerBond })).wait(), { proposalId }));
    await ethers.provider.send("hardhat_mine", [ethers.toQuantity(1001)]);
    receipts.push(row("finalize_bound_inference", await (await registry.finalize(proposalId)).wait()));

    const selected = await router.connect(proposer).selectRoute.staticCall(proposalId, snapshotId, candidates, current, projected, routeEpoch);
    receipts.push(row("select_deterministic_route", await (await router.connect(proposer).selectRoute(
        proposalId, snapshotId, candidates, current, projected, routeEpoch)).wait(),
    { routeDecisionHash: selected.routeDecisionHash, relayId: selected.relayId, adapterId: selected.adapterId, score: selected.selectedScore }));
    const payloadHash = ethers.id("E2-CANONICAL-PAYLOAD");
    const messageId = await router.connect(proposer).dispatch.staticCall(selected.routeDecisionHash, payloadHash);
    receipts.push(row("dispatch_adapter", await (await router.connect(proposer).dispatch(selected.routeDecisionHash, payloadHash)).wait(), { messageId }));
    receipts.push(row("confirm_source", await (await adapter.confirmSource(selected.routeDecisionHash, ethers.id("E2-SOURCE-RECEIPT"))).wait()));
    receipts.push(row("execute_destination", await (await adapter.executeDestination(selected.routeDecisionHash, ethers.id("E2-DESTINATION-EXECUTION"))).wait()));
    receipts.push(row("finalize_destination", await (await adapter.finalizeDestination(selected.routeDecisionHash, ethers.id("E2-DESTINATION-FINALITY"))).wait()));
    const finalRoute = await router.getRoute(selected.routeDecisionHash);

    const evidence = { schemaVersion: 1, protocolVersion: "charon-e2-local-vertical-slice-v1", runId,
        createdAtUtc: new Date().toISOString(), execution: { network: "hardhat", chainId: 31337,
            sourceChainId: 84532, destinationChainId: 11155111, diagnosticWorkloadSeed: 501 },
        source: { actorFile: path.relative(ROOT, actorFile), actorFileSha256: sha256File(actorFile),
            configFile: path.relative(ROOT, configFile), configFileSha256: sha256File(configFile) },
        contracts: { inference: inference.target, policy: policy.target, registry: registry.target,
            router: router.target, adapter: adapter.target },
        policy: { proposalId, currentWeights: current, projectedWeights: projected, acceptedWeights,
            holdScore, proposedScore, degradation, accepted },
        candidateSnapshot: { snapshotId, recordRoot, ...snapshot, candidates },
        route: { routeDecisionHash: selected.routeDecisionHash, relayId: selected.relayId,
            adapterId: selected.adapterId, score: selected.selectedScore, messageId,
            finalStatus: Number(finalRoute.status), sourceReceiptHash: finalRoute.sourceReceiptHash,
            destinationReceiptHash: finalRoute.destinationReceiptHash, finalityReceiptHash: finalRoute.finalityReceiptHash },
        receipts, decision: finalRoute.status === 5n ? "E2_LOCAL_VERTICAL_SLICE_PASS" : "E2_LOCAL_VERTICAL_SLICE_FAIL",
        claimBoundary: "Local deterministic adapter interface and lifecycle; not an independent public-provider or chain-finality measurement." };
    writeJson(path.join(outputDir, "evidence.json"), evidence); writeJson(path.join(outputDir, "receipts.json"), receipts);
    console.log(`E2 evidence written to ${outputDir}`);
    console.log(`  Selected relay: ${selected.relayId}; score=${selected.selectedScore}`);
    console.log(`  Message: ${messageId}; final status=${finalRoute.status}`);
    for (const item of receipts.slice(-6)) console.log(`  ${item.operation}: gas=${item.gasUsed}`);
    console.log(`  Decision: ${evidence.decision}`);
}

main().catch(error => { console.error(`E2 collector failed: ${error.stack || error.message}`); process.exitCode = 1; });
