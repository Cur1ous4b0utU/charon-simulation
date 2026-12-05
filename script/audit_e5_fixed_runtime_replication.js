"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload, simulateV27Policy } = require("./lib/v27-governance-gate0");
const { validateV28Config, residualActionToUpdate, protocolWithActionRate,
    V28CumulativeSacEnvironment } = require("./lib/v28-cumulative-sac-environment");
const { SCALE, quantize, dequantize, validateCanonicalActor, inferFixed,
    projectWeightsFixed } = require("./lib/canonical-fixed-actor");
const { writeRunManifest } = require("./lib/experiment");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "e5-fixed-runtime-replication-v1.json");

function argument(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function writeJson(file, value) { fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n"); }
function arraysEqual(left, right) {
    return left.length === right.length && left.every((value, index) => value === right[index]);
}
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const text = Array.isArray(value) || (value && typeof value === "object")
            ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => encode(row[column])).join(","))].join("\n") + "\n");
}
function writeChecksums(directory, runId) {
    const files = fs.readdirSync(directory, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name !== "SHA256SUMS.json")
        .map(entry => path.join(directory, entry.name)).sort();
    writeJson(path.join(directory, "SHA256SUMS.json"), { schemaVersion: 1, runId,
        createdAtUtc: new Date().toISOString(), files: files.map(file => ({
            path: path.basename(file), bytes: fs.statSync(file).size, sha256: sha256File(file),
        })) });
}
function canonicalCurrentWeights(weights) {
    const quantized = weights.map(quantize);
    const residual = 100n * SCALE - quantized.reduce((sum, value) => sum + value, 0n);
    if (residual < -5n || residual > 5n) {
        throw new Error(`MAUT trajectory is more than five fixed quanta off simplex: ${residual}`);
    }
    quantized[quantized.length - 1] += residual;
    return quantized.map(dequantize);
}
function fixedAction(inference) {
    return { residualAction: [...inference.residualAction], rawLatent: [...inference.residualAction],
        logProbability: 0, deterministic: true };
}
function relayDifference(left, right) {
    if (left.length !== right.length) throw new Error("Paired runtimes routed different request counts");
    let disagreements = 0;
    for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) disagreements++;
    return disagreements;
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function agentOptions(config, model, algorithmSeed) {
    const t = config.training;
    return { seed: `E5-FLOAT-REFERENCE:${algorithmSeed}`,
        stateSize: config.environment.stateDimension,
        actorHiddenUnits: model.actorArchitecture.slice(1, -1),
        criticHiddenUnits: model.actorArchitecture.slice(1, -1),
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: t.batchSize,
        replayCapacity: t.replayCapacity, warmupTransitions: t.replayWarmupTransitions,
        targetPolyakTau: t.targetPolyakTau, automaticEntropyTuning: t.automaticEntropyTuning,
        initialAlpha: t.initialTemperatureAlpha, targetEntropy: t.targetEntropy,
        alphaLearningRate: t.alphaLearningRate, logStdMin: t.logStdBounds[0],
        logStdMax: t.logStdBounds[1] };
}
function loadComparatorCandidates(evaluation, sourceGate) {
    const gateDir = path.dirname(path.resolve(ROOT, evaluation.sourcePassedGate));
    const rows = fs.readFileSync(path.join(gateDir, "static-tuning-checkpoint.jsonl"), "utf8")
        .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    const shortlist = new Map();
    for (const row of rows.slice(0, sourceGate.governance?.candidateShortlist
        || readJson(path.resolve(ROOT, evaluation.sourceGateProtocol)).governance.candidateShortlist)) {
        shortlist.set(weightKey(row.weights), row.weights);
    }
    shortlist.set(weightKey(sourceGate.bestStatic.weights), sourceGate.bestStatic.weights);
    for (const row of sourceGate.regimeOptima) shortlist.set(weightKey(row.weights), row.weights);
    return [...shortlist.values()];
}
function twoWayBootstrap(deltaRows, modelSeeds, cellKeys, replicates, label) {
    const lookup = new Map(deltaRows.map(row => [`${row.algorithm_seed}|${row.cell_key}`, row.delta]));
    const rng = seedrandom(`E5-FIXED-RUNTIME-BOOTSTRAP:${label}:V1`);
    const estimates = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        const sampledModels = modelSeeds.map(() => modelSeeds[Math.floor(rng() * modelSeeds.length)]);
        const sampledCells = cellKeys.map(() => cellKeys[Math.floor(rng() * cellKeys.length)]);
        const values = [];
        for (const modelSeed of sampledModels) for (const cellKey of sampledCells) {
            const value = lookup.get(`${modelSeed}|${cellKey}`);
            if (!Number.isFinite(value)) throw new Error(`Missing crossed cell ${modelSeed}/${cellKey}`);
            values.push(value);
        }
        estimates.push(mean(values));
    }
    estimates.sort((left, right) => left - right);
    return { mean: mean(deltaRows.map(row => row.delta)),
        low: estimates[Math.floor(replicates * 0.025)],
        high: estimates[Math.floor(replicates * 0.975)],
        models: modelSeeds.length, cells: cellKeys.length, replicates };
}
function runPairedCell({ evaluation, v27, sourceGate, workload, agent, fixedModel,
    runtimeRules, metadata }) {
    const floatEnvironment = new V28CumulativeSacEnvironment({
        config: evaluation, v27Protocol: v27, sourceGate, workload });
    const fixedEnvironment = new V28CumulativeSacEnvironment({
        config: evaluation, v27Protocol: v27, sourceGate, workload });
    let floatState = floatEnvironment.reset().state;
    let fixedState = fixedEnvironment.reset().state;
    let relayComparisons = floatEnvironment.accounting.relaySequence.length;
    let relayDisagreements = relayDifference(floatEnvironment.accounting.relaySequence,
        fixedEnvironment.accounting.relaySequence);
    let gateDisagreements = 0;
    const decisionRows = [];
    while (true) {
        const floatCurrent = canonicalCurrentWeights(floatEnvironment.weights);
        const floating = agent.act(floatState, { deterministic: true });
        const fixedOnFloat = inferFixed(fixedModel, floatState);
        const actionErrors = floating.residualAction.map((value, index) =>
            Math.abs(value - fixedOnFloat.residualAction[index]));
        const floatProjection = residualActionToUpdate(floatCurrent,
            floating.residualAction, evaluation).proposedWeights;
        const fixedCounterfactual = projectWeightsFixed(floatCurrent,
            fixedOnFloat.quantizedResidualAction, runtimeRules);
        const projectedWeightL1 = floatProjection.reduce((sum, value, index) =>
            sum + Math.abs(value - fixedCounterfactual.weights[index]), 0);

        const fixedInference = inferFixed(fixedModel, fixedState);
        const fixedCurrent = canonicalCurrentWeights(fixedEnvironment.weights);
        const fixedProjection = projectWeightsFixed(fixedCurrent,
            fixedInference.quantizedResidualAction, runtimeRules);
        const floatRelayStart = floatEnvironment.accounting.relaySequence.length;
        const fixedRelayStart = fixedEnvironment.accounting.relaySequence.length;
        const floatTransition = floatEnvironment.step(floating);
        const fixedTransition = fixedEnvironment.stepWithProjectedWeights(fixedAction(fixedInference),
            fixedProjection.weights);
        if (floatTransition.done !== fixedTransition.done) {
            throw new Error("Float and fixed runtimes completed at different controller decisions");
        }
        const floatRelays = floatEnvironment.accounting.relaySequence.slice(floatRelayStart);
        const fixedRelays = fixedEnvironment.accounting.relaySequence.slice(fixedRelayStart);
        const decisionRelayDisagreements = relayDifference(floatRelays, fixedRelays);
        relayComparisons += floatRelays.length;
        relayDisagreements += decisionRelayDisagreements;
        const gateDisagreement = Number(floatTransition.diagnostics.accepted
            !== fixedTransition.diagnostics.accepted);
        gateDisagreements += gateDisagreement;
        const acceptedWeightL1 = floatEnvironment.weights.reduce((sum, value, index) =>
            sum + Math.abs(value - fixedEnvironment.weights[index]), 0);
        decisionRows.push({ ...metadata, decision: decisionRows.length,
            mean_absolute_action_error: mean(actionErrors),
            maximum_absolute_action_error: Math.max(...actionErrors),
            projected_weight_l1: projectedWeightL1,
            accepted_weight_trajectory_l1: acceptedWeightL1,
            gate_decision_disagreement: gateDisagreement,
            relay_comparisons: floatRelays.length,
            relay_selection_disagreements: decisionRelayDisagreements });
        floatState = floatTransition.nextState;
        fixedState = fixedTransition.nextState;
        if (floatTransition.done) break;
    }
    const floatResult = floatEnvironment.result();
    const fixedResult = fixedEnvironment.result();
    return { floatResult, fixedResult, decisionRows, relayComparisons,
        relayDisagreements, gateDisagreements };
}

