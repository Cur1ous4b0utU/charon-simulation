"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const {
    validateV28Config, residualActionToUpdate, V28CumulativeSacEnvironment,
} = require("./lib/v28-cumulative-sac-environment");
const {
    SCALE, quantize, dequantize, convertFrozenActor, inferFixed, projectWeightsFixed,
    hashAction, hashWeights, inferenceStatementHash,
} = require("./lib/canonical-fixed-actor");

const ROOT = path.join(__dirname, "..");

function argument(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}

function sha256File(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function csv(rows) {
    if (!rows.length) return "";
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const text = Array.isArray(value) || (value && typeof value === "object")
            ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    return [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))]
        .join("\n") + "\n";
}

function canonicalCurrentWeights(weights) {
    const quantized = weights.map(quantize);
    const residual = 100n * SCALE - quantized.reduce((sum, value) => sum + value, 0n);
    if (residual < -5n || residual > 5n) {
        throw new Error(`Float trajectory is more than five fixed quanta off the MAUT simplex: ${residual}`);
    }
    quantized[quantized.length - 1] += residual;
    return quantized.map(dequantize);
}

function agentOptions(config, model, seed) {
    const training = config.training;
    return {
        seed: `E0-FLOAT-REFERENCE:${seed}`,
        stateSize: config.environment.stateDimension,
        actorHiddenUnits: model.actorArchitecture.slice(1, -1),
        criticHiddenUnits: model.actorArchitecture.slice(1, -1),
        actorLearningRate: training.actorLearningRate,
        criticLearningRate: training.criticLearningRate,
        discountFactor: training.discountFactorPerEpoch,
        batchSize: training.batchSize,
        replayCapacity: training.replayCapacity,
        warmupTransitions: training.replayWarmupTransitions,
        targetPolyakTau: training.targetPolyakTau,
        automaticEntropyTuning: training.automaticEntropyTuning,
        initialAlpha: training.initialTemperatureAlpha,
        targetEntropy: training.targetEntropy,
        alphaLearningRate: training.alphaLearningRate,
        logStdMin: training.logStdBounds[0],
        logStdMax: training.logStdBounds[1],
    };
}

function parseSeedOverride(value, fallback) {
    if (!value) return fallback;
    const parsed = value.split(",").map(Number);
    if (!parsed.length || !parsed.every(Number.isInteger)) throw new RangeError("Seeds must be comma-separated integers");
    return parsed;
}

