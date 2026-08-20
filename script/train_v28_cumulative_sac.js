"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { SACLagrangianAgent } = require("./SACLagrangianAgent");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { parseSeedList } = require("./lib/scenario1-frozen");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { validateV28Config, V28CumulativeSacEnvironment, runFrozenV28ActorEpisode }
    = require("./lib/v28-cumulative-sac-environment");
const { BASIS_ID, basisDiagnostics, covarianceAndEigenvalues }
    = require("./lib/intrinsic-four-action");

const ROOT = path.join(__dirname, "..");
const configPath = path.resolve(argValue("config", path.join(ROOT, "configs", "protocol-v2.8-cumulative-sac-development.json")));
const config = loadProtocolConfig(configPath, ROOT);
const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
const sourceGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourcePassedGate), "utf8").replace(/^\uFEFF/, ""));
validateV28Config(config, v27, sourceGate);
if (config.sourcePassedCenteredFivePilot) {
    const centeredFivePilot = JSON.parse(fs.readFileSync(path.resolve(ROOT,
        config.sourcePassedCenteredFivePilot), "utf8").replace(/^\uFEFF/, ""));
    if (centeredFivePilot.protocolVersion !== config.protocolVersion
        || centeredFivePilot.pilot !== true || centeredFivePilot.canonical !== false
        || centeredFivePilot.decision !== "PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE") {
        throw new Error("Centered-five ensemble training requires the preserved passed pilot gate");
    }
}
const usesTrainingTeacher = config.trainingAssistance?.causalOptimizerDemonstrations === true;
const isEmpiricalSafeRlComparator = config.empiricalSafeRlComparator?.enabled === true;
const AgentClass = isEmpiricalSafeRlComparator ? SACLagrangianAgent : SACResidualAgentV28;
const protocolLabel = config.protocolVersion.startsWith("2.8.5") ? "V2.8.5"
    : config.protocolVersion.startsWith("2.8.4") ? "V2.8.4"
    : config.protocolVersion.startsWith("2.8.3") ? "V2.8.3"
    : config.protocolVersion.startsWith("2.8.1") ? "V2.8.1" : "V2.8";

const smoke = process.argv.includes("--smoke"); const shouldRun = process.argv.includes("--run");
const bcOnly = process.argv.includes("--bc-only");
const resume = process.argv.includes("--resume");
const ensembleShard = process.argv.includes("--ensemble-shard");
const keepCanonicalNetworkShapeInSmoke
    = config.componentAblation?.keepCanonicalNetworkShapeInSmoke === true
        || config.reviewPilot?.keepCanonicalNetworkShapeInSmoke === true;
const algorithmSeeds = parseSeedList(argValue("algorithm-seeds",
    (smoke && Number.isInteger(config.seedGovernance.smokeOnlyAlgorithmSeed)
        ? [config.seedGovernance.smokeOnlyAlgorithmSeed]
        : smoke ? config.seedGovernance.canonicalAlgorithmAndTrainingSeeds.slice(0, 1)
        : config.seedGovernance.canonicalAlgorithmAndTrainingSeeds).join(","))).map(Number);
const canonicalEpisodes = config.training.episodesPerAlgorithmSeed;
const episodes = numericArg("episodes", smoke ? 6 : canonicalEpisodes);
const transactions = numericArg("transactions", smoke ? 400 : config.environment.transactions);
const epochRequests = numericArg("epoch-requests", config.environment.epochRequests);
const defaultRunId = (smoke ? config.outputDefaults?.smokeTrainingRunId : config.outputDefaults?.trainingRunId)
    ?? (usesTrainingTeacher
        ? (smoke ? "v281-demonstration-sac-training-smoke-01" : "v281-demonstration-sac-training-canonical-01")
        : (smoke ? "v28-cumulative-sac-training-smoke-01" : "v28-cumulative-sac-training-canonical-01"));
const runId = String(argValue("run-id", defaultRunId));
const evidenceFolder = config.outputDefaults?.trainingFolder
    ?? (usesTrainingTeacher ? "scenario5-v281" : "scenario5-v28");
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", evidenceFolder, runId)));

function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function csv(file, rows) {
    if (!rows.length) return; const columns = Object.keys(rows[0]);
    const escape = value => { const text = Array.isArray(value) || (value && typeof value === "object")
        ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => escape(row[column])).join(","))]
        .join("\n") + "\n");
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
const candidateTargets = usesTrainingTeacher ? loadCandidateTargets() : [];
function agentConfig(algorithmSeed) {
    const t = config.training;
    const assistance = config.trainingAssistance ?? {};
    return { seed: `CHARON_V28_ALGORITHM_SEED:${algorithmSeed}`, stateSize: config.environment.stateDimension,
        actionDimension: config.action.stochasticDimension,
        actorHiddenUnits: smoke && !keepCanonicalNetworkShapeInSmoke ? [32,32] : t.actorHiddenUnits,
        criticHiddenUnits: smoke && !keepCanonicalNetworkShapeInSmoke ? [32,32] : t.criticHiddenUnits,
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: smoke ? 8 : t.batchSize,
        replayCapacity: smoke ? 512 : t.replayCapacity, warmupTransitions: smoke ? 8 : t.replayWarmupTransitions,
        gradientStepsPerTransition: t.updateToDataRatio, targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning, initialAlpha: t.initialTemperatureAlpha,
        targetEntropy: t.targetEntropy, alphaLearningRate: t.alphaLearningRate,
        logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1],
        behaviorCloningCoefficientStart: assistance.behaviorCloningCoefficientAtSacStart ?? 0,
        behaviorCloningCoefficientEnd: assistance.behaviorCloningCoefficientAtSacEnd ?? 0,
        behaviorCloningDecaySteps: episodes * (transactions / epochRequests - 1),
        costCriticLearningRate: t.costCriticLearningRate,
        lambdaLearningRate: t.lambdaLearningRate,
        initialLambda: t.initialLambda,
        maximumLambda: t.maximumLambda,
        constraintCostLimit: t.constraintCostLimitPerTransition };
}

