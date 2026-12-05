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
const TENSOR_LABELS = ["dense_1_kernel", "dense_1_bias", "dense_2_kernel", "dense_2_bias",
    "output_kernel", "output_bias"];

function argument(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}

function sha256File(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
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
    const manifest = { schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(),
        files: files.sort().map(file => ({ path: path.relative(directory, file).replace(/\\/g, "/"),
            bytes: fs.statSync(file).size, sha256: sha256File(file) })) };
    fs.writeFileSync(path.join(directory, "SHA256SUMS.json"), JSON.stringify(manifest, null, 2) + "\n");
}

function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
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

function parseIntegerList(value, fallback) {
    if (!value) return fallback;
    const parsed = value.split(",").map(Number);
    if (!parsed.length || !parsed.every(Number.isInteger)) {
        throw new RangeError("Seed overrides must be comma-separated integers");
    }
    return parsed;
}

function parseStringList(value, fallback) {
    if (!value) return fallback;
    const parsed = value.split(",").map(item => item.trim()).filter(Boolean);
    if (!parsed.length) throw new RangeError("List overrides must contain at least one value");
    return parsed;
}

function arraysEqual(left, right) {
    return left.length === right.length && left.every((value, index) => value === right[index]);
}

function canonicalCurrentWeights(weights) {
    const quantized = weights.map(quantize);
    const residual = 100n * SCALE - quantized.reduce((sum, value) => sum + value, 0n);
    if (residual < -5n || residual > 5n) {
        throw new Error(`Trajectory is more than five fixed quanta off the MAUT simplex: ${residual}`);
    }
    quantized[quantized.length - 1] += residual;
    return quantized.map(dequantize);
}