async function main() {
    const shouldRun = process.argv.includes("--run");
    const smoke = process.argv.includes("--smoke");
    const resume = process.argv.includes("--resume");
    const configPath = path.resolve(argument("config", DEFAULT_CONFIG));
    const protocol = readJson(configPath);
    if (protocol.protocolVersion !== "charon-e5-fixed-runtime-replication-v1"
        || protocol.status !== "predeclared-before-first-e5-fixed-runtime-replication") {
        throw new Error("Expected the predeclared E5 fixed-runtime replication protocol");
    }
    const evaluation = loadProtocolConfig(path.resolve(ROOT, protocol.source.evaluationConfig), ROOT);
    const v27 = readJson(path.resolve(ROOT, evaluation.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, evaluation.sourcePassedGate));
    validateV28Config(evaluation, v27, sourceGate);
    const e0 = readJson(path.resolve(ROOT, protocol.source.sourceE0Audit));
    if (e0.decision !== "E0_R2_DECISION_LEVEL_FIXED_POINT_EQUIVALENCE_PASS") {
        throw new Error("E5 requires the passed E0-r2 source audit");
    }
    const forbidden = new Set([...Array.from({ length: 40 }, (_, index) => 41 + index),
        ...e0.source.diagnosticSeeds, 501]);
    if (protocol.replication.freshSeeds.some(seed => forbidden.has(seed))) {
        throw new Error("E5 replication seeds overlap locked/consumed diagnostic seeds");
    }
    const algorithmSeeds = smoke ? protocol.source.algorithmSeeds.slice(0, 1)
        : protocol.source.algorithmSeeds;
    const replicationSeeds = smoke ? protocol.replication.freshSeeds.slice(0, 1)
        : protocol.replication.freshSeeds;
    const schedules = smoke ? protocol.replication.scheduleFamilies.slice(0, 1)
        : protocol.replication.scheduleFamilies;
    const profiles = smoke ? protocol.replication.relayProfiles.slice(0, 1)
        : protocol.replication.relayProfiles;
    const transactions = smoke ? 400 : protocol.replication.transactionsPerCell;
    const epochRequests = protocol.replication.epochRequests;
    const runId = String(argument("run-id", smoke
        ? "e5-fixed-runtime-replication-smoke-01" : protocol.output.canonicalRunId));
    const outputDir = path.resolve(argument("output-dir", path.join(ROOT,
        protocol.output.folder, runId)));
    const canonical = !smoke && arraysEqual(algorithmSeeds, protocol.source.algorithmSeeds)
        && arraysEqual(replicationSeeds, protocol.replication.freshSeeds)
        && arraysEqual(schedules, protocol.replication.scheduleFamilies)
        && arraysEqual(profiles, protocol.replication.relayProfiles)
        && transactions === protocol.replication.transactionsPerCell
        && epochRequests === protocol.replication.epochRequests
        && runId === protocol.output.canonicalRunId;
    console.log(`CHARON E5 post-final fixed-runtime replication preflight for ${runId}`);
    console.log(`  Actors:       ${algorithmSeeds.join(",")}`);
    console.log(`  Fresh seeds:  ${replicationSeeds.join(",")}`);
    console.log(`  Cells:        ${schedules.length} schedules x ${profiles.length} profiles`);
    console.log(`  Workload:     ${transactions} requests/cell; ${epochRequests}/epoch`);
    console.log("  Pairing:      frozen float64 actor vs exact Q1e9 actor/projection");
    console.log("  Comparators:  static, causal MPC, periodic DAO(d=5), event DAO(d=5)");
    console.log(`  Output:       ${outputDir}`);
    console.log(`  Canonical:    ${canonical}`);
    console.log("  Governance:   final seeds 41--60 and validation seeds 61--80 are not reused");
    if (!shouldRun) {
        console.log("Preflight passed. No replication was run (add --run).");
        return;
    }
    if (fs.existsSync(outputDir) && !resume) {
        throw new Error(`Refusing to overwrite E5 evidence ${outputDir}; use --resume or a fresh run ID`);
    }
    fs.mkdirSync(outputDir, { recursive: true });

    const runtimeRules = { minimumWeight: protocol.source.minimumWeight ?? 12,
        maximumWeight: protocol.source.maximumWeight ?? 38,
        totalWeight: protocol.source.totalWeight ?? 100,
        maximumCoordinateDelta: evaluation.action.maximumCoordinateDeltaPerEpoch };
    const models = algorithmSeeds.map(algorithmSeed => {
        const sourceFile = path.resolve(ROOT, protocol.source.trainingDirectory,
            protocol.source.condition, `algorithm-seed-${algorithmSeed}`, "frozen-actor.json");
        const fixedFile = path.resolve(ROOT, protocol.source.fixedActorDirectory,
            `algorithm-seed-${algorithmSeed}.fixed.json`);
        if (!fs.existsSync(sourceFile) || !fs.existsSync(fixedFile)) {
            throw new Error(`Missing paired float/fixed actor for seed ${algorithmSeed}`);
        }
        const source = readJson(sourceFile); const fixed = readJson(fixedFile);
        validateCanonicalActor(fixed);
        if (fixed.sourceAlgorithmSeed !== algorithmSeed
            || fixed.sourceArtifactSha256 !== sha256File(sourceFile)) {
            throw new Error(`Fixed actor provenance mismatch for seed ${algorithmSeed}`);
        }
        const agent = new SACResidualAgentV28(agentOptions(evaluation, source, algorithmSeed));
        agent.restoreActorParameters(Float64Array.from(source.flatActor), source.actorShapes);
        return { algorithmSeed, sourceFile, fixedFile, source, fixed, agent };
    });
    const actionAlignedV27 = protocolWithActionRate(v27,
        evaluation.action.maximumCoordinateDeltaPerEpoch);
    const comparatorCandidates = loadComparatorCandidates(evaluation, sourceGate);
    const cellRows = []; const decisionRows = []; const baselineRows = []; const checkpoints = [];
    try {
        for (const replicationSeed of replicationSeeds) {
            const checkpointFile = path.join(outputDir, `replication-seed-${replicationSeed}.json`);
            if (fs.existsSync(checkpointFile)) {
                if (!resume) throw new Error(`Checkpoint exists for seed ${replicationSeed}`);
                const saved = readJson(checkpointFile);
                cellRows.push(...saved.cellRows); decisionRows.push(...saved.decisionRows);
                baselineRows.push(...saved.baselineRows); checkpoints.push(path.basename(checkpointFile));
                console.log(`  Replication seed ${replicationSeed}: already checkpointed`);
                continue;
            }
            const seedCells = []; const seedDecisions = []; const seedBaselines = [];
            for (const profile of profiles) for (const schedule of schedules) {
                const cellKey = `${replicationSeed}|${profile}|${schedule}`;
                const workload = generateV27Workload(v27, `E5-FIXED-RUNTIME:${cellKey}`,
                    schedule, profile, transactions, epochRequests);
                const staticResult = simulateV27Policy({ protocol: v27, workload,
                    policyName: "retuned_best_static", initialWeights: sourceGate.bestStatic.weights });
                const mpcResult = simulateV27Policy({ protocol: actionAlignedV27, workload,
                    policyName: "causal_mpc", initialWeights: sourceGate.bestStatic.weights,
                    controllerType: "causal_mpc", candidates: comparatorCandidates });
                const delayEpochs = v27.gate0.governanceReferenceDelayEpochs;
                const periodicResult = simulateV27Policy({ protocol: actionAlignedV27, workload,
                    policyName: `periodic_dao_delay_${delayEpochs}`,
                    initialWeights: sourceGate.bestStatic.weights,
                    controllerType: "periodic_governance", delayEpochs, candidates: comparatorCandidates });
                const eventResult = simulateV27Policy({ protocol: actionAlignedV27, workload,
                    policyName: `event_dao_delay_${delayEpochs}`,
                    initialWeights: sourceGate.bestStatic.weights,
                    controllerType: "event_governance", delayEpochs, candidates: comparatorCandidates });
                for (const [policy, result] of [["retuned_best_static", staticResult],
                    ["causal_mpc", mpcResult], [`periodic_dao_delay_${delayEpochs}`, periodicResult],
                    [`event_dao_delay_${delayEpochs}`, eventResult]]) {
                    seedBaselines.push({ replication_seed: replicationSeed, relay_profile: profile,
                        schedule_family: schedule, cell_key: cellKey, policy,
                        constrained_utility: result.constrainedUtility,
                        aggregate_operational_violation: result.aggregateOperationalViolation });
                }
                for (const model of models) {
                    const metadata = { algorithm_seed: model.algorithmSeed,
                        replication_seed: replicationSeed, relay_profile: profile,
                        schedule_family: schedule, cell_key: cellKey };
                    const paired = runPairedCell({ evaluation, v27, sourceGate, workload,
                        agent: model.agent, fixedModel: model.fixed, runtimeRules, metadata });
                    seedDecisions.push(...paired.decisionRows);
                    const fixedDecisions = paired.fixedResult.decisions;
                    seedCells.push({ ...metadata, requests: paired.relayComparisons,
                        decisions: paired.decisionRows.length,
                        relay_selection_disagreements: paired.relayDisagreements,
                        gate_decision_disagreements: paired.gateDisagreements,
                        float_constrained_utility: paired.floatResult.constrainedUtility,
                        fixed_constrained_utility: paired.fixedResult.constrainedUtility,
                        fixed_minus_float_utility: paired.fixedResult.constrainedUtility
                            - paired.floatResult.constrainedUtility,
                        float_operational_violation: paired.floatResult.aggregateOperationalViolation,
                        fixed_operational_violation: paired.fixedResult.aggregateOperationalViolation,
                        fixed_safety_veto_rate: mean(fixedDecisions.map(row => Number(row.vetoed))),
                        fixed_mean_accepted_delta_l1: mean(fixedDecisions.map(row => row.acceptedDeltaL1)) });
                }
            }
            writeJson(checkpointFile, { schemaVersion: 1, replicationSeed,
                cellRows: seedCells, decisionRows: seedDecisions, baselineRows: seedBaselines });
            cellRows.push(...seedCells); decisionRows.push(...seedDecisions);
            baselineRows.push(...seedBaselines); checkpoints.push(path.basename(checkpointFile));
            console.log(`  Replication seed ${replicationSeed}: complete`);
        }
    } finally { models.forEach(model => model.agent.dispose()); }

    const thresholds = protocol.equivalenceThresholds;
    const relayComparisons = cellRows.reduce((sum, row) => sum + row.requests, 0);
    const relayDisagreements = cellRows.reduce((sum, row) => sum + row.relay_selection_disagreements, 0);
    const gateDisagreements = cellRows.reduce((sum, row) => sum + row.gate_decision_disagreements, 0);
    const equivalenceSummary = {
        actors: algorithmSeeds.length, replicationSeeds: replicationSeeds.length,
        workloadCells: cellRows.length, decisions: decisionRows.length,
        routedRequests: relayComparisons,
        meanAbsoluteActionError: mean(decisionRows.map(row => row.mean_absolute_action_error)),
        maximumAbsoluteActionError: Math.max(...decisionRows.map(row => row.maximum_absolute_action_error)),
        meanProjectedWeightL1: mean(decisionRows.map(row => row.projected_weight_l1)),
        maximumProjectedWeightL1: Math.max(...decisionRows.map(row => row.projected_weight_l1)),
        meanAcceptedWeightTrajectoryL1: mean(decisionRows.map(row => row.accepted_weight_trajectory_l1)),
        maximumAcceptedWeightTrajectoryL1: Math.max(...decisionRows.map(row => row.accepted_weight_trajectory_l1)),
        gateDecisionDisagreements: gateDisagreements,
        gateDecisionDisagreementRate: gateDisagreements / Math.max(1, decisionRows.length),
        relaySelectionDisagreements: relayDisagreements,
        relaySelectionDisagreementRate: relayDisagreements / Math.max(1, relayComparisons),
        meanFixedMinusFloatUtility: mean(cellRows.map(row => row.fixed_minus_float_utility)),
        maximumCellAbsoluteUtilityDelta: Math.max(...cellRows.map(row => Math.abs(row.fixed_minus_float_utility))) };
    const equivalenceChecks = {
        meanAbsoluteActionError: equivalenceSummary.meanAbsoluteActionError
            <= thresholds.maximumMeanAbsoluteActionError,
        maximumAbsoluteActionError: equivalenceSummary.maximumAbsoluteActionError
            <= thresholds.maximumAbsoluteActionError,
        meanProjectedWeightL1: equivalenceSummary.meanProjectedWeightL1
            <= thresholds.maximumMeanProjectedWeightL1,
        maximumProjectedWeightL1: equivalenceSummary.maximumProjectedWeightL1
            <= thresholds.maximumProjectedWeightL1,
        meanAcceptedWeightTrajectoryL1: equivalenceSummary.meanAcceptedWeightTrajectoryL1
            <= thresholds.maximumMeanAcceptedWeightTrajectoryL1,
        maximumAcceptedWeightTrajectoryL1: equivalenceSummary.maximumAcceptedWeightTrajectoryL1
            <= thresholds.maximumAcceptedWeightTrajectoryL1,
        gateDecisionDisagreementRate: equivalenceSummary.gateDecisionDisagreementRate
            <= thresholds.maximumGateDecisionDisagreementRate,
        relaySelectionDisagreementRate: equivalenceSummary.relaySelectionDisagreementRate
            <= thresholds.maximumRelaySelectionDisagreementRate,
        maximumCellAbsoluteUtilityDelta: equivalenceSummary.maximumCellAbsoluteUtilityDelta
            <= thresholds.maximumCellAbsoluteUtilityDelta };

    const baselineMap = new Map(baselineRows.map(row => [`${row.policy}|${row.cell_key}`, row]));
    const delayEpochs = v27.gate0.governanceReferenceDelayEpochs;
    const policies = ["retuned_best_static", "causal_mpc", `periodic_dao_delay_${delayEpochs}`,
        `event_dao_delay_${delayEpochs}`];
    const deltas = Object.fromEntries(policies.map(policy => [policy, cellRows.map(row => ({
        algorithm_seed: row.algorithm_seed, cell_key: row.cell_key,
        relay_profile: row.relay_profile, schedule_family: row.schedule_family,
        delta: row.fixed_constrained_utility - baselineMap.get(`${policy}|${row.cell_key}`).constrained_utility,
    }))]));
    const cellKeys = [...new Set(cellRows.map(row => row.cell_key))];
    const bootstrapReplicates = smoke ? 100 : protocol.replication.bootstrapReplicates;
    const bootstraps = Object.fromEntries(policies.map(policy => [policy,
        twoWayBootstrap(deltas[policy], algorithmSeeds, cellKeys, bootstrapReplicates, `${runId}:${policy}`)]));
    const profileScheduleSummary = [];
    for (const profile of profiles) for (const schedule of schedules) {
        const selected = row => row.relay_profile === profile && row.schedule_family === schedule;
        profileScheduleSummary.push({ relay_profile: profile, schedule_family: schedule,
            fixed_minus_retuned_static: mean(deltas.retuned_best_static.filter(selected).map(row => row.delta)),
            fixed_minus_causal_mpc: mean(deltas.causal_mpc.filter(selected).map(row => row.delta)),
            fixed_minus_periodic_dao: mean(deltas[`periodic_dao_delay_${delayEpochs}`]
                .filter(selected).map(row => row.delta)),
            fixed_minus_event_dao: mean(deltas[`event_dao_delay_${delayEpochs}`]
                .filter(selected).map(row => row.delta)) });
    }
    const rules = evaluation.finalGate;
    const performanceChecks = {
        fixedSuperiorToRetunedStatic: bootstraps.retuned_best_static.low
            >= rules.minimumCleanGainOverStaticBootstrapLcb95,
        fixedNonInferiorToCausalMpc: bootstraps.causal_mpc.low
            >= -rules.cleanNonInferiorityToCausalMpcMargin,
        fixedSuperiorToPeriodicDao: bootstraps[`periodic_dao_delay_${delayEpochs}`].low
            >= rules.minimumCleanGainOverPeriodicDaoBootstrapLcb95,
        fixedSuperiorToEventDao: bootstraps[`event_dao_delay_${delayEpochs}`].low
            >= rules.minimumCleanGainOverEventDaoBootstrapLcb95,
        noProfileScheduleLossVsStatic: profileScheduleSummary.every(row =>
            row.fixed_minus_retuned_static >= -rules.maximumMeanProfileScheduleCleanLossVsStatic),
        boundedProfileScheduleLossVsMpc: profileScheduleSummary.every(row =>
            row.fixed_minus_causal_mpc >= -rules.maximumMeanProfileScheduleCleanLossVsMpc),
        boundedProfileScheduleLossVsPeriodicDao: profileScheduleSummary.every(row =>
            row.fixed_minus_periodic_dao >= -rules.maximumMeanProfileScheduleCleanLossVsDao),
        boundedProfileScheduleLossVsEventDao: profileScheduleSummary.every(row =>
            row.fixed_minus_event_dao >= -rules.maximumMeanProfileScheduleCleanLossVsDao) };
    const equivalencePassed = Object.values(equivalenceChecks).every(Boolean);
    const performancePassed = Object.values(performanceChecks).every(Boolean);
    const decision = !canonical ? "E5_NONCANONICAL_SMOKE_COMPLETE"
        : equivalencePassed && performancePassed
            ? "E5_FIXED_RUNTIME_REPLICATION_SUPPORTS_FROZEN_CLAIMS"
            : equivalencePassed
                ? "E5_FIXED_RUNTIME_REPLICATION_NEGATIVE_NO_RETUNING"
                : "E5_FIXED_RUNTIME_GAP_FAIL_REVIEW";
    const report = { schemaVersion: 1, protocolVersion: protocol.protocolVersion,
        runId, createdAtUtc: new Date().toISOString(), canonical, smoke,
        config: path.relative(ROOT, configPath), configSha256: sha256File(configPath),
        governance: protocol.governance, algorithmSeeds, replicationSeeds,
        schedules, profiles, transactionsPerCell: transactions, epochRequests,
        equivalenceThresholds: thresholds, equivalenceSummary, equivalenceChecks,
        performanceThresholds: rules, bootstraps, profileScheduleSummary,
        performanceChecks, decision,
        claimBoundary: "Post-final fresh-seed replication of the frozen float/fixed policy and comparators; not a rerun or relabeling of locked-final seeds 41--60." };
    csv(path.join(outputDir, "paired-runtime-cells.csv"), cellRows);
    csv(path.join(outputDir, "decision-diagnostics.csv"), decisionRows);
    csv(path.join(outputDir, "comparator-cells.csv"), baselineRows);
    csv(path.join(outputDir, "profile-schedule-summary.csv"), profileScheduleSummary);
    writeJson(path.join(outputDir, "audit.json"), report);
    writeRunManifest({ projectRoot: ROOT, outputDir,
        scenario: "e5_post_final_fixed_runtime_replication",
        seed: `${algorithmSeeds.join("-")}_${replicationSeeds.join("-")}`,
        config: { runId, protocolVersion: protocol.protocolVersion, canonical, smoke,
            finalSeedsTouched: false, validationSeedsTouched: false,
            architectureAndThresholdsFrozen: true },
        files: [...checkpoints, "paired-runtime-cells.csv", "decision-diagnostics.csv",
            "comparator-cells.csv", "profile-schedule-summary.csv", "audit.json"] });
    writeChecksums(outputDir, runId);
    console.log(`E5 fixed-runtime replication evidence written to ${outputDir}`);
    console.log(`  Gate disagreement:  ${equivalenceSummary.gateDecisionDisagreements}/${equivalenceSummary.decisions}`);
    console.log(`  Relay disagreement: ${equivalenceSummary.relaySelectionDisagreements}/${equivalenceSummary.routedRequests}`);
    console.log(`  Max |fixed-float utility|: ${equivalenceSummary.maximumCellAbsoluteUtilityDelta.toExponential(3)}`);
    for (const policy of policies) console.log(`  Fixed - ${policy}: ${bootstraps[policy].mean.toFixed(6)} `
        + `(95% [${bootstraps[policy].low.toFixed(6)}, ${bootstraps[policy].high.toFixed(6)}])`);
    console.log(`  Decision: ${decision}`);
    if (canonical && (!equivalencePassed || !performancePassed)) process.exitCode = 2;
}

if (require.main === module) {
    main().catch(error => {
        console.error(`E5 fixed-runtime replication failed: ${error.stack || error.message}`);
        process.exitCode = 1;
    });
}