function empiricalConstraintCost(transition) {
    if (!isEmpiricalSafeRlComparator || !transition.done) return 0;
    const field = config.empiricalSafeRlComparator.terminalConstraintCostField
        ?? "aggregateOperationalViolation";
    const raw = Number(transition.finalMetrics?.[field]);
    if (!Number.isFinite(raw)) throw new Error(`Missing empirical safe-RL terminal constraint field ${field}`);
    return Math.max(0, raw) * (config.empiricalSafeRlComparator.constraintCostScale ?? 1);
}
function empiricalTrainingReward(transition) {
    if (!isEmpiricalSafeRlComparator) return transition.reward;
    // SAC-Lagrangian separates the primal utility reward from constraint cost.
    // The environment's terminalPenalty is retained for endpoint reporting but
    // removed from the reward critic to avoid penalizing the same violation both
    // in Q_r and lambda * Q_c.
    return (transition.unscaledReward - transition.diagnostics.terminalPenalty)
        * config.training.rewardScale;
}
function cellForEpisode(episodeIndex) {
    const schedules = config.environment.scheduleFamilies; const profiles = config.environment.relayProfiles;
    const cycle = episodeIndex % (schedules.length * profiles.length);
    return { schedule: schedules[cycle % schedules.length], profile: profiles[Math.floor(cycle / schedules.length)] };
}
function deterministicTrainingEvaluation(algorithmSeed, agent) {
    const scores = [];
    const count = config.environment.scheduleFamilies.length * config.environment.relayProfiles.length;
    const configuredReplicates = config.training.checkpointSelection?.replicatesPerProfileScheduleCell ?? 1;
    const replicates = smoke ? 1 : configuredReplicates;
    for (let replicate = 0; replicate < replicates; replicate++) {
        for (let index = 0; index < count; index++) {
            const evalCell = cellForEpisode(index);
            const domain = config.outputDefaults?.seedDomain ?? "V28";
            const seed = replicates === 1 ? `${domain}-TRAIN-EVAL-${algorithmSeed}-${index}`
                : `${domain}-TRAIN-SELECTION-${algorithmSeed}-REPLICATE-${replicate + 1}-CELL-${index + 1}`;
            const evalWorkload = generateV27Workload(v27, seed,
                evalCell.schedule, evalCell.profile, transactions, epochRequests);
            scores.push(runFrozenV28ActorEpisode({ config, v27Protocol: v27, sourceGate,
                workload: evalWorkload, agent }).constrainedUtility);
        }
    }
    const utilityMean = mean(scores);
    const variance = scores.length > 1 ? scores.reduce((sum, value) =>
        sum + (value - utilityMean) ** 2, 0) / (scores.length - 1) : 0;
    const standardError = Math.sqrt(variance / Math.max(1, scores.length));
    const z = config.training.checkpointSelection?.lowerConfidenceZ ?? 0;
    return { utilityMean, standardError, selectionScore: utilityMean - z * standardError,
        workloads: scores.length, replicatesPerProfileScheduleCell: replicates };
}
function writeActorCheckpoint(seedDir, algorithmSeed, episode, evaluation, agent, label) {
    const flat = agent.extractActorParameters();
    const file = `${label}.json`;
    const payload = { schemaVersion: 1, protocolVersion: config.protocolVersion,
        algorithmSeed, episode, meanDeterministicTrainingUtility: evaluation.utilityMean,
        deterministicTrainingUtilityStandardError: evaluation.standardError,
        checkpointSelectionScore: evaluation.selectionScore,
        selectionWorkloads: evaluation.workloads,
        selectionReplicatesPerProfileScheduleCell: evaluation.replicatesPerProfileScheduleCell,
        actorShapes: agent.actorShapes(), actorSha256: sha256(Buffer.from(flat.buffer)),
        flatActor: Array.from(flat), selectionDataRole: "training-only-fixed-workloads" };
    fs.writeFileSync(path.join(seedDir, file), JSON.stringify(payload));
    return { episode, meanDeterministicTrainingUtility: evaluation.utilityMean,
        deterministicTrainingUtilityStandardError: evaluation.standardError,
        checkpointSelectionScore: evaluation.selectionScore,
        selectionWorkloads: evaluation.workloads,
        selectionReplicatesPerProfileScheduleCell: evaluation.replicatesPerProfileScheduleCell,
        file, actorSha256: payload.actorSha256 };
}
function workloadFor(algorithmSeed, episodeIndex, cell, measuredTransactions = transactions) {
    const derivedSeed = `${config.outputDefaults?.seedDomain ?? (usesTrainingTeacher ? "V281" : "V28")}-TRAIN-${algorithmSeed}-EPISODE-${episodeIndex + 1}`;
    return generateV27Workload(v27, derivedSeed, cell.schedule, cell.profile, measuredTransactions, epochRequests);
}
function demonstrationWorkloadFor(algorithmSeed, episodeIndex, cell) {
    return generateV27Workload(v27, `${config.outputDefaults?.seedDomain ?? "V281"}-DEMONSTRATION-${algorithmSeed}-EPISODE-${episodeIndex + 1}`,
        cell.schedule, cell.profile, transactions, epochRequests);
}
function validateArguments() {
    if (!Number.isInteger(episodes) || episodes <= 0 || !Number.isInteger(transactions)
        || transactions < epochRequests * 2 || transactions % epochRequests !== 0) {
        throw new RangeError("V2.8 episodes/transactions must be positive and epoch aligned");
    }
    const allowedSeeds = smoke && Number.isInteger(config.seedGovernance.smokeOnlyAlgorithmSeed)
        ? [config.seedGovernance.smokeOnlyAlgorithmSeed]
        : config.seedGovernance.canonicalAlgorithmAndTrainingSeeds;
    if (!algorithmSeeds.length || algorithmSeeds.some(seed => !allowedSeeds.includes(seed))) {
        throw new Error(`${protocolLabel} algorithm seeds must come from the locked training role`);
    }
    if (bcOnly && !usesTrainingTeacher) {
        throw new Error("BC-only diagnostics require a declared training-only causal teacher");
    }
    if (!smoke && (episodes !== canonicalEpisodes || transactions !== config.environment.transactions
        || epochRequests !== config.environment.epochRequests)) {
        throw new Error(`Canonical ${protocolLabel} training requires the exact predeclared budget`);
    }
}

