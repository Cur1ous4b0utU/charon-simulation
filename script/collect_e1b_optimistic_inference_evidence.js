"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ethers } = require("hardhat");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const {
    validateV28Config, V28CumulativeSacEnvironment,
} = require("./lib/v28-cumulative-sac-environment");
const {
    buildInferenceTrace, buildNeuronChallenge, buildActionChallenge,
    withFraudulentNeuronOutput, withFraudulentAction,
    neuronClaimIsFraudulent, actionClaimIsFraudulent,
} = require("./lib/optimistic-fixed-inference");

const ROOT = path.resolve(__dirname, "..");
const ABI = ethers.AbiCoder.defaultAbiCoder();

function argument(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function sha256File(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function writeJson(file, value) {
    fs.writeFileSync(file, JSON.stringify(value, (_, item) =>
        typeof item === "bigint" ? item.toString() : item, 2) + "\n");
}

function statementHash(label, trace, sequence) {
    return ethers.sha256(ABI.encode(
        ["string", "uint256", "bytes32", "bytes32", "bytes32", "uint256"],
        [label, sequence, trace.modelTree.modelBindingHash,
            trace.observationHash, trace.actionVectorHash, sequence],
    ));
}

function proposalInput(trace, label, sequence) {
    return {
        canonicalModelCommitment: `0x${trace.model.modelCommitmentSha256}`,
        canonicalInferenceHash: statementHash(`${label}:canonical`, trace, sequence),
        contextualInferenceHash: statementHash(`${label}:contextual`, trace, sequence),
        observationVectorHash: trace.observationHash,
        layerOutputHashes: trace.layerOutputHashes,
        actionVectorHash: trace.actionVectorHash,
        dataAvailabilityArtifactHash: `0x${trace.dataAvailabilityArtifactHash}`,
    };
}

async function submitProposal(registry, proposer, input, proposerBond) {
    const proposalId = await registry.connect(proposer).propose.staticCall(input, { value: proposerBond });
    const receipt = await (await registry.connect(proposer).propose(input, { value: proposerBond })).wait();
    return { proposalId, gasUsed: receipt.gasUsed, transactionHash: receipt.hash };
}

async function main() {
    const shouldRun = process.argv.includes("--run");
    const runId = argument("run-id", "e1b-optimistic-inference-local-01");
    const actorSeed = Number(argument("actor-seed", "351"));
    const diagnosticSeed = Number(argument("diagnostic-seed", "403"));
    const outputDir = path.resolve(argument("output-dir",
        path.join(ROOT, "evidence", "e2e-e1b", runId)));
    const e0ConfigFile = path.join(ROOT, "configs", "e2e-canonical-runtime-v1.json");
    const e0 = readJson(e0ConfigFile);
    const actorFile = path.join(ROOT, "evidence", "e2e-e0", "e0-fixed-actor-canonical-01",
        "models", `algorithm-seed-${actorSeed}.fixed.json`);
    const evaluation = loadProtocolConfig(path.join(ROOT, e0.source.evaluationConfig), ROOT);
    const v27 = readJson(path.join(ROOT, evaluation.sourceGateProtocol));
    const sourceGate = readJson(path.join(ROOT, evaluation.sourcePassedGate));
    validateV28Config(evaluation, v27, sourceGate);
    if (!fs.existsSync(actorFile)) throw new Error(`Missing canonical fixed actor: ${actorFile}`);
    const model = readJson(actorFile);

    console.log(`CHARON E1B optimistic fixed-inference evidence preflight for ${runId}`);
    console.log(`  Canonical actor: seed=${actorSeed}; ${model.parameterCount} parameters`);
    console.log(`  Model format:    ${model.modelFormat}; Q=${model.fixedPoint.scale}`);
    console.log(`  Diagnostic seed: ${diagnosticSeed} (not validation/final)`);
    console.log("  Adjudication:    3 dense-neuron layers + final tanh action");
    console.log(`  Output:          ${outputDir}`);
    console.log("  Claim boundary:  optimistic arithmetic trace; DA and MAUT projection/gate remain open");
    if (!shouldRun) {
        console.log("Preflight passed. No contracts were deployed and no evidence was written (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite E1B evidence: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const workload = generateV27Workload(v27, `E1B:${diagnosticSeed}`,
        "persistent_blocks", "trace_grounded", 1600, 100);
    const environment = new V28CumulativeSacEnvironment({
        config: evaluation, v27Protocol: v27, sourceGate, workload,
    });
    const observation = environment.reset().state;
    const trace = buildInferenceTrace(model, observation);
    const validChallenges = [
        buildNeuronChallenge(trace, 0, 0),
        buildNeuronChallenge(trace, 1, 0),
        buildNeuronChallenge(trace, 2, 0),
    ];
    const validAction = buildActionChallenge(trace);
    if (validChallenges.some(challenge => neuronClaimIsFraudulent(trace, challenge))) {
        throw new Error("Canonical trace unexpectedly contains neuron fraud");
    }
    if (actionClaimIsFraudulent(trace, validAction)) {
        throw new Error("Canonical trace unexpectedly contains action fraud");
    }

    const fraudulentNeuronTrace = withFraudulentNeuronOutput(trace, 1, 5, 1n);
    const fraudulentNeuronChallenge = buildNeuronChallenge(fraudulentNeuronTrace, 1, 5);
    const fraudulentActionTrace = withFraudulentAction(trace, 2, 1n);
    const fraudulentActionChallenge = buildActionChallenge(fraudulentActionTrace);
    if (!neuronClaimIsFraudulent(fraudulentNeuronTrace, fraudulentNeuronChallenge)) {
        throw new Error("Injected neuron fraud was not detected off chain");
    }
    if (!actionClaimIsFraudulent(fraudulentActionTrace, fraudulentActionChallenge)) {
        throw new Error("Injected action fraud was not detected off chain");
    }

    const [owner, proposer, challenger] = await ethers.getSigners();
    const proposerBond = ethers.parseEther("0.01");
    const challengerBond = ethers.parseEther("0.001");
    const challengeBlocks = 1000;
    const verifier = await (await ethers.getContractFactory("FixedPointInferenceVerifier")).deploy();
    const verifierDeployment = await verifier.deploymentTransaction().wait();
    const registry = await (await ethers.getContractFactory("OptimisticInferenceRegistry")).deploy(
        verifier.target, proposerBond, challengerBond, challengeBlocks,
    );
    const registryDeployment = await registry.deploymentTransaction().wait();
    const authorization = await (await registry.connect(owner).authorizeModel(
        `0x${model.modelCommitmentSha256}`, trace.modelTree.modelNeuronRoot,
    )).wait();

    const receipts = [{ operation: "deploy_verifier", gasUsed: verifierDeployment.gasUsed,
        transactionHash: verifierDeployment.hash },
    { operation: "deploy_registry", gasUsed: registryDeployment.gasUsed,
        transactionHash: registryDeployment.hash },
    { operation: "authorize_model", gasUsed: authorization.gasUsed,
        transactionHash: authorization.hash }];

    const validProposal = await submitProposal(registry, proposer,
        proposalInput(trace, "valid", 1), proposerBond);
    receipts.push({ operation: "propose_valid", ...validProposal });
    for (let layer = 0; layer < validChallenges.length; layer++) {
        const transaction = await registry.connect(challenger).challengeNeuron(
            validProposal.proposalId, validChallenges[layer], { value: challengerBond });
        const receipt = await transaction.wait();
        receipts.push({ operation: `challenge_valid_neuron_layer_${layer}`, gasUsed: receipt.gasUsed,
            transactionHash: receipt.hash, fraudulent: false });
    }
    const validActionReceipt = await (await registry.connect(challenger).challengeAction(
        validProposal.proposalId, validAction.linearOutput, validAction.action,
        { value: challengerBond },
    )).wait();
    receipts.push({ operation: "challenge_valid_action", gasUsed: validActionReceipt.gasUsed,
        transactionHash: validActionReceipt.hash, fraudulent: false });

    const fraudNeuronProposal = await submitProposal(registry, proposer,
        proposalInput(fraudulentNeuronTrace, "fraud-neuron", 2), proposerBond);
    receipts.push({ operation: "propose_fraud_neuron", ...fraudNeuronProposal });
    const fraudNeuronDetected = await registry.connect(challenger).challengeNeuron.staticCall(
        fraudNeuronProposal.proposalId, fraudulentNeuronChallenge, { value: challengerBond });
    const fraudNeuronReceipt = await (await registry.connect(challenger).challengeNeuron(
        fraudNeuronProposal.proposalId, fraudulentNeuronChallenge, { value: challengerBond })).wait();
    receipts.push({ operation: "challenge_fraud_neuron", gasUsed: fraudNeuronReceipt.gasUsed,
        transactionHash: fraudNeuronReceipt.hash, fraudulent: fraudNeuronDetected });

    const fraudActionProposal = await submitProposal(registry, proposer,
        proposalInput(fraudulentActionTrace, "fraud-action", 3), proposerBond);
    receipts.push({ operation: "propose_fraud_action", ...fraudActionProposal });
    const fraudActionDetected = await registry.connect(challenger).challengeAction.staticCall(
        fraudActionProposal.proposalId, fraudulentActionChallenge.linearOutput,
        fraudulentActionChallenge.action, { value: challengerBond });
    const fraudActionReceipt = await (await registry.connect(challenger).challengeAction(
        fraudActionProposal.proposalId, fraudulentActionChallenge.linearOutput,
        fraudulentActionChallenge.action, { value: challengerBond })).wait();
    receipts.push({ operation: "challenge_fraud_action", gasUsed: fraudActionReceipt.gasUsed,
        transactionHash: fraudActionReceipt.hash, fraudulent: fraudActionDetected });

    await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
    const finalizeReceipt = await (await registry.finalize(validProposal.proposalId)).wait();
    receipts.push({ operation: "finalize_valid", gasUsed: finalizeReceipt.gasUsed,
        transactionHash: finalizeReceipt.hash });

    const evidence = {
        schemaVersion: 1,
        protocolVersion: "charon-e2e-e1b-optimistic-inference-v1",
        runId,
        createdAtUtc: new Date().toISOString(),
        execution: { network: "hardhat", chainId: Number((await ethers.provider.getNetwork()).chainId),
            diagnosticSeed, scheduleFamily: "persistent_blocks", relayProfile: "trace_grounded" },
        source: { actorSeed, actorFile: path.relative(ROOT, actorFile), actorFileSha256: sha256File(actorFile),
            modelCommitmentSha256: model.modelCommitmentSha256,
            e0Config: path.relative(ROOT, e0ConfigFile), e0ConfigSha256: sha256File(e0ConfigFile) },
        commitment: { parameterCount: model.parameterCount, neuronBlocks: trace.modelTree.blocks.length,
            merkleDepth: trace.modelTree.layers.length - 1,
            modelNeuronRoot: trace.modelTree.modelNeuronRoot,
            modelBindingHash: trace.modelTree.modelBindingHash,
            observationVectorHash: trace.observationHash,
            layerOutputHashes: trace.layerOutputHashes,
            actionVectorHash: trace.actionVectorHash,
            dataAvailabilityArtifactHash: `0x${trace.dataAvailabilityArtifactHash}` },
        contracts: { verifier: verifier.target, registry: registry.target,
            proposer: proposer.address, challenger: challenger.address,
            proposerBondWei: proposerBond, challengerBondWei: challengerBond,
            challengeWindowBlocks: challengeBlocks },
        adjudication: { validNeuronChallenges: 3, validActionChallenges: 1,
            fraudulentNeuronDetected: fraudNeuronDetected,
            fraudulentActionDetected: fraudActionDetected },
        receipts,
        decision: fraudNeuronDetected && fraudActionDetected
            ? "E1B_OPTIMISTIC_FIXED_INFERENCE_ARITHMETIC_PASS"
            : "E1B_OPTIMISTIC_FIXED_INFERENCE_FAIL",
        claimBoundary: {
            proves: "Bonded, model-root-bound challengeability of fixed dense/ReLU neurons and canonical tanh action arithmetic.",
            doesNotYetProve: [
                "On-chain availability of all model and trace preimages during the challenge window.",
                "Correct residual-to-MAUT projection, bounds, rate limit, or runtime safety-gate decision.",
                "A complete source-to-destination end-to-end transaction trust chain.",
            ],
        },
    };
    writeJson(path.join(outputDir, "evidence.json"), evidence);
    writeJson(path.join(outputDir, "receipts.json"), receipts);
    writeJson(path.join(outputDir, "challenge-fixtures.json"), {
        validNeuronChallenges: validChallenges,
        validActionChallenge: validAction,
        fraudulentNeuronChallenge,
        fraudulentActionChallenge,
    });
    writeJson(path.join(outputDir, "data-availability-artifact.json"), {
        modelCommitmentSha256: model.modelCommitmentSha256,
        observation: trace.observation,
        layerOutputs: trace.layerOutputs,
        action: trace.action,
    });
    console.log(`E1B evidence written to ${outputDir}`);
    console.log(`  Model: ${model.parameterCount} parameters; ${trace.modelTree.blocks.length} neuron blocks; depth=${trace.modelTree.layers.length - 1}`);
    console.log(`  Fraud detection: neuron=${fraudNeuronDetected}; action=${fraudActionDetected}`);
    for (const receipt of receipts.filter(item => item.operation.startsWith("challenge_"))) {
        console.log(`  ${receipt.operation}: gas=${receipt.gasUsed}`);
    }
    console.log(`  Decision: ${evidence.decision}`);
}

main().catch(error => {
    console.error(`E1B evidence collector failed: ${error.stack || error.message}`);
    process.exitCode = 1;
});
