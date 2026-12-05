"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { V28CumulativeSacEnvironment } = require("./lib/v28-cumulative-sac-environment");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { aggregateFlat } = require("./lib/tensor-aggregation");
const { applyByzantineAttack } = require("./lib/byzantine-model-attacks");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { argValue, writeRunManifest } = require("./lib/experiment");
const phase4 = require("./audit_review_phase4_attack_potency");
const { participantIndices, attackActive, deterministicGroups, geometricMedian,
    targetedActorBiasAttack, projectionMetrics, attackStrengthSummary, cosine } = require("./lib/persistent-frl-closure");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-frl-baseline-persistent-closure-v1.json");

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256(values) { return crypto.createHash("sha256").update(values).digest("hex"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function atanh(value) { const clipped = Math.max(-0.999999, Math.min(0.999999, value)); return 0.5 * Math.log((1 + clipped) / (1 - clipped)); }
function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

function validCompletion(file) {
    if (!fs.existsSync(file)) return false;
    try { return readJson(file).complete === true; } catch (_) { return false; }
}

function processAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return true; } catch (_) { return false; }
}

async function acquireJobClaim(outputDir) {
    const completeFile = path.join(outputDir, "complete.json");
    if (validCompletion(completeFile)) return { skip: true, completeFile };
    const claimRoot = path.join(ROOT, ".run", "review-frl-closure", "job-claims");
    fs.mkdirSync(claimRoot, { recursive: true });
    const claimPath = path.join(claimRoot, `${sha256(Buffer.from(outputDir)).slice(0, 24)}.json`);
    const started = Date.now();
    while (true) {
        if (validCompletion(completeFile)) return { skip: true, completeFile };
        try {
            const descriptor = fs.openSync(claimPath, "wx");
            fs.writeFileSync(descriptor, JSON.stringify({ pid: process.pid, outputDir,
                createdAt: new Date().toISOString() }, null, 2));
            fs.closeSync(descriptor);
            return { skip: false, claimPath, completeFile };
        } catch (error) {
            if (error.code !== "EEXIST") throw error;
            let owner = null;
            try { owner = readJson(claimPath); } catch (_) { owner = null; }
            if (!owner || !processAlive(Number(owner.pid))) {
                try { fs.unlinkSync(claimPath); } catch (unlinkError) {
                    if (unlinkError.code !== "ENOENT") throw unlinkError;
                }
                continue;
            }
            if (Date.now() - started > 12 * 60 * 60 * 1000) {
                throw new Error(`Timed out waiting for active condition claim ${claimPath}`);
            }
            await delay(2000);
        }
    }
}

function releaseJobClaim(claim) {
    if (!claim || claim.skip || !claim.claimPath || !fs.existsSync(claim.claimPath)) return;
    try {
        const owner = readJson(claim.claimPath);
        if (Number(owner.pid) === process.pid) fs.unlinkSync(claim.claimPath);
    } catch (_) { /* Preserve a malformed claim for manual inspection. */ }
}