function collectAndPretrainDemonstrations(algorithmSeed, agent) {
    if (!usesTrainingTeacher) return { rows: [], summary: null, trainingExamples: [] };
    const configuredEpisodes = config.trainingAssistance.demonstrationEpisodesPerAlgorithmSeed;
    const demonstrationEpisodes = smoke ? 2 : configuredEpisodes;
    const gradientSteps = smoke ? 5 : config.trainingAssistance.behaviorCloningPretrainGradientSteps;
    const batchSize = smoke ? 8 : config.trainingAssistance.behaviorCloningBatchSize;
    const demonstrations = []; const rows = [];
    for (let episode = 0; episode < demonstrationEpisodes; episode++) {
        const cell = cellForEpisode(episode);
        const workload = demonstrationWorkloadFor(algorithmSeed, episode, cell);
        const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate, workload });
        let state = environment.reset().state;
        while (true) {
            const teacher = environment.causalTeacherAction(candidateTargets);
            demonstrations.push({ state: [...state], teacherAction: [...teacher.residualAction] });
            const transition = environment.step(teacher);
            rows.push({ algorithm_seed: algorithmSeed, demonstration_episode: episode + 1,
                derived_environment_seed: workload.seed, schedule_family: cell.schedule,
                relay_profile: cell.profile, epoch: transition.diagnostics.epoch,
                state, teacher_target_weights: teacher.targetWeights, teacher_next_weights: teacher.nextWeights,
                teacher_residual_action: teacher.residualAction,
                accepted_weights: transition.diagnostics.acceptedWeights,
                accepted: transition.diagnostics.accepted,
                teacher_uses_future_telemetry: false, teacher_uses_future_outcomes: false });
            state = transition.nextState;
            if (transition.done) break;
        }
    }
    const cloning = agent.behaviorClone(demonstrations, gradientSteps, batchSize);
    return { rows, trainingExamples: demonstrations, summary: { demonstrationEpisodes, demonstrationTransitions: demonstrations.length,
        gradientSteps, batchSize, ...cloning, teacherAvailableAtRuntime: false,
        teacherUsesFutureTelemetry: false, teacherUsesFutureOutcomes: false } };
}

function collectDaggerActorVisitedStates(algorithmSeed, round, agent) {
    const dagger = config.trainingAssistance?.dagger;
    const configuredEpisodes = dagger?.actorRolloutEpisodesPerRound ?? 0;
    const rolloutEpisodes = smoke ? 6 : configuredEpisodes;
    const demonstrations = []; const rows = [];
    for (let episode = 0; episode < rolloutEpisodes; episode++) {
        const cell = cellForEpisode(episode);
        const domain = config.outputDefaults?.seedDomain ?? "V285";
        const workload = generateV27Workload(v27,
            `${domain}-DAGGER-${algorithmSeed}-ROUND-${round}-EPISODE-${episode + 1}`,
            cell.schedule, cell.profile, transactions, epochRequests);
        const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate, workload });
        let state = environment.reset().state;
        while (true) {
            const teacher = environment.causalTeacherAction(candidateTargets);
            const actor = agent.act(state, { deterministic: true });
            demonstrations.push({ state: [...state], teacherAction: [...teacher.residualAction] });
            const transition = environment.step(actor);
            rows.push({ algorithm_seed: algorithmSeed, dagger_round: round,
                dagger_episode: episode + 1, derived_environment_seed: workload.seed,
                schedule_family: cell.schedule, relay_profile: cell.profile,
                epoch: transition.diagnostics.epoch, state,
                actor_action: actor.residualAction, teacher_action: teacher.residualAction,
                actor_teacher_squared_error: mean(actor.residualAction.map((value, index) =>
                    (value - teacher.residualAction[index]) ** 2)),
                accepted_weights: transition.diagnostics.acceptedWeights,
                vetoed: transition.diagnostics.vetoed });
            state = transition.nextState;
            if (transition.done) break;
        }
    }
    return { demonstrations, rows, rolloutEpisodes };
}

