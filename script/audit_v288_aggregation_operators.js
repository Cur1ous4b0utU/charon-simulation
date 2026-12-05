"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { aggregateFlat, geometricMedianFlatWithDiagnostics, aggregateModulesFlat }
    = require("./lib/tensor-aggregation");
const { deterministicWorkerOrder, applyByzantineAttack } = require("./lib/byzantine-model-attacks");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { parseSeedList } = require("./lib/scenario1-frozen");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { validateV28Config, V28CumulativeSacEnvironment, runFrozenV28ActorEpisode }
    = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const diagnosticPath = path.resolve(argValue("config", path.join(ROOT,
    "configs", "protocol-v2.8.8-aggregation-operator-diagnostic.json")));
const diagnostic = loadProtocolConfig(diagnosticPath, ROOT);
const isByzantineAudit = diagnostic.diagnosticMode === "byzantine_operator"
    || diagnostic.protocolVersion === "2.9-byzantine-geometric-median-operator-diagnostic";
const isCenteredFiveGeometricByzantine = diagnostic.protocolVersion
    === "post-final-centered-five-geometric-byzantine-weiszfeld-pilot-v1";
const isCenteredFiveOperatorAudit = diagnostic.protocolVersion
    === "post-final-centered-five-aggregation-operator-diagnostic-v1";
const baseConfig = loadProtocolConfig(path.resolve(ROOT, diagnostic.sourceBaseProtocol), ROOT);
const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, baseConfig.sourceGateProtocol), "utf8")
    .replace(/^\uFEFF/, ""));
const sourceGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, baseConfig.sourcePassedGate), "utf8")
    .replace(/^\uFEFF/, ""));
const predecessorPath = isByzantineAudit ? diagnostic.sourcePassedDevelopmentGate
    : isCenteredFiveOperatorAudit ? diagnostic.sourcePassedCenteredFiveDevelopmentGate
        : diagnostic.sourceFailedCoveragePilot;
const sourcePredecessor = JSON.parse(fs.readFileSync(path.resolve(ROOT, predecessorPath), "utf8")
    .replace(/^\uFEFF/, ""));
validateV28Config(baseConfig, v27, sourceGate);

const smoke = process.argv.includes("--smoke");
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const declaredSeeds = diagnostic.seedGovernance.diagnosticSeeds;
const diagnosticSeeds = parseSeedList(argValue("diagnostic-seeds",
    String(diagnostic.seedGovernance.pilotDiagnosticSeed))).map(Number);
const workersCount = numericArg("workers", smoke ? 6 : diagnostic.diagnostic.workers);
const rounds = numericArg("rounds", smoke ? 5 : diagnostic.diagnostic.rounds);
const transactions = numericArg("transactions", smoke ? 400
    : diagnostic.diagnostic.transactionsPerWorkerEpisode);
const epochRequests = numericArg("epoch-requests", baseConfig.environment.epochRequests);
const runId = String(argValue("run-id", smoke
    ? diagnostic.outputDefaults.smokeRunId : diagnostic.outputDefaults.pilotRunId));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence",
    diagnostic.outputDefaults.folder, runId)));
// `sourceCentralizedTrainingDir` is retained as a backwards-compatible alias for
// the historical V2.8.x audits.  New diagnostics consume the frozen actor selected
// by the passed federated ensemble gate, not an old four-action centralized actor.
const sourceActorDir = path.resolve(ROOT,
    diagnostic.sourceActorTrainingDir ?? diagnostic.sourceCentralizedTrainingDir);
const seedDomain = diagnostic.outputDefaults.seedDomain;