function buildConditions(config) {
    const c = config.campaign; const conditions = [];
    for (const defense of c.defenses) conditions.push({ id: `${defense.id}__clean`, defense,
        attack: { id: "clean" }, byzantineWorkers: 0, timing: c.primaryTiming, noniid: c.primaryRegime,
        participation: c.primaryParticipation, localEpisodes: c.primaryLocalEpisodesPerRound, role: "primary_clean" });
    for (const defense of c.defenses) for (const attack of c.primaryAttacks) for (const byzantineWorkers of c.corruptionLevels) {
        conditions.push({ id: `${defense.id}__${attack.id}_b${byzantineWorkers}__persistent`, defense, attack,
            byzantineWorkers, timing: c.primaryTiming, noniid: c.primaryRegime,
            participation: c.primaryParticipation, localEpisodes: c.primaryLocalEpisodesPerRound, role: "primary_corruption_sweep" });
    }
    if (config.experimentKind === "a5_projection_boundary_persistent") {
        if (conditions.length !== config.conditionMatrix.expectedConditionCount) {
            throw new Error("Unexpected A5 persistent condition count");
        }
        return conditions;
    }
    for (const defense of c.defenses) for (const timing of c.timingDiagnostics) conditions.push({
        id: `${defense.id}__${c.diagnosticPivotAttack}_b${c.diagnosticPivotCorruption}__${timing.id}`,
        defense, attack: c.primaryAttacks.find(row => row.id === c.diagnosticPivotAttack),
        byzantineWorkers: c.diagnosticPivotCorruption, timing, noniid: c.primaryRegime,
        participation: c.primaryParticipation, localEpisodes: c.primaryLocalEpisodesPerRound, role: "timing_diagnostic" });
    for (const defense of c.defenses) for (const noniid of ["low", "high"]) conditions.push({
        id: `${defense.id}__${c.diagnosticPivotAttack}_b${c.diagnosticPivotCorruption}__noniid_${noniid}`,
        defense, attack: c.primaryAttacks.find(row => row.id === c.diagnosticPivotAttack),
        byzantineWorkers: c.diagnosticPivotCorruption, timing: c.primaryTiming, noniid,
        participation: c.primaryParticipation, localEpisodes: c.primaryLocalEpisodesPerRound, role: "noniid_diagnostic" });
    for (const defense of c.defenses) conditions.push({
        id: `${defense.id}__${c.diagnosticPivotAttack}_b${c.diagnosticPivotCorruption}__participation_70`,
        defense, attack: c.primaryAttacks.find(row => row.id === c.diagnosticPivotAttack),
        byzantineWorkers: c.diagnosticPivotCorruption, timing: c.primaryTiming, noniid: c.primaryRegime,
        participation: c.participationDiagnostic, localEpisodes: c.primaryLocalEpisodesPerRound, role: "participation_diagnostic" });
    for (const defense of c.defenses) conditions.push({
        id: `${defense.id}__${c.diagnosticPivotAttack}_b${c.diagnosticPivotCorruption}__local_episodes_3`,
        defense, attack: c.primaryAttacks.find(row => row.id === c.diagnosticPivotAttack),
        byzantineWorkers: c.diagnosticPivotCorruption, timing: c.primaryTiming, noniid: c.primaryRegime,
        participation: c.primaryParticipation, localEpisodes: c.localEpisodeDiagnostic, role: "local_episode_diagnostic" });
    if (new Set(conditions.map(row => row.id)).size !== conditions.length) throw new Error("Duplicate closure condition ID");
    return conditions;
}