function runDaggerAssistance(algorithmSeed, agent, initialExamples) {
    const dagger = config.trainingAssistance?.dagger;
    if (dagger?.enabled !== true) return { rows: [], summaries: [], trainingExamples: initialExamples };
    const rounds = smoke ? 1 : dagger.rounds;
    const cloningSteps = smoke ? 5 : dagger.behaviorCloningStepsPerRound;
    const accumulated = [...initialExamples]; const rows = []; const summaries = [];
    for (let round = 1; round <= rounds; round++) {
        const collected = collectDaggerActorVisitedStates(algorithmSeed, round, agent);
        accumulated.push(...collected.demonstrations); rows.push(...collected.rows);
        const cloning = agent.behaviorClone(accumulated, cloningSteps,
            smoke ? 8 : config.trainingAssistance.behaviorCloningBatchSize);
        summaries.push({ round, rolloutEpisodes: collected.rolloutEpisodes,
            actorVisitedTransitions: collected.demonstrations.length,
            accumulatedDemonstrations: accumulated.length,
            precloneActorTeacherMse: mean(collected.rows.map(row => row.actor_teacher_squared_error)),
            cloningSteps, ...cloning });
        console.log(`  algorithm=${algorithmSeed} DAgger round ${round}/${rounds}: ${collected.demonstrations.length} actor-visited states, loss ${cloning.firstLoss.toFixed(6)} -> ${cloning.finalLoss.toFixed(6)}`);
    }
    return { rows, summaries, trainingExamples: accumulated };
}

function archiveIncompleteSeed(seedDir, algorithmSeed) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    let archivedDir = `${seedDir}-incomplete-${stamp}`;
    let suffix = 1;
    while (fs.existsSync(archivedDir)) {
        archivedDir = `${seedDir}-incomplete-${stamp}-${suffix++}`;
    }
    fs.renameSync(seedDir, archivedDir);
    console.log(`Algorithm seed ${algorithmSeed}: archived incomplete checkpoint at ${archivedDir}`);
}