function agentOptions(config, model, seed) {
    const training = config.training;
    return {
        seed: `E0-R2-FLOAT-REFERENCE:${seed}`,
        stateSize: config.environment.stateDimension,
        actionDimension: config.action.stochasticDimension,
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

function parameterErrorStats(source, canonical, algorithmSeed) {
    const errors = source.flatActor.map((value, index) =>
        Math.abs(value - dequantize(BigInt(canonical.flatParameters[index]))));
    const aggregate = values => ({
        count: values.length,
        sumAbsolute: values.reduce((sum, value) => sum + value, 0),
        sumSquared: values.reduce((sum, value) => sum + value * value, 0),
        meanAbsolute: mean(values),
        rmse: Math.sqrt(mean(values.map(value => value * value))),
        maximumAbsolute: Math.max(...values),
    });
    const tensorRows = [];
    let cursor = 0;
    source.actorShapes.forEach((shape, tensorIndex) => {
        const count = shape.reduce((product, value) => product * value, 1);
        const stats = aggregate(errors.slice(cursor, cursor + count));
        tensorRows.push({ algorithm_seed: algorithmSeed, tensor_index: tensorIndex,
            tensor_name: TENSOR_LABELS[tensorIndex], shape, parameter_count: count,
            mean_absolute_parameter_error: stats.meanAbsolute,
            parameter_rmse: stats.rmse, maximum_absolute_parameter_error: stats.maximumAbsolute });
        cursor += count;
    });
    if (cursor !== errors.length) throw new Error("Parameter tensor accounting mismatch");
    return { aggregate: aggregate(errors), tensorRows };
}

function relayDifference(left, right) {
    if (left.length !== right.length) throw new Error("Paired trajectories routed different request counts");
    let disagreements = 0;
    for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) disagreements++;
    return disagreements;
}

function fixedAction(inference) {
    return { residualAction: [...inference.residualAction], rawLatent: [...inference.residualAction],
        logProbability: 0, deterministic: true };
}

function main() {
    const shouldRun = process.argv.includes("--run");
    const configPath = path.resolve(argument("config", path.join(ROOT, "configs", "e2e-canonical-runtime-r2.json")));
    const e0 = JSON.parse(fs.readFileSync(configPath, "utf8").replace(/^\uFEFF/, ""));
    const supportedProtocols = new Set(["charon-e2e-e0-r2",
        "charon-centered-five-e0-fixed-runtime-equivalence-v1"]);
    if (!supportedProtocols.has(e0.protocolVersion)
        || !String(e0.status ?? "").startsWith("predeclared-before-first")) {
        throw new Error("Expected a predeclared CHARON E0 decision-equivalence protocol");
    }
    const evaluationPath = path.resolve(ROOT, e0.source.evaluationConfig);
    const evaluation = loadProtocolConfig(evaluationPath, ROOT);
    const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, evaluation.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
    const sourceGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, evaluation.sourcePassedGate), "utf8").replace(/^\uFEFF/, ""));
    validateV28Config(evaluation, v27, sourceGate);
    if (e0.source.advancementGate) {
        const advancement = JSON.parse(fs.readFileSync(path.resolve(ROOT, e0.source.advancementGate), "utf8")
            .replace(/^\uFEFF/, ""));
        if (advancement.decision !== e0.source.requiredAdvancementDecision) {
            throw new Error(`Centered-five ensemble advancement gate did not pass: ${advancement.decision}`);
        }
    }

    const algorithmSeeds = parseIntegerList(argument("algorithm-seeds"), e0.source.algorithmSeeds);
    const diagnosticSeeds = parseIntegerList(argument("diagnostic-seeds"), e0.audit.diagnosticSeeds);
    const schedules = parseStringList(argument("schedule-families"), e0.audit.scheduleFamilies);
    const profiles = parseStringList(argument("relay-profiles"), e0.audit.relayProfiles);
    const transactions = Number(argument("transactions", e0.audit.transactionsPerCell));
    const epochRequests = Number(argument("epoch-requests", e0.audit.epochRequests));
    if (!Number.isInteger(transactions) || !Number.isInteger(epochRequests)
        || transactions < 2 * epochRequests || epochRequests <= 0) {
        throw new RangeError("E0-r2 requires integer transactions >= two positive epochs");
    }
    const runId = argument("run-id", "e0-fixed-actor-decision-equivalence-canonical-01");
    const outputDir = path.resolve(argument("output-dir", path.join(ROOT, "evidence", "e2e-e0", runId)));
    const trainingDir = path.resolve(ROOT, e0.source.trainingDirectory);
    const canonical = arraysEqual(algorithmSeeds, e0.source.algorithmSeeds)
        && arraysEqual(diagnosticSeeds, e0.audit.diagnosticSeeds)
        && arraysEqual(schedules, e0.audit.scheduleFamilies) && arraysEqual(profiles, e0.audit.relayProfiles)
        && transactions === e0.audit.transactionsPerCell && epochRequests === e0.audit.epochRequests;

    console.log(`CHARON E0-r2 decision-level fixed-point audit preflight for ${runId}`);
    console.log(`  Actors:       ${algorithmSeeds.join(",")}`);
    console.log(`  Diagnostics:  ${diagnosticSeeds.join(",")}`);
    console.log(`  Cells:        ${schedules.length} schedules x ${profiles.length} profiles`);
    console.log(`  Workload:     ${transactions} requests/cell; ${epochRequests}/epoch`);
    console.log(`  Comparison:   float trajectory vs exact Q=${e0.canonicalRuntime.fixedPointScale} actor+projection trajectory`);
    console.log(`  Output:       ${outputDir}`);
    console.log(`  Canonical:    ${canonical}`);
    console.log("  Governance:   locked-final seeds and E0-v1 evidence remain untouched");
    if (!shouldRun) {
        console.log("Preflight passed. No artifact was generated (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite existing E0-r2 evidence: ${outputDir}`);
    fs.mkdirSync(path.join(outputDir, "models"), { recursive: true });

    const decisionRows = [];
    const cellRows = [];
    const modelRows = [];
    const tensorRows = [];
    let parameterCount = 0;
    let parameterSumAbsolute = 0;
    let parameterSumSquared = 0;
    let maximumParameterAbsoluteError = 0;

    for (const algorithmSeed of algorithmSeeds) {
        const sourceFile = e0.source.condition
            ? path.join(trainingDir, e0.source.condition, `algorithm-seed-${algorithmSeed}`, "frozen-actor.json")
            : path.join(trainingDir, `algorithm-seed-${algorithmSeed}`, "frozen-actor.json");
        if (!fs.existsSync(sourceFile)) throw new Error(`Missing frozen source actor ${sourceFile}`);
        const sourceArtifactSha256 = sha256File(sourceFile);
        const source = JSON.parse(fs.readFileSync(sourceFile, "utf8"));
        const fixedModel = convertFrozenActor(source, { sourceArtifactSha256,
            actionMapping: e0.canonicalRuntime.actionMapping ?? "dependent_fifth" });
        const fixedFile = path.join(outputDir, "models", `algorithm-seed-${algorithmSeed}.fixed.json`);
        fs.writeFileSync(fixedFile, JSON.stringify(fixedModel, null, 2) + "\n");
        const parameterStats = parameterErrorStats(source, fixedModel, algorithmSeed);
        tensorRows.push(...parameterStats.tensorRows);
        parameterCount += parameterStats.aggregate.count;
        parameterSumAbsolute += parameterStats.aggregate.sumAbsolute;
        parameterSumSquared += parameterStats.aggregate.sumSquared;
        maximumParameterAbsoluteError = Math.max(maximumParameterAbsoluteError,
            parameterStats.aggregate.maximumAbsolute);
        modelRows.push({ algorithm_seed: algorithmSeed, source_file: path.relative(ROOT, sourceFile),
            source_artifact_sha256: sourceArtifactSha256, source_actor_sha256: source.actorSha256,
            canonical_file: path.relative(ROOT, fixedFile), canonical_artifact_sha256: sha256File(fixedFile),
            model_commitment_sha256: fixedModel.modelCommitmentSha256,
            parameter_count: parameterStats.aggregate.count,
            mean_absolute_parameter_error: parameterStats.aggregate.meanAbsolute,
            parameter_rmse: parameterStats.aggregate.rmse,
            maximum_absolute_parameter_error: parameterStats.aggregate.maximumAbsolute });

        const agent = new SACResidualAgentV28(agentOptions(evaluation, source, algorithmSeed));
        agent.restoreActorParameters(Float64Array.from(source.flatActor), source.actorShapes);
        try {
            for (const diagnosticSeed of diagnosticSeeds) for (const relayProfile of profiles) {
                for (const scheduleFamily of schedules) {
                    const workloadKey = `${diagnosticSeed}|${relayProfile}|${scheduleFamily}`;
                    const workload = generateV27Workload(v27, `E0-R2:${workloadKey}`,
                        scheduleFamily, relayProfile, transactions, epochRequests);
                    const floatEnvironment = new V28CumulativeSacEnvironment({
                        config: evaluation, v27Protocol: v27, sourceGate, workload,
                    });
                    const fixedEnvironment = new V28CumulativeSacEnvironment({
                        config: evaluation, v27Protocol: v27, sourceGate, workload,
                    });
                    let floatState = floatEnvironment.reset().state;
                    let fixedState = fixedEnvironment.reset().state;
                    let decision = 0;
                    let relayComparisons = floatEnvironment.accounting.relaySequence.length;
                    let relayDisagreements = relayDifference(floatEnvironment.accounting.relaySequence,
                        fixedEnvironment.accounting.relaySequence);
                    let gateDisagreements = 0;
                    let cellMaximumAcceptedWeightL1 = 0;
                    while (true) {
                        const floatCurrentWeights = canonicalCurrentWeights(floatEnvironment.weights);
                        const floating = agent.act(floatState, { deterministic: true });
                        const fixedOnFloatState = inferFixed(fixedModel, floatState);
                        const fixedRepeat = inferFixed(fixedModel, floatState);
                        const actionErrors = floating.residualAction.map((value, index) =>
                            Math.abs(value - fixedOnFloatState.residualAction[index]));
                        const floatProjection = residualActionToUpdate(floatCurrentWeights,
                            floating.residualAction, evaluation).proposedWeights;
                        const fixedCounterfactualProjection = projectWeightsFixed(floatCurrentWeights,
                            fixedOnFloatState.quantizedResidualAction, {
                                actionMapping: e0.canonicalRuntime.actionMapping ?? "dependent_fifth",
                                minimumWeight: e0.canonicalRuntime.minimumWeight,
                                maximumWeight: e0.canonicalRuntime.maximumWeight,
                                totalWeight: e0.canonicalRuntime.totalWeight,
                                maximumCoordinateDelta: e0.canonicalRuntime.maximumCoordinateDeltaPerEpoch,
                            });
                        const projectedWeightL1 = floatProjection.reduce((sum, value, index) =>
                            sum + Math.abs(value - fixedCounterfactualProjection.weights[index]), 0);
                        const actionHash = hashAction(fixedOnFloatState.quantizedResidualAction);
                        const statementFields = {
                            modelHash: fixedModel.modelCommitmentSha256,
                            observationHash: fixedOnFloatState.observationHash,
                            currentWeightHash: hashWeights(floatCurrentWeights), actionHash,
                            projectedWeightHash: fixedCounterfactualProjection.weightHash,
                            telemetryEpoch: decision, policyEpoch: decision + 1,
                        };
                        const statementHash = inferenceStatementHash(statementFields);
                        const repeatedStatementHash = inferenceStatementHash({ ...statementFields,
                            observationHash: fixedRepeat.observationHash,
                            actionHash: hashAction(fixedRepeat.quantizedResidualAction) });

                        const fixedRuntime = inferFixed(fixedModel, fixedState);
                        const fixedCurrentWeights = canonicalCurrentWeights(fixedEnvironment.weights);
                        const fixedRuntimeProjection = projectWeightsFixed(fixedCurrentWeights,
                            fixedRuntime.quantizedResidualAction, {
                                actionMapping: e0.canonicalRuntime.actionMapping ?? "dependent_fifth",
                                minimumWeight: e0.canonicalRuntime.minimumWeight,
                                maximumWeight: e0.canonicalRuntime.maximumWeight,
                                totalWeight: e0.canonicalRuntime.totalWeight,
                                maximumCoordinateDelta: e0.canonicalRuntime.maximumCoordinateDeltaPerEpoch,
                            });
                        const floatRelayStart = floatEnvironment.accounting.relaySequence.length;
                        const fixedRelayStart = fixedEnvironment.accounting.relaySequence.length;
                        const floatTransition = floatEnvironment.step(floating);
                        const fixedTransition = fixedEnvironment.stepWithProjectedWeights(fixedAction(fixedRuntime),
                            fixedRuntimeProjection.weights);
                        if (floatTransition.done !== fixedTransition.done) {
                            throw new Error("Float and fixed trajectories completed at different decisions");
                        }
                        const floatRelays = floatEnvironment.accounting.relaySequence.slice(floatRelayStart);
                        const fixedRelays = fixedEnvironment.accounting.relaySequence.slice(fixedRelayStart);
                        const decisionRelayDisagreements = relayDifference(floatRelays, fixedRelays);
                        relayComparisons += floatRelays.length;
                        relayDisagreements += decisionRelayDisagreements;
                        const gateDisagreement = Number(floatTransition.diagnostics.accepted
                            !== fixedTransition.diagnostics.accepted);
                        gateDisagreements += gateDisagreement;
                        const acceptedWeightTrajectoryL1 = floatEnvironment.weights.reduce((sum, value, index) =>
                            sum + Math.abs(value - fixedEnvironment.weights[index]), 0);
                        cellMaximumAcceptedWeightL1 = Math.max(cellMaximumAcceptedWeightL1,
                            acceptedWeightTrajectoryL1);
                        const gateScoreDrift = Math.max(
                            Math.abs(floatTransition.diagnostics.holdExpectedScore
                                - fixedTransition.diagnostics.holdExpectedScore),
                            Math.abs(floatTransition.diagnostics.proposedExpectedScore
                                - fixedTransition.diagnostics.proposedExpectedScore));
                        decisionRows.push({ algorithm_seed: algorithmSeed, diagnostic_seed: diagnosticSeed,
                            relay_profile: relayProfile, schedule_family: scheduleFamily, decision,
                            mean_absolute_action_error: mean(actionErrors),
                            maximum_absolute_action_error: Math.max(...actionErrors),
                            projected_weight_l1: projectedWeightL1,
                            accepted_weight_trajectory_l1: acceptedWeightTrajectoryL1,
                            float_gate_accepted: Number(floatTransition.diagnostics.accepted),
                            fixed_gate_accepted: Number(fixedTransition.diagnostics.accepted),
                            gate_decision_disagreement: gateDisagreement,
                            absolute_gate_score_drift: gateScoreDrift,
                            relay_comparisons: floatRelays.length,
                            relay_selection_disagreements: decisionRelayDisagreements,
                            statement_deterministic: Number(statementHash === repeatedStatementHash),
                            model_commitment_sha256: fixedModel.modelCommitmentSha256,
                            observation_hash: fixedOnFloatState.observationHash,
                            action_hash: actionHash,
                            projected_weight_hash: fixedCounterfactualProjection.weightHash,
                            inference_statement_hash: statementHash });
                        floatState = floatTransition.nextState;
                        fixedState = fixedTransition.nextState;
                        decision++;
                        if (floatTransition.done) break;
                    }
                    const floatResult = floatEnvironment.result();
                    const fixedResult = fixedEnvironment.result();
                    const utilityDelta = fixedResult.constrainedUtility - floatResult.constrainedUtility;
                    cellRows.push({ algorithm_seed: algorithmSeed, diagnostic_seed: diagnosticSeed,
                        relay_profile: relayProfile, schedule_family: scheduleFamily,
                        requests: relayComparisons, decisions: decision,
                        relay_selection_disagreements: relayDisagreements,
                        relay_selection_disagreement_rate: relayDisagreements / Math.max(1, relayComparisons),
                        gate_decision_disagreements: gateDisagreements,
                        gate_decision_disagreement_rate: gateDisagreements / Math.max(1, decision),
                        maximum_accepted_weight_trajectory_l1: cellMaximumAcceptedWeightL1,
                        float_constrained_utility: floatResult.constrainedUtility,
                        fixed_constrained_utility: fixedResult.constrainedUtility,
                        fixed_minus_float_utility: utilityDelta,
                        absolute_utility_delta: Math.abs(utilityDelta) });
                    console.log(`  actor=${algorithmSeed} seed=${diagnosticSeed} ${scheduleFamily}/${relayProfile}: `
                        + `gate=${gateDisagreements}/${decision} relay=${relayDisagreements}/${relayComparisons} `
                        + `|dJ|=${Math.abs(utilityDelta).toExponential(2)}`);
                }
            }
        } finally {
            agent.dispose();
        }
    }

    const thresholds = e0.audit.thresholds;
    const totalRelayComparisons = cellRows.reduce((sum, row) => sum + row.requests, 0);
    const totalRelayDisagreements = cellRows.reduce((sum, row) => sum + row.relay_selection_disagreements, 0);
    const totalGateDisagreements = decisionRows.reduce((sum, row) => sum + row.gate_decision_disagreement, 0);
    const summary = {
        canonical,
        actors: algorithmSeeds.length,
        diagnosticSeeds: diagnosticSeeds.length,
        workloadCells: cellRows.length,
        decisions: decisionRows.length,
        routedRequests: totalRelayComparisons,
        parametersAudited: parameterCount,
        meanParameterAbsoluteError: parameterSumAbsolute / parameterCount,
        parameterRmse: Math.sqrt(parameterSumSquared / parameterCount),
        maximumParameterAbsoluteError,
        meanAbsoluteActionError: mean(decisionRows.map(row => row.mean_absolute_action_error)),
        maximumAbsoluteActionError: Math.max(...decisionRows.map(row => row.maximum_absolute_action_error)),
        meanProjectedWeightL1: mean(decisionRows.map(row => row.projected_weight_l1)),
        maximumProjectedWeightL1: Math.max(...decisionRows.map(row => row.projected_weight_l1)),
        meanAcceptedWeightTrajectoryL1: mean(decisionRows.map(row => row.accepted_weight_trajectory_l1)),
        maximumAcceptedWeightTrajectoryL1: Math.max(...decisionRows.map(row => row.accepted_weight_trajectory_l1)),
        gateDecisionDisagreements: totalGateDisagreements,
        gateDecisionDisagreementRate: totalGateDisagreements / decisionRows.length,
        relaySelectionDisagreements: totalRelayDisagreements,
        relaySelectionDisagreementRate: totalRelayDisagreements / totalRelayComparisons,
        meanAbsoluteGateScoreDrift: mean(decisionRows.map(row => row.absolute_gate_score_drift)),
        meanFixedMinusFloatUtility: mean(cellRows.map(row => row.fixed_minus_float_utility)),
        maximumCellAbsoluteUtilityDelta: Math.max(...cellRows.map(row => row.absolute_utility_delta)),
        nonDeterministicStatements: decisionRows.filter(row => row.statement_deterministic !== 1).length,
    };
    const checks = {
        canonicalProtocol: canonical,
        meanParameterAbsoluteError: summary.meanParameterAbsoluteError
            <= thresholds.maximumMeanParameterAbsoluteError,
        maximumParameterAbsoluteError: summary.maximumParameterAbsoluteError
            <= thresholds.maximumParameterAbsoluteError,
        parameterRmse: summary.parameterRmse <= thresholds.maximumParameterRmse,
        meanAbsoluteActionError: summary.meanAbsoluteActionError <= thresholds.maximumMeanAbsoluteActionError,
        maximumAbsoluteActionError: summary.maximumAbsoluteActionError <= thresholds.maximumAbsoluteActionError,
        meanProjectedWeightL1: summary.meanProjectedWeightL1 <= thresholds.maximumMeanProjectedWeightL1,
        maximumProjectedWeightL1: summary.maximumProjectedWeightL1 <= thresholds.maximumProjectedWeightL1,
        meanAcceptedWeightTrajectoryL1: summary.meanAcceptedWeightTrajectoryL1
            <= thresholds.maximumMeanAcceptedWeightTrajectoryL1,
        maximumAcceptedWeightTrajectoryL1: summary.maximumAcceptedWeightTrajectoryL1
            <= thresholds.maximumAcceptedWeightTrajectoryL1,
        gateDecisionDisagreementRate: summary.gateDecisionDisagreementRate
            <= thresholds.maximumGateDecisionDisagreementRate,
        relaySelectionDisagreementRate: summary.relaySelectionDisagreementRate
            <= thresholds.maximumRelaySelectionDisagreementRate,
        meanAbsoluteGateScoreDrift: summary.meanAbsoluteGateScoreDrift
            <= thresholds.maximumMeanAbsoluteGateScoreDrift,
        maximumCellAbsoluteUtilityDelta: summary.maximumCellAbsoluteUtilityDelta
            <= thresholds.maximumCellAbsoluteUtilityDelta,
        deterministicStatements: summary.nonDeterministicStatements <= thresholds.maximumNonDeterministicStatements,
    };
    const numericalPassed = Object.entries(checks)
        .filter(([name]) => name !== "canonicalProtocol").every(([, value]) => value);
    const passed = canonical && numericalPassed;
    const centeredFive = (e0.canonicalRuntime.actionMapping ?? "dependent_fifth") === "centered_five";
    const prefix = centeredFive ? "CENTERED_FIVE_E0" : "E0_R2";
    const decision = !canonical
        ? (numericalPassed ? `${prefix}_NONCANONICAL_DIAGNOSTIC_COMPLETE`
            : `${prefix}_NONCANONICAL_DIAGNOSTIC_FAIL`)
        : (passed ? `${prefix}_DECISION_LEVEL_FIXED_POINT_EQUIVALENCE_PASS`
            : `${prefix}_DECISION_LEVEL_FIXED_POINT_EQUIVALENCE_FAIL_REVIEW`);
    const result = {
        schemaVersion: 2,
        protocolVersion: e0.protocolVersion,
        runId,
        createdAtUtc: new Date().toISOString(),
        config: path.relative(ROOT, configPath),
        configSha256: sha256File(configPath),
        governance: e0.governance,
        source: { ...e0.source, algorithmSeeds, diagnosticSeeds, scheduleFamilies: schedules,
            relayProfiles: profiles, transactionsPerCell: transactions, epochRequests },
        models: modelRows,
        thresholds,
        summary,
        checks,
        decision,
        claimBoundary: "E0-r2 establishes float/fixed equivalence only over the predeclared diagnostic workloads. It does not prove telemetry provenance, inference correctness, or destination consensus finality.",
    };
    fs.writeFileSync(path.join(outputDir, "decision_equivalence_rows.csv"), csv(decisionRows));
    fs.writeFileSync(path.join(outputDir, "trajectory_cells.csv"), csv(cellRows));
    fs.writeFileSync(path.join(outputDir, "models.csv"), csv(modelRows));
    fs.writeFileSync(path.join(outputDir, "parameter_tensor_errors.csv"), csv(tensorRows));
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(result, null, 2) + "\n");
    writeChecksums(outputDir, runId);
    console.log(`E0-r2 evidence written to ${outputDir}`);
    console.log(`  Parameter mean/max/RMSE: ${summary.meanParameterAbsoluteError.toExponential(3)} / `
        + `${summary.maximumParameterAbsoluteError.toExponential(3)} / ${summary.parameterRmse.toExponential(3)}`);
    console.log(`  Gate disagreement:       ${summary.gateDecisionDisagreements}/${summary.decisions}`);
    console.log(`  Relay disagreement:      ${summary.relaySelectionDisagreements}/${summary.routedRequests}`);
    console.log(`  Max cell |utility delta|:${summary.maximumCellAbsoluteUtilityDelta.toExponential(3)}`);
    console.log(`  Decision: ${result.decision}`);
    if (!numericalPassed || (canonical && !passed)) process.exitCode = 2;
}

if (require.main === module) {
    try {
        main();
    } catch (error) {
        console.error(`E0-r2 decision-level fixed-point audit failed: ${error.stack || error.message}`);
        process.exitCode = 1;
    }
}

module.exports = { parameterErrorStats, relayDifference, canonicalCurrentWeights };
