"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ethers } = require("hardhat");
const { SCALE, quantize, projectWeightsFixed } = require("./lib/canonical-fixed-actor");
const {
    vectorHash, buildInferenceTrace, buildNeuronChallenge,
} = require("./lib/optimistic-fixed-inference");
const { buildAvailabilityArtifact } = require("./lib/inference-data-availability");

const ROOT = path.resolve(__dirname, "..");
const ABI = ethers.AbiCoder.defaultAbiCoder();

function argument(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function writeJson(file, value) {
    fs.writeFileSync(file, JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item, 2) + "\n");
}
function contextHash(label, sequence, trace) {
    return ethers.sha256(ABI.encode(["string", "uint256", "bytes32", "bytes32", "bytes32"],
        [label, sequence, trace.modelTree.modelBindingHash, trace.observationHash, trace.actionVectorHash]));
}
function receiptRow(operation, receipt, extra = {}) {
    return { operation, gasUsed: receipt.gasUsed, transactionHash: receipt.hash, ...extra };
}

async function main() {
    const shouldRun = process.argv.includes("--run");
    const runId = argument("run-id", "e1b-revision2-local-canonical-01");
    const outputDir = path.resolve(argument("output-dir", path.join(ROOT, "evidence", "e2e-e1b", runId)));
    const actorFile = path.resolve(argument("actor-file", path.join(ROOT, "evidence", "e2e-e0",
        "e0-fixed-actor-canonical-01", "models", "algorithm-seed-351.fixed.json")));
    const sourceArtifactFile = path.resolve(argument("source-artifact", path.join(ROOT, "evidence", "e2e-e1b",
        "e1b-optimistic-inference-local-02", "data-availability-artifact.json")));
    if (!fs.existsSync(actorFile) || !fs.existsSync(sourceArtifactFile)) throw new Error("Missing E0 actor or E1B source artifact");
    const model = readJson(actorFile); const sourceArtifact = readJson(sourceArtifactFile);
    // The revision-1 DA artifact stores canonical Q=1e9 integers, whereas
    // buildInferenceTrace accepts the original finite observation values.
    const observation = sourceArtifact.observation.map(value => Number(value) / Number(SCALE));
    const trace = buildInferenceTrace(model, observation);
    const availability = buildAvailabilityArtifact(model, trace);
    const currentWeights = [20n,28n,28n,12n,12n].map(value => value * SCALE);
    const projectedWeights = projectWeightsFixed(currentWeights.map(value => Number(value) / Number(SCALE)),
        trace.action).quantizedWeights;
    const holdExpectedScore = quantize(0.5);
    const proposedExpectedScore = quantize(0.496);
    const maximumDegradation = quantize(0.005);
    const accepted = proposedExpectedScore >= holdExpectedScore - maximumDegradation;
    const acceptedWeights = accepted ? projectedWeights : currentWeights;

    console.log(`CHARON E1B revision-2 evidence preflight for ${runId}`);
    console.log(`  Actor:       seed=${model.sourceAlgorithmSeed}; ${model.parameterCount} fixed parameters`);
    console.log(`  Model tree:  ${trace.modelTree.blocks.length} neuron blocks; depth=${trace.modelTree.layers.length - 1}`);
    console.log(`  DA artifact: ${availability.byteLength} bytes; ${availability.chunkCount} x 1024-byte chunks`);
    console.log("  Operations:  policy proof, semantic reveals, chunk reveal, fraud, unavailable-data slashing");
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  local only; no validation/final seeds or public-testnet transactions");
    if (!shouldRun) {
        console.log("Preflight passed. No contract was deployed and no evidence was written (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite E1B revision-2 evidence: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const [owner, proposer, challenger] = await ethers.getSigners();
    const proposerBond = ethers.parseEther("0.01"); const challengerBond = ethers.parseEther("0.001");
    const challengeBlocks = 2000; const responseBlocks = 20;
    const inference = await (await ethers.getContractFactory("FixedPointInferenceVerifier")).deploy();
    const inferenceDeploy = await inference.deploymentTransaction().wait();
    const policy = await (await ethers.getContractFactory("FixedPointPolicyVerifier")).deploy();
    const policyDeploy = await policy.deploymentTransaction().wait();
    const registry = await (await ethers.getContractFactory("OptimisticInferenceRegistryV2")).deploy(
        inference.target, policy.target, proposerBond, challengerBond, challengeBlocks, responseBlocks);
    const registryDeploy = await registry.deploymentTransaction().wait();
    const authorization = await (await registry.connect(owner).authorizeModel(
        `0x${model.modelCommitmentSha256}`, trace.modelTree.modelNeuronRoot)).wait();
    const receipts = [receiptRow("deploy_inference_verifier", inferenceDeploy),
        receiptRow("deploy_policy_verifier", policyDeploy), receiptRow("deploy_registry_v2", registryDeploy),
        receiptRow("authorize_model", authorization)];

    function input(label, sequence, overrides = {}) {
        return {
            canonicalModelCommitment: `0x${model.modelCommitmentSha256}`,
            canonicalInferenceHash: contextHash(`${label}:canonical`, sequence, trace),
            contextualInferenceHash: contextHash(`${label}:contextual`, sequence, trace),
            observationVectorHash: trace.observationHash,
            layerOutputHashes: trace.layerOutputHashes,
            actionVectorHash: trace.actionVectorHash,
            currentWeightHash: vectorHash(currentWeights),
            projectedWeightHash: vectorHash(projectedWeights),
            acceptedWeightHash: vectorHash(acceptedWeights),
            holdExpectedScore, proposedExpectedScore, maximumDegradation, accepted,
            dataArtifactHash: availability.artifactHash,
            dataChunkRoot: availability.root,
            dataChunkCount: availability.chunkCount,
            dataByteLength: availability.byteLength,
            ...overrides,
        };
    }
    async function propose(label, sequence, overrides = {}) {
        const proposalInput = input(label, sequence, overrides);
        const proposalId = await registry.connect(proposer).propose.staticCall(proposalInput, { value: proposerBond });
        const receipt = await (await registry.connect(proposer).propose(proposalInput, { value: proposerBond })).wait();
        receipts.push(receiptRow(`propose_${label}`, receipt, { proposalId }));
        return proposalId;
    }
    const policyChallenge = { currentWeights, action: trace.action, projectedWeights, acceptedWeights };

    const validId = await propose("valid", 1);
    const validPolicyFraud = await registry.connect(challenger).challengePolicy.staticCall(
        validId, policyChallenge, { value: challengerBond });
    const validPolicyReceipt = await (await registry.connect(challenger).challengePolicy(
        validId, policyChallenge, { value: challengerBond })).wait();
    receipts.push(receiptRow("challenge_valid_policy", validPolicyReceipt, { fraudulent: validPolicyFraud }));

    const actionRequest = await (await registry.connect(challenger).requestSemanticAvailability(
        validId, 4, 0, 0, 0, { value: challengerBond })).wait();
    receipts.push(receiptRow("request_action_preimage", actionRequest));
    const actionResponse = await (await registry.connect(proposer).respondVectorAvailability(validId, trace.action)).wait();
    receipts.push(receiptRow("reveal_action_preimage", actionResponse));

    const neuron = buildNeuronChallenge(trace, 1, 5);
    const neuronRequest = await (await registry.connect(challenger).requestSemanticAvailability(
        validId, 5, neuron.layerIndex, neuron.neuronIndex, neuron.modelLeafIndex,
        { value: challengerBond })).wait();
    receipts.push(receiptRow("request_neuron_preimage", neuronRequest));
    const neuronResponse = await (await registry.connect(proposer).respondNeuronAvailability(
        validId, neuron.layerIndex, neuron.neuronIndex, neuron.relu, neuron.bias,
        neuron.neuronWeights, neuron.modelLeafIndex, neuron.modelProof)).wait();
    receipts.push(receiptRow("reveal_neuron_preimage", neuronResponse));

    const chunk = availability.challenge(availability.chunkCount - 1);
    const chunkRequest = await (await registry.connect(challenger).requestAvailability(
        validId, chunk.chunkIndex, { value: challengerBond })).wait();
    receipts.push(receiptRow("request_last_artifact_chunk", chunkRequest));
    const chunkResponse = await (await registry.connect(proposer).respondAvailability(
        validId, chunk.chunk, chunk.proof)).wait();
    receipts.push(receiptRow("reveal_last_artifact_chunk", chunkResponse));

    const wrongProjected = [...projectedWeights]; wrongProjected[0] += 1n; wrongProjected[1] -= 1n;
    const wrongId = await propose("projection_fraud", 2, {
        projectedWeightHash: vectorHash(wrongProjected), acceptedWeightHash: vectorHash(wrongProjected),
    });
    const wrongChallenge = { currentWeights, action: trace.action,
        projectedWeights: wrongProjected, acceptedWeights: wrongProjected };
    const projectionFraud = await registry.connect(challenger).challengePolicy.staticCall(
        wrongId, wrongChallenge, { value: challengerBond });
    const projectionReceipt = await (await registry.connect(challenger).challengePolicy(
        wrongId, wrongChallenge, { value: challengerBond })).wait();
    receipts.push(receiptRow("challenge_projection_fraud", projectionReceipt, { fraudulent: projectionFraud }));

    const unavailableId = await propose("unavailable", 3);
    const unavailableRequest = await (await registry.connect(challenger).requestSemanticAvailability(
        unavailableId, 0, 0, 0, 0, { value: challengerBond })).wait();
    receipts.push(receiptRow("request_unavailable_observation", unavailableRequest));
    await ethers.provider.send("hardhat_mine", [ethers.toQuantity(responseBlocks + 1)]);
    const expiryReceipt = await (await registry.expireAvailability(unavailableId)).wait();
    receipts.push(receiptRow("expire_unavailable_observation", expiryReceipt));
    const unavailableRejected = (await registry.getProposal(unavailableId)).status === 2n;

    const evidence = {
        schemaVersion: 1, protocolVersion: "charon-e2e-e1b-revision2-v1", runId,
        createdAtUtc: new Date().toISOString(), execution: { network: "hardhat", chainId: 31337 },
        source: { actorFile: path.relative(ROOT, actorFile), actorFileSha256: sha256File(actorFile),
            sourceArtifactFile: path.relative(ROOT, sourceArtifactFile), sourceArtifactSha256: sha256File(sourceArtifactFile),
            modelCommitmentSha256: model.modelCommitmentSha256 },
        commitments: { parameterCount: model.parameterCount, neuronBlocks: trace.modelTree.blocks.length,
            modelNeuronRoot: trace.modelTree.modelNeuronRoot, artifactHash: availability.artifactHash,
            artifactChunkRoot: availability.root, artifactBytes: availability.byteLength,
            artifactChunks: availability.chunkCount, currentWeightHash: vectorHash(currentWeights),
            projectedWeightHash: vectorHash(projectedWeights), acceptedWeightHash: vectorHash(acceptedWeights) },
        policy: { currentWeights, action: trace.action, projectedWeights, acceptedWeights,
            holdExpectedScore, proposedExpectedScore, maximumDegradation, accepted,
            scoreBindingBoundary: "Committed scalar gate scores; E2 must recompute them from authenticated telemetry and candidate state." },
        contracts: { inferenceVerifier: inference.target, policyVerifier: policy.target, registry: registry.target,
            proposer: proposer.address, challenger: challenger.address, proposerBondWei: proposerBond,
            challengerBondWei: challengerBond, challengeWindowBlocks: challengeBlocks, responseBlocks },
        checks: { validPolicyFraudulent: validPolicyFraud, projectionFraudDetected: projectionFraud,
            unavailableProposalRejected: unavailableRejected }, receipts,
        decision: !validPolicyFraud && projectionFraud && unavailableRejected
            ? "E1B_REVISION2_LOCAL_TRUST_BINDINGS_PASS" : "E1B_REVISION2_LOCAL_TRUST_BINDINGS_FAIL",
        remainingBoundary: ["Causal recomputation of gate scores", "Candidate authorization and route selection",
            "Adapter dispatch and destination finality"],
    };
    writeJson(path.join(outputDir, "evidence.json"), evidence);
    writeJson(path.join(outputDir, "receipts.json"), receipts);
    fs.writeFileSync(path.join(outputDir, "canonical-inference-artifact.bin"), availability.bytes);
    writeJson(path.join(outputDir, "policy-challenge.json"), policyChallenge);
    console.log(`E1B revision-2 evidence written to ${outputDir}`);
    console.log(`  Artifact: ${availability.byteLength} bytes, ${availability.chunkCount} chunks`);
    for (const row of receipts.filter(item => /challenge|request|reveal|expire/.test(item.operation))) {
        console.log(`  ${row.operation}: gas=${row.gasUsed}`);
    }
    console.log(`  Decision: ${evidence.decision}`);
}

main().catch(error => { console.error(`E1B revision-2 collector failed: ${error.stack || error.message}`); process.exitCode = 1; });