async function trainOne(algorithmSeed) {
    const seedDir = path.join(outputDir, `algorithm-seed-${algorithmSeed}`);
    const completeFile = path.join(seedDir, "complete.json");
    if (fs.existsSync(completeFile)) {
        if (!resume) throw new Error(`Refusing to overwrite completed V2.8 seed ${algorithmSeed}; use --resume`);
        console.log(`Algorithm seed ${algorithmSeed}: already complete`); return;
    }
    if (fs.existsSync(seedDir)) {
        if (!resume) throw new Error(`Refusing to overwrite ${seedDir}`);
        archiveIncompleteSeed(seedDir, algorithmSeed);
    }
    fs.mkdirSync(seedDir, { recursive: true }); const agent = new AgentClass(agentConfig(algorithmSeed));
    const episodeRows = []; const decisionRows = []; const learningRows = []; const evaluationRows = [];
    const checkpointRows = [];
    const start = process.hrtime.bigint(); let nonFinite = false;
    try {
        const demonstrations = collectAndPretrainDemonstrations(algorithmSeed, agent);
        if (demonstrations.rows.length) {
            csv(path.join(seedDir, "teacher-demonstrations.csv"), demonstrations.rows);
            fs.writeFileSync(path.join(seedDir, "behavior-cloning-summary.json"),
                JSON.stringify(demonstrations.summary, null, 2));
            console.log(`  algorithm=${algorithmSeed} behavior cloning: ${demonstrations.summary.demonstrationTransitions} transitions, loss ${demonstrations.summary.firstLoss.toFixed(6)} -> ${demonstrations.summary.finalLoss.toFixed(6)}`);
        }
        const dagger = runDaggerAssistance(algorithmSeed, agent, demonstrations.trainingExamples);
        if (dagger.rows.length) {
            csv(path.join(seedDir, "dagger-actor-visited-trace.csv"), dagger.rows);
            fs.writeFileSync(path.join(seedDir, "dagger-summary.json"), JSON.stringify({ schemaVersion: 1,
                protocolVersion: config.protocolVersion, algorithmSeed, rounds: dagger.summaries }, null, 2));
        }
        const assistanceCheckpointLabel = config.trainingAssistance?.dagger?.enabled === true
            ? "checkpoint-dagger-actor" : "checkpoint-bc-actor";
        const checkpointSelection = config.training.checkpointSelection;
        if (checkpointSelection?.enabled === true) {
            const evaluation = deterministicTrainingEvaluation(algorithmSeed, agent);
            checkpointRows.push(writeActorCheckpoint(seedDir, algorithmSeed, 0, evaluation, agent,
                assistanceCheckpointLabel));
            evaluationRows.push({ algorithm_seed: algorithmSeed, episode: 0,
                mean_deterministic_training_utility: evaluation.utilityMean,
                deterministic_training_utility_standard_error: evaluation.standardError,
                checkpoint_selection_score: evaluation.selectionScore,
                selection_workloads: evaluation.workloads, alpha: agent.alphaValue(),
                checkpoint_file: `${assistanceCheckpointLabel}.json` });
        }
        const executedEpisodes = bcOnly ? 0 : episodes;
        for (let episode = 0; episode < executedEpisodes; episode++) {
            const cell = cellForEpisode(episode); const workload = workloadFor(algorithmSeed, episode, cell);
            const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate, workload });
            let state = environment.reset().state; let lastMetrics = null;
            while (true) {
                const teacher = usesTrainingTeacher ? environment.causalTeacherAction(candidateTargets) : null;
                const action = agent.act(state, { deterministic: false }); const transition = environment.step(action);
                lastMetrics = agent.trainTransition({ state, residualAction: action.residualAction,
                    teacherAction: teacher?.residualAction,
                    reward: empiricalTrainingReward(transition),
                    constraintCost: empiricalConstraintCost(transition),
                    nextState: transition.nextState, done: transition.done });
                const d = transition.diagnostics;
                decisionRows.push({ algorithm_seed: algorithmSeed, episode: episode + 1,
                    derived_environment_seed: workload.seed, schedule_family: cell.schedule, relay_profile: cell.profile,
                    epoch: d.epoch, raw_latent: d.rawLatent, residual_action: d.residualAction,
                    intrinsic_action: d.intrinsicAction ?? "",
                    centered_residual: d.centeredResidual ?? "",
                    centered_common_mode: d.commonMode ?? "",
                    delta_weights: d.deltaWeights, proposed_weights: d.proposedWeights,
                    accepted_weights: d.acceptedWeights, accepted: d.accepted, vetoed: d.vetoed,
                    projection_activated: d.projectionActivated ?? "",
                    bound_clipping_coordinates: d.boundClippingCoordinates ?? "",
                    intrinsic_direction_saturated: d.intrinsicDirectionSaturated ?? "",
                    proposed_delta_l1: d.deltaL1, accepted_delta_l1: d.acceptedDeltaL1,
                    max_coordinate_change: d.maxCoordinateChange, hold_expected_score: d.holdExpectedScore,
                    proposed_expected_score: d.proposedExpectedScore, reward_unscaled: d.unscaledReward,
                    reward_scaled: d.scaledReward, actor_log_probability: d.actorLogProbability,
                    sampled_action_entropy_nats: -d.actorLogProbability,
                    lagrangian_primal_reward_scaled: isEmpiricalSafeRlComparator
                        ? empiricalTrainingReward(transition) : "",
                    movement_penalty: d.movementPenalty,
                    teacher_residual_action: teacher?.residualAction ?? "",
                    actor_teacher_l2: teacher ? Math.sqrt(action.residualAction.reduce((sum, value, index) =>
                        sum + (value - teacher.residualAction[index]) ** 2, 0)) : "",
                    q1_loss: lastMetrics?.q1Loss ?? "", q2_loss: lastMetrics?.q2Loss ?? "",
                    td_error_mean: lastMetrics?.tdErrorMean ?? "",
                    td_error_maximum: lastMetrics?.tdErrorMaximum ?? "",
                    cost_q1_loss: lastMetrics?.costQ1Loss ?? "", cost_q2_loss: lastMetrics?.costQ2Loss ?? "",
                    constraint_cost: empiricalConstraintCost(transition),
                    lagrangian_lambda: lastMetrics?.lambda ?? (isEmpiricalSafeRlComparator ? agent.lambdaValue() : ""),
                    actor_loss: lastMetrics?.actorLoss ?? "", alpha: lastMetrics?.alpha ?? agent.alphaValue() });
                if (lastMetrics) learningRows.push({ algorithm_seed: algorithmSeed, train_step: agent.trainSteps,
                    replay_size: agent.replay.length, ...lastMetrics });
                state = transition.nextState; if (transition.done) break;
            }
            const result = environment.result(); const vetoRate = mean(result.decisions.map(row => Number(row.vetoed)));
            episodeRows.push({ algorithm_seed: algorithmSeed, episode: episode + 1,
                derived_environment_seed: workload.seed, schedule_family: cell.schedule, relay_profile: cell.profile,
                constrained_utility: result.constrainedUtility, mean_base_utility: result.meanBaseUtility,
                aggregate_operational_violation: result.aggregateOperationalViolation,
                success_rate: result.successRate, mean_cost_gwei: result.meanCostGwei, p95_e2e_ms: result.p95E2eMs,
                safety_veto_rate: vetoRate, mean_accepted_delta_l1: mean(result.decisions.map(row => row.acceptedDeltaL1)),
                final_weights: result.finalWeights, alpha: agent.alphaValue(), replay_size: agent.replay.length,
                lagrangian_lambda: isEmpiricalSafeRlComparator ? agent.lambdaValue() : "",
                terminal_constraint_cost: isEmpiricalSafeRlComparator
                    ? Math.max(0, Number(result[config.empiricalSafeRlComparator.terminalConstraintCostField
                        ?? "aggregateOperationalViolation"]))
                        * (config.empiricalSafeRlComparator.constraintCostScale ?? 1) : "",
                train_steps: agent.trainSteps });
            const cadence = smoke ? episodes : config.training.evaluationCadenceEpisodes;
            if ((episode + 1) % cadence === 0 || episode + 1 === episodes) {
                const evaluation = deterministicTrainingEvaluation(algorithmSeed, agent);
                const checkpointFile = checkpointSelection?.enabled === true
                    ? `checkpoint-episode-${episode + 1}-actor` : null;
                if (checkpointFile) checkpointRows.push(writeActorCheckpoint(seedDir, algorithmSeed,
                    episode + 1, evaluation, agent, checkpointFile));
                evaluationRows.push({ algorithm_seed: algorithmSeed, episode: episode + 1,
                    mean_deterministic_training_utility: evaluation.utilityMean,
                    deterministic_training_utility_standard_error: evaluation.standardError,
                    checkpoint_selection_score: evaluation.selectionScore,
                    selection_workloads: evaluation.workloads, alpha: agent.alphaValue(),
                    checkpoint_file: checkpointFile ? `${checkpointFile}.json` : "" });
            }
            if (episode === 0 || (episode + 1) % Math.max(1, Math.floor(episodes / 10)) === 0) {
                console.log(`  algorithm=${algorithmSeed} episode=${episode + 1}/${episodes} utility=${result.constrainedUtility.toFixed(6)} veto=${vetoRate.toFixed(3)} alpha=${agent.alphaValue().toFixed(5)}`);
            }
        }
        nonFinite = [...episodeRows, ...learningRows].some(row => Object.values(row)
            .some(value => typeof value === "number" && !Number.isFinite(value)));
        if (nonFinite) throw new Error("Non-finite V2.8 training output");
        const finalActor = agent.extractActorParameters();
        const finalActorPayload = { schemaVersion: 1, protocolVersion: config.protocolVersion,
            algorithmSeed, episode: executedEpisodes, actorShapes: agent.actorShapes(),
            actorSha256: sha256(Buffer.from(finalActor.buffer)), flatActor: Array.from(finalActor) };
        fs.writeFileSync(path.join(seedDir, "final-sac-actor.json"), JSON.stringify(finalActorPayload));
        let actor = finalActor; let modelSelection = null;
        if (checkpointSelection?.enabled === true && !bcOnly) {
            const minimumSelectedEpisode = smoke ? 1 : checkpointSelection.minimumSelectedEpisode;
            const eligible = checkpointRows.filter(row => row.episode
                >= minimumSelectedEpisode && (smoke || Math.max(0,
                    row.episode * config.training.epochTransitionsPerEpisode
                        - config.training.replayWarmupTransitions + 1)
                    >= (checkpointSelection.minimumSacGradientUpdates ?? 0)));
            if (!eligible.length) throw new Error("No eligible conservative-SAC checkpoint was produced");
            const selected = [...eligible].sort((left, right) =>
                right.checkpointSelectionScore - left.checkpointSelectionScore
                || left.episode - right.episode)[0];
            const snapshot = JSON.parse(fs.readFileSync(path.join(seedDir, selected.file), "utf8"));
            actor = Float64Array.from(snapshot.flatActor);
            modelSelection = { method: checkpointSelection.selectionScore
                    ?? "maximum fixed training-only deterministic utility",
                minimumSelectedEpisode,
                selectedEpisode: selected.episode, selectedUtility: selected.meanDeterministicTrainingUtility,
                selectedUtilityStandardError: selected.deterministicTrainingUtilityStandardError,
                selectedCheckpointScore: selected.checkpointSelectionScore,
                estimatedSacGradientUpdatesAtSelection: Math.max(0,
                    selected.episode * config.training.epochTransitionsPerEpisode
                        - config.training.replayWarmupTransitions + 1),
                selectionWorkloads: selected.selectionWorkloads,
                selectedFile: selected.file,
                bcCheckpointFile: config.trainingAssistance?.dagger?.enabled === true
                    ? null : "checkpoint-bc-actor.json",
                assistanceCheckpointFile: `${assistanceCheckpointLabel}.json`,
                assistanceCheckpointKind: config.trainingAssistance?.dagger?.enabled === true
                    ? "dagger_only" : "bc_only",
                finalSacActorFile: "final-sac-actor.json", evaluationSeedRoleTouched: false };
        }
        const actorBuffer = Buffer.from(actor.buffer);
        const baselineMetadata = isEmpiricalSafeRlComparator ? {
            baselineId: "independent_sac_lagrangian",
            trainingSemantics: "independent_constrained_sac_no_charon_initialization",
            independentTraining: true,
            charonInitializationUsed: false,
            teacherUsedAtRuntime: false,
            runtimeActionSource: "frozen_actor_only",
            formalSafetyGuarantee: false,
        } : null;
        const model = { schemaVersion: 1, protocolVersion: config.protocolVersion, algorithmSeed,
            actorArchitecture: [config.environment.stateDimension,
                ...(smoke && !keepCanonicalNetworkShapeInSmoke
                    ? [32,32] : config.training.actorHiddenUnits), config.action.stochasticDimension * 2], actorShapes: agent.actorShapes(),
            actorParameterCount: agent.actorParameterCount(), criticParameterCountEach: agent.criticParameterCount(),
            costCriticParameterCountEach: isEmpiricalSafeRlComparator ? agent.costCriticParameterCount() : 0,
            actionSemantics: { cumulativeFromCurrentAcceptedWeights: true,
                residualActionDimension: config.action.stochasticDimension,
                deltaWeightDimension: 5, zeroActionMeansHold: true,
                mappingId: config.action.mappingId ?? "dependent_fifth",
                intrinsicBasisId: config.action.mappingId === "intrinsic_four" ? BASIS_ID : null,
                criticAndReplayAction: config.action.mappingId === "intrinsic_four"
                    ? "four_dimensional_intrinsic_squashed_action" : "residual_action",
                logProbability: "diagonal Gaussian log density minus exact elementwise tanh log-Jacobian",
                maximumCoordinateDeltaPerEpoch: config.action.maximumCoordinateDeltaPerEpoch,
                daoOrMpcRuntimeAction: false, teacherRuntimeAction: false },
            trainingBudget: { episodes: executedEpisodes,
                transitions: executedEpisodes * (transactions / epochRequests - 1),
                fixedBudgetNoEarlyStopping: true,
                demonstrationEpisodes: usesTrainingTeacher
                    ? (smoke ? 2 : config.trainingAssistance.demonstrationEpisodesPerAlgorithmSeed) : 0,
                behaviorCloningPretrainGradientSteps: usesTrainingTeacher
                    ? (smoke ? 5 : config.trainingAssistance.behaviorCloningPretrainGradientSteps) : 0,
                daggerRounds: config.trainingAssistance?.dagger?.enabled === true
                    ? (smoke ? 1 : config.trainingAssistance.dagger.rounds) : 0,
                daggerActorVisitedTransitions: dagger.rows.length,
                daggerBehaviorCloningSteps: config.trainingAssistance?.dagger?.enabled === true
                    ? (smoke ? 5 : config.trainingAssistance.dagger.rounds
                        * config.trainingAssistance.dagger.behaviorCloningStepsPerRound) : 0 },
            finalAlpha: agent.alphaValue(), modelSelection,
            empiricalSafeRlComparator: isEmpiricalSafeRlComparator ? {
                algorithm: "SAC-Lagrangian",
                independentlyTrained: true,
                constraintCostCritics: 2,
                terminalConstraintCostField: config.empiricalSafeRlComparator.terminalConstraintCostField,
                finalLambda: agent.lambdaValue(),
                formalSafetyGuarantee: false,
            } : null,
            baselineMetadata,
            actorSha256: sha256(actorBuffer), flatActor: Array.from(actor) };
        fs.writeFileSync(path.join(seedDir, "frozen-actor.json"), JSON.stringify(model));
        csv(path.join(seedDir, "episode-summary.csv"), episodeRows);
        csv(path.join(seedDir, "decision-trace.csv"), decisionRows);
        csv(path.join(seedDir, "learning-trace.csv"), learningRows);
        csv(path.join(seedDir, "deterministic-training-evaluation.csv"), evaluationRows);
        let actionAudit = null;
        if (config.action.mappingId === "intrinsic_four") {
            const intrinsicRows = decisionRows.map(row => row.intrinsic_action);
            const covariance = covarianceAndEigenvalues(intrinsicRows);
            actionAudit = { schemaVersion: 1, protocolVersion: config.protocolVersion, algorithmSeed,
                basis: basisDiagnostics(), stochasticDimension: 4, executedWeightDimension: 5,
                commonModeMaximumAbsolute: Math.max(...decisionRows.map(row =>
                    Math.abs(Number(row.centered_common_mode)))),
                projectionActivationRate: mean(decisionRows.map(row => Number(row.projection_activated))),
                intrinsicDirectionSaturationRate: mean(decisionRows.map(row =>
                    Number(row.intrinsic_direction_saturated))),
                meanBoundClippingCoordinates: mean(decisionRows.map(row =>
                    Number(row.bound_clipping_coordinates))),
                sampledEntropyMeanNats: mean(decisionRows.map(row =>
                    Number(row.sampled_action_entropy_nats))),
                actionMoments: covariance };
            fs.writeFileSync(path.join(seedDir, "intrinsic-action-audit.json"),
                JSON.stringify(actionAudit, null, 2));
        }
        if (checkpointRows.length) fs.writeFileSync(path.join(seedDir, "checkpoint-index.json"),
            JSON.stringify({ schemaVersion: 1, algorithmSeed, checkpointRows, modelSelection }, null, 2));
        const elapsedSeconds = Number(process.hrtime.bigint() - start) / 1e9;
        const completion = { schemaVersion: 1, protocolVersion: config.protocolVersion, algorithmSeed,
            canonical: !bcOnly && !smoke && episodes === canonicalEpisodes
                && transactions === config.environment.transactions,
            behaviorCloningOnly: bcOnly,
            episodes: executedEpisodes, transactions,
            transitions: executedEpisodes * (transactions / epochRequests - 1),
            finalAlpha: agent.alphaValue(), actorSha256: model.actorSha256, modelSelection,
            finalLambda: isEmpiricalSafeRlComparator ? agent.lambdaValue() : null,
            empiricalSafeRlComparator: isEmpiricalSafeRlComparator,
            intrinsicActionAudit: actionAudit ? "intrinsic-action-audit.json" : null,
            baselineId: baselineMetadata?.baselineId ?? null,
            baselineMetadata,
            nonFinite, elapsedSeconds,
            daoRuntimeActions: false, mpcRuntimeActions: false, teacherRuntimeActions: false,
            trainingOnlyTeacher: usesTrainingTeacher, validationSeedsTouched: false, finalSeedsTouched: false };
        fs.writeFileSync(completeFile, JSON.stringify(completion, null, 2));
        console.log(`Algorithm seed ${algorithmSeed} complete in ${elapsedSeconds.toFixed(1)}s: ${seedDir}`);
    } finally { agent.dispose(); }
}

