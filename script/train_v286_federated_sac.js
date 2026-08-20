"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { aggregateFlat } = require("./lib/tensor-aggregation");
const { deterministicWorkerOrder, applyByzantineAttack } = require("./lib/byzantine-model-attacks");
const { poisonObservedState, poisonTrainingReward, isSignalPoisonCondition, baseCondition }
    = require("./lib/training-signal-poisoning");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { parseSeedList } = require("./lib/scenario1-frozen");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { validateV28Config, V28CumulativeSacEnvironment, runFrozenV28ActorEpisode }
    = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const configPath = path.resolve(argValue("config", path.join(ROOT,
    "configs", "protocol-v2.8.6-federated-dagger-sac-development.json")));
const config = loadProtocolConfig(configPath, ROOT);
const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
const sourceGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourcePassedGate), "utf8").replace(/^\uFEFF/, ""));
const centralizedGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourceCentralizedGate), "utf8").replace(/^\uFEFF/, ""));
validateV28Config(config, v27, sourceGate);
const componentAblationMode = config.componentAblation?.enabled === true;
const poisonMode = Array.isArray(config.poisoning?.conditions);
const postFinalFeedbackMode = config.postFinalFeedbackPilot?.enabled === true;
const postFinalFeedbackDevelopmentMode = config.postFinalFeedbackDevelopmentReview?.enabled === true;
const protocolLabel = componentAblationMode ? `V2.9.5/${config.componentAblation.variant}`
    : config.protocolVersion === "post-final-centered-five-geometric-median-federated-pilot-v1"
        ? "CENTERED5-GEOM"
    : config.experimentStage?.startsWith("2.9.2") ? "V2.9.2"
    : postFinalFeedbackDevelopmentMode ? "CENTERED5-GEOM-FEEDBACK-MULTISEED"
    : poisonMode ? "V2.9.1"
    : config.protocolVersion.startsWith("2.8.9") ? "V2.8.9"
    : config.protocolVersion.startsWith("2.8.7") ? "V2.8.7" : "V2.8.6";
const seedDomain = config.outputDefaults.seedDomain;

const smoke = process.argv.includes("--smoke");
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const ensembleShard = process.argv.includes("--ensemble-shard");
const canonicalSeeds = config.seedGovernance.canonicalAlgorithmAndTrainingSeeds;
const smokeFederationSeeds = Number.isInteger(config.seedGovernance.smokeOnlyFederationSeed)
    ? [config.seedGovernance.smokeOnlyFederationSeed] : canonicalSeeds.slice(0, 1);
const federationSeeds = parseSeedList(argValue("federation-seeds",
    (smoke ? smokeFederationSeeds : canonicalSeeds).join(","))).map(Number);
const workersCount = numericArg("workers", smoke ? 6 : config.federation.workers);
const rounds = numericArg("rounds", smoke ? 2 : config.federation.rounds);
const transactions = numericArg("transactions", smoke ? 400 : config.environment.transactions);
const epochRequests = numericArg("epoch-requests", config.environment.epochRequests);
const runId = String(argValue("run-id", smoke
    ? config.outputDefaults.smokeTrainingRunId : config.outputDefaults.trainingRunId));
const poisonCondition = String(argValue("poison-condition", "clean"));
const signalPoisonMode = poisonMode && isSignalPoisonCondition(poisonCondition, config.poisoning);
const baseOutputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence",
    config.outputDefaults.trainingFolder, runId)));
const outputDir = poisonMode ? path.join(baseOutputDir, poisonCondition) : baseOutputDir;
const centralizedDir = path.resolve(argValue("centralized-dir",
    path.resolve(ROOT, config.sourceCentralizedTrainingDir)));

function declaredByzantineWorkers(condition) {
    if (condition === "clean") return 0;
    return Number(config.poisoning?.conditionWorkerCounts?.[condition]
        ?? config.poisoning?.byzantineWorkers ?? 0);
}