function validate(config, base) {
    const c = config.campaign;
    const a5Persistent = config.experimentKind === "a5_projection_boundary_persistent";
    if (a5Persistent) {
        if (config.protocolVersion !== "review-a5-intrinsic-four-projection-boundary-persistent-v1"
            || config.status !== "exploratory-predeclared-after-terminal-a5-before-persistent-outcomes"
            || c.workers !== 30 || c.rounds !== 20 || c.corruptionLevels.join(",") !== "9,12"
            || c.primaryAttacks.map(row => row.id).join(",") !== "targeted_actor_bias,projection_boundary"
            || c.defenses.map(row => row.id).join(",") !== "weiszfeld_10"
            || c.poisonedAggregateBroadcastToAllWorkers !== true || c.attackFeedbackIntoSubsequentRounds !== true
            || c.replayPersistsAcrossRounds !== true || c.primaryParticipation !== 1
            || c.primaryLocalEpisodesPerRound !== 1 || c.targetFaceReselection !== false
            || c.downstreamOutcomeUsedForAttackSelection !== false) throw new Error("Frozen A5 persistent factors changed");
        const selectionFile = path.resolve(ROOT, config.sourceA5Selection.file);
        if (!fs.existsSync(selectionFile) || sha256(fs.readFileSync(selectionFile)) !== config.sourceA5Selection.sha256) {
            throw new Error("Frozen A5 face-selection artifact changed");
        }
        const selection = readJson(selectionFile); const frozen = config.sourceA5Selection;
        if (selection.developmentSeed !== frozen.developmentSeed || selection.heldDataUsedForSelection !== false
            || selection.selected.candidate_face !== frozen.candidateFace
            || selection.selected.coordinate !== frozen.coordinate || selection.selected.side !== frozen.side
            || selection.selected.bound !== frozen.bound
            || JSON.stringify(selection.selected.targetAction) !== JSON.stringify(frozen.targetResidualAction)) {
            throw new Error("A5 persistent target differs from the leakage-free terminal selection");
        }
        const projection = c.primaryAttacks.find(row => row.id === "projection_boundary");
        const targeted = c.primaryAttacks.find(row => row.id === "targeted_actor_bias");
        if (projection.biasScale !== targeted.biasScale
            || JSON.stringify(projection.targetResidualAction) !== JSON.stringify(frozen.targetResidualAction)) {
            throw new Error("A5 persistent projection attack strength/direction changed");
        }
    } else {
        if (config.status !== "predeclared-before-closure-outcomes" || config.protocolVersion
            !== "review-intrinsic-four-frl-baseline-persistent-closure-v1") throw new Error("Closure protocol identity changed");
        if (c.workers !== 30 || c.rounds !== 20 || c.corruptionLevels.join(",") !== "3,6,9,12"
            || c.primaryAttacks.map(row => row.id).join(",") !== "normalized,targeted_actor_bias"
            || c.defenses.map(row => row.id).join(",") !== "fedavg,weiszfeld_10,published_ensemble"
            || c.poisonedAggregateBroadcastToAllWorkers !== true || c.attackFeedbackIntoSubsequentRounds !== true
            || c.replayPersistsAcrossRounds !== true || c.primaryParticipation !== 1
            || c.participationDiagnostic !== 0.7 || c.primaryLocalEpisodesPerRound !== 1
            || c.localEpisodeDiagnostic !== 3) throw new Error("Frozen persistent campaign factors changed");
    }
    if (base.action.stochasticDimension !== 4 || base.action.mappingId !== "intrinsic_four") {
        throw new Error("Persistent campaign requires intrinsic-four");
    }
    if (config.claims.formalTrainingGuarantee !== false
        || (!a5Persistent && (config.claims.exactByzpgInCharon !== false
            || config.claims.publishedEnsembleTheoremTransferredToCharon !== false))) throw new Error("Closure claims are too broad");
    buildConditions(config);
}

function sourceActor(config, trainingSeed, smoke) {
    const seeds = [config.seedGovernance.diagnosticTrainingSeed, ...config.seedGovernance.heldTrainingSeeds];
    const index = smoke ? 0 : seeds.indexOf(trainingSeed);
    if (index < 0) throw new Error(`Training seed ${trainingSeed} is outside the closure firewall`);
    const initializationSeed = config.sourceInitializationSeeds[index];
    const file = path.resolve(ROOT, config.sourceCentralTrainingDir, `algorithm-seed-${initializationSeed}`, "frozen-actor.json");
    const actor = readJson(file);
    if (actor.algorithmSeed !== initializationSeed || actor.protocolVersion !== config.sourceCentralActorProtocol
        || actor.flatActor.length !== 21000) throw new Error("Invalid closure initialization actor");
    return { initializationSeed, actor, file };
}

function cellFor(base, config, condition, workerIndex, round) {
    const schedules = base.environment.scheduleFamilies; const profiles = base.environment.relayProfiles;
    const cellCount = schedules.length * profiles.length;
    const privateRound = config.campaign.noniidRegimes[condition.noniid].privateRounds.includes(round);
    const cell = privateRound ? workerIndex % cellCount : (round - 1) % cellCount;
    return { schedule: schedules[cell % schedules.length], profile: profiles[Math.floor(cell / schedules.length)],
        partitionMode: privateRound ? "private_noniid" : "shared_coverage" };
}

function aggregate(models, defense) {
    if (defense.mode === "ensemble") return aggregateFlat(models, defense.withinGroupAggregation,
        { iterations: defense.iterations, tolerance: 1e-6 });
    return aggregateFlat(models, defense.aggregation,
        defense.aggregation === "geometric_median" ? { iterations: defense.iterations, tolerance: defense.tolerance } : {});
}