async function main() {
    validateArguments();
    const canonical = !bcOnly && !smoke && episodes === canonicalEpisodes
        && transactions === config.environment.transactions
        && algorithmSeeds.length === config.seedGovernance.canonicalAlgorithmAndTrainingSeeds.length
        && algorithmSeeds.every((seed, index) => seed === config.seedGovernance.canonicalAlgorithmAndTrainingSeeds[index]);
    console.log(`CHARON ${protocolLabel} cumulative SAC ${smoke ? "smoke" : "training"} preflight`);
    console.log(`  Algorithm/training seeds: ${algorithmSeeds.join(",")}`);
    console.log(`  Curriculum: ${config.environment.scheduleFamilies.length} schedules x ${config.environment.relayProfiles.length} profiles`);
    console.log(bcOnly
        ? `  Budget: BC-only diagnostic; zero SAC episodes/updates after teacher pretraining`
        : `  Budget: ${episodes} episodes x ${transactions / epochRequests - 1} transitions/model`);
    console.log(`  Action: accepted_w[k+1] = feasible(w[k] + delta[k]); reject => hold w[k]`);
    console.log(`  Runtime action source: SAC only (DAO=false, MPC=false)`);
    if (isEmpiricalSafeRlComparator) {
        console.log("  Comparator: independently trained SAC-Lagrangian with twin constraint-cost critics");
        console.log("  Safety scope: empirical constrained-RL comparator; no formal safe-RL guarantee");
    }
    if (usesTrainingTeacher) console.log(`  Training assistance: ${smoke ? 2 : config.trainingAssistance.demonstrationEpisodesPerAlgorithmSeed} teacher episodes + ${smoke ? 5 : config.trainingAssistance.behaviorCloningPretrainGradientSteps} behavior-cloning steps; teacher runtime=false`);
    if (config.trainingAssistance?.dagger?.enabled === true) console.log(`  DAgger: ${smoke ? 1 : config.trainingAssistance.dagger.rounds} round(s) x ${smoke ? 6 : config.trainingAssistance.dagger.actorRolloutEpisodesPerRound} actor rollouts; teacher labels only`);
    console.log(`  Output: ${outputDir}`); console.log(`  Canonical set: ${canonical}`);
    console.log("  Full stack: not required; federation/proof/testnet/validation/final remain blocked");
    if (!shouldRun) { console.log("Preflight passed. No training was run (add --run)."); return; }
    fs.mkdirSync(outputDir, { recursive: true });
    for (const seed of algorithmSeeds) await trainOne(seed);
    if (ensembleShard) {
        if (algorithmSeeds.length !== 1) throw new Error("Central training shard requires exactly one seed");
        console.log(`${protocolLabel} cumulative SAC shard complete: seed ${algorithmSeeds[0]}`);
        return;
    }
    const completionFiles = algorithmSeeds.map(seed => path.join(outputDir, `algorithm-seed-${seed}`, "complete.json"));
    if (!completionFiles.every(fs.existsSync)) throw new Error("Not all requested V2.8 models completed");
    const summary = completionFiles.map(file => JSON.parse(fs.readFileSync(file, "utf8")));
    fs.writeFileSync(path.join(outputDir, "training-index.json"), JSON.stringify({ schemaVersion: 1,
        protocolVersion: config.protocolVersion, canonical, smoke, bcOnly, algorithmSeeds,
        episodes: bcOnly ? 0 : episodes, transactions,
        completedModels: summary.length, actorHashes: summary.map(item => ({ algorithmSeed: item.algorithmSeed,
            sha256: item.actorSha256 })), daoRuntimeActions: false, mpcRuntimeActions: false,
        teacherRuntimeActions: false, trainingOnlyTeacher: usesTrainingTeacher,
        empiricalSafeRlComparator: isEmpiricalSafeRlComparator,
        validationSeedsTouched: false, finalSeedsTouched: false }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: config.outputDefaults?.trainingScenario
        ?? (usesTrainingTeacher ? "v281_demonstration_warmstarted_cumulative_sac_training" : "v28_cumulative_sac_training"),
        seed: algorithmSeeds.join("-"), config: { runId, protocolVersion: config.protocolVersion,
            canonical, smoke, bcOnly, algorithmSeeds, episodes: bcOnly ? 0 : episodes,
            transactions, daoRuntimeActions: false,
            mpcRuntimeActions: false, teacherRuntimeActions: false, trainingOnlyTeacher: usesTrainingTeacher,
            empiricalSafeRlComparator: isEmpiricalSafeRlComparator,
            validationSeedsTouched: false, finalSeedsTouched: false,
            proofStackTouched: false }, files: ["training-index.json"] });
    console.log(`${protocolLabel} cumulative SAC training set complete: ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