function sha256Buffer(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function writeTerminalLocalTensorMatrix(seedDir, anchor, models, worker, round) {
    if (!models.length) throw new Error("Cannot persist an empty terminal local-tensor matrix");
    const rows = [anchor, ...models];
    const columns = rows[0].length;
    if (!rows.every(model => model.length === columns)) {
        throw new Error("Terminal local-tensor matrix has inconsistent row lengths");
    }
    const file = path.join(seedDir, "terminal-local-tensors.f64");
    const handle = fs.openSync(file, "w");
    const rowSha256 = [];
    try {
        for (const model of rows) {
            const bytes = Buffer.from(model.buffer, model.byteOffset, model.byteLength);
            fs.writeSync(handle, bytes);
            rowSha256.push(sha256Buffer(bytes));
        }
    } finally { fs.closeSync(handle); }
    const metadata = { schemaVersion: 1, protocolVersion: config.protocolVersion,
        representation: "little_endian_float64_row_major", round, rows: rows.length, columns,
        anchorRow: 0, workerRowStart: 1, workerRows: models.length,
        actorParameters: worker.actorParameterCount(), criticParametersEach: worker.criticParameterCount(),
        modules: [
            { id: "actor", offset: 0, parameters: worker.actorParameterCount() },
            { id: "q1", offset: worker.actorParameterCount(), parameters: worker.criticParameterCount() },
            { id: "q2", offset: worker.actorParameterCount() + worker.criticParameterCount(),
                parameters: worker.criticParameterCount() }
        ], rowSha256, fileSha256: sha256Buffer(fs.readFileSync(file)),
        purpose: "same-replica terminal-round model-update sensitivity; no persistent attack feedback" };
    fs.writeFileSync(path.join(seedDir, "terminal-local-tensors.json"), JSON.stringify(metadata, null, 2));
    return metadata;
}
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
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
    const gateDir = path.dirname(path.resolve(ROOT, config.sourcePassedGate));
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

function initializationSeedFor(federationSeed) {
    if (smoke && federationSeed === config.seedGovernance.smokeOnlyFederationSeed) {
        const initializationSeed = config.seedGovernance.smokeOnlyInitializationSeed;
        if (!Number.isInteger(initializationSeed)) throw new Error("Missing smoke-only initialization seed");
        return initializationSeed;
    }
    const index = canonicalSeeds.indexOf(federationSeed);
    if (index < 0) throw new Error(`Undeclared ${protocolLabel} federation seed ${federationSeed}`);
    return config.seedGovernance.initializationAlgorithmSeeds[index];
}
function loadCentralizedActor(federationSeed) {
    const initializationAlgorithmSeed = initializationSeedFor(federationSeed);
    const file = path.join(centralizedDir, `algorithm-seed-${initializationAlgorithmSeed}`, "frozen-actor.json");
    if (!fs.existsSync(file)) throw new Error(`Missing paired V2.8.5 initialization ${file}`);
    const model = JSON.parse(fs.readFileSync(file, "utf8"));
    const expectedPrefix = config.sourceCentralizedActorProtocolPrefix
        ?? config.componentAblation?.sourceCentralizedActorProtocolPrefix ?? "2.8.5";
    if (!String(model.protocolVersion).startsWith(expectedPrefix)
        || model.algorithmSeed !== initializationAlgorithmSeed || !model.flatActor?.length) {
        throw new Error(`Invalid paired V2.8.5 actor ${file}`);
    }
    const feedbackIntegrity = config.postFinalFeedbackPilot?.initializationIntegrity;
    if (feedbackIntegrity) {
        const expectedHash = feedbackIntegrity.actorSha256BySeed?.[String(initializationAlgorithmSeed)];
        const actualVectorHash = sha256Buffer(Buffer.from(Float64Array.from(model.flatActor).buffer));
        if (!expectedHash || model.actorSha256 !== expectedHash || actualVectorHash !== expectedHash
            || model.flatActor.length !== feedbackIntegrity.actorParameterCount
            || config.action.mappingId !== feedbackIntegrity.actionMapping
            || config.action.stochasticDimension !== feedbackIntegrity.actionDimension
            || model.federation?.aggregation !== feedbackIntegrity.sourceAggregation) {
            throw new Error(`Centered-five feedback initialization integrity mismatch ${file}`);
        }
    }
    return { initializationAlgorithmSeed, file, model };
}
function agentOptions(federationSeed, workerIndex, commonNetworkSeed) {
    const t = config.training;
    return { seed: `${seedDomain}:${federationSeed}:WORKER:${workerIndex}`,
        networkSeed: commonNetworkSeed,
        rng: seedrandom(`${seedDomain}:${federationSeed}:WORKER:${workerIndex}:RNG`),
        stateSize: config.environment.stateDimension,
        actionDimension: config.action.stochasticDimension,
        // The smoke path keeps canonical network shapes because it consumes a
        // frozen V2.8.5 actor; only worker/round/workload counts are reduced.
        actorHiddenUnits: t.actorHiddenUnits,
        criticHiddenUnits: t.criticHiddenUnits,
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: smoke ? 2 : t.batchSize,
        replayCapacity: smoke ? 128 : t.replayCapacity,
        warmupTransitions: smoke ? 2 : t.replayWarmupTransitions,
        gradientStepsPerTransition: t.updateToDataRatio, targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning, initialAlpha: t.initialTemperatureAlpha,
        targetEntropy: t.targetEntropy, alphaLearningRate: t.alphaLearningRate,
        logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1],
        behaviorCloningCoefficientStart: config.trainingAssistance.behaviorCloningCoefficientAtSacStart,
        behaviorCloningCoefficientEnd: config.trainingAssistance.behaviorCloningCoefficientAtSacEnd,
        behaviorCloningDecaySteps: rounds * (transactions / epochRequests - 1) };
}
function cellFromIndex(cell) {
    const schedules = config.environment.scheduleFamilies;
    const profiles = config.environment.relayProfiles;
    return { schedule: schedules[cell % schedules.length],
        profile: profiles[Math.floor(cell / schedules.length)] };
}
function workerCell(workerIndex, round) {
    if (config.federation.coverageAware === true) {
        const sharedIndex = config.federation.sharedCoverageRounds.indexOf(round);
        if (sharedIndex >= 0) return { ...cellFromIndex(config.federation.sharedCoverageCellIndices[sharedIndex]),
            partitionMode: "shared_coverage" };
    }
    return { ...cellFromIndex(workerIndex % (config.environment.scheduleFamilies.length
        * config.environment.relayProfiles.length)), partitionMode: "private_noniid" };
}
function trainingEvaluation(federationSeed, actor, actorShapes, centralizedActor) {
    const evaluator = new SACResidualAgentV28(agentOptions(federationSeed, "EVALUATOR",
        `${seedDomain}:${federationSeed}:EVALUATOR-NETWORK`));
    const baselineEvaluator = centralizedActor ? new SACResidualAgentV28(agentOptions(federationSeed,
        "CENTRALIZED-SELECTION-BASELINE", `${seedDomain}:${federationSeed}:SELECTION-BASELINE-NETWORK`)) : null;
    const scores = []; const baselineScores = []; const cellDeltas = new Map();
    try {
        evaluator.restoreActorParameters(actor, actorShapes);
        if (baselineEvaluator) baselineEvaluator.restoreActorParameters(centralizedActor, actorShapes);
        const replicates = smoke ? 1 : config.training.checkpointSelection.replicatesPerProfileScheduleCell;
        for (let replicate = 0; replicate < replicates; replicate++) {
            for (const profile of config.environment.relayProfiles) {
                for (const schedule of config.environment.scheduleFamilies) {
                    const workload = generateV27Workload(v27,
                        `${seedDomain}-FED-SELECTION-${federationSeed}-R${replicate + 1}-${profile}-${schedule}`,
                        schedule, profile, transactions, epochRequests);
                    const score = runFrozenV28ActorEpisode({ config, v27Protocol: v27, sourceGate,
                        workload, agent: evaluator }).constrainedUtility;
                    scores.push(score);
                    if (baselineEvaluator) {
                        const baseline = runFrozenV28ActorEpisode({ config, v27Protocol: v27, sourceGate,
                            workload, agent: baselineEvaluator }).constrainedUtility;
                        baselineScores.push(baseline);
                        const key = `${profile}|${schedule}`;
                        if (!cellDeltas.has(key)) cellDeltas.set(key, []);
                        cellDeltas.get(key).push(score - baseline);
                    }
                }
            }
        }
    } finally { evaluator.dispose(); baselineEvaluator?.dispose(); }
    const utilityMean = mean(scores);
    const variance = scores.length > 1 ? scores.reduce((sum, value) => sum + (value - utilityMean) ** 2, 0)
        / (scores.length - 1) : 0;
    const standardError = Math.sqrt(variance / Math.max(1, scores.length));
    if (!baselineScores.length) return { utilityMean, standardError,
        selectionScore: utilityMean - config.training.checkpointSelection.lowerConfidenceZ * standardError,
        workloads: scores.length };
    const pairedDeltas = scores.map((score, index) => score - baselineScores[index]);
    const pairedMean = mean(pairedDeltas);
    const pairedVariance = pairedDeltas.length > 1 ? pairedDeltas.reduce((sum, value) =>
        sum + (value - pairedMean) ** 2, 0) / (pairedDeltas.length - 1) : 0;
    const pairedStandardError = Math.sqrt(pairedVariance / Math.max(1, pairedDeltas.length));
    const pairedLcb = pairedMean - config.training.checkpointSelection.lowerConfidenceZ * pairedStandardError;
    const minimumCellMeanDelta = Math.min(...[...cellDeltas.values()].map(mean));
    return { utilityMean, standardError, baselineUtilityMean: mean(baselineScores),
        pairedMean, pairedStandardError, pairedLcb, minimumCellMeanDelta,
        selectionScore: Math.min(pairedLcb, minimumCellMeanDelta), workloads: scores.length };
}
function rmsDistance(vector, center) {
    let squared = 0;
    for (let index = 0; index < vector.length; index++) {
        const delta = Number(vector[index]) - Number(center[index]); squared += delta * delta;
    }
    return Math.sqrt(squared / vector.length);
}
function validateArguments() {
    const supported = new Set(["2.8.6-federated-dagger-conservative-sac-development",
        "2.8.7-coverage-aware-federated-dagger-sac-development",
        "2.8.9-geometric-median-coverage-federated-dagger-sac-development",
        "2.9.1-feedback-aware-byzantine-geometric-median-pilot",
        "post-final-centered-five-coordinate-median-federated-pilot-v1",
        "post-final-centered-five-geometric-median-federated-pilot-v1",
        "review-phase11-intrinsic-four-final-v1"]);
    if (!supported.has(config.protocolVersion) && !componentAblationMode && !postFinalFeedbackMode) {
        throw new Error("Unexpected federated V2.8 protocol version");
    }
    const phase11 = config.protocolVersion === "review-phase11-intrinsic-four-final-v1";
    if (phase11
        ? (centralizedGate.decision !== "INTRINSIC_FOUR_PILOT_PASS_REVIEW_BEFORE_FEDERATION")
        : (centralizedGate.decision !== "ADVANCE_TO_FEDERATED_DAGGER_CONSERVATIVE_SAC_REVIEW"
            || centralizedGate.canonical !== true)) {
        throw new Error("Federated centralized source gate has not passed");
    }
    const declaredFederationSeeds = smoke ? smokeFederationSeeds : canonicalSeeds;
    if (!federationSeeds.length || federationSeeds.some(seed => !declaredFederationSeeds.includes(seed))) {
        throw new Error(`${protocolLabel} federation seeds must come from the declared training role`);
    }
    if (!Number.isInteger(workersCount) || workersCount <= 1 || !Number.isInteger(rounds) || rounds <= 0
        || !Number.isInteger(transactions) || transactions < epochRequests * 2 || transactions % epochRequests !== 0) {
        throw new RangeError(`Invalid ${protocolLabel} federation workload`);
    }
    if (!smoke && (workersCount !== config.federation.workers || rounds !== config.federation.rounds
        || transactions !== config.environment.transactions || epochRequests !== config.environment.epochRequests)) {
        throw new Error(`Canonical ${protocolLabel} training requires the exact predeclared worker/round/workload budget`);
    }
    if (config.federation.coverageAware === true) {
        const privateRounds = config.federation.privateRounds;
        const sharedRounds = config.federation.sharedCoverageRounds;
        const all = [...privateRounds, ...sharedRounds].sort((a, b) => a - b);
        if (all.length !== config.federation.rounds
            || all.some((round, index) => round !== index + 1)
            || sharedRounds.length !== config.federation.sharedCoverageCellIndices.length) {
            throw new Error("V2.8.7 private/shared coverage rounds must partition the canonical round budget");
        }
        const cells = config.environment.scheduleFamilies.length * config.environment.relayProfiles.length;
        const counts = Array(cells).fill(0);
        for (const cell of config.federation.sharedCoverageCellIndices) {
            if (!Number.isInteger(cell) || cell < 0 || cell >= cells) throw new Error("Invalid shared coverage cell");
            counts[cell]++;
        }
        if (counts.some(count => count !== config.federation.sharedCoverageReplicatesPerCell)) {
            throw new Error("V2.8.7 shared coverage is not uniform across cells");
        }
        const failed = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourceFailedFederatedPilot), "utf8"));
        if (failed.decision !== "FEDERATED_SAC_INFERIOR_STOP" || failed.pilotDecision
            !== "PILOT_FAIL_REVIEW_BEFORE_FULL_ENSEMBLE") {
            throw new Error("V2.8.7 requires preserved failed V2.8.6 pilot evidence");
        }
    }
    if (config.protocolVersion.startsWith("2.8.9")) {
        const diagnosticGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
            config.sourcePassedAggregationDiagnostic), "utf8").replace(/^\uFEFF/, ""));
        if (diagnosticGate.decision !== "ADVANCE_TO_V289_GEOMETRIC_MEDIAN_FEDERATED_PILOT"
            || diagnosticGate.selectedCandidate !== "geometric_median") {
            throw new Error("V2.8.9 requires the preserved passed V2.8.8 operator diagnostic");
        }
        if (config.federation.aggregationStrategy !== "geometric_median"
            || config.federation.aggregationOptions?.iterations !== 10) {
            throw new Error("V2.8.9 must use the diagnosed geometric-median operator unchanged");
        }
        if (!smoke && config.developmentPilotLock?.enabled === true
            && (federationSeeds.length !== 1
                || federationSeeds[0] !== config.developmentPilotLock.trainingSeed)) {
            throw new Error("V2.8.9 is locked to its single training pilot until review");
        }
        if (!smoke && config.ensemblePromotion?.enabled === true) {
            const pilotGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
                config.sourcePassedPilotGate), "utf8").replace(/^\uFEFF/, ""));
            if (pilotGate.pilotDecision !== "PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE") {
                throw new Error("V2.8.9 ensemble requires a passed single-model pilot");
            }
            if (config.ensemblePromotion.requireFullCanonicalSeedList === true
                && (federationSeeds.length !== canonicalSeeds.length
                    || federationSeeds.some((seed, index) => seed !== canonicalSeeds[index]))) {
                throw new Error("V2.8.9 ensemble must include the full ordered canonical seed list");
            }
            if (config.ensemblePromotion.requiresResumeFlag === true && !resume) {
                throw new Error("V2.8.9 ensemble promotion requires --resume for exact pilot reuse");
            }
        }
    }
    if (config.protocolVersion === "post-final-centered-five-coordinate-median-federated-pilot-v1") {
        const stoppedDiagnostic = JSON.parse(fs.readFileSync(path.resolve(ROOT,
            config.sourceStoppedAggregationDiagnostic), "utf8").replace(/^\uFEFF/, ""));
        const reference = stoppedDiagnostic.candidates?.find(candidate => candidate.candidate === "coordinate_median");
        if (stoppedDiagnostic.decision !== "STOP_AGGREGATION_OPERATOR_REDESIGN"
            || !reference
            || reference.paired_lcb95_vs_centralized
                < -stoppedDiagnostic.criteria.centralizedNonInferiorityMargin
            || reference.minimum_cell_mean_delta_vs_centralized
                < -stoppedDiagnostic.criteria.maximumWorstCellMeanDegradationVersusCentralized
            || config.federation.aggregationStrategy !== "median") {
            throw new Error("Centered-five coordinate-median pilot requires the preserved stopped operator audit and a non-inferior reference fallback");
        }
        if (!smoke && config.developmentPilotLock?.enabled === true
            && (federationSeeds.length !== 1
                || federationSeeds[0] !== config.developmentPilotLock.trainingSeed)) {
            throw new Error("Centered-five federation is locked to its single training pilot until review");
        }
        if (!smoke && config.ensemblePromotion?.enabled === true) {
            const pilotGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
                config.sourcePassedPilotGate), "utf8").replace(/^\uFEFF/, ""));
            if (pilotGate.protocolVersion !== config.protocolVersion
                || pilotGate.pilot !== true || pilotGate.canonical !== false
                || pilotGate.pilotDecision !== "PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE"
                || pilotGate.seedGovernance?.algorithmAndTrainingSeeds?.[0]
                    !== config.ensemblePromotion.pilotAlgorithmSeed) {
                throw new Error("Centered-five ensemble requires the preserved passed federated pilot gate");
            }
            if (ensembleShard) {
                if (!resume || federationSeeds.length !== 1
                    || federationSeeds[0] === config.ensemblePromotion.pilotAlgorithmSeed) {
                    throw new Error("Centered-five ensemble shards require --resume and exactly one non-pilot seed");
                }
            } else if (config.ensemblePromotion.requireFullCanonicalSeedList === true
                && (federationSeeds.length !== canonicalSeeds.length
                    || federationSeeds.some((seed, index) => seed !== canonicalSeeds[index]))) {
                throw new Error("Centered-five ensemble must include the full ordered training-seed list");
            }
            if (config.ensemblePromotion.requiresResumeFlag === true && !resume) {
                throw new Error("Centered-five exact pilot promotion requires --resume");
            }
        }
    }
    if (config.protocolVersion === "post-final-centered-five-geometric-median-federated-pilot-v1") {
        const stoppedDiagnostic = JSON.parse(fs.readFileSync(path.resolve(ROOT,
            config.sourceStoppedAggregationDiagnostic), "utf8").replace(/^\uFEFF/, ""));
        const geometric = stoppedDiagnostic.candidates?.find(candidate =>
            candidate.candidate === "geometric_median");
        if (stoppedDiagnostic.decision !== "STOP_AGGREGATION_OPERATOR_REDESIGN"
            || !geometric
            || geometric.paired_lcb95_vs_centralized
                < -stoppedDiagnostic.criteria.centralizedNonInferiorityMargin
            || geometric.minimum_cell_mean_delta_vs_centralized
                < -stoppedDiagnostic.criteria.maximumWorstCellMeanDegradationVersusCentralized
            || config.action.mappingId !== "centered_five"
            || config.action.permutationEquivariant !== true
            || config.federation.aggregationStrategy !== "geometric_median"
            || config.federation.aggregationOptions?.iterations !== 10) {
            throw new Error("Centered-five geometric-median pilot invariants are not satisfied");
        }
        if (!smoke && config.developmentPilotLock?.enabled === true
            && (federationSeeds.length !== 1
                || federationSeeds[0] !== config.developmentPilotLock.trainingSeed)) {
            throw new Error("Centered-five geometric-median federation is locked to its single pilot");
        }
        if (!smoke && config.ensemblePromotion?.enabled === true) {
            const pilotGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
                config.sourcePassedPilotGate), "utf8").replace(/^\uFEFF/, ""));
            if (pilotGate.protocolVersion !== config.protocolVersion
                || pilotGate.pilot !== true || pilotGate.canonical !== false
                || pilotGate.pilotDecision !== "PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE"
                || pilotGate.seedGovernance?.algorithmAndTrainingSeeds?.[0]
                    !== config.ensemblePromotion.pilotAlgorithmSeed) {
                throw new Error("Centered-five geometric-median ensemble requires the preserved passed pilot gate");
            }
            if (ensembleShard) {
                if (!resume || federationSeeds.length !== 1
                    || federationSeeds[0] === config.ensemblePromotion.pilotAlgorithmSeed) {
                    throw new Error("Centered-five geometric-median ensemble shards require --resume and exactly one non-pilot seed");
                }
            } else if (config.ensemblePromotion.requireFullCanonicalSeedList === true
                && (federationSeeds.length !== canonicalSeeds.length
                    || federationSeeds.some((seed, index) => seed !== canonicalSeeds[index]))) {
                throw new Error("Centered-five geometric-median ensemble must include the full ordered training-seed list");
            }
            if (config.ensemblePromotion.requiresResumeFlag === true && !resume) {
                throw new Error("Centered-five geometric-median exact pilot promotion requires --resume");
            }
        }
    }
    if (poisonMode) {
        const predecessor = JSON.parse(fs.readFileSync(path.resolve(ROOT,
            config.sourcePassedOperatorAudit), "utf8").replace(/^\uFEFF/, ""));
        const requiredPredecessorDecision = config.postFinalFeedbackPilot?.requiredOperatorDecision
            ?? "ADVANCE_TO_V291_END_TO_END_BYZANTINE_FEDERATION_PILOT";
        if (predecessor.decision !== requiredPredecessorDecision) {
            throw new Error("V2.9.1 requires the preserved passed V2.9 paired operator audit");
        }
        if (config.postFinalFeedbackPilot?.architecture === "centered_five_geometric_median") {
            const cleanGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
                config.sourcePassedCleanFederatedGate), "utf8").replace(/^\uFEFF/, ""));
            const expectedSeeds = config.postFinalFeedbackPilot.trainingSeeds;
            const developmentReview = config.postFinalFeedbackDevelopmentReview;
            let developmentPilot = null;
            if (developmentReview?.enabled === true) {
                developmentPilot = JSON.parse(fs.readFileSync(path.resolve(ROOT,
                    config.sourcePassedFeedbackPilot), "utf8").replace(/^\uFEFF/, ""));
            }
            const protectedSeeds = [
                ...(config.seedGovernance.lockedFixedPointSeeds ?? []),
                ...config.seedGovernance.lockedValidationSeeds,
                ...config.seedGovernance.lockedFinalSeeds
            ];
            if (cleanGate.decision !== "ADVANCE_TO_CENTERED_FIVE_GEOMETRIC_MEDIAN_ENSEMBLE_REVIEW"
                || config.action.mappingId !== "centered_five"
                || config.action.stochasticDimension !== 5
                || config.federation.aggregationStrategy !== "geometric_median"
                || config.federation.aggregationOptions?.iterations !== 10
                || canonicalSeeds.join(",") !== expectedSeeds.join(",")
                || canonicalSeeds.some(seed => protectedSeeds.includes(seed))
                || (developmentReview?.enabled === true
                    ? (developmentReview.canonicalDevelopment !== true
                        || developmentPilot?.decision !== developmentReview.requiredPilotDecision
                        || developmentPilot?.algorithmSeeds?.join(",")
                            !== developmentReview.requiredPilotTrainingSeeds.join(",")
                        || developmentPilot?.environmentSeeds?.join(",")
                            !== developmentReview.requiredPilotEvaluationSeeds.join(",")
                        || canonicalSeeds.join(",") !== developmentReview.trainingSeeds.join(",")
                        || canonicalSeeds.join(",") !== "861,862,863,864,865"
                        || config.seedGovernance.frozenDevelopmentGateSeeds.join(",")
                            !== developmentReview.evaluationSeeds.join(",")
                        || config.seedGovernance.initializationAlgorithmSeeds.join(",")
                            !== "801,802,803,804,805")
                    : canonicalSeeds.some(seed => seed < 851 || seed > 860))) {
                throw new Error("Centered-five feedback architecture or training seed firewall changed");
            }
        }
        if (!config.poisoning.conditions.includes(poisonCondition)) {
            throw new Error(`Unsupported V2.9.1 poison condition ${poisonCondition}`);
        }
        if (signalPoisonMode) {
            const signal = config.poisoning.signalPoisoning;
            const environmentalIndices = Array.from({ length: 10 }, (_, index) => index);
            if (signal?.enabled !== true
                || !Array.isArray(signal.telemetryFeatureIndices)
                || signal.telemetryFeatureIndices.some(index => !Number.isInteger(index)
                    || index < 0 || index >= config.environment.stateDimension)
                || signal.telemetryFeatureIndices.join(",") !== environmentalIndices.join(",")
                || config.environment.stateLayout.slice(0, 10).join(",") !== [
                    "mean_security", "mean_latency", "latency_dispersion", "mean_load",
                    "overloaded_ratio", "mean_cost", "mean_reliability", "service_capacity",
                    "eligible_ratio", "utility_gap"].join(",")
                || !(Number(signal.rewardMultiplier) < 0)
                || (baseCondition(poisonCondition) === "targeted_backdoor"
                    && (signal.backdoor?.triggerFeatureIndex !== 15
                        || !(Number(signal.backdoor?.triggerThreshold) > 0)
                        || !Array.isArray(signal.backdoor?.targetResidualAction)
                        || signal.backdoor.targetResidualAction.length !== 5
                        || !(Number(signal.backdoor?.rewardStrength) > 0)))) {
                throw new Error("Post-final signal-poisoning parameters are not locked");
            }
        }
        if (!smoke && declaredByzantineWorkers(poisonCondition) * 2 >= workersCount) {
            throw new Error("V2.9.1 pilot must remain strictly below the 50% Byzantine boundary");
        }
        if (config.poisoning.broadcastPoisonedAggregate !== true
            || config.poisoning.feedbackIntoSubsequentRounds !== true
            || config.poisoning.fixedFinalRoundEvaluation !== true) {
            throw new Error("V2.9.1 feedback and fixed-final-round invariants are not locked");
        }
        if (componentAblationMode) {
            const expectedSeeds = "351,352,353,354,355";
            if (config.componentAblation.secondaryExplanatoryEvidence !== true
                || canonicalSeeds.join(",") !== expectedSeeds
                || config.seedGovernance.initializationAlgorithmSeeds.join(",") !== "241,242,243,244,245") {
                throw new Error("V2.9.5 ablation must reuse the paired canonical training/model seed roles");
            }
            if (config.componentAblation.variant === "a2_no_shared_coverage"
                && config.federation.coverageAware !== false) {
                throw new Error("A2 must disable shared coverage and change no other federation budget");
            }
            if (config.componentAblation.variant === "a3_fedavg"
                && config.federation.aggregationStrategy !== "fedavg") {
                throw new Error("A3 must use arithmetic FedAvg without clipping");
            }
            if (config.componentAblation.variant === "a1_no_dagger"
                && config.componentAblation.sourceCentralizedActorProtocolPrefix
                    !== "2.8.5-component-ablation-no-dagger") {
                throw new Error("A1 must consume the separately trained BC+SAC no-DAgger initializer");
            }
        }
        if (config.ensemblePromotion?.enabled === true) {
            const feedbackGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
                config.sourcePassedFeedbackPilot), "utf8").replace(/^\uFEFF/, ""));
            if (feedbackGate.decision !== "ADVANCE_TO_V292_BYZANTINE_ROBUSTNESS_ENSEMBLE_REVIEW") {
                throw new Error("V2.9.2 requires the preserved passed feedback-aware pilot");
            }
            if (config.ensemblePromotion.requireFullOrderedTrainingSeedList === true
                && (federationSeeds.length !== canonicalSeeds.length
                    || federationSeeds.some((seed, index) => seed !== canonicalSeeds[index]))) {
                throw new Error("V2.9.2 requires the full ordered training-seed list");
            }
            if (config.ensemblePromotion.requiresResumeFlag === true && !resume) {
                throw new Error("V2.9.2 exact pilot promotion requires --resume");
            }
        }
    }
}
function archiveIncomplete(seedDir) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.renameSync(seedDir, `${seedDir}-incomplete-${stamp}`);
}