function attackModels(condition, models, anchor, cleanAggregate, localAttackerIndices, actorShapes) {
    if (condition.attack.id === "clean" || !localAttackerIndices.length) return models;
    if (["targeted_actor_bias", "projection_boundary"].includes(condition.attack.id)) return targetedActorBiasAttack(models, actorShapes,
        localAttackerIndices, condition.attack.targetResidualAction, condition.attack.biasScale);
    if (localAttackerIndices.length === models.length) {
        // A fully malicious ensemble group is allowed to emit an arbitrary policy. The Normalized
        // construction needs an honest reference direction, so this group uses an explicit
        // arbitrary replacement and is marked as a corrupted ensemble member at analysis time.
        return applyByzantineAttack({ name: "model_replacement", models, anchor, cleanAggregate,
            attackerIndices: localAttackerIndices, replacementScale: condition.attack.normalizedScale });
    }
    return applyByzantineAttack({ name: condition.attack.id, models, anchor, cleanAggregate,
        attackerIndices: localAttackerIndices, normalizedScale: condition.attack.normalizedScale });
}

function runEvaluation({ base, v27, sourceGate, workload, policies, targetAction }) {
    const environment = new V28CumulativeSacEnvironment({ config: base, v27Protocol: v27, sourceGate, workload });
    let state = environment.reset().state; const relaySequence = []; let targetCosine = 0; let aligned = 0; let decisions = 0;
    while (true) {
        const predicted = policies.map(policy => policy.act(state, { deterministic: true }).residualAction);
        const residualAction = predicted.length === 1 ? predicted[0] : geometricMedian(predicted, { iterations: 50, epsilon: 1e-9 });
        const rawLatent = residualAction.map(atanh); const similarity = cosine(residualAction, targetAction);
        targetCosine += similarity; aligned += Number(similarity >= 0.9); decisions++;
        const transition = environment.step({ rawLatent, residualAction, logProbability: 0, deterministic: true });
        state = transition.nextState; if (transition.done) break;
    }
    const result = environment.result(); relaySequence.push(...environment.accounting.relaySequence);
    return { ...result, relaySequence, targetActionCosine: targetCosine / decisions, targetAlignmentRate: aligned / decisions };
}

