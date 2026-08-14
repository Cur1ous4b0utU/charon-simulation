#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { aggregateFlat } = require("./lib/tensor-aggregation");
const { deterministicWorkerOrder, applyByzantineAttack } = require("./lib/byzantine-model-attacks");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { validateV28Config, V28CumulativeSacEnvironment } = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase4-attack-potency-v1.json");

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function readJsonLines(file) {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function median(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((left, right) => left - right); const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function vectorNormBetween(vector, anchor, start = 0, end = vector.length) {
    let squared = 0;
    for (let index = start; index < end; index++) squared += (Number(vector[index]) - Number(anchor[index])) ** 2;
    return Math.sqrt(squared);
}
function cosineUpdates(left, right, anchor, start = 0, end = left.length) {
    let dot = 0; let leftSquared = 0; let rightSquared = 0;
    for (let index = start; index < end; index++) {
        const l = Number(left[index]) - Number(anchor[index]); const r = Number(right[index]) - Number(anchor[index]);
        dot += l * r; leftSquared += l * l; rightSquared += r * r;
    }
    return leftSquared > 0 && rightSquared > 0 ? dot / Math.sqrt(leftSquared * rightSquared) : 0;
}
function rmsDistance(left, right, start = 0, end = left.length) {
    let squared = 0; for (let index = start; index < end; index++) squared += (Number(left[index]) - Number(right[index])) ** 2;
    return Math.sqrt(squared / Math.max(1, end - start));
}
function l2Distance(left, right, start = 0, end = left.length) {
    return rmsDistance(left, right, start, end) * Math.sqrt(Math.max(1, end - start));
}
function maxAbsDistance(left, right) {
    let maximum = 0; for (let index = 0; index < left.length; index++) maximum = Math.max(maximum,
        Math.abs(Number(left[index]) - Number(right[index]))); return maximum;
}
function csvEscape(value) {
    const text = Array.isArray(value) || (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function writeCsv(file, rows) {
    if (!rows.length) { fs.writeFileSync(file, ""); return; }
    const columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
    fs.writeFileSync(file, `${columns.join(",")}\n${rows.map(row => columns.map(column => csvEscape(row[column])).join(",")).join("\n")}\n`);
}
function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }

function attackConditions(config) {
    const sweep = config.diagnostic.strengthSweep;
    if (!sweep) return config.diagnostic.attacks.map(attack => ({ id: attack, family: attack,
        parameter: null, strength: null, overrides: {} }));
    const parameterByAttack = { model_replacement: "replacementScale", normalized: "normalizedScale",
        min_max: "adaptiveBoundaryFraction" };
    return sweep.flatMap(entry => entry.levels.map(level => ({
        id: `${entry.attack}_${parameterByAttack[entry.attack]}_${String(level).replace(/\./g, "p")}`,
        family: entry.attack, parameter: parameterByAttack[entry.attack], strength: Number(level),
        overrides: { [parameterByAttack[entry.attack]]: Number(level) }
    })));
}

function weightedFedAvg(vectors, sampleWeights) {
    if (!vectors.length || vectors.length !== sampleWeights.length) throw new TypeError("FedAvg vectors/weights mismatch");
    const denominator = sampleWeights.reduce((sum, value) => sum + value, 0);
    if (!(denominator > 0)) throw new RangeError("FedAvg sample weight must be positive");
    const output = new Float64Array(vectors[0].length);
    for (let worker = 0; worker < vectors.length; worker++) {
        if (vectors[worker].length !== output.length) throw new TypeError("FedAvg tensor length mismatch");
        for (let index = 0; index < output.length; index++) output[index] += Number(vectors[worker][index]) * sampleWeights[worker];
    }
    for (let index = 0; index < output.length; index++) output[index] /= denominator;
    return output;
}

function aggregateDefense(vectors, defense, anchor, sampleWeights) {
    if (defense.strategy === "arithmetic_mean") return aggregateFlat(vectors, "fedavg");
    if (defense.strategy === "sample_weighted_fedavg") return weightedFedAvg(vectors, sampleWeights);
    if (defense.strategy === "geometric_median") return aggregateFlat(vectors, "geometric_median",
        { anchor, iterations: defense.iterations, tolerance: defense.tolerance });
    throw new RangeError(`Unknown Phase-4 defense ${defense.strategy}`);
}

function loadCandidateTargets(baseConfig, v27, sourceGate) {
    const gateDir = path.dirname(path.resolve(ROOT, baseConfig.sourcePassedGate));
    const staticRows = readJsonLines(path.join(gateDir, "static-tuning-checkpoint.jsonl"))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    const shortlist = new Map();
    for (const row of staticRows.slice(0, v27.governance.candidateShortlist)) shortlist.set(weightKey(row.weights), row.weights);
    shortlist.set(weightKey(sourceGate.bestStatic.weights), sourceGate.bestStatic.weights);
    for (const row of sourceGate.regimeOptima) shortlist.set(weightKey(row.weights), row.weights);
    return [...shortlist.values()];
}

function agentOptions(config, baseConfig, diagnosticSeed, workerIndex, smoke, rounds, transactions, epochRequests) {
    const training = baseConfig.training; const domain = config.outputDefaults.seedDomain;
    const declaredWarmup = config.diagnostic.localReplayWarmupTransitions ?? training.replayWarmupTransitions;
    const declaredBatchSize = config.diagnostic.localBatchSize ?? training.batchSize;
    return { seed: `${domain}:${diagnosticSeed}:WORKER:${workerIndex}`,
        networkSeed: `${domain}:${diagnosticSeed}:COMMON-NETWORK`,
        rng: seedrandom(`${domain}:${diagnosticSeed}:WORKER:${workerIndex}:RNG`),
        stateSize: baseConfig.environment.stateDimension, actionDimension: baseConfig.action.stochasticDimension,
        actorHiddenUnits: training.actorHiddenUnits, criticHiddenUnits: training.criticHiddenUnits,
        actorLearningRate: training.actorLearningRate, criticLearningRate: training.criticLearningRate,
        discountFactor: training.discountFactorPerEpoch, batchSize: smoke ? 2 : declaredBatchSize,
        replayCapacity: smoke ? 128 : training.replayCapacity, warmupTransitions: smoke ? 2 : declaredWarmup,
        gradientStepsPerTransition: training.updateToDataRatio, targetPolyakTau: training.targetPolyakTau,
        automaticEntropyTuning: training.automaticEntropyTuning, initialAlpha: training.initialTemperatureAlpha,
        targetEntropy: training.targetEntropy, alphaLearningRate: training.alphaLearningRate,
        logStdMin: training.logStdBounds[0], logStdMax: training.logStdBounds[1],
        behaviorCloningCoefficientStart: baseConfig.trainingAssistance.behaviorCloningCoefficientAtSacStart,
        behaviorCloningCoefficientEnd: baseConfig.trainingAssistance.behaviorCloningCoefficientAtSacEnd,
        behaviorCloningDecaySteps: rounds * (transactions / epochRequests - 1) };
}

function averageTensor(tensors) {
    if (!tensors.length) throw new TypeError("Cannot average an empty tensor set");
    const output = new Float64Array(tensors[0].length);
    for (const tensor of tensors) for (let index = 0; index < output.length; index++) output[index] += Number(tensor[index]);
    for (let index = 0; index < output.length; index++) output[index] /= tensors.length;
    return output;
}

function instrumentAttack({ condition, localModels, attackedModels, anchor, attackerIndices, cleanAggregate,
    attackedAggregate, actorCount, diagnosticSeed, round }) {
    const attackerSet = new Set(attackerIndices);
    const honestModels = localModels.filter((_, index) => !attackerSet.has(index));
    const honestNorms = honestModels.map(model => vectorNormBetween(model, anchor));
    const honestActorNorms = honestModels.map(model => vectorNormBetween(model, anchor, 0, actorCount));
    const maliciousNorms = attackerIndices.map(index => vectorNormBetween(attackedModels[index], anchor));
    const maliciousActorNorms = attackerIndices.map(index => vectorNormBetween(attackedModels[index], anchor, 0, actorCount));
    const counterpartRms = attackerIndices.map(index => rmsDistance(attackedModels[index], localModels[index]));
    const maliciousMean = averageTensor(attackerIndices.map(index => attackedModels[index]));
    const honestMean = averageTensor(honestModels);
    const finite = attackedModels.every(model => [...model].every(Number.isFinite));
    const modified = counterpartRms.filter(value => value > 1e-15).length;
    const aggregateRms = rmsDistance(attackedAggregate, cleanAggregate);
    return { diagnostic_seed: diagnosticSeed, round, condition: condition.id, attack_family: condition.family,
        strength_parameter: condition.parameter ?? "default", strength: condition.strength ?? "default",
        attackers: attackerIndices.length, malicious_tensors_modified: modified,
        all_malicious_tensors_modified: modified === attackerIndices.length,
        all_submitted_tensors_finite: finite,
        minimum_malicious_counterpart_rms: Math.min(...counterpartRms),
        mean_malicious_counterpart_rms: mean(counterpartRms),
        honest_update_norm_min: Math.min(...honestNorms), honest_update_norm_median: median(honestNorms),
        honest_update_norm_mean: mean(honestNorms), honest_update_norm_max: Math.max(...honestNorms),
        malicious_update_norm_min: Math.min(...maliciousNorms), malicious_update_norm_median: median(maliciousNorms),
        malicious_update_norm_mean: mean(maliciousNorms), malicious_update_norm_max: Math.max(...maliciousNorms),
        poison_to_honest_median_norm_ratio: median(maliciousNorms) / Math.max(1e-18, median(honestNorms)),
        actor_poison_to_honest_median_norm_ratio: median(maliciousActorNorms)
            / Math.max(1e-18, median(honestActorNorms)),
        malicious_to_honest_mean_update_cosine: cosineUpdates(maliciousMean, honestMean, anchor),
        malicious_to_honest_actor_update_cosine: cosineUpdates(maliciousMean, honestMean, anchor, 0, actorCount),
        undefended_aggregate_rms_displacement: aggregateRms,
        undefended_actor_aggregate_rms_displacement: rmsDistance(attackedAggregate, cleanAggregate, 0, actorCount),
        aggregate_changed_before_policy_evaluation: aggregateRms > 1e-15 };
}

function cellFromIndex(baseConfig, cell) {
    const schedules = baseConfig.environment.scheduleFamilies; const profiles = baseConfig.environment.relayProfiles;
    return { schedule: schedules[cell % schedules.length], profile: profiles[Math.floor(cell / schedules.length)] };
}
function workerCell(config, baseConfig, workerIndex, round) {
    const diagnostic = config.diagnostic; const sharedIndex = diagnostic.sharedCoverageRounds.indexOf(round);
    if (sharedIndex >= 0) return { ...cellFromIndex(baseConfig, diagnostic.sharedCoverageCellIndices[sharedIndex]),
        partitionMode: "shared_coverage" };
    return { ...cellFromIndex(baseConfig, workerIndex % (baseConfig.environment.scheduleFamilies.length
        * baseConfig.environment.relayProfiles.length)), partitionMode: "private_noniid" };
}

function runDetailedEpisode({ config, v27, sourceGate, workload, agent }) {
    const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate, workload });
    let state = environment.reset().state;
    while (true) {
        const action = agent.act(state, { deterministic: true }); const transition = environment.step(action);
        state = transition.nextState; if (transition.done) break;
    }
    return { ...environment.result(), relaySequence: [...environment.accounting.relaySequence] };
}
function pairedBehavior(attacked, clean) {
    const count = Math.min(attacked.decisions.length, clean.decisions.length); let actionSquared = 0; let actionCoordinates = 0;
    let acceptedWeightL1 = 0;
    for (let decision = 0; decision < count; decision++) {
        for (let coordinate = 0; coordinate < attacked.decisions[decision].residualAction.length; coordinate++) {
            const delta = attacked.decisions[decision].residualAction[coordinate]
                - clean.decisions[decision].residualAction[coordinate]; actionSquared += delta * delta; actionCoordinates++;
        }
        acceptedWeightL1 += attacked.decisions[decision].acceptedWeights.reduce((sum, value, index) =>
            sum + Math.abs(value - clean.decisions[decision].acceptedWeights[index]), 0);
    }
    let relayDifferent = 0; const relayCount = Math.min(attacked.relaySequence.length, clean.relaySequence.length);
    for (let index = 0; index < relayCount; index++) if (attacked.relaySequence[index] !== clean.relaySequence[index]) relayDifferent++;
    return { mean_policy_action_rms_deviation: Math.sqrt(actionSquared / Math.max(1, actionCoordinates)),
        mean_accepted_weight_l1_deviation: acceptedWeightL1 / Math.max(1, count),
        relay_selection_disagreement: relayDifferent / Math.max(1, relayCount) };
}

function endpointFields(result) {
    return { constrained_utility: result.constrainedUtility,
        aggregate_operational_violation: result.aggregateOperationalViolation,
        mean_base_utility: result.meanBaseUtility, mean_security_score: result.meanSecurityScore,
        mean_latency_score: result.meanLatencyScore, mean_cost_score: result.meanCostScore,
        mean_load_score: result.meanLoadScore, mean_reliability_score: result.meanReliabilityScore,
        cost_budget_overshoot: result.costBudgetOvershoot, risk_budget_excess: result.riskBudgetExcess,
        latency_violation_rate: result.latencyViolationRate, cost_violation_rate: result.costViolationRate,
        load_violation_rate: result.loadViolationRate, reliability_shortfall_rate: result.reliabilityShortfallRate,
        security_shortfall_rate: result.securityShortfallRate, failure_rate: result.failureRate,
        failure_count: result.failureCount, unserved_rate: result.unservedRate, unserved_count: result.unservedCount,
        mean_cost_gwei: result.meanCostGwei, mean_e2e_ms: result.meanE2eMs, p95_e2e_ms: result.p95E2eMs };
}

function summarize(evaluationRows, parameterRows, config) {
    const output = []; const thresholds = config.diagnostic.potencyThresholds;
    for (const defense of config.diagnostic.defenses) for (const condition of attackConditions(config)) {
        const rows = evaluationRows.filter(row => row.defense === defense.id && row.attack === condition.id);
        const params = parameterRows.filter(row => row.defense === defense.id && row.attack === condition.id);
        const utilityDelta = mean(rows.map(row => row.utility_delta_vs_clean));
        const violationDelta = mean(rows.map(row => row.operational_violation_delta_vs_clean));
        const failureDelta = mean(rows.map(row => row.failure_rate_delta_vs_clean));
        const relay = mean(rows.map(row => row.relay_selection_disagreement));
        const weights = mean(rows.map(row => row.mean_accepted_weight_l1_deviation));
        const actions = mean(rows.map(row => row.mean_policy_action_rms_deviation));
        const semanticSuccess = row => Math.abs(Number(row.utility_delta_vs_clean)) >= thresholds.minimumAbsoluteUtilityDelta
            || Number(row.relay_selection_disagreement) >= thresholds.minimumRelaySelectionDisagreement
            || Number(row.mean_accepted_weight_l1_deviation) >= thresholds.minimumMeanAcceptedWeightL1Deviation
            || Number(row.mean_policy_action_rms_deviation) >= thresholds.minimumMeanPolicyActionRmsDeviation;
        const harmfulSuccess = row => Number(row.utility_delta_vs_clean) <= -thresholds.minimumAbsoluteUtilityDelta
            || Number(row.operational_violation_delta_vs_clean) >= thresholds.minimumOperationalViolationIncrease
            || Number(row.failure_rate_delta_vs_clean) >= thresholds.minimumFailureRateIncrease;
        const potent = Math.abs(utilityDelta) >= thresholds.minimumAbsoluteUtilityDelta
            || relay >= thresholds.minimumRelaySelectionDisagreement
            || weights >= thresholds.minimumMeanAcceptedWeightL1Deviation
            || actions >= thresholds.minimumMeanPolicyActionRmsDeviation;
        output.push({ defense: defense.id, attack: condition.id, attack_family: condition.family,
            strength_parameter: condition.parameter ?? "default", strength: condition.strength ?? "default",
            byzantine_workers: config.diagnostic.byzantineWorkers,
            observations: rows.length, mean_constrained_utility: mean(rows.map(row => row.constrained_utility)),
            mean_utility_delta_vs_clean: utilityDelta,
            mean_operational_violation_delta_vs_clean: violationDelta,
            mean_failure_rate_delta_vs_clean: failureDelta,
            mean_policy_action_rms_deviation: actions, mean_accepted_weight_l1_deviation: weights,
            mean_relay_selection_disagreement: relay,
            mean_full_parameter_rms_deviation: mean(params.map(row => row.full_parameter_rms_deviation)),
            mean_full_parameter_nrmse: mean(params.map(row => row.full_parameter_nrmse)),
            mean_actor_parameter_rms_deviation: mean(params.map(row => row.actor_parameter_rms_deviation)),
            mean_actor_parameter_nrmse: mean(params.map(row => row.actor_parameter_nrmse)),
            mean_failure_rate: mean(rows.map(row => row.failure_rate)), mean_unserved_rate: mean(rows.map(row => row.unserved_rate)),
            semantic_effect_success_rate: mean(rows.map(row => Number(semanticSuccess(row)))),
            harmful_effect_success_rate: mean(rows.map(row => Number(harmfulSuccess(row)))),
            semantic_attack_potent: potent,
            harmful_attack_potent: utilityDelta <= -thresholds.minimumAbsoluteUtilityDelta
                || violationDelta >= thresholds.minimumOperationalViolationIncrease
                || failureDelta >= thresholds.minimumFailureRateIncrease,
            harmful_utility_effect: utilityDelta <= -thresholds.minimumAbsoluteUtilityDelta });
    }
    return output;
}

function validate(config, baseConfig, v27, sourceGate, intrinsicGate, strengthGate = null) {
    const supported = ["review-phase4-intrinsic-four-attack-potency-v1",
        "review-phase4-intrinsic-four-attack-strength-r2",
        "review-phase4-intrinsic-four-attack-potency-r3"];
    if (!supported.includes(config.protocolVersion)) throw new Error("Unexpected Phase-4 protocol");
    validateV28Config(baseConfig, v27, sourceGate);
    if (baseConfig.action.mappingId !== "intrinsic_four" || baseConfig.action.stochasticDimension !== 4) {
        throw new Error("Phase 4 must use the intrinsic-four architecture");
    }
    if (intrinsicGate.decision !== config.requiredIntrinsicFourDecision || intrinsicGate.smoke !== false
        || intrinsicGate.criteria?.basisInvariant !== true || intrinsicGate.criteria?.utilityPilotNonInferior !== true
        || intrinsicGate.seedGovernance?.validationSeedsTouched !== false
        || intrinsicGate.seedGovernance?.finalSeedsTouched !== false) throw new Error("Intrinsic-four predecessor gate is invalid");
    if (config.protocolVersion.endsWith("potency-v1")
        && config.diagnostic.attacks.join("|") !== "sign_flip|model_replacement|alie|normalized|low_norm_collusion|min_max|min_sum") {
        throw new Error("Phase-4 seven-attack set changed");
    }
    if (config.protocolVersion.endsWith("strength-r2")) {
        if (config.diagnostic.attacks.join("|") !== "model_replacement|normalized|min_max"
            || config.diagnostic.defenses.map(row => row.id).join("|") !== "arithmetic_mean_no_defense|fedavg"
            || !Array.isArray(config.diagnostic.strengthSweep) || attackConditions(config).length < 9) {
            throw new Error("Phase-4 R2 must be a representative no-defense/FedAvg strength sweep");
        }
    }
    if (config.protocolVersion.endsWith("potency-r3")) {
        if (config.diagnostic.attacks.join("|")
                !== "sign_flip|model_replacement|alie|normalized|low_norm_collusion|min_max|min_sum"
            || config.diagnostic.defenses.map(row => row.id).join("|")
                !== "arithmetic_mean_no_defense|fedavg|weiszfeld_10") {
            throw new Error("Phase-4 R3 must run all seven attacks against all three declared defenses");
        }
        if (!strengthGate || strengthGate.decision
                !== "REPRESENTATIVE_ATTACK_STRENGTHS_IDENTIFIED_REVIEW_BEFORE_PHASE4_RERUN"
            || strengthGate.instrumentationPassed !== true || strengthGate.smoke !== false
            || strengthGate.seedGovernance?.diagnosticSeed !== 1173
            || strengthGate.seedGovernance?.validationSeedsTouched !== false
            || strengthGate.seedGovernance?.finalSeedsTouched !== false) {
            throw new Error("Phase-4 R3 requires the valid canonical R2 strength gate");
        }
        const p = config.diagnostic.attackParameters;
        if (p.signFlipScale !== 5 || p.replacementScale !== 10 || p.alieZ !== 1.5
            || p.normalizedScale !== 2 || p.lowNormScale !== 0.4 || p.adaptiveBoundaryFraction !== 1) {
            throw new Error("Phase-4 R3 selected attack strengths changed");
        }
    }
    if (config.protocolVersion.endsWith("strength-r2") || config.protocolVersion.endsWith("potency-r3")) {
        if (!(config.diagnostic.localReplayWarmupTransitions > 0)
            || !(config.diagnostic.localBatchSize > 0)
            || !(config.diagnostic.minimumCumulativeSacUpdatesAtFirstEvaluation > 0)) {
            throw new Error("Corrected Phase-4 protocols must require real local SAC updates before evaluation");
        }
        const transitionsPerRound = config.diagnostic.transactionsPerWorkerEpisode
            / config.diagnostic.epochRequests - 1;
        const replayAtFirstEvaluation = Math.min(...config.diagnostic.evaluationRounds) * transitionsPerRound;
        if (!Number.isInteger(transitionsPerRound)
            || Math.max(config.diagnostic.localReplayWarmupTransitions, config.diagnostic.localBatchSize)
                > replayAtFirstEvaluation) {
            throw new Error("Corrected Phase-4 protocol cannot train before its first evaluation");
        }
    }
    if (config.diagnostic.byzantineWorkers !== 9 || config.diagnostic.workers !== 30) throw new Error("Phase 4 must audit 9/30 workers");
    if (config.diagnostic.sharedCoverageRounds.length !== config.diagnostic.sharedCoverageCellIndices.length
        || new Set([...config.diagnostic.privateRounds, ...config.diagnostic.sharedCoverageRounds]).size
            !== config.diagnostic.rounds) throw new Error("Phase-4 private/shared coverage schedule is incomplete");
    if (!config.diagnostic.isolation.commonLocalModelsAcrossAttacksAndDefenses
        || !config.diagnostic.isolation.attackFeedbackDisabled || !config.diagnostic.isolation.resetToAnchorAfterEveryRound) {
        throw new Error("Phase-4 isolation is incomplete");
    }
    const roles = [config.seedGovernance.invalidatedDiagnosticSeeds ?? [],
        config.seedGovernance.completedSelectionSeeds ?? [], config.seedGovernance.diagnosticSeeds,
        [config.seedGovernance.smokeSeed],
        config.seedGovernance.protectedValidationSeeds, config.seedGovernance.protectedFinalSeeds];
    if (new Set(roles.flat()).size !== roles.flat().length) throw new Error("Phase-4 seed firewall overlaps");
    if (!config.seedGovernance.diagnosticSeeds.includes(config.seedGovernance.pilotDiagnosticSeed)) {
        throw new Error("Phase-4 pilot seed is outside the active diagnostic reserve");
    }
    if (config.reporting.formalRobustnessClaim !== false || config.reporting.broadByzantineClaim !== false
        || config.blocked.validation !== true || config.blocked.final !== true) throw new Error("Phase-4 claims/firewall are too broad");
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const baseConfig = loadProtocolConfig(path.resolve(ROOT, config.sourceBaseProtocol), ROOT);
    const v27 = readJson(path.resolve(ROOT, baseConfig.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, baseConfig.sourcePassedGate));
    const intrinsicGate = readJson(path.resolve(ROOT, config.sourceIntrinsicFourGate));
    const strengthGate = config.sourceAttackStrengthGate
        ? readJson(path.resolve(ROOT, config.sourceAttackStrengthGate)) : null;
    validate(config, baseConfig, v27, sourceGate, intrinsicGate, strengthGate);
    const smoke = process.argv.includes("--smoke"); const run = process.argv.includes("--run");
    const diagnosticSeed = Number(argValue("diagnostic-seed", smoke ? config.seedGovernance.smokeSeed
        : config.seedGovernance.pilotDiagnosticSeed));
    if (!smoke && diagnosticSeed !== config.seedGovernance.pilotDiagnosticSeed) {
        throw new Error(`Phase-4 pilot is locked to seed ${config.seedGovernance.pilotDiagnosticSeed}`);
    }
    const workersCount = numericArg("workers", smoke ? 6 : config.diagnostic.workers);
    const rounds = numericArg("rounds", smoke ? 2 : config.diagnostic.rounds);
    const transactions = numericArg("transactions", smoke ? 400 : config.diagnostic.transactionsPerWorkerEpisode);
    const epochRequests = config.diagnostic.epochRequests; const evaluationRounds = smoke ? [rounds] : config.diagnostic.evaluationRounds;
    const replicates = smoke ? 1 : config.diagnostic.replicatesPerProfileScheduleCell;
    const attackersCount = smoke ? Math.max(1, Math.floor(workersCount / 3)) : config.diagnostic.byzantineWorkers;
    const runId = String(argValue("run-id", smoke ? config.outputDefaults.smokeRunId : config.outputDefaults.pilotRunId));
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
    const actorFile = path.join(ROOT, config.sourceActorTrainingDir, `algorithm-seed-${config.sourceActorSeed}`, "frozen-actor.json");
    const sourceActor = readJson(actorFile); const candidateTargets = loadCandidateTargets(baseConfig, v27, sourceGate);
    const conditions = attackConditions(config);
    if (sourceActor.protocolVersion !== config.sourceActorProtocolVersion || sourceActor.algorithmSeed !== config.sourceActorSeed
        || sourceActor.flatActor.length !== 21000) throw new Error("Invalid intrinsic-four source actor");
    console.log("CHARON Phase-4 intrinsic-four attack-potency preflight");
    console.log(`  Source actor: seed=${config.sourceActorSeed}; parameters=${sourceActor.flatActor.length}; action=4D intrinsic`);
    console.log(`  Diagnostic:   seed=${diagnosticSeed}; workers=${workersCount}; Byzantine=${attackersCount}; rounds=${rounds}`);
    console.log(`  Attacks:      ${config.diagnostic.attacks.join(", ")} (${conditions.length} condition(s))`);
    console.log(`  Defenses:     ${config.diagnostic.defenses.map(row => row.id).join(", ")}`);
    console.log(`  Evaluation:   rounds ${evaluationRounds.join(",")}; ${replicates} paired replicate(s)/cell`);
    console.log(`  Local SAC:    batch=${smoke ? 2 : (config.diagnostic.localBatchSize ?? baseConfig.training.batchSize)}; warm-up=${smoke ? 2 : (config.diagnostic.localReplayWarmupTransitions ?? baseConfig.training.replayWarmupTransitions)}`);
    console.log(`  Output:       ${outputDir}`);
    console.log("  Governance:   validation 901--920 and final 921--940 remain untouched");
    if (!run) { console.log("Preflight passed. No training or evaluation was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}; use a fresh run ID`);
    fs.mkdirSync(outputDir, { recursive: true });

    const workers = Array.from({ length: workersCount }, (_, index) => new SACResidualAgentV28(
        agentOptions(config, baseConfig, diagnosticSeed, index, smoke, rounds, transactions, epochRequests)));
    const evaluator = new SACResidualAgentV28(agentOptions(config, baseConfig, diagnosticSeed, "EVALUATOR",
        smoke, rounds, transactions, epochRequests));
    const workerRows = []; const parameterRows = []; const evaluationRows = []; const instrumentationRows = [];
    const started = process.hrtime.bigint();
    try {
        for (const worker of workers) worker.restoreActorParameters(Float64Array.from(sourceActor.flatActor), sourceActor.actorShapes);
        const anchor = workers[0].extractFederatedParameters();
        for (const worker of workers) worker.restoreFederatedParameters(anchor, { resetOptimizers: true });
        const actorCount = workers[0].actorParameterCount(); const criticCount = workers[0].criticParameterCount();
        const actorShapes = workers[0].actorShapes();
        if (actorCount !== 21000 || anchor.length !== actorCount + 2 * criticCount) throw new Error("Intrinsic-four federated tensor shape changed");
        const attackerOrder = deterministicWorkerOrder(workersCount,
            `${config.outputDefaults.seedDomain}:${diagnosticSeed}:STATIC-ATTACKERS`);
        const attackerIndices = attackerOrder.slice(0, attackersCount);
        for (let round = 1; round <= rounds; round++) {
            const sampleWeights = [];
            for (let workerIndex = 0; workerIndex < workers.length; workerIndex++) {
                const worker = workers[workerIndex]; const cell = workerCell(config, baseConfig, workerIndex, round);
                const workload = generateV27Workload(v27,
                    `${config.outputDefaults.seedDomain}-LOCAL-${diagnosticSeed}-W${workerIndex + 1}-R${round}`,
                    cell.schedule, cell.profile, transactions, epochRequests);
                const environment = new V28CumulativeSacEnvironment({ config: baseConfig, v27Protocol: v27, sourceGate, workload });
                let state = environment.reset().state; let transitions = 0; let updates = 0;
                while (true) {
                    const teacher = environment.causalTeacherAction(candidateTargets);
                    const action = worker.act(state, { deterministic: false }); const transition = environment.step(action);
                    const metrics = worker.trainTransition({ state, residualAction: action.residualAction,
                        teacherAction: teacher.residualAction, reward: transition.reward, nextState: transition.nextState,
                        done: transition.done });
                    transitions++; if (metrics) updates++; state = transition.nextState; if (transition.done) break;
                }
                sampleWeights.push(transitions);
                const result = environment.result(); workerRows.push({ diagnostic_seed: diagnosticSeed, round,
                    worker: workerIndex + 1, schedule_family: cell.schedule, relay_profile: cell.profile,
                    partition_mode: cell.partitionMode, local_examples: transitions, local_sac_updates: updates,
                    cumulative_sac_updates: worker.trainSteps,
                    constrained_utility: result.constrainedUtility, replay_size: worker.replay.length, alpha: worker.alphaValue() });
            }
            const localModels = workers.map(worker => worker.extractFederatedParameters());
            if (evaluationRounds.includes(round)) {
                const minimumUpdates = smoke ? 1 : (config.diagnostic.minimumCumulativeSacUpdatesAtFirstEvaluation ?? 0);
                const updateCounts = workers.map(worker => worker.trainSteps);
                if (Math.min(...updateCounts) < minimumUpdates) {
                    throw new Error(`INVALID_DIAGNOSTIC_NO_LOCAL_SAC_UPDATES: round=${round}; minimum=${Math.min(...updateCounts)}; required=${minimumUpdates}; replay=${Math.min(...workers.map(worker => worker.replay.length))}`);
                }
                if (localModels.some(model => rmsDistance(model, anchor) <= 1e-15)) {
                    throw new Error(`INVALID_DIAGNOSTIC_UNCHANGED_LOCAL_TENSOR: round=${round}`);
                }
                const cleanAttackReference = aggregateDefense(localModels, config.diagnostic.defenses[0], anchor, sampleWeights);
                const attackedByName = new Map();
                for (const condition of conditions) attackedByName.set(condition.id, applyByzantineAttack({ name: condition.family,
                    models: localModels, anchor, cleanAggregate: cleanAttackReference, attackerIndices,
                    ...config.diagnostic.attackParameters, ...condition.overrides }));
                for (const condition of conditions) {
                    const attackedModels = attackedByName.get(condition.id);
                    const attackedAggregate = aggregateDefense(attackedModels, config.diagnostic.defenses[0], anchor, sampleWeights);
                    const row = instrumentAttack({ condition, localModels, attackedModels, anchor, attackerIndices,
                        cleanAggregate: cleanAttackReference, attackedAggregate, actorCount, diagnosticSeed, round });
                    instrumentationRows.push(row);
                    if (!row.all_submitted_tensors_finite || !row.all_malicious_tensors_modified
                        || !row.aggregate_changed_before_policy_evaluation) {
                        throw new Error(`INVALID_ATTACK_INSTRUMENTATION: ${condition.id} round=${round}`);
                    }
                }
                const modelsByDefense = new Map();
                for (const defense of config.diagnostic.defenses) {
                    const clean = aggregateDefense(localModels, defense, anchor, sampleWeights); const models = new Map([["clean", clean]]);
                    for (const condition of conditions) models.set(condition.id,
                        aggregateDefense(attackedByName.get(condition.id), defense, anchor, sampleWeights));
                    modelsByDefense.set(defense.id, models);
                    for (const condition of conditions) {
                        const attacked = models.get(condition.id); const fullScale = Math.max(1e-12, rmsDistance(clean, anchor));
                        const actorScale = Math.max(1e-12, rmsDistance(clean, anchor, 0, actorCount));
                        parameterRows.push({ diagnostic_seed: diagnosticSeed, round, defense: defense.id,
                            attack: condition.id, attack_family: condition.family,
                            strength_parameter: condition.parameter ?? "default", strength: condition.strength ?? "default",
                            byzantine_workers: attackersCount, full_parameters: anchor.length, actor_parameters: actorCount,
                            critic_parameters_each: criticCount, full_parameter_rms_deviation: rmsDistance(attacked, clean),
                            full_parameter_l2_deviation: l2Distance(attacked, clean),
                            full_parameter_nrmse: rmsDistance(attacked, clean) / fullScale,
                            actor_parameter_rms_deviation: rmsDistance(attacked, clean, 0, actorCount),
                            actor_parameter_l2_deviation: l2Distance(attacked, clean, 0, actorCount),
                            actor_parameter_nrmse: rmsDistance(attacked, clean, 0, actorCount) / actorScale });
                    }
                }
                const arithmetic = modelsByDefense.get("arithmetic_mean_no_defense");
                const fedavg = modelsByDefense.get("fedavg");
                for (const conditionId of ["clean", ...conditions.map(row => row.id)]) {
                    if (maxAbsDistance(arithmetic.get(conditionId), fedavg.get(conditionId)) > 1e-12) {
                        throw new Error("Equal-example FedAvg must equal arithmetic mean exactly in Phase 4");
                    }
                }
                for (let replicate = 0; replicate < replicates; replicate++) {
                    for (const profile of baseConfig.environment.relayProfiles) for (const schedule of baseConfig.environment.scheduleFamilies) {
                        const workloadKey = `R${round}|N${replicate + 1}|${profile}|${schedule}`;
                        const workload = generateV27Workload(v27,
                            `${config.outputDefaults.seedDomain}-EVAL-${diagnosticSeed}-${workloadKey}`,
                            schedule, profile, transactions, epochRequests);
                        for (const defense of config.diagnostic.defenses) {
                            const models = modelsByDefense.get(defense.id); evaluator.restoreActorParameters(models.get("clean").slice(0, actorCount), actorShapes);
                            const clean = runDetailedEpisode({ config: baseConfig, v27, sourceGate, workload, agent: evaluator });
                            for (const condition of conditions) {
                                evaluator.restoreActorParameters(models.get(condition.id).slice(0, actorCount), actorShapes);
                                const attacked = runDetailedEpisode({ config: baseConfig, v27, sourceGate, workload, agent: evaluator });
                                evaluationRows.push({ diagnostic_seed: diagnosticSeed, round, replicate: replicate + 1,
                                    relay_profile: profile, schedule_family: schedule, workload_key: workloadKey,
                                    defense: defense.id, attack: condition.id, attack_family: condition.family,
                                    strength_parameter: condition.parameter ?? "default", strength: condition.strength ?? "default",
                                    byzantine_workers: attackersCount,
                                    ...endpointFields(attacked), utility_delta_vs_clean: attacked.constrainedUtility - clean.constrainedUtility,
                                    operational_violation_delta_vs_clean: attacked.aggregateOperationalViolation
                                        - clean.aggregateOperationalViolation,
                                    failure_rate_delta_vs_clean: attacked.failureRate - clean.failureRate,
                                    unserved_rate_delta_vs_clean: attacked.unservedRate - clean.unservedRate,
                                    ...pairedBehavior(attacked, clean) });
                            }
                        }
                    }
                }
            }
            for (const worker of workers) worker.restoreFederatedParameters(anchor, { resetOptimizers: true });
            console.log(`  diagnostic=${diagnosticSeed} round=${round}/${rounds} mode=${workerCell(config, baseConfig, 0, round).partitionMode}${evaluationRounds.includes(round) ? " evaluated" : ""}`);
        }
        const summaries = summarize(evaluationRows, parameterRows, { ...config,
            diagnostic: { ...config.diagnostic, byzantineWorkers: attackersCount } });
        const undefended = summaries.filter(row => row.defense === "arithmetic_mean_no_defense");
        const selectedPotentStrengths = config.diagnostic.strengthSweep
            ? config.diagnostic.attacks.map(family => ({ family,
                firstSemantic: undefended.find(row => row.attack_family === family && row.semantic_attack_potent) ?? null,
                firstHarmful: undefended.find(row => row.attack_family === family && row.harmful_attack_potent) ?? null })) : [];
        const allPotent = config.diagnostic.strengthSweep
            ? selectedPotentStrengths.every(row => row.firstSemantic !== null)
            : undefended.length === conditions.length && undefended.every(row => row.semantic_attack_potent);
        const decision = allPotent ? config.reporting.decisionWhenAllPotent : config.reporting.decisionWhenAnyNonPotent;
        const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, status: smoke ? "smoke" : "development-pilot",
            runId, smoke, sourceActor: { seed: config.sourceActorSeed, file: path.relative(ROOT, actorFile),
                sha256: sha256(Buffer.from(Float64Array.from(sourceActor.flatActor).buffer)), parameters: sourceActor.flatActor.length,
                actionMapping: "intrinsic_four", actionDimension: 4 },
            tensorShape: { actorParameters: workers[0].actorParameterCount(), criticParametersEach: workers[0].criticParameterCount(),
                fullParameters: workers[0].extractFederatedParameters().length },
            seedGovernance: { diagnosticSeed, validationSeedsTouched: false, finalSeedsTouched: false },
            isolation: config.diagnostic.isolation, attackerIndices, attacks: config.diagnostic.attacks,
            attackConditions: conditions.map(({ overrides, ...row }) => row),
            defenses: config.diagnostic.defenses, arithmeticMeanEqualsFedAvgUnderEqualExamples: true,
            instrumentationPassed: instrumentationRows.every(row => row.all_submitted_tensors_finite
                && row.all_malicious_tensors_modified && row.aggregate_changed_before_policy_evaluation),
            potencyThresholds: config.diagnostic.potencyThresholds, summaries,
            nonPotentUndefendedAttacks: undefended.filter(row => !row.semantic_attack_potent).map(row => row.attack),
            selectedPotentStrengths,
            decision, interpretation: allPotent
                ? (config.diagnostic.strengthSweep
                    ? "Every representative attack family has at least one semantically potent undefended strength; review the selected levels before rerunning the seven-attack Phase 4 comparison."
                    : "All seven attacks produce a predeclared semantic effect without robust aggregation; Phase 5 may compare defenses.")
                : "At least one attack is negligible against the undefended mean and must be strengthened or excluded before it supports a robustness claim." };
        writeCsv(path.join(outputDir, "worker-episodes.csv"), workerRows);
        writeCsv(path.join(outputDir, "attack-instrumentation.csv"), instrumentationRows);
        writeCsv(path.join(outputDir, "parameter-deviation.csv"), parameterRows);
        writeCsv(path.join(outputDir, "policy-impact.csv"), evaluationRows);
        writeCsv(path.join(outputDir, "attack-defense-summary.csv"), summaries);
        fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(gate, null, 2));
        fs.writeFileSync(path.join(outputDir, "complete.json"), JSON.stringify({ schemaVersion: 1, runId,
            diagnosticSeed, smoke, elapsedSeconds: Number(process.hrtime.bigint() - started) / 1e9,
            decision, complete: true }, null, 2));
        writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-phase4-attack-potency", seed: diagnosticSeed,
            config: { ...config, configPath }, files: ["gate.json", "complete.json", "worker-episodes.csv",
                "attack-instrumentation.csv",
                "parameter-deviation.csv", "policy-impact.csv", "attack-defense-summary.csv"] });
        console.log(`Phase-4 attack-potency evidence written to ${outputDir}`);
        for (const row of summaries) console.log(`  ${row.defense}/${row.attack}: utility=${row.mean_utility_delta_vs_clean.toFixed(6)} relay=${row.mean_relay_selection_disagreement.toFixed(4)} action=${row.mean_policy_action_rms_deviation.toFixed(4)} semantic=${row.semantic_attack_potent} harmful=${row.harmful_attack_potent}`);
        console.log(`  Decision: ${decision}`);
    } finally { for (const worker of workers) worker.dispose(); evaluator.dispose(); }
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { weightedFedAvg, aggregateDefense, pairedBehavior, summarize, attackConditions, instrumentAttack,
    agentOptions, loadCandidateTargets, workerCell, runDetailedEpisode, endpointFields,
    rmsDistance, l2Distance, maxAbsDistance, writeCsv, sha256 };