function promotePassedPilotArtifact() {
    const promotion = config.ensemblePromotion;
    if (smoke || promotion?.enabled !== true) return;
    if (poisonMode) {
        const gate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
            config.sourcePassedFeedbackPilot), "utf8").replace(/^\uFEFF/, ""));
        if (gate.decision !== "ADVANCE_TO_V292_BYZANTINE_ROBUSTNESS_ENSEMBLE_REVIEW"
            || gate.algorithmSeed !== promotion.pilotAlgorithmSeed) {
            throw new Error("V2.9.2 promotion requires the preserved passed V2.9.1 pilot gate");
        }
        const sourceSeedDir = path.resolve(ROOT, promotion.sourcePilotTrainingDir,
            poisonCondition, `algorithm-seed-${promotion.pilotAlgorithmSeed}`);
        const targetSeedDir = path.join(outputDir, `algorithm-seed-${promotion.pilotAlgorithmSeed}`);
        if (fs.existsSync(targetSeedDir)) {
            if (fs.existsSync(path.join(targetSeedDir, "complete.json"))
                && fs.existsSync(path.join(targetSeedDir, "ensemble-promotion.json"))) return;
            throw new Error("V2.9.2 output contains an unverified promoted pilot directory");
        }
        const completion = JSON.parse(fs.readFileSync(path.join(sourceSeedDir, "complete.json"), "utf8"));
        const frozen = JSON.parse(fs.readFileSync(path.join(sourceSeedDir, "frozen-actor.json"), "utf8"));
        if (completion.protocolVersion !== config.protocolVersion
            || completion.algorithmSeed !== promotion.pilotAlgorithmSeed
            || completion.poisonCondition !== poisonCondition
            || completion.nonFinite !== false || completion.actorSha256 !== frozen.actorSha256) {
            throw new Error(`V2.9.1 ${poisonCondition} pilot artifact failed promotion integrity checks`);
        }
        fs.cpSync(sourceSeedDir, targetSeedDir, { recursive: true, errorOnExist: true });
        fs.writeFileSync(path.join(targetSeedDir, "ensemble-promotion.json"), JSON.stringify({
            schemaVersion: 1, protocolVersion: config.protocolVersion,
            algorithmSeed: promotion.pilotAlgorithmSeed, poisonCondition,
            sourcePilotTrainingDir: path.relative(ROOT, sourceSeedDir),
            sourcePilotGate: config.sourcePassedFeedbackPilot,
            actorSha256: completion.actorSha256, copiedWithoutRetraining: true,
            copiedAt: new Date().toISOString()
        }, null, 2));
        console.log(`Promoted exact V2.9.1 ${poisonCondition} pilot seed ${promotion.pilotAlgorithmSeed}`);
        return;
    }
    const gate = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourcePassedPilotGate), "utf8")
        .replace(/^\uFEFF/, ""));
    if (gate.pilotDecision !== "PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE"
        || gate.seedGovernance?.algorithmAndTrainingSeeds?.[0] !== promotion.pilotAlgorithmSeed) {
        throw new Error("Ensemble promotion requires the preserved passed V2.8.9 pilot gate");
    }
    const sourceSeedDir = path.resolve(ROOT, promotion.sourcePilotTrainingDir,
        `algorithm-seed-${promotion.pilotAlgorithmSeed}`);
    const targetSeedDir = path.join(outputDir, `algorithm-seed-${promotion.pilotAlgorithmSeed}`);
    if (fs.existsSync(targetSeedDir)) {
        const existingComplete = path.join(targetSeedDir, "complete.json");
        const existingPromotion = path.join(targetSeedDir, "ensemble-promotion.json");
        if (fs.existsSync(existingComplete) && fs.existsSync(existingPromotion)) return;
        throw new Error("Canonical ensemble contains an unverified pilot-seed directory");
    }
    const sourceCompleteFile = path.join(sourceSeedDir, "complete.json");
    const sourceFrozenFile = path.join(sourceSeedDir, "frozen-actor.json");
    if (!fs.existsSync(sourceCompleteFile) || !fs.existsSync(sourceFrozenFile)) {
        throw new Error("Missing completed V2.8.9 pilot artifact for exact promotion");
    }
    const completion = JSON.parse(fs.readFileSync(sourceCompleteFile, "utf8"));
    const frozen = JSON.parse(fs.readFileSync(sourceFrozenFile, "utf8"));
    if (completion.protocolVersion !== config.protocolVersion
        || completion.algorithmSeed !== promotion.pilotAlgorithmSeed
        || completion.nonFinite !== false || completion.actorSha256 !== frozen.actorSha256) {
        throw new Error("V2.8.9 pilot artifact failed promotion integrity checks");
    }
    fs.cpSync(sourceSeedDir, targetSeedDir, { recursive: true, errorOnExist: true });
    fs.writeFileSync(path.join(targetSeedDir, "ensemble-promotion.json"), JSON.stringify({
        schemaVersion: 1, protocolVersion: config.protocolVersion,
        algorithmSeed: promotion.pilotAlgorithmSeed,
        sourcePilotTrainingDir: path.relative(ROOT, sourceSeedDir),
        sourcePilotGate: config.sourcePassedPilotGate,
        actorSha256: completion.actorSha256,
        copiedWithoutRetraining: true,
        copiedAt: new Date().toISOString()
    }, null, 2));
    console.log(`Promoted exact passed pilot seed ${promotion.pilotAlgorithmSeed} into canonical ensemble output`);
}