function conditionCandidates() {
    if (!isByzantineAudit) return diagnostic.diagnostic.candidates;
    const workerCounts = smoke
        ? [...new Set([1, Math.max(1, Math.floor(workersCount / 3)), Math.floor(workersCount / 2)])]
        : diagnostic.diagnostic.byzantineWorkerCounts;
    return [{ id: "clean", attack: "clean", byzantineWorkers: 0 },
        ...diagnostic.diagnostic.attacks.flatMap(attack => workerCounts
            .map(byzantineWorkers => ({ id: `${attack}_b${byzantineWorkers}`,
                attack, byzantineWorkers,
                strategy: diagnostic.diagnostic.aggregation.strategy,
                ...diagnostic.diagnostic.aggregation })))];
}
const configuredCandidates = conditionCandidates();

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function sampleStandardError(values) {
    if (values.length < 2) return 0;
    const center = mean(values);
    const variance = values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1);
    return Math.sqrt(variance / values.length);
}
function sha256Buffer(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function writeChecksums(directory) {
    const files = [];
    function walk(current) {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name !== "SHA256SUMS.json") files.push(full);
        }
    }
    walk(directory); files.sort();
    fs.writeFileSync(path.join(directory, "SHA256SUMS.json"), JSON.stringify({ schemaVersion: 1,
        createdAtUtc: new Date().toISOString(), files: files.map(file => ({
            path: path.relative(directory, file).replace(/\\/g, "/"), bytes: fs.statSync(file).size,
            sha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") })) }, null, 2) + "\n");
}
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const escape = value => {
        const text = Array.isArray(value) || (value && typeof value === "object")
            ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function readJsonLines(file) {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function loadCandidateTargets() {
    const gateDir = path.dirname(path.resolve(ROOT, baseConfig.sourcePassedGate));
    const staticRows = readJsonLines(path.join(gateDir, "static-tuning-checkpoint.jsonl"))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    const shortlist = new Map();
    for (const row of staticRows.slice(0, v27.governance.candidateShortlist)) {
        shortlist.set(weightKey(row.weights), row.weights);
    }
    shortlist.set(weightKey(sourceGate.bestStatic.weights), sourceGate.bestStatic.weights);
    for (const row of sourceGate.regimeOptima) shortlist.set(weightKey(row.weights), row.weights);
    return [...shortlist.values()];
}
const candidateTargets = loadCandidateTargets();

function initializationSeedFor(diagnosticSeed) {
    const index = declaredSeeds.indexOf(diagnosticSeed);
    if (index < 0) throw new Error(`Undeclared V2.8.8 diagnostic seed ${diagnosticSeed}`);
    return diagnostic.seedGovernance.initializationAlgorithmSeeds[index];
}
function loadSourceActor(diagnosticSeed) {
    const initializationAlgorithmSeed = initializationSeedFor(diagnosticSeed);
    const file = path.join(sourceActorDir, `algorithm-seed-${initializationAlgorithmSeed}`, "frozen-actor.json");
    if (!fs.existsSync(file)) throw new Error(`Missing paired frozen source actor ${file}`);
    const model = JSON.parse(fs.readFileSync(file, "utf8"));
    const expectedPrefix = diagnostic.sourceActorProtocolPrefix
        ?? diagnostic.sourceCentralizedActorProtocolPrefix ?? "2.8.5";
    if (!String(model.protocolVersion).startsWith(expectedPrefix)
        || model.algorithmSeed !== initializationAlgorithmSeed || !model.flatActor?.length) {
        throw new Error(`Invalid paired frozen source actor ${file}`);
    }
    return { initializationAlgorithmSeed, file, model };
}
function agentOptions(diagnosticSeed, workerIndex, commonNetworkSeed) {
    const training = baseConfig.training;
    return { seed: `${seedDomain}:${diagnosticSeed}:WORKER:${workerIndex}`,
        networkSeed: commonNetworkSeed,
        rng: seedrandom(`${seedDomain}:${diagnosticSeed}:WORKER:${workerIndex}:RNG`),
        stateSize: baseConfig.environment.stateDimension,
        actionDimension: baseConfig.action.stochasticDimension,
        actorHiddenUnits: training.actorHiddenUnits, criticHiddenUnits: training.criticHiddenUnits,
        actorLearningRate: training.actorLearningRate, criticLearningRate: training.criticLearningRate,
        discountFactor: training.discountFactorPerEpoch, batchSize: smoke ? 2 : training.batchSize,
        replayCapacity: smoke ? 128 : training.replayCapacity,
        warmupTransitions: smoke ? 2 : training.replayWarmupTransitions,
        gradientStepsPerTransition: training.updateToDataRatio, targetPolyakTau: training.targetPolyakTau,
        automaticEntropyTuning: training.automaticEntropyTuning,
        initialAlpha: training.initialTemperatureAlpha, targetEntropy: training.targetEntropy,
        alphaLearningRate: training.alphaLearningRate,
        logStdMin: training.logStdBounds[0], logStdMax: training.logStdBounds[1],
        behaviorCloningCoefficientStart: baseConfig.trainingAssistance.behaviorCloningCoefficientAtSacStart,
        behaviorCloningCoefficientEnd: baseConfig.trainingAssistance.behaviorCloningCoefficientAtSacEnd,
        behaviorCloningDecaySteps: rounds * (transactions / epochRequests - 1) };
}
function cellFromIndex(cell) {
    const schedules = baseConfig.environment.scheduleFamilies;
    const profiles = baseConfig.environment.relayProfiles;
    return { schedule: schedules[cell % schedules.length],
        profile: profiles[Math.floor(cell / schedules.length)] };
}
function workerCell(workerIndex, round) {
    const federation = baseConfig.federation;
    const sharedIndex = federation.sharedCoverageRounds.indexOf(round);
    if (sharedIndex >= 0) return { ...cellFromIndex(federation.sharedCoverageCellIndices[sharedIndex]),
        partitionMode: "shared_coverage" };
    return { ...cellFromIndex(workerIndex % (baseConfig.environment.scheduleFamilies.length
        * baseConfig.environment.relayProfiles.length)), partitionMode: "private_noniid" };
}
function aggregationOptions(candidate, anchor) {
    return { anchor, clipMultiplier: candidate.clipMultiplier,
        trimRatio: candidate.trimRatio, iterations: candidate.iterations, tolerance: candidate.tolerance };
}
function rmsDistance(vector, center) {
    let squared = 0;
    for (let index = 0; index < vector.length; index++) {
        const delta = Number(vector[index]) - Number(center[index]); squared += delta * delta;
    }
    return Math.sqrt(squared / vector.length);
}
function pairedSummary(values, baseline) {
    const deltas = values.map((value, index) => value - baseline[index]);
    const deltaMean = mean(deltas); const standardError = sampleStandardError(deltas);
    return { mean: deltaMean, standardError,
        lcb: deltaMean - diagnostic.diagnostic.lowerConfidenceZ * standardError };
}
function summarizeEvaluationRows(rows) {
    const reference = diagnostic.diagnostic.referenceCandidate;
    const referenceByKey = new Map(rows.filter(row => row.candidate === reference)
        .map(row => [row.workload_key, row.constrained_utility]));
    const anchorByKey = new Map(rows.filter(row => row.candidate === "centralized_anchor")
        .map(row => [row.workload_key, row.constrained_utility]));
    const summaries = [];
    for (const candidate of diagnostic.diagnostic.candidates) {
        const selected = rows.filter(row => row.candidate === candidate.id);
        const values = selected.map(row => row.constrained_utility);
        const anchor = selected.map(row => anchorByKey.get(row.workload_key));
        const coordinate = selected.map(row => referenceByKey.get(row.workload_key));
        const vsAnchor = pairedSummary(values, anchor);
        const vsCoordinate = pairedSummary(values, coordinate);
        const cellGroups = new Map();
        for (let index = 0; index < selected.length; index++) {
            const key = `${selected[index].relay_profile}|${selected[index].schedule_family}`;
            if (!cellGroups.has(key)) cellGroups.set(key, []);
            cellGroups.get(key).push(values[index] - anchor[index]);
        }
        const minimumCellMeanDelta = Math.min(...[...cellGroups.values()].map(mean));
        const criteria = diagnostic.diagnostic.advanceCriteria;
        const selectionScore = Math.min(
            vsCoordinate.lcb - criteria.minimumPairedLcbVersusCoordinateMedian,
            vsAnchor.lcb + criteria.centralizedNonInferiorityMargin,
            minimumCellMeanDelta + criteria.maximumWorstCellMeanDegradationVersusCentralized);
        summaries.push({ candidate: candidate.id, strategy: candidate.strategy,
            observations: values.length, mean_constrained_utility: mean(values),
            paired_mean_vs_centralized: vsAnchor.mean,
            paired_se_vs_centralized: vsAnchor.standardError,
            paired_lcb95_vs_centralized: vsAnchor.lcb,
            minimum_cell_mean_delta_vs_centralized: minimumCellMeanDelta,
            paired_mean_vs_coordinate_median: vsCoordinate.mean,
            paired_se_vs_coordinate_median: vsCoordinate.standardError,
            paired_lcb95_vs_coordinate_median: vsCoordinate.lcb,
            selection_score: selectionScore,
            eligible_to_advance: candidate.id !== reference && selectionScore >= 0 });
    }
    return summaries;
}
function summarizeByzantineRows(rows, distanceRows) {
    const cleanByKey = new Map(rows.filter(row => row.candidate === "clean")
        .map(row => [row.workload_key, row.constrained_utility]));
    const evaluatedRounds = new Set(rows.map(row => Number(row.round)));
    const summaries = [];
    for (const candidate of configuredCandidates) {
        const selected = rows.filter(row => row.candidate === candidate.id);
        const deltas = selected.map(row => row.constrained_utility - cleanByKey.get(row.workload_key));
        const deltaMean = mean(deltas); const standardError = sampleStandardError(deltas);
        const cellGroups = new Map();
        for (let index = 0; index < selected.length; index++) {
            const key = `${selected[index].relay_profile}|${selected[index].schedule_family}`;
            if (!cellGroups.has(key)) cellGroups.set(key, []);
            cellGroups.get(key).push(deltas[index]);
        }
        // Align parameter-distance inference with the exact rounds on which task utility is evaluated.
        // Early replay-warmup rounds can leave cleanAggregate === anchor, making a relative NRMSE
        // denominator numerically zero even when the absolute attacked-clean RMS is negligible.
        const distance = distanceRows.filter(row => row.candidate === candidate.id
            && evaluatedRounds.has(Number(row.round)));
        const worstCell = Math.min(...[...cellGroups.values()].map(mean));
        const lcb = deltaMean - diagnostic.diagnostic.lowerConfidenceZ * standardError;
        const meanNrmse = mean(distance.map(row => row.parameter_nrmse));
        const required = diagnostic.diagnostic.requiredPassWorkerCounts.includes(candidate.byzantineWorkers);
        const criteria = diagnostic.diagnostic.advanceCriteria;
        const passed = candidate.id === "clean" || !required || (lcb >= criteria.minimumPairedLcbUtilityDeltaVersusClean
            && worstCell >= criteria.minimumWorstCellMeanUtilityDeltaVersusClean
            && meanNrmse <= criteria.maximumMeanParameterNrmseVersusClean);
        summaries.push({ candidate: candidate.id, attack: candidate.attack,
            byzantine_workers: candidate.byzantineWorkers,
            byzantine_fraction: candidate.byzantineWorkers / workersCount,
            required_for_gate: required, observations: selected.length,
            mean_constrained_utility: mean(selected.map(row => row.constrained_utility)),
            paired_mean_utility_delta_vs_clean: deltaMean,
            paired_se_utility_delta_vs_clean: standardError,
            paired_lcb95_utility_delta_vs_clean: lcb,
            minimum_cell_mean_utility_delta_vs_clean: worstCell,
            mean_parameter_nrmse_vs_clean: meanNrmse,
            mean_parameter_rms_vs_clean: mean(distance.map(row => row.rms_from_clean)),
            passed_predeclared_gate: passed });
    }
    return summaries;
}
function summarizeWeiszfeldRows(rows) {
    const groups = new Map();
    for (const row of rows) {
        const key = `${row.condition}|${row.module}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    return [...groups.entries()].map(([key, selected]) => {
        const [condition, module] = key.split("|");
        const numeric = field => selected.map(row => Number(row[field])).filter(Number.isFinite);
        return { condition, module, observations: selected.length,
            parameters: selected[0].parameters,
            maximum_converged_iterations: Math.max(...numeric("converged_iterations")),
            convergence_rate: mean(numeric("converged")),
            mean_relative_objective_gap_fixed10_vs_converged: mean(numeric("relative_objective_gap")),
            maximum_relative_objective_gap_fixed10_vs_converged: Math.max(...numeric("relative_objective_gap")),
            mean_fixed_vs_converged_rms: mean(numeric("fixed_vs_converged_rms")),
            maximum_fixed_vs_converged_rms: Math.max(...numeric("fixed_vs_converged_rms")),
            mean_converged_final_movement: mean(numeric("final_movement")),
            mean_converged_final_stationarity: mean(numeric("final_stationarity")) };
    });
}
function summarizeAggregationVariants(rows) {
    const cleanByKey = new Map(rows.filter(row => row.candidate === "clean")
        .map(row => [row.workload_key, row.constrained_utility]));
    return [...new Set(rows.map(row => row.candidate))].map(candidate => {
        const selected = rows.filter(row => row.candidate === candidate);
        const deltas = selected.map(row => row.constrained_utility - cleanByKey.get(row.workload_key));
        return { candidate, observations: selected.length,
            mean_constrained_utility: mean(selected.map(row => row.constrained_utility)),
            paired_mean_utility_delta_vs_joint_fixed10: mean(deltas),
            maximum_absolute_utility_delta_vs_joint_fixed10: Math.max(...deltas.map(Math.abs)) };
    });
}
function evaluateCandidates(diagnosticSeed, round, candidateModels, actorCount, actorShapes, explicitPolicyIds = null) {
    const evaluator = new SACResidualAgentV28(agentOptions(diagnosticSeed, "EVALUATOR",
        `${seedDomain}:${diagnosticSeed}:EVALUATOR-NETWORK`));
    const rows = [];
    try {
        const policies = explicitPolicyIds ? explicitPolicyIds.map(id => ({ id, model: candidateModels[id] })) : isByzantineAudit
            ? configuredCandidates.map(candidate => ({ id: candidate.id, model: candidateModels[candidate.id] }))
            : [{ id: "centralized_anchor", model: candidateModels.centralized_anchor },
                ...configuredCandidates.map(candidate => ({ id: candidate.id,
                    model: candidateModels[candidate.id] }))];
        const replicates = smoke ? 1 : diagnostic.diagnostic.replicatesPerProfileScheduleCell;
        for (let replicate = 0; replicate < replicates; replicate++) {
            for (const profile of baseConfig.environment.relayProfiles) {
                for (const schedule of baseConfig.environment.scheduleFamilies) {
                    const workloadKey = `R${round}|N${replicate + 1}|${profile}|${schedule}`;
                    const workload = generateV27Workload(v27,
                        `${seedDomain}-EVAL-${diagnosticSeed}-${workloadKey}`,
                        schedule, profile, transactions, epochRequests);
                    for (const policy of policies) {
                        evaluator.restoreActorParameters(policy.model.slice(0, actorCount), actorShapes);
                        const result = runFrozenV28ActorEpisode({ config: baseConfig,
                            v27Protocol: v27, sourceGate, workload, agent: evaluator });
                        rows.push({ diagnostic_seed: diagnosticSeed, round, candidate: policy.id,
                            relay_profile: profile, schedule_family: schedule, replicate: replicate + 1,
                            workload_key: workloadKey, constrained_utility: result.constrainedUtility,
                            aggregate_operational_violation: result.aggregateOperationalViolation,
                            safety_veto_rate: mean(result.decisions.map(row => Number(row.vetoed))),
                            mean_accepted_delta_l1: mean(result.decisions.map(row => row.acceptedDeltaL1)) });
                    }
                }
            }
        }
    } finally { evaluator.dispose(); }
    return rows;
}
function validateArguments() {
    if (!isByzantineAudit && !isCenteredFiveOperatorAudit
        && diagnostic.protocolVersion !== "2.8.8-federated-aggregation-operator-diagnostic") {
        throw new Error("Unexpected aggregation diagnostic protocol version");
    }
    if (isByzantineAudit) {
        if (sourcePredecessor.decision !== (diagnostic.requiredPredecessorDecision
            || "ADVANCE_TO_GEOMETRIC_MEDIAN_FEDERATED_ROBUSTNESS_AND_VALIDATION_REVIEW")
            || sourcePredecessor.canonical !== true) {
            throw new Error("V2.9 requires the preserved passed canonical V2.8.9 development gate");
        }
    } else if (isCenteredFiveOperatorAudit) {
        if (sourcePredecessor.decision !== "ADVANCE_TO_FEDERATED_DAGGER_CONSERVATIVE_SAC_REVIEW"
            || sourcePredecessor.canonical !== true || sourcePredecessor.pilot !== false) {
            throw new Error("Centered-five operator audit requires the preserved passed centralized development gate");
        }
    } else if (sourcePredecessor.decision !== "COVERAGE_AWARE_FEDERATED_SAC_INFERIOR_STOP"
        || sourcePredecessor.pilotDecision !== "PILOT_FAIL_REVIEW_BEFORE_FULL_ENSEMBLE") {
        throw new Error("V2.8.8 requires preserved failed V2.8.7 pilot evidence");
    }
    const governance = diagnostic.seedGovernance;
    const roleGroups = [governance.diagnosticSeeds, governance.followupFeedbackSeeds,
        governance.consumedDevelopmentSeeds,
        governance.retiredWithoutExecution, governance.lockedValidationSeeds, governance.lockedFinalSeeds]
        .filter(Array.isArray);
    if (new Set(roleGroups.flat()).size !== roleGroups.flat().length) {
        throw new Error("V2.8.8 seed roles must be disjoint");
    }
    if (!diagnosticSeeds.length || diagnosticSeeds.some(seed => !declaredSeeds.includes(seed))) {
        throw new Error("V2.8.8 seeds must come from the declared diagnostic role");
    }
    if (!smoke && governance.allowCanonicalEnsemble !== true && (diagnosticSeeds.length !== 1
        || diagnosticSeeds[0] !== governance.pilotDiagnosticSeed)) {
        throw new Error(`${isByzantineAudit ? "V2.9" : "V2.8.8"} is locked to its pilot diagnostic seed until review`);
    }
    if (!Number.isInteger(workersCount) || workersCount <= 1 || !Number.isInteger(rounds) || rounds <= 0
        || transactions < epochRequests * 2 || transactions % epochRequests !== 0) {
        throw new RangeError("Invalid V2.8.8 diagnostic workload");
    }
    if (!smoke && (workersCount !== diagnostic.diagnostic.workers || rounds !== diagnostic.diagnostic.rounds
        || transactions !== diagnostic.diagnostic.transactionsPerWorkerEpisode)) {
        throw new Error("Canonical V2.8.8 diagnostic requires the exact predeclared workload");
    }
    if (isByzantineAudit) {
        if (diagnostic.diagnostic.commonLocalModelsAcrossConditions !== true
            || diagnostic.diagnostic.candidateBroadcastDisabled !== true
            || diagnostic.diagnostic.attackFeedbackDisabled !== true
            || diagnostic.diagnostic.nestedDeterministicAttackerSets !== true) {
            throw new Error("V2.9 paired attack-isolation invariants are not locked");
        }
        if (!smoke && (diagnostic.diagnostic.byzantineWorkerCounts.at(-1) * 2 !== workersCount
            || diagnostic.diagnostic.requiredPassWorkerCounts.some(count => count * 2 >= workersCount))) {
            throw new Error("V2.9 must treat 50% Byzantine workers as a boundary, not a pass condition");
        }
    } else if (diagnostic.diagnostic.commonLocalModelsAcrossCandidates !== true
        || diagnostic.diagnostic.candidateBroadcastDisabled !== true
        || diagnostic.diagnostic.resetNetworkAndOptimizerToAnchorAfterEveryRound !== true) {
        throw new Error("V2.8.8 operator-isolation invariants are not locked");
    }
    const expected = ["coordinate_median", "clipped_fedavg", "trimmed_mean_20", "geometric_median"];
    if (!isByzantineAudit && diagnostic.diagnostic.candidates.map(candidate => candidate.id).join("|") !== expected.join("|")) {
        throw new Error("V2.8.8 aggregation candidate set changed");
    }
}
function archiveIncomplete(seedDir) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.renameSync(seedDir, `${seedDir}-incomplete-${stamp}`);
}

async function runOne(diagnosticSeed) {
    const seedDir = path.join(outputDir, `diagnostic-seed-${diagnosticSeed}`);
    const completeFile = path.join(seedDir, "complete.json");
    if (fs.existsSync(completeFile)) {
        if (!resume) throw new Error(`Refusing to overwrite completed V2.8.8 seed ${diagnosticSeed}; use --resume`);
        console.log(`Diagnostic seed ${diagnosticSeed}: already complete`); return;
    }
    if (fs.existsSync(seedDir)) {
        if (!resume) throw new Error(`Refusing to overwrite ${seedDir}`);
        archiveIncomplete(seedDir);
    }
    fs.mkdirSync(seedDir, { recursive: true });
    const initialization = loadSourceActor(diagnosticSeed);
    const commonNetworkSeed = `${seedDomain}:${diagnosticSeed}:COMMON-NETWORK`;
    const workers = Array.from({ length: workersCount }, (_, workerIndex) =>
        new SACResidualAgentV28(agentOptions(diagnosticSeed, workerIndex, commonNetworkSeed)));
    const workerRows = []; const evaluationRows = []; const roundRows = []; const allDistanceRows = [];
    const weiszfeldRows = []; const aggregationVariantRows = [];
    const started = process.hrtime.bigint();
    try {
        if (workers[0].actorParameterCount() !== initialization.model.flatActor.length) {
            throw new Error("Aggregation diagnostic source actor shape does not match the configured action architecture");
        }
        for (const worker of workers) {
            worker.restoreActorParameters(Float64Array.from(initialization.model.flatActor),
                initialization.model.actorShapes);
        }
        const anchorModel = workers[0].extractFederatedParameters();
        for (const worker of workers) worker.restoreFederatedParameters(anchorModel, { resetOptimizers: true });
        const actorCount = workers[0].actorParameterCount(); const actorShapes = workers[0].actorShapes();
        const anchorActor = anchorModel.slice(0, actorCount);
        const sourceAnchorFile = isCenteredFiveGeometricByzantine
            ? "source-anchor-actor.json" : "centralized-anchor-actor.json";
        fs.writeFileSync(path.join(seedDir, sourceAnchorFile), JSON.stringify({
            schemaVersion: 1, protocolVersion: diagnostic.protocolVersion, diagnosticSeed,
            initializationAlgorithmSeed: initialization.initializationAlgorithmSeed,
            actionMapping: baseConfig.action.mappingId,
            actionDimension: baseConfig.action.stochasticDimension,
            actorShapes, actorSha256: sha256Buffer(Buffer.from(anchorActor.buffer)),
            flatActor: Array.from(anchorActor), sourceFile: path.relative(ROOT, initialization.file) }));

        for (let round = 1; round <= rounds; round++) {
            for (let workerIndex = 0; workerIndex < workers.length; workerIndex++) {
                const worker = workers[workerIndex]; const cell = workerCell(workerIndex, round);
                const workload = generateV27Workload(v27,
                    `${seedDomain}-LOCAL-${diagnosticSeed}-W${workerIndex + 1}-R${round}`,
                    cell.schedule, cell.profile, transactions, epochRequests);
                const environment = new V28CumulativeSacEnvironment({ config: baseConfig,
                    v27Protocol: v27, sourceGate, workload });
                let state = environment.reset().state; let trained = 0; let lastMetrics = null;
                while (true) {
                    const teacher = environment.causalTeacherAction(candidateTargets);
                    const action = worker.act(state, { deterministic: false });
                    const transition = environment.step(action);
                    lastMetrics = worker.trainTransition({ state, residualAction: action.residualAction,
                        teacherAction: teacher.residualAction, reward: transition.reward,
                        nextState: transition.nextState, done: transition.done });
                    if (lastMetrics) trained++;
                    state = transition.nextState;
                    if (transition.done) break;
                }
                const result = environment.result();
                workerRows.push({ diagnostic_seed: diagnosticSeed, round, worker: workerIndex + 1,
                    schedule_family: cell.schedule, relay_profile: cell.profile,
                    partition_mode: cell.partitionMode, constrained_utility: result.constrainedUtility,
                    local_sac_updates: trained, cumulative_sac_updates: worker.trainSteps,
                    replay_size: worker.replay.length, alpha: worker.alphaValue(),
                    actor_loss: lastMetrics?.actorLoss ?? "", q1_loss: lastMetrics?.q1Loss ?? "",
                    q2_loss: lastMetrics?.q2Loss ?? "" });
            }
            const localModels = workers.map(worker => worker.extractFederatedParameters());
            const candidateModels = { centralized_anchor: anchorModel };
            const distanceRows = [];
            const shouldEvaluate = smoke ? round === rounds
                : diagnostic.diagnostic.evaluationRounds.includes(round);
            const convergence = diagnostic.diagnostic.weiszfeldDiagnostics;
            const criticCount = workers[0].criticParameterCount();
            const modules = [{ name: "actor", start: 0, end: actorCount },
                { name: "q1", start: actorCount, end: actorCount + criticCount },
                { name: "q2", start: actorCount + criticCount, end: actorCount + 2 * criticCount }];
            function recordConvergence(label, vectors) {
                if (!convergence?.enabled || !shouldEvaluate || !convergence.conditionIds.includes(label)) return;
                const fixed = geometricMedianFlatWithDiagnostics(vectors, {
                    maximumIterations: convergence.fixedIterations, tolerance: convergence.tolerance });
                const converged = geometricMedianFlatWithDiagnostics(vectors, {
                    maximumIterations: convergence.maximumIterations, tolerance: convergence.tolerance });
                const moduleWiseFixed = aggregateModulesFlat(vectors, modules, "geometric_median_diagnostic", {
                    maximumIterations: convergence.fixedIterations, tolerance: convergence.tolerance });
                const moduleWise = aggregateModulesFlat(vectors, modules, "geometric_median_diagnostic", {
                    maximumIterations: convergence.maximumIterations, tolerance: convergence.tolerance });
                weiszfeldRows.push({ diagnostic_seed: diagnosticSeed, round, condition: label, module: "joint",
                    parameters: vectors[0].length, fixed_iterations: fixed.iterations,
                    converged_iterations: converged.iterations, converged: Number(converged.converged),
                    fixed_objective: fixed.objective, converged_objective: converged.objective,
                    relative_objective_gap: (fixed.objective - converged.objective) / Math.max(1e-12, converged.objective),
                    final_movement: converged.finalMovement, final_stationarity: converged.finalStationarity,
                    fixed_vs_converged_rms: rmsDistance(fixed.vector, converged.vector) });
                for (let moduleIndex = 0; moduleIndex < moduleWise.diagnostics.length; moduleIndex++) {
                    const row = moduleWise.diagnostics[moduleIndex];
                    const fixedRow = moduleWiseFixed.diagnostics[moduleIndex];
                    const module = modules[moduleIndex];
                    const fixedSlice = moduleWiseFixed.vector.slice(module.start, module.end);
                    const convergedSlice = moduleWise.vector.slice(module.start, module.end);
                    weiszfeldRows.push({ diagnostic_seed: diagnosticSeed,
                        round, condition: label, module: row.module, parameters: row.parameters,
                        fixed_iterations: fixedRow.iterations, converged_iterations: row.iterations,
                        converged: Number(row.converged), fixed_objective: fixedRow.objective,
                        converged_objective: row.objective,
                        relative_objective_gap: (fixedRow.objective - row.objective)
                            / Math.max(1e-12, row.objective),
                        final_movement: row.finalMovement,
                        final_stationarity: row.finalStationarity,
                        fixed_vs_converged_rms: rmsDistance(fixedSlice, convergedSlice) });
                }
                if (label === "clean") {
                    candidateModels.weiszfeld_converged = converged.vector;
                    candidateModels.modulewise_fixed10 = moduleWiseFixed.vector;
                    candidateModels.modulewise_converged = moduleWise.vector;
                }
            }
            if (isByzantineAudit) {
                const aggregation = diagnostic.diagnostic.aggregation;
                const cleanModel = aggregateFlat(localModels, aggregation.strategy, aggregation);
                candidateModels.clean = cleanModel;
                recordConvergence("clean", localModels);
                distanceRows.push({ diagnostic_seed: diagnosticSeed, round, candidate: "clean",
                    attack: "clean", byzantine_workers: 0, parameter_nrmse: 0,
                    rms_from_clean: 0, rms_from_anchor: rmsDistance(cleanModel, anchorModel),
                    mean_worker_rms_to_candidate: mean(localModels.map(local => rmsDistance(local, cleanModel))) });
                const order = deterministicWorkerOrder(workersCount,
                    `${seedDomain}:${diagnosticSeed}:STATIC-BYZANTINE-WORKER-ORDER`);
                for (const candidate of configuredCandidates.slice(1)) {
                    const attackerIndices = order.slice(0, candidate.byzantineWorkers);
                    const attackedLocals = applyByzantineAttack({ name: candidate.attack,
                        models: localModels, anchor: anchorModel, cleanAggregate: cleanModel, attackerIndices,
                        ...diagnostic.diagnostic.attackParameters });
                    const model = aggregateFlat(attackedLocals, aggregation.strategy, aggregation);
                    candidateModels[candidate.id] = model;
                    recordConvergence(candidate.id, attackedLocals);
                    const cleanRms = rmsDistance(model, cleanModel);
                    const cleanScale = Math.max(1e-12, rmsDistance(cleanModel, anchorModel));
                    distanceRows.push({ diagnostic_seed: diagnosticSeed, round, candidate: candidate.id,
                        attack: candidate.attack, byzantine_workers: candidate.byzantineWorkers,
                        attacker_indices: attackerIndices.join(";"), parameter_nrmse: cleanRms / cleanScale,
                        rms_from_clean: cleanRms, rms_from_anchor: rmsDistance(model, anchorModel),
                        mean_worker_rms_to_candidate: mean(localModels.map(local => rmsDistance(local, model))) });
                }
            } else for (const candidate of configuredCandidates) {
                const model = aggregateFlat(localModels, candidate.strategy,
                    aggregationOptions(candidate, anchorModel));
                candidateModels[candidate.id] = model;
                distanceRows.push({ diagnostic_seed: diagnosticSeed, round, candidate: candidate.id,
                    rms_from_anchor: rmsDistance(model, anchorModel),
                    mean_worker_rms_to_candidate: mean(localModels.map(local => rmsDistance(local, model))) });
            }
            allDistanceRows.push(...distanceRows);
            if (shouldEvaluate) {
                const rows = evaluateCandidates(diagnosticSeed, round, candidateModels, actorCount, actorShapes);
                evaluationRows.push(...rows);
                const roundSummary = isByzantineAudit ? summarizeByzantineRows(rows, distanceRows)
                    : summarizeEvaluationRows(rows);
                for (const summary of roundSummary) roundRows.push({ diagnostic_seed: diagnosticSeed, round,
                    partition_mode: workerCell(0, round).partitionMode,
                    shared_coverage_cell: workerCell(0, round).partitionMode === "shared_coverage"
                        ? `${workerCell(0, round).profile}/${workerCell(0, round).schedule}` : "",
                    ...summary, ...distanceRows.find(item => item.candidate === summary.candidate) });
                if (candidateModels.weiszfeld_converged && candidateModels.modulewise_fixed10
                    && candidateModels.modulewise_converged) {
                    aggregationVariantRows.push(...evaluateCandidates(diagnosticSeed, round, candidateModels,
                        actorCount, actorShapes, ["clean", "weiszfeld_converged",
                            "modulewise_fixed10", "modulewise_converged"]));
                }
            }
            for (const worker of workers) worker.restoreFederatedParameters(anchorModel, { resetOptimizers: true });
            console.log(`  diagnostic=${diagnosticSeed} round=${round}/${rounds} mode=${workerCell(0, round).partitionMode}${shouldEvaluate ? " evaluated" : ""}`);
        }
        const summaries = isByzantineAudit ? summarizeByzantineRows(evaluationRows, allDistanceRows)
            : summarizeEvaluationRows(evaluationRows);
        if (isByzantineAudit) {
            const weiszfeldSummary = summarizeWeiszfeldRows(weiszfeldRows);
            const aggregationVariantSummary = summarizeAggregationVariants(aggregationVariantRows);
            const required = summaries.filter(row => row.required_for_gate);
            const passed = required.length === diagnostic.diagnostic.attacks.length
                * diagnostic.diagnostic.requiredPassWorkerCounts.length
                && required.every(row => row.passed_predeclared_gate);
            const decision = passed ? (diagnostic.diagnostic.passDecision
                || "ADVANCE_TO_V291_END_TO_END_BYZANTINE_FEDERATION_PILOT")
                : (diagnostic.diagnostic.failDecision || "STOP_BYZANTINE_ROBUSTNESS_CLAIM_REDESIGN_AGGREGATION");
            const gate = { schemaVersion: 1, protocolVersion: diagnostic.protocolVersion,
                status: "single-seed-development-paired-operator-diagnostic", canonical: false,
                diagnosticSeeds: [diagnosticSeed], initializationAlgorithmSeed: initialization.initializationAlgorithmSeed,
                operatorIsolation: { commonLocalModelsAcrossConditions: true,
                    nestedDeterministicAttackerSets: true, candidateBroadcastDisabled: true,
                    attackFeedbackDisabled: true, privateReplayPreserved: true },
                attacks: diagnostic.diagnostic.attacks,
                requiredPassWorkerCounts: diagnostic.diagnostic.requiredPassWorkerCounts,
                boundaryCharacterizationWorkerCount: diagnostic.diagnostic.boundaryCharacterizationWorkerCount,
                parameterInferenceRounds: diagnostic.diagnostic.evaluationRounds,
                protocolCorrection: diagnostic.correction ?? null,
                actionMapping: baseConfig.action.mappingId,
                actionDimension: baseConfig.action.stochasticDimension,
                actorParameterCount: actorCount,
                criticParameterCountEach: workers[0].criticParameterCount(),
                conditions: summaries, criteria: diagnostic.diagnostic.advanceCriteria, decision,
                weiszfeldDiagnostics: { fixedIterations: diagnostic.diagnostic.weiszfeldDiagnostics?.fixedIterations,
                    maximumIterations: diagnostic.diagnostic.weiszfeldDiagnostics?.maximumIterations,
                    reportingOnly: diagnostic.diagnostic.weiszfeldDiagnostics?.reportingOnly !== false,
                    residualSummary: weiszfeldSummary,
                    aggregationVariantUtilitySummary: aggregationVariantSummary },
                validationSeedsTouched: false, finalSeedsTouched: false, cryptographicRebuildTouched: false,
                interpretation: passed
                    ? "Geometric median passed the paired operator gate below 50% Byzantine workers; this authorizes only a fresh end-to-end poisoned-federation pilot."
                    : "At least one predeclared attack below 50% Byzantine workers failed the paired operator gate; no robustness claim is authorized." };
            csv(path.join(seedDir, "worker-episodes.csv"), workerRows);
            csv(path.join(seedDir, "condition-evaluations.csv"), evaluationRows);
            csv(path.join(seedDir, "round-condition-summary.csv"), roundRows);
            csv(path.join(seedDir, "condition-summary.csv"), summaries);
            csv(path.join(seedDir, "parameter-distance.csv"), allDistanceRows);
            csv(path.join(seedDir, "weiszfeld-residuals.csv"), weiszfeldRows);
            csv(path.join(seedDir, "modulewise-aggregation-evaluations.csv"), aggregationVariantRows);
            csv(path.join(seedDir, "weiszfeld-summary.csv"), weiszfeldSummary);
            csv(path.join(seedDir, "modulewise-aggregation-summary.csv"), aggregationVariantSummary);
            fs.writeFileSync(path.join(seedDir, "gate.json"), JSON.stringify(gate, null, 2));
            const finite = [...workerRows, ...evaluationRows, ...roundRows, ...summaries, ...allDistanceRows,
                ...weiszfeldRows, ...aggregationVariantRows]
                .every(row => Object.values(row).every(value => typeof value !== "number" || Number.isFinite(value)));
            if (!finite) throw new Error("Non-finite V2.9 diagnostic output");
            const elapsedSeconds = Number(process.hrtime.bigint() - started) / 1e9;
            fs.writeFileSync(completeFile, JSON.stringify({ schemaVersion: 1,
                protocolVersion: diagnostic.protocolVersion, diagnosticSeed,
                initializationAlgorithmSeed: initialization.initializationAlgorithmSeed,
                workers: workersCount, rounds, conditionCount: configuredCandidates.length,
                evaluationRows: evaluationRows.length, decision,
                nonFinite: false, elapsedSeconds, validationSeedsTouched: false,
                finalSeedsTouched: false, cryptographicRebuildTouched: false }, null, 2));
            console.log(`Diagnostic seed ${diagnosticSeed} complete in ${elapsedSeconds.toFixed(1)}s: ${seedDir}`);
            for (const row of summaries.filter(item => item.candidate !== "clean")) {
                console.log(`  ${row.candidate}: delta=${row.paired_mean_utility_delta_vs_clean.toFixed(6)} LCB=${row.paired_lcb95_utility_delta_vs_clean.toFixed(6)} NRMSE=${row.mean_parameter_nrmse_vs_clean.toFixed(4)}${row.required_for_gate ? ` pass=${row.passed_predeclared_gate}` : " boundary-only"}`);
            }
            console.log(`  Decision: ${decision}`);
            return;
        }
        const eligible = summaries.filter(row => row.eligible_to_advance);
        const selected = [...eligible].sort((left, right) => right.selection_score - left.selection_score
            || left.candidate.localeCompare(right.candidate))[0] ?? null;
        const decision = selected ? `ADVANCE_TO_V289_${selected.candidate.toUpperCase()}_FEDERATED_PILOT`
            : "STOP_AGGREGATION_OPERATOR_REDESIGN";
        const gate = { schemaVersion: 1, protocolVersion: diagnostic.protocolVersion,
            status: "single-seed-development-operator-diagnostic", canonical: false,
            diagnosticSeeds: [diagnosticSeed], initializationAlgorithmSeed: initialization.initializationAlgorithmSeed,
            operatorIsolation: { commonLocalModelsAcrossCandidates: true, candidateBroadcastDisabled: true,
                roundAnchor: diagnostic.diagnostic.roundAnchor, privateReplayPreserved: true },
            candidates: summaries, selectedCandidate: selected?.candidate ?? null,
            criteria: diagnostic.diagnostic.advanceCriteria, decision,
            validationSeedsTouched: false, finalSeedsTouched: false,
            interpretation: selected
                ? `${selected.candidate} passed the predeclared operator diagnostic and may advance only to a fresh federated pilot.`
                : "No aggregation operator both improved on coordinate median and preserved the centralized anchor within the predeclared margins." };
        csv(path.join(seedDir, "worker-episodes.csv"), workerRows);
        csv(path.join(seedDir, "candidate-evaluations.csv"), evaluationRows);
        csv(path.join(seedDir, "round-candidate-summary.csv"), roundRows);
        csv(path.join(seedDir, "candidate-summary.csv"), summaries);
        fs.writeFileSync(path.join(seedDir, "gate.json"), JSON.stringify(gate, null, 2));
        const finite = [...workerRows, ...evaluationRows, ...roundRows, ...summaries]
            .every(row => Object.values(row).every(value => typeof value !== "number" || Number.isFinite(value)));
        if (!finite) throw new Error("Non-finite V2.8.8 diagnostic output");
        const elapsedSeconds = Number(process.hrtime.bigint() - started) / 1e9;
        fs.writeFileSync(completeFile, JSON.stringify({ schemaVersion: 1,
            protocolVersion: diagnostic.protocolVersion, diagnosticSeed,
            initializationAlgorithmSeed: initialization.initializationAlgorithmSeed,
            workers: workersCount, rounds, candidateCount: configuredCandidates.length,
            evaluationRows: evaluationRows.length, decision, selectedCandidate: selected?.candidate ?? null,
            nonFinite: false, elapsedSeconds, validationSeedsTouched: false, finalSeedsTouched: false }, null, 2));
        console.log(`Diagnostic seed ${diagnosticSeed} complete in ${elapsedSeconds.toFixed(1)}s: ${seedDir}`);
        for (const row of summaries) console.log(`  ${row.candidate}: central=${row.paired_mean_vs_centralized.toFixed(6)} coord=${row.paired_mean_vs_coordinate_median.toFixed(6)} score=${row.selection_score.toFixed(6)}`);
        console.log(`  Decision: ${decision}`);
    } finally { workers.forEach(worker => worker.dispose()); }
}

async function main() {
    validateArguments();
    console.log(`CHARON ${isByzantineAudit ? "V2.9 Byzantine geometric-median" : "V2.8.8 aggregation-operator"} diagnostic preflight`);
    console.log(`  Diagnostic seeds: ${diagnosticSeeds.join(",")}`);
    console.log(`  Paired frozen source actors: ${diagnosticSeeds.map(initializationSeedFor).join(",")}`);
    console.log(`  Workers: ${workersCount}; rounds: ${rounds}; local episodes/round: 1`);
    console.log(`  Conditions: ${configuredCandidates.map(candidate => candidate.id).join(", ")}`);
    console.log(isByzantineAudit
        ? "  Isolation: same local tensors; nested attacker sets; no attack feedback or candidate broadcast"
        : "  Isolation: same local models; no candidate broadcast; reset to centralized anchor each round");
    console.log(`  Output: ${outputDir}`);
    console.log("  Validation/final seeds, proof stack and full system remain blocked");
    if (!shouldRun) { console.log("Preflight passed. No diagnostic was run (add --run)."); return; }
    fs.mkdirSync(outputDir, { recursive: true });
    for (const seed of diagnosticSeeds) await runOne(seed);
    const completed = diagnosticSeeds.map(seed => JSON.parse(fs.readFileSync(path.join(outputDir,
        `diagnostic-seed-${seed}`, "complete.json"), "utf8")));
    fs.writeFileSync(path.join(outputDir, "diagnostic-index.json"), JSON.stringify({ schemaVersion: 1,
        protocolVersion: diagnostic.protocolVersion,
        canonical: !smoke && diagnosticSeeds.length === declaredSeeds.length,
        smoke, diagnosticSeeds,
        completedDiagnostics: completed.length, decisions: completed.map(item => ({ diagnosticSeed: item.diagnosticSeed,
            decision: item.decision, selectedCandidate: item.selectedCandidate })),
        validationSeedsTouched: false, finalSeedsTouched: false }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: diagnostic.outputDefaults.scenario,
        seed: diagnosticSeeds.join("-"), config: { runId, protocolVersion: diagnostic.protocolVersion,
            smoke, diagnosticSeeds, workers: workersCount, rounds, transactions,
            candidates: configuredCandidates.map(candidate => candidate.id),
            commonLocalModelsAcrossCandidates: !isByzantineAudit,
            commonLocalModelsAcrossConditions: isByzantineAudit,
            candidateBroadcastDisabled: true, attackFeedbackDisabled: isByzantineAudit,
            validationSeedsTouched: false, finalSeedsTouched: false, proofStackTouched: false },
        files: ["diagnostic-index.json"] });
    writeChecksums(outputDir);
    console.log(`${isByzantineAudit ? "V2.9 Byzantine aggregation" : "V2.8.8 aggregation"} diagnostic complete: ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