function main() {
    const shouldRun = process.argv.includes("--run");
    const e0ConfigPath = path.resolve(argument("config", path.join(ROOT, "configs", "e2e-canonical-runtime-v1.json")));
    const e0 = JSON.parse(fs.readFileSync(e0ConfigPath, "utf8").replace(/^\uFEFF/, ""));
    const evaluationConfigPath = path.resolve(ROOT, e0.source.evaluationConfig);
    const evaluation = loadProtocolConfig(evaluationConfigPath, ROOT);
    const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, evaluation.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
    const sourceGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, evaluation.sourcePassedGate), "utf8").replace(/^\uFEFF/, ""));
    validateV28Config(evaluation, v27, sourceGate);

    const algorithmSeeds = parseSeedOverride(argument("algorithm-seeds"), e0.source.algorithmSeeds);
    const diagnosticSeeds = parseSeedOverride(argument("diagnostic-seeds"), e0.audit.diagnosticSeeds);
    const runId = argument("run-id", "e0-fixed-actor-canonical-01");
    const outputDir = path.resolve(argument("output-dir",
        path.join(ROOT, "evidence", "e2e-e0", runId)));
    const trainingDir = path.resolve(ROOT, e0.source.trainingDirectory);

    console.log(`CHARON E0 canonical fixed-point actor preflight for ${runId}`);
    console.log(`  Source condition: ${e0.source.condition}; actors=${algorithmSeeds.join(",")}`);
    console.log(`  Diagnostic seeds: ${diagnosticSeeds.join(",")}`);
    console.log(`  Cells: ${e0.audit.scheduleFamilies.length} schedules x ${e0.audit.relayProfiles.length} profiles`);
    console.log(`  Runtime: Q=${e0.canonicalRuntime.fixedPointScale}; ${e0.canonicalRuntime.rounding}`);
    console.log(`  Output: ${outputDir}`);
    console.log("  Governance: locked final seeds and existing evidence are not reused or overwritten");
    if (!shouldRun) {
        console.log("Preflight passed. No model was converted and no evaluation was run (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite existing E0 evidence: ${outputDir}`);
    fs.mkdirSync(path.join(outputDir, "models"), { recursive: true });

    const configHash = sha256File(e0ConfigPath);
    const rows = [];
    const modelRows = [];
    for (const algorithmSeed of algorithmSeeds) {
        const sourceFile = path.join(trainingDir, e0.source.condition,
            `algorithm-seed-${algorithmSeed}`, "frozen-actor.json");
        if (!fs.existsSync(sourceFile)) throw new Error(`Missing frozen source actor ${sourceFile}`);
        const sourceArtifactSha256 = sha256File(sourceFile);
        const source = JSON.parse(fs.readFileSync(sourceFile, "utf8"));
        const canonical = convertFrozenActor(source, { sourceArtifactSha256 });
        const canonicalFile = path.join(outputDir, "models", `algorithm-seed-${algorithmSeed}.fixed.json`);
        fs.writeFileSync(canonicalFile, JSON.stringify(canonical, null, 2) + "\n");
        modelRows.push({ algorithm_seed: algorithmSeed, source_file: path.relative(ROOT, sourceFile),
            source_artifact_sha256: sourceArtifactSha256,
            source_actor_sha256: source.actorSha256,
            canonical_file: path.relative(ROOT, canonicalFile),
            canonical_artifact_sha256: sha256File(canonicalFile),
            model_commitment_sha256: canonical.modelCommitmentSha256 });

        const agent = new SACResidualAgentV28(agentOptions(evaluation, source, algorithmSeed));
        agent.restoreActorParameters(Float64Array.from(source.flatActor), source.actorShapes);
        try {
            for (const diagnosticSeed of diagnosticSeeds) {
                for (const relayProfile of e0.audit.relayProfiles) {
                    for (const scheduleFamily of e0.audit.scheduleFamilies) {
                        const workloadKey = `${diagnosticSeed}|${relayProfile}|${scheduleFamily}`;
                        const workload = generateV27Workload(v27, `E0-FIXED-AUDIT:${workloadKey}`,
                            scheduleFamily, relayProfile,
                            e0.audit.transactionsPerCell, e0.audit.epochRequests);
                        const environment = new V28CumulativeSacEnvironment({
                            config: evaluation, v27Protocol: v27, sourceGate, workload,
                        });
                        let state = environment.reset().state;
                        let decision = 0;
                        while (true) {
                            const currentWeights = canonicalCurrentWeights(environment.weights);
                            const floating = agent.act(state, { deterministic: true });
                            const fixed = inferFixed(canonical, state);
                            const fixedRepeat = inferFixed(canonical, state);
                            const actionErrors = floating.residualAction.map((value, index) =>
                                Math.abs(value - fixed.residualAction[index]));
                            const floatingProjection = residualActionToUpdate(currentWeights,
                                floating.residualAction, evaluation).proposedWeights;
                            const fixedProjection = projectWeightsFixed(currentWeights,
                                fixed.quantizedResidualAction, {
                                    minimumWeight: e0.canonicalRuntime.minimumWeight,
                                    maximumWeight: e0.canonicalRuntime.maximumWeight,
                                    totalWeight: e0.canonicalRuntime.totalWeight,
                                    maximumCoordinateDelta: e0.canonicalRuntime.maximumCoordinateDeltaPerEpoch,
                                });
                            const projectedWeightL1 = floatingProjection.reduce((sum, value, index) =>
                                sum + Math.abs(value - fixedProjection.weights[index]), 0);
                            const actionHash = hashAction(fixed.quantizedResidualAction);
                            const statementFields = {
                                modelHash: canonical.modelCommitmentSha256,
                                observationHash: fixed.observationHash,
                                currentWeightHash: hashWeights(currentWeights),
                                actionHash,
                                projectedWeightHash: fixedProjection.weightHash,
                                telemetryEpoch: decision,
                                policyEpoch: decision + 1,
                            };
                            const statementHash = inferenceStatementHash(statementFields);
                            const repeatedStatementHash = inferenceStatementHash({
                                ...statementFields,
                                observationHash: fixedRepeat.observationHash,
                                actionHash: hashAction(fixedRepeat.quantizedResidualAction),
                            });
                            rows.push({ algorithm_seed: algorithmSeed, diagnostic_seed: diagnosticSeed,
                                relay_profile: relayProfile, schedule_family: scheduleFamily, decision,
                                mean_absolute_action_error: mean(actionErrors),
                                maximum_absolute_action_error: Math.max(...actionErrors),
                                projected_weight_l1: projectedWeightL1,
                                statement_deterministic: Number(statementHash === repeatedStatementHash),
                                model_commitment_sha256: canonical.modelCommitmentSha256,
                                observation_hash: fixed.observationHash,
                                action_hash: actionHash,
                                projected_weight_hash: fixedProjection.weightHash,
                                inference_statement_hash: statementHash });
                            const transition = environment.step(floating);
                            state = transition.nextState;
                            decision++;
                            if (transition.done) break;
                        }
                        console.log(`  actor=${algorithmSeed} seed=${diagnosticSeed} ${scheduleFamily}/${relayProfile}: complete`);
                    }
                }
            }
        } finally {
            agent.dispose();
        }
    }

    const thresholds = e0.audit.thresholds;
    const summary = {
        observations: rows.length,
        actors: algorithmSeeds.length,
        diagnosticSeeds: diagnosticSeeds.length,
        meanAbsoluteActionError: mean(rows.map(row => row.mean_absolute_action_error)),
        maximumAbsoluteActionError: Math.max(...rows.map(row => row.maximum_absolute_action_error)),
        meanProjectedWeightL1: mean(rows.map(row => row.projected_weight_l1)),
        maximumProjectedWeightL1: Math.max(...rows.map(row => row.projected_weight_l1)),
        nonDeterministicStatements: rows.filter(row => row.statement_deterministic !== 1).length,
    };
    const checks = {
        meanAbsoluteActionError: summary.meanAbsoluteActionError <= thresholds.maximumMeanAbsoluteActionError,
        maximumAbsoluteActionError: summary.maximumAbsoluteActionError <= thresholds.maximumAbsoluteActionError,
        meanProjectedWeightL1: summary.meanProjectedWeightL1 <= thresholds.maximumMeanProjectedWeightL1,
        maximumProjectedWeightL1: summary.maximumProjectedWeightL1 <= thresholds.maximumProjectedWeightL1,
        deterministicStatements: summary.nonDeterministicStatements <= thresholds.maximumNonDeterministicStatements,
    };
    const passed = Object.values(checks).every(Boolean);
    const result = {
        schemaVersion: 1,
        protocolVersion: e0.protocolVersion,
        runId,
        createdAtUtc: new Date().toISOString(),
        config: path.relative(ROOT, e0ConfigPath),
        configSha256: configHash,
        governance: e0.governance,
        source: { ...e0.source, algorithmSeeds, diagnosticSeeds },
        models: modelRows,
        thresholds,
        summary,
        checks,
        decision: passed ? "E0_CANONICAL_FIXED_POINT_EQUIVALENCE_PASS"
            : "E0_CANONICAL_FIXED_POINT_EQUIVALENCE_FAIL_REDESIGN_RUNTIME",
        claimBoundary: "E0 establishes deterministic deployment arithmetic only; it is not a proof of inference or E2E trust closure.",
    };
    fs.writeFileSync(path.join(outputDir, "equivalence_rows.csv"), csv(rows));
    fs.writeFileSync(path.join(outputDir, "models.csv"), csv(modelRows));
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(result, null, 2) + "\n");
    console.log(`E0 evidence written to ${outputDir}`);
    console.log(`  Mean/max action error: ${summary.meanAbsoluteActionError.toExponential(3)} / ${summary.maximumAbsoluteActionError.toExponential(3)}`);
    console.log(`  Mean/max projected-weight L1: ${summary.meanProjectedWeightL1.toExponential(3)} / ${summary.maximumProjectedWeightL1.toExponential(3)}`);
    console.log(`  Decision: ${result.decision}`);
    if (!passed) process.exitCode = 2;
}

try {
    main();
} catch (error) {
    console.error(`E0 canonical fixed-point audit failed: ${error.stack || error.message}`);
    process.exitCode = 1;
}