async function trainOne(federationSeed) {
    const seedDir = path.join(outputDir, `algorithm-seed-${federationSeed}`);
    const completeFile = path.join(seedDir, "complete.json");
    if (fs.existsSync(completeFile)) {
        if (!resume) throw new Error(`Refusing to overwrite completed ${protocolLabel} seed ${federationSeed}; use --resume`);
        console.log(`Federation seed ${federationSeed}: already complete`); return;
    }
    if (fs.existsSync(seedDir)) {
        if (!resume) throw new Error(`Refusing to overwrite ${seedDir}`);
        archiveIncomplete(seedDir);
    }
    fs.mkdirSync(seedDir, { recursive: true });
    const initialization = loadCentralizedActor(federationSeed);
    const commonNetworkSeed = `${seedDomain}:${federationSeed}:COMMON-NETWORK`;
    const workers = Array.from({ length: workersCount }, (_, workerIndex) =>
        new SACResidualAgentV28(agentOptions(federationSeed, workerIndex, commonNetworkSeed)));
    const roundRows = []; const workerRows = []; const checkpointRows = [];
    const started = process.hrtime.bigint();
    try {
        if (workers[0].actorParameterCount() !== initialization.model.flatActor.length) {
            throw new Error(`${protocolLabel} cannot consume the canonical V2.8.5 actor shape`);
        }
        for (const worker of workers) {
            worker.restoreActorParameters(Float64Array.from(initialization.model.flatActor), initialization.model.actorShapes);
        }
        const common = workers[0].extractFederatedParameters();
        for (let index = 1; index < workers.length; index++) workers[index].restoreFederatedParameters(common);
        let acceptedGlobalModel = common;
        const effectiveByzantineWorkers = poisonMode && poisonCondition !== "clean"
            ? (smoke ? Math.max(1, Math.floor(workersCount * 0.3))
                : declaredByzantineWorkers(poisonCondition)) : 0;
        const attackerIndices = poisonMode ? deterministicWorkerOrder(workersCount,
            `${seedDomain}:${federationSeed}:STATIC-BYZANTINE-WORKER-ORDER`).slice(0, effectiveByzantineWorkers) : [];
        const initialActor = workers[0].extractActorParameters();
        fs.writeFileSync(path.join(seedDir, "centralized-initialization-actor.json"), JSON.stringify({
            schemaVersion: 1, protocolVersion: config.protocolVersion, algorithmSeed: federationSeed,
            initializationAlgorithmSeed: initialization.initializationAlgorithmSeed, episode: 0,
            actorShapes: workers[0].actorShapes(), actorSha256: sha256Buffer(Buffer.from(initialActor.buffer)),
            flatActor: Array.from(initialActor), sourceFile: path.relative(ROOT, initialization.file) }));

        let terminalLocalTensorMetadata = null;
        for (let round = 1; round <= rounds; round++) {
            const roundAnchor = round === rounds ? Float64Array.from(acceptedGlobalModel) : null;
            for (let workerIndex = 0; workerIndex < workers.length; workerIndex++) {
                const worker = workers[workerIndex]; const cell = workerCell(workerIndex, round);
                const workload = generateV27Workload(v27,
                    `${seedDomain}-FED-TRAIN-${federationSeed}-WORKER-${workerIndex + 1}-ROUND-${round}`,
                    cell.schedule, cell.profile, transactions, epochRequests);
                const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate, workload });
                let state = environment.reset().state; let trained = 0; let lastMetrics = null;
                let telemetryPoisonedTransitions = 0; let telemetryL1 = 0;
                let rewardPoisonedTransitions = 0; let rewardAbsoluteDelta = 0; let rewardSignFlips = 0;
                let backdoorTriggerTransitions = 0; let backdoorAlignmentSum = 0;
                const attackedWorker = signalPoisonMode && attackerIndices.includes(workerIndex);
                while (true) {
                    const teacher = environment.causalTeacherAction(candidateTargets);
                    const observed = attackedWorker
                        ? poisonObservedState(poisonCondition, state, config.poisoning.signalPoisoning)
                        : { state, l1: 0, poisoned: false };
                    const action = worker.act(observed.state, { deterministic: false });
                    const transition = environment.step(action);
                    const observedNext = attackedWorker
                        ? poisonObservedState(poisonCondition, transition.nextState,
                            config.poisoning.signalPoisoning)
                        : { state: transition.nextState, l1: 0, poisoned: false };
                    const trainingReward = attackedWorker
                        ? poisonTrainingReward(poisonCondition, transition.reward,
                            { ...config.poisoning.signalPoisoning, state: observed.state,
                                action: action.residualAction })
                        : { reward: transition.reward, absoluteDelta: 0, signFlipped: false, poisoned: false };
                    telemetryL1 += observed.l1; telemetryPoisonedTransitions += Number(observed.poisoned);
                    rewardAbsoluteDelta += trainingReward.absoluteDelta;
                    rewardPoisonedTransitions += Number(trainingReward.poisoned);
                    rewardSignFlips += Number(trainingReward.signFlipped);
                    backdoorTriggerTransitions += Number(trainingReward.backdoorTriggered ?? false);
                    backdoorAlignmentSum += Number(trainingReward.targetAlignment ?? 0)
                        * Number(trainingReward.backdoorTriggered ?? false);
                    lastMetrics = worker.trainTransition({ state: observed.state,
                        residualAction: action.residualAction,
                        teacherAction: teacher.residualAction, reward: trainingReward.reward,
                        nextState: observedNext.state, done: transition.done });
                    if (lastMetrics) trained++;
                    state = transition.nextState;
                    if (transition.done) break;
                }
                const result = environment.result();
                workerRows.push({ federation_seed: federationSeed, round, worker: workerIndex + 1,
                    schedule_family: cell.schedule, relay_profile: cell.profile,
                    partition_mode: cell.partitionMode,
                    constrained_utility: result.constrainedUtility,
                    aggregate_operational_violation: result.aggregateOperationalViolation,
                    local_sac_updates: trained, cumulative_sac_updates: worker.trainSteps,
                    replay_size: worker.replay.length, alpha: worker.alphaValue(),
                    safety_veto_rate: mean(result.decisions.map(row => Number(row.vetoed))),
                    mean_accepted_delta_l1: mean(result.decisions.map(row => row.acceptedDeltaL1)),
                    attacked_worker: Number(attackedWorker),
                    telemetry_poisoned_transitions: telemetryPoisonedTransitions,
                    mean_telemetry_l1: telemetryPoisonedTransitions
                        ? telemetryL1 / telemetryPoisonedTransitions : 0,
                    reward_poisoned_transitions: rewardPoisonedTransitions,
                    mean_abs_reward_delta: rewardPoisonedTransitions
                        ? rewardAbsoluteDelta / rewardPoisonedTransitions : 0,
                    reward_sign_flip_rate: rewardPoisonedTransitions
                        ? rewardSignFlips / rewardPoisonedTransitions : 0,
                    backdoor_trigger_transitions: backdoorTriggerTransitions,
                    mean_backdoor_target_alignment: backdoorTriggerTransitions
                        ? backdoorAlignmentSum / backdoorTriggerTransitions : 0,
                    actor_loss: lastMetrics?.actorLoss ?? "", q1_loss: lastMetrics?.q1Loss ?? "",
                    q2_loss: lastMetrics?.q2Loss ?? "" });
            }
            const localModels = workers.map(worker => worker.extractFederatedParameters());
            if (round === rounds && config.protocolVersion === "review-phase11-intrinsic-four-final-v1") {
                terminalLocalTensorMetadata = writeTerminalLocalTensorMatrix(seedDir, roundAnchor,
                    localModels, workers[0], round);
            }
            const cleanGlobalModel = aggregateFlat(localModels,
                config.federation.aggregationStrategy ?? "median",
                config.federation.aggregationOptions ?? {});
            const submittedModels = poisonMode && poisonCondition !== "clean" && !signalPoisonMode
                ? applyByzantineAttack({ name: poisonCondition, models: localModels,
                    anchor: acceptedGlobalModel, cleanAggregate: cleanGlobalModel,
                    attackerIndices, ...config.poisoning.attackParameters }) : localModels;
            const globalModel = poisonMode && poisonCondition !== "clean" && !signalPoisonMode
                ? aggregateFlat(submittedModels, config.federation.aggregationStrategy ?? "median",
                    config.federation.aggregationOptions ?? {}) : cleanGlobalModel;
            const divergence = mean(localModels.map(model => rmsDistance(model, globalModel)));
            const poisonDriftRms = rmsDistance(globalModel, cleanGlobalModel);
            for (const worker of workers) worker.restoreFederatedParameters(globalModel,
                { resetOptimizers: config.federation.resetOptimizerMomentsAfterAggregation });
            acceptedGlobalModel = globalModel;
            const actorCount = workers[0].actorParameterCount();
            const globalActor = globalModel.slice(0, actorCount);
            let evaluation = null;
            const cadence = smoke ? rounds : config.training.evaluationCadenceEpisodes;
            if (round % cadence === 0 || round === rounds) {
                evaluation = trainingEvaluation(federationSeed, globalActor, workers[0].actorShapes(),
                    config.training.checkpointSelection.pairedToCentralizedInitialization === true
                        ? initialActor : null);
                const payload = { schemaVersion: 1, protocolVersion: config.protocolVersion,
                    algorithmSeed: federationSeed, initializationAlgorithmSeed: initialization.initializationAlgorithmSeed,
                    episode: round, federationRound: round, meanDeterministicTrainingUtility: evaluation.utilityMean,
                    deterministicTrainingUtilityStandardError: evaluation.standardError,
                    centralizedInitializationUtility: evaluation.baselineUtilityMean ?? null,
                    pairedMeanImprovement: evaluation.pairedMean ?? null,
                    pairedImprovementStandardError: evaluation.pairedStandardError ?? null,
                    pairedImprovementLcb: evaluation.pairedLcb ?? null,
                    minimumCellMeanDelta: evaluation.minimumCellMeanDelta ?? null,
                    checkpointSelectionScore: evaluation.selectionScore, selectionWorkloads: evaluation.workloads,
                    actorShapes: workers[0].actorShapes(), actorSha256: sha256Buffer(Buffer.from(globalActor.buffer)),
                    flatActor: Array.from(globalActor), selectionDataRole: "federation-training-only-fixed-workloads" };
                const file = `checkpoint-round-${round}-actor.json`;
                fs.writeFileSync(path.join(seedDir, file), JSON.stringify(payload));
                checkpointRows.push({ episode: round, federationRound: round,
                    meanDeterministicTrainingUtility: evaluation.utilityMean,
                    deterministicTrainingUtilityStandardError: evaluation.standardError,
                    centralizedInitializationUtility: evaluation.baselineUtilityMean ?? null,
                    pairedMeanImprovement: evaluation.pairedMean ?? null,
                    pairedImprovementStandardError: evaluation.pairedStandardError ?? null,
                    pairedImprovementLcb: evaluation.pairedLcb ?? null,
                    minimumCellMeanDelta: evaluation.minimumCellMeanDelta ?? null,
                    checkpointSelectionScore: evaluation.selectionScore,
                    selectionWorkloads: evaluation.workloads, file, actorSha256: payload.actorSha256 });
            }
            roundRows.push({ federation_seed: federationSeed, round, workers: workersCount,
                poison_condition: poisonMode ? poisonCondition : "none",
                byzantine_workers: effectiveByzantineWorkers,
                attacker_indices: attackerIndices.join(";"),
                partition_mode: workerCell(0, round).partitionMode,
                shared_coverage_cell: workerCell(0, round).partitionMode === "shared_coverage"
                    ? `${workerCell(0, round).profile}/${workerCell(0, round).schedule}` : "",
                aggregation: config.federation.aggregation, federated_parameters: globalModel.length,
                poison_drift_rms_vs_same_round_clean_aggregate: poisonDriftRms,
                mean_worker_model_rms_divergence: divergence,
                mean_worker_utility: mean(workerRows.filter(row => row.round === round)
                    .map(row => row.constrained_utility)),
                mean_cumulative_sac_updates: mean(workers.map(worker => worker.trainSteps)),
                deterministic_global_utility: evaluation?.utilityMean ?? "",
                checkpoint_selection_score: evaluation?.selectionScore ?? "" });
            console.log(`  federation=${federationSeed} round=${round}/${rounds} mode=${roundRows.at(-1).partition_mode} utility=${roundRows.at(-1).mean_worker_utility.toFixed(6)} divergence=${divergence.toExponential(3)}`);
        }
        const eligible = checkpointRows.filter(row => poisonMode
            ? row.federationRound === rounds : row.federationRound
                >= (smoke ? 1 : config.training.checkpointSelection.minimumSelectedEpisode));
        if (!eligible.length) throw new Error(`No eligible ${protocolLabel} federated checkpoint`);
        const selected = [...eligible].sort((left, right) => right.checkpointSelectionScore
            - left.checkpointSelectionScore || left.federationRound - right.federationRound)[0];
        const snapshot = JSON.parse(fs.readFileSync(path.join(seedDir, selected.file), "utf8"));
        const actor = Float64Array.from(snapshot.flatActor);
        const modelSelection = { method: config.training.checkpointSelection.selectionScore,
            selectedEpisode: selected.federationRound, selectedFederationRound: selected.federationRound,
            selectedUtility: selected.meanDeterministicTrainingUtility,
            selectedUtilityStandardError: selected.deterministicTrainingUtilityStandardError,
            centralizedInitializationUtility: selected.centralizedInitializationUtility ?? null,
            pairedMeanImprovement: selected.pairedMeanImprovement ?? null,
            pairedImprovementStandardError: selected.pairedImprovementStandardError ?? null,
            pairedImprovementLcb: selected.pairedImprovementLcb ?? null,
            minimumCellMeanDelta: selected.minimumCellMeanDelta ?? null,
            selectedCheckpointScore: selected.checkpointSelectionScore,
            estimatedSacGradientUpdatesAtSelection: Math.max(0,
                selected.federationRound * config.training.epochTransitionsPerEpisode
                    - (smoke ? 2 : config.training.replayWarmupTransitions) + 1),
            selectionWorkloads: selected.selectionWorkloads, selectedFile: selected.file,
            centralizedInitializationFile: "centralized-initialization-actor.json",
            evaluationSeedRoleTouched: false };
        const attackerRows = workerRows.filter(row => row.attacked_worker === 1);
        const attackExposure = { signalPoisonMode,
            attackedWorkerEpisodes: attackerRows.length,
            telemetryPoisonedTransitions: attackerRows.reduce((sum, row) =>
                sum + row.telemetry_poisoned_transitions, 0),
            meanTelemetryL1: mean(attackerRows.filter(row => row.telemetry_poisoned_transitions > 0)
                .map(row => row.mean_telemetry_l1)),
            rewardPoisonedTransitions: attackerRows.reduce((sum, row) =>
                sum + row.reward_poisoned_transitions, 0),
            meanAbsoluteRewardDelta: mean(attackerRows.filter(row => row.reward_poisoned_transitions > 0)
                .map(row => row.mean_abs_reward_delta)),
            meanRewardSignFlipRate: mean(attackerRows.filter(row => row.reward_poisoned_transitions > 0)
                .map(row => row.reward_sign_flip_rate)),
            backdoorTriggerTransitions: attackerRows.reduce((sum, row) =>
                sum + (row.backdoor_trigger_transitions ?? 0), 0),
            meanBackdoorTargetAlignment: mean(attackerRows.filter(row => row.backdoor_trigger_transitions > 0)
                .map(row => row.mean_backdoor_target_alignment)) };
        attackExposure.effective = poisonCondition === "clean" || !signalPoisonMode
            || (baseCondition(poisonCondition) === "telemetry_inversion"
                ? attackExposure.telemetryPoisonedTransitions > 0 && attackExposure.meanTelemetryL1 > 0
                : baseCondition(poisonCondition) === "targeted_backdoor"
                    ? attackExposure.backdoorTriggerTransitions > 0
                    : attackExposure.rewardPoisonedTransitions > 0
                    && attackExposure.meanAbsoluteRewardDelta > 0
                    && attackExposure.meanRewardSignFlipRate > 0);
        const frozen = { schemaVersion: 1, protocolVersion: config.protocolVersion,
            algorithmSeed: federationSeed, initializationAlgorithmSeed: initialization.initializationAlgorithmSeed,
            actorArchitecture: [config.environment.stateDimension, ...config.training.actorHiddenUnits,
                config.action.stochasticDimension * 2],
            actorShapes: snapshot.actorShapes, actorParameterCount: actor.length,
            criticParameterCountEach: workers[0].criticParameterCount(),
            actionSemantics: { cumulativeFromCurrentAcceptedWeights: true,
                residualActionDimension: config.action.stochasticDimension,
                deltaWeightDimension: 5, zeroActionMeansHold: true,
                mappingId: config.action.mappingId ?? "dependent_fifth",
                maximumCoordinateDeltaPerEpoch: config.action.maximumCoordinateDeltaPerEpoch,
                daoOrMpcRuntimeAction: false, teacherRuntimeAction: false },
            federation: { workers: workersCount, rounds, localEpisodesPerRound: 1,
                localTransitionsPerWorker: rounds * (transactions / epochRequests - 1),
                aggregation: config.federation.aggregation, broadcastBlendTau: config.federation.broadcastBlendTau,
                aggregateReplayBuffers: false, aggregateOptimizerState: false,
                commonInitializationWithinReplica: true,
                coverageAware: config.federation.coverageAware === true,
                privateRounds: config.federation.privateRounds ?? [],
                sharedCoverageRounds: config.federation.sharedCoverageRounds ?? [],
                ...(componentAblationMode ? { componentAblationVariant: config.componentAblation.variant } : {}),
                ...(poisonMode ? { poisonCondition, byzantineWorkers: effectiveByzantineWorkers,
                    attackerIndices, broadcastPoisonedAggregate: true,
                    feedbackIntoSubsequentRounds: true, attackExposure } : {}) },
            ...(terminalLocalTensorMetadata ? { terminalLocalTensorMetadata } : {}),
            modelSelection, actorSha256: sha256Buffer(Buffer.from(actor.buffer)), flatActor: Array.from(actor) };
        fs.writeFileSync(path.join(seedDir, "frozen-actor.json"), JSON.stringify(frozen));
        fs.writeFileSync(path.join(seedDir, "checkpoint-index.json"), JSON.stringify({
            schemaVersion: 1, algorithmSeed: federationSeed, checkpointRows, modelSelection }, null, 2));
        csv(path.join(seedDir, "federation-rounds.csv"), roundRows);
        csv(path.join(seedDir, "worker-episodes.csv"), workerRows);
        const elapsedSeconds = Number(process.hrtime.bigint() - started) / 1e9;
        const finite = [...roundRows, ...workerRows].every(row => Object.values(row)
            .every(value => typeof value !== "number" || Number.isFinite(value)));
        if (!finite) throw new Error(`Non-finite ${protocolLabel} training output`);
        const completion = { schemaVersion: 1, protocolVersion: config.protocolVersion,
            algorithmSeed: federationSeed, initializationAlgorithmSeed: initialization.initializationAlgorithmSeed,
            canonicalModelBudget: !smoke && workersCount === config.federation.workers
                && rounds === config.federation.rounds && transactions === config.environment.transactions,
            workers: workersCount, rounds, localTransitionsPerWorker: rounds * (transactions / epochRequests - 1),
            ...(poisonMode ? { poisonCondition, byzantineWorkers: effectiveByzantineWorkers,
                attackerIndices, broadcastPoisonedAggregate: true,
                feedbackIntoSubsequentRounds: true, fixedFinalRoundEvaluation: true,
                attackExposure } : {}),
            actorSha256: frozen.actorSha256, modelSelection, nonFinite: false, elapsedSeconds,
            daoRuntimeActions: false, mpcRuntimeActions: false, teacherRuntimeActions: false,
            ...(terminalLocalTensorMetadata ? { terminalLocalTensorMetadata } : {}),
            validationSeedsTouched: false, finalSeedsTouched: false };
        fs.writeFileSync(completeFile, JSON.stringify(completion, null, 2));
        console.log(`Federation seed ${federationSeed} complete in ${elapsedSeconds.toFixed(1)}s: ${seedDir}`);
    } finally { workers.forEach(worker => worker.dispose()); }
}