function frozenProjectionFace(config) {
    const selected = config.sourceA5Selection;
    return selected ? { id: selected.candidateFace, coordinate: selected.coordinate,
        side: selected.side, bound: selected.bound } : null;
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const base = loadProtocolConfig(path.resolve(ROOT, config.sourceBaseProtocol), ROOT);
    const v27 = readJson(path.resolve(ROOT, config.sourceV27Protocol));
    const sourceGate = readJson(path.resolve(ROOT, base.sourcePassedGate)); validate(config, base);
    const smoke = process.argv.includes("--smoke"); const run = process.argv.includes("--run");
    const trainingSeed = Number(argValue("training-seed", smoke ? config.seedGovernance.smokeTrainingSeed
        : config.seedGovernance.diagnosticTrainingSeed));
    const conditions = buildConditions(config); const requested = String(argValue("condition", smoke
        ? "weiszfeld_10__normalized_b9__persistent" : ""));
    if (process.argv.includes("--list-conditions")) { conditions.forEach(row => console.log(row.id)); return; }
    const condition = conditions.find(row => row.id === requested);
    if (!condition) throw new Error("Specify one valid --condition (use --list-conditions)");
    const source = sourceActor(config, trainingSeed, smoke); const c = config.campaign;
    const workersCount = smoke ? 6 : c.workers; const rounds = smoke ? 2 : c.rounds;
    const transactions = smoke ? 400 : c.transactionsPerWorkerEpisode; const epochRequests = c.epochRequests;
    const effectiveCondition = smoke ? { ...condition, byzantineWorkers: condition.attack.id === "clean" ? 0 : 2,
        localEpisodes: 1, participation: 1, timing: { id: "persistent" } } : condition;
    const runId = String(argValue("run-id", smoke ? config.outputDefaults.smokeRunId : config.outputDefaults.trainingRunId));
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.trainingFolder, runId,
        effectiveCondition.id, `training-seed-${trainingSeed}`);
    console.log("CHARON intrinsic-four persistent-FRL closure preflight");
    console.log(`  Condition:   ${effectiveCondition.id}; role=${effectiveCondition.role}`);
    console.log(`  Defense:     ${effectiveCondition.defense.id}; mode=${effectiveCondition.defense.mode}`);
    console.log(`  Attack:      ${effectiveCondition.attack.id}; Byzantine=${effectiveCondition.byzantineWorkers}/${workersCount}; timing=${effectiveCondition.timing.id}`);
    console.log(`  Feedback:    attacked aggregate is broadcast into every subsequent round`);
    console.log(`  Non-IID:     ${effectiveCondition.noniid}; participation=${effectiveCondition.participation}; local episodes=${effectiveCondition.localEpisodes}`);
    console.log(`  Seed:        training=${trainingSeed}; initialization=${source.initializationSeed}`);
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. No training was run (add --run)."); return; }
    const claim = await acquireJobClaim(outputDir);
    if (claim.skip) { console.log(`Condition already complete; skipping ${outputDir}`); return; }
    try {
        if (validCompletion(path.join(outputDir, "complete.json"))) {
            console.log(`Condition completed while acquiring claim; skipping ${outputDir}`); return;
        }
        if (fs.existsSync(outputDir)) throw new Error(`Incomplete output exists: ${outputDir}`);
        fs.mkdirSync(outputDir, { recursive: true });

        const agentConfig = { ...config, diagnostic: { localBatchSize: c.localBatchSize,
            localReplayWarmupTransitions: c.localReplayWarmupTransitions }, outputDefaults: config.outputDefaults };
        const workers = Array.from({ length: workersCount }, (_, worker) => new SACResidualAgentV28(
            phase4.agentOptions(agentConfig, base, trainingSeed, worker, smoke, rounds, transactions, epochRequests)));
        const groups = effectiveCondition.defense.mode === "ensemble"
            ? deterministicGroups(workersCount, smoke ? 3 : effectiveCondition.defense.groups,
                `${config.outputDefaults.seedDomain}:GROUPS`) : [Array.from({ length: workersCount }, (_, index) => index)];
        const attackerOrder = require("./lib/persistent-frl-closure").deterministicOrder(workersCount,
            `${config.outputDefaults.seedDomain}:${trainingSeed}:ATTACKERS`);
        const attackerSet = new Set(attackerOrder.slice(0, effectiveCondition.byzantineWorkers));
        const candidateTargets = phase4.loadCandidateTargets(base, v27, sourceGate);
        const roundRows = []; const evalRows = []; const started = process.hrtime.bigint();
        try {
        workers.forEach(worker => worker.restoreActorParameters(Float64Array.from(source.actor.flatActor), source.actor.actorShapes));
        const common = workers[0].extractFederatedParameters(); workers.slice(1).forEach(worker => worker.restoreFederatedParameters(common));
        let globalModels = groups.map(() => Float64Array.from(common)); let previousPostHashes = null;
        for (let round = 1; round <= rounds; round++) {
            const preHashes = globalModels.map(model => sha256(Buffer.from(model.buffer)));
            const feedbackChainLinked = previousPostHashes === null
                || preHashes.every((hash, index) => hash === previousPostHashes[index]);
            if (!feedbackChainLinked) throw new Error(`Broken feedback chain before round ${round}`);
            const participants = participantIndices(workersCount, effectiveCondition.participation,
                `${config.outputDefaults.seedDomain}:${trainingSeed}:PARTICIPATION:R${round}`);
            const participantSet = new Set(participants); const workerResults = [];
            for (const workerIndex of participants) {
                const worker = workers[workerIndex]; const cell = cellFor(base, config, effectiveCondition, workerIndex, round);
                let updates = 0; let transitions = 0; let finalResult = null;
                for (let episode = 1; episode <= effectiveCondition.localEpisodes; episode++) {
                    const workload = generateV27Workload(v27,
                        `${config.outputDefaults.seedDomain}:TRAIN:${trainingSeed}:W${workerIndex}:R${round}:E${episode}`,
                        cell.schedule, cell.profile, transactions, epochRequests);
                    const environment = new V28CumulativeSacEnvironment({ config: base, v27Protocol: v27, sourceGate, workload });
                    let state = environment.reset().state;
                    while (true) {
                        const teacher = environment.causalTeacherAction(candidateTargets);
                        const action = worker.act(state, { deterministic: false }); const transition = environment.step(action);
                        const metrics = worker.trainTransition({ state, residualAction: action.residualAction,
                            teacherAction: teacher.residualAction, reward: transition.reward,
                            nextState: transition.nextState, done: transition.done, sourceRound: round });
                        transitions++; updates += Number(Boolean(metrics)); state = transition.nextState;
                        if (transition.done) break;
                    }
                    finalResult = environment.result();
                }
                workerResults.push({ worker: workerIndex, updates, transitions, cell, result: finalResult });
            }
            const activeAttack = effectiveCondition.attack.id !== "clean"
                && attackActive(round, rounds, effectiveCondition.timing);
            const nextGlobals = []; const groupPoisonDrifts = []; const groupStrengths = [];
            for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
                const submitters = groups[groupIndex].filter(worker => participantSet.has(worker));
                if (!submitters.length) { nextGlobals.push(globalModels[groupIndex]); groupPoisonDrifts.push(0); continue; }
                const models = submitters.map(worker => workers[worker].extractFederatedParameters());
                const cleanAggregate = aggregate(models, effectiveCondition.defense);
                const localAttackers = activeAttack ? submitters.map((worker, index) => attackerSet.has(worker) ? index : -1)
                    .filter(index => index >= 0) : [];
                const submitted = attackModels(effectiveCondition, models, globalModels[groupIndex], cleanAggregate,
                    localAttackers, workers[0].actorShapes());
                groupStrengths.push(attackStrengthSummary(models, submitted, localAttackers, workers[0].actorShapes()));
                const nextGlobal = aggregate(submitted, effectiveCondition.defense);
                nextGlobals.push(nextGlobal); groupPoisonDrifts.push(phase4.rmsDistance(nextGlobal, cleanAggregate));
            }
            globalModels = nextGlobals;
            const postHashes = globalModels.map(model => sha256(Buffer.from(model.buffer)));
            groups.forEach((group, groupIndex) => group.forEach(workerIndex => workers[workerIndex]
                .restoreFederatedParameters(globalModels[groupIndex], { resetOptimizers: c.resetOptimizerMomentsAfterBroadcast })));
            const actorCount = workers[0].actorParameterCount();
            roundRows.push({ training_seed: trainingSeed, condition: effectiveCondition.id, round,
                attack_active: Number(activeAttack), participants: participants.length,
                participating_attackers: participants.filter(worker => attackerSet.has(worker)).length,
                local_transitions: workerResults.reduce((sum, row) => sum + row.transitions, 0),
                local_sac_updates: workerResults.reduce((sum, row) => sum + row.updates, 0),
                mean_worker_utility: mean(workerResults.map(row => row.result.constrainedUtility)),
                mean_worker_violation: mean(workerResults.map(row => row.result.aggregateOperationalViolation)),
                global_actor_sha256: sha256(Buffer.from(globalModels[0].slice(0, actorCount).buffer)),
                feedback_broadcast: 1, replay_persisted: 1,
                pre_round_model_hashes: preHashes.join("|"), post_round_model_hashes: postHashes.join("|"),
                feedback_chain_link_verified: Number(feedbackChainLinked),
                poison_drift_rms_diagnostic: mean(groupPoisonDrifts),
                mean_malicious_submission_delta_l2: mean(groupStrengths.map(row => row.mean_malicious_submission_delta_l2)),
                maximum_malicious_submission_delta_l2: Math.max(0, ...groupStrengths.map(row => row.maximum_malicious_submission_delta_l2)),
                maximum_absolute_delta_outside_support: Math.max(0, ...groupStrengths.map(row => row.maximum_absolute_delta_outside_support)) });

            const evaluationRounds = smoke ? [rounds] : config.evaluation.rounds;
            if (evaluationRounds.includes(round)) {
                const policies = groups.map(group => workers[group[0]]);
                for (const profile of base.environment.relayProfiles) for (const schedule of base.environment.scheduleFamilies) {
                    const workload = generateV27Workload(v27,
                        `${config.outputDefaults.seedDomain}:EVAL:${trainingSeed}:R${round}:${profile}:${schedule}`,
                        schedule, profile, transactions, epochRequests);
                    const projectionFace = frozenProjectionFace(config);
                    const evaluationTarget = config.sourceA5Selection?.targetResidualAction
                        ?? c.primaryAttacks.find(row => row.id === "targeted_actor_bias").targetResidualAction;
                    const result = runEvaluation({ base, v27, sourceGate, workload, policies, targetAction: evaluationTarget });
                    const projection = projectionFace ? projectionMetrics(result.decisions, projectionFace, config.architecture) : {};
                    evalRows.push({ training_seed: trainingSeed, condition: effectiveCondition.id, round,
                        relay_profile: profile, schedule_family: schedule,
                        constrained_utility: result.constrainedUtility,
                        aggregate_operational_violation: result.aggregateOperationalViolation,
                        failure_rate: result.failureRate, unserved_rate: result.unservedRate,
                        target_action_cosine: result.targetActionCosine,
                        target_alignment_rate: result.targetAlignmentRate,
                        relay_sequence_sha256: sha256(Buffer.from(result.relaySequence.join("|"))), ...projection });
                }
            }
            previousPostHashes = postHashes;
            console.log(`  round ${round}/${rounds}: participants=${participants.length}; attack=${activeAttack}; groups=${groups.length}`);
        }
        const actorCount = workers[0].actorParameterCount(); const actors = globalModels.map(model => Array.from(model.slice(0, actorCount)));
        const actorHashes = actors.map(actor => sha256(Buffer.from(Float64Array.from(actor).buffer)));
        fs.writeFileSync(path.join(outputDir, "frozen-policies.json"), JSON.stringify({ schemaVersion: 1,
            protocolVersion: config.protocolVersion, trainingSeed, initializationSeed: source.initializationSeed,
            condition: effectiveCondition, groups, attackerWorkers: [...attackerSet], actorShapes: workers[0].actorShapes(),
            actorHashes, actors, exactByzpg: false, publishedEnsembleIndependentImplementation:
                effectiveCondition.defense.mode === "ensemble" }, null, 2));
        phase4.writeCsv(path.join(outputDir, "rounds.csv"), roundRows);
        phase4.writeCsv(path.join(outputDir, "training-evaluation.csv"), evalRows);
        const complete = { schemaVersion: 1, protocolVersion: config.protocolVersion, complete: true, smoke,
            trainingSeed, conditionId: effectiveCondition.id, rounds, actorHashes,
            elapsedSeconds: Number(process.hrtime.bigint() - started) / 1e9,
            attackFeedbackApplied: effectiveCondition.attack.id !== "clean",
            decision: "PERSISTENT_FRL_CONDITION_COMPLETE_EVALUATION_REQUIRED" };
        fs.writeFileSync(path.join(outputDir, "complete.json"), JSON.stringify(complete, null, 2));
        writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "persistent-intrinsic-four-frl-closure",
            seed: trainingSeed, config: { ...config, configPath, effectiveCondition },
            files: ["frozen-policies.json", "rounds.csv", "training-evaluation.csv", "complete.json"] });
        console.log(`Persistent-FRL condition written to ${outputDir}`);
        } finally { workers.forEach(worker => worker.dispose()); }
    } finally { releaseJobClaim(claim); }
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
module.exports = { buildConditions, validate, cellFor, aggregate, attackModels, runEvaluation };