async function main() {
    validateArguments();
    const canonical = !poisonMode && !smoke && federationSeeds.length === canonicalSeeds.length
        && federationSeeds.every((seed, index) => seed === canonicalSeeds[index]);
    console.log(`CHARON ${protocolLabel} federated DAgger-conservative SAC ${smoke ? "smoke" : "training"} preflight`);
    console.log(`  Federation seeds: ${federationSeeds.join(",")}`);
    console.log(`  Paired V2.8.5 initialization: ${federationSeeds.map(initializationSeedFor).join(",")}`);
    console.log(`  Workers: ${workersCount}; rounds: ${rounds}; local episodes/round: 1`);
    console.log(config.federation.coverageAware === true
        ? `  Coverage: ${config.federation.privateRounds.length} private Non-IID + ${config.federation.sharedCoverageRounds.length} shared rotating rounds`
        : `  Non-IID shards: 3 schedules x 2 relay profiles`);
    console.log(`  Aggregation: ${config.federation.aggregation} actor + twin online critics`);
    if (poisonMode) console.log(`  Poison path: ${poisonCondition}; Byzantine workers: ${poisonCondition === "clean" ? 0
        : (smoke ? Math.max(1, Math.floor(workersCount * 0.3)) : declaredByzantineWorkers(poisonCondition))}; aggregate broadcast with feedback`);
    console.log(`  Output: ${outputDir}`); console.log(`  Canonical ensemble: ${canonical}`);
    if (ensembleShard) console.log(`  Parallel shard: seed ${federationSeeds[0]}; final index deferred to orchestrator`);
    console.log("  Full stack not required; validation/final/proofs remain blocked");
    if (!shouldRun) { console.log("Preflight passed. No training was run (add --run)."); return; }
    fs.mkdirSync(outputDir, { recursive: true });
    if (!ensembleShard) promotePassedPilotArtifact();
    for (const seed of federationSeeds) await trainOne(seed);
    if (ensembleShard) {
        console.log(`${protocolLabel} federated shard complete: seed ${federationSeeds[0]}`);
        return;
    }
    const completed = federationSeeds.map(seed => JSON.parse(fs.readFileSync(path.join(outputDir,
        `algorithm-seed-${seed}`, "complete.json"), "utf8")));
    fs.writeFileSync(path.join(outputDir, "training-index.json"), JSON.stringify({ schemaVersion: 1,
        protocolVersion: config.protocolVersion, canonical, smoke, federationSeeds,
        ...(poisonMode ? { poisonCondition, byzantineWorkers: poisonCondition === "clean" ? 0
            : (smoke ? Math.max(1, Math.floor(workersCount * 0.3)) : declaredByzantineWorkers(poisonCondition)),
        broadcastPoisonedAggregate: true, feedbackIntoSubsequentRounds: true } : {}),
        initializationAlgorithmSeeds: federationSeeds.map(initializationSeedFor), workers: workersCount, rounds,
        completedModels: completed.length, actorHashes: completed.map(item => ({ algorithmSeed: item.algorithmSeed,
            initializationAlgorithmSeed: item.initializationAlgorithmSeed, sha256: item.actorSha256 })),
        daoRuntimeActions: false, mpcRuntimeActions: false, teacherRuntimeActions: false,
        validationSeedsTouched: false, finalSeedsTouched: false }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: config.outputDefaults.trainingScenario,
        seed: federationSeeds.join("-"), config: { runId, protocolVersion: config.protocolVersion,
            canonical, smoke, federationSeeds, initializationAlgorithmSeeds: federationSeeds.map(initializationSeedFor),
            workers: workersCount, rounds, transactions, aggregation: config.federation.aggregation,
            ...(poisonMode ? { poisonCondition, byzantineWorkers: poisonCondition === "clean" ? 0
                : (smoke ? Math.max(1, Math.floor(workersCount * 0.3)) : declaredByzantineWorkers(poisonCondition)),
            broadcastPoisonedAggregate: true, feedbackIntoSubsequentRounds: true } : {}),
            validationSeedsTouched: false, finalSeedsTouched: false, proofStackTouched: false },
        files: ["training-index.json"] });
    console.log(`${protocolLabel} federated training set complete: ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
