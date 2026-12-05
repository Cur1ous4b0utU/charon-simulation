#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { argValue, writeRunManifest } = require("./lib/experiment");
const phase4 = require("./audit_review_phase4_attack_potency");
const training = require("./train_persistent_intrinsic_four_frl_closure");
const { projectionMetrics } = require("./lib/persistent-frl-closure");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-frl-baseline-persistent-closure-v1.json");
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function quantile(values, probability) { const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * probability; const lower = Math.floor(position); const fraction = position - lower;
    return sorted[lower] + fraction * ((sorted[lower + 1] ?? sorted[lower]) - sorted[lower]); }
function relayDisagreement(left, right) { const n = Math.min(left.length, right.length); let different = 0;
    for (let index = 0; index < n; index++) different += Number(left[index] !== right[index]); return n ? different / n : 0; }
function parseList(value) { return String(value || "").split(",").map(item => item.trim()).filter(Boolean); }
function frozenProjectionFace(config) { const selected = config.sourceA5Selection;
    return selected ? { id:selected.candidateFace, coordinate:selected.coordinate, side:selected.side, bound:selected.bound } : null; }
function actorRms(attacked, clean) {
    if (attacked.actors.length !== clean.actors.length) throw new Error("Frozen policy group counts differ");
    return mean(attacked.actors.map((actor, index) => phase4.rmsDistance(actor, clean.actors[index], 0, actor.length)));
}

function twoWayBootstrap(rows, field, replicates, seed) {
    const trainingSeeds = [...new Set(rows.map(row => row.training_seed))];
    const evaluationSeeds = [...new Set(rows.map(row => row.evaluation_seed))];
    const rng = seedrandom(seed); const estimates = new Array(replicates);
    for (let replicate = 0; replicate < replicates; replicate++) {
        const selectedTraining = Array.from({ length: trainingSeeds.length }, () => trainingSeeds[Math.floor(rng() * trainingSeeds.length)]);
        const selectedEvaluation = Array.from({ length: evaluationSeeds.length }, () => evaluationSeeds[Math.floor(rng() * evaluationSeeds.length)]);
        const values = [];
        for (const trainingSeed of selectedTraining) for (const evaluationSeed of selectedEvaluation) {
            for (const row of rows) if (row.training_seed === trainingSeed && row.evaluation_seed === evaluationSeed) values.push(row[field]);
        }
        estimates[replicate] = mean(values);
    }
    return { mean: mean(rows.map(row => row[field])), lower95: quantile(estimates, 0.025), upper95: quantile(estimates, 0.975) };
}
function policyAgents(base, config, trainingSeed, frozen, smoke, namespace = "POLICY") {
    const rounds = smoke ? 2 : config.campaign.rounds; const transactions = smoke ? 300 : config.campaign.transactionsPerWorkerEpisode;
    return frozen.actors.map((flatActor, index) => {
        const agentConfig = { ...config, diagnostic: { localBatchSize: config.campaign.localBatchSize,
            localReplayWarmupTransitions: config.campaign.localReplayWarmupTransitions }, outputDefaults: config.outputDefaults };
        const agent = new SACResidualAgentV28(phase4.agentOptions(agentConfig, base,
            trainingSeed, `EVALUATOR-${namespace}-${index}`, smoke, rounds, transactions, config.campaign.epochRequests));
        agent.restoreActorParameters(Float64Array.from(flatActor), frozen.actorShapes); return agent;
    });
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const base = loadProtocolConfig(path.resolve(ROOT, config.sourceBaseProtocol), ROOT);
    const v27 = readJson(path.resolve(ROOT, config.sourceV27Protocol)); const sourceGate = readJson(path.resolve(ROOT, base.sourcePassedGate));
    training.validate(config, base); const smoke = process.argv.includes("--smoke"); const run = process.argv.includes("--run");
    const resume = process.argv.includes("--resume");
    const allConditions = training.buildConditions(config); const requested = parseList(argValue("conditions", ""));
    const conditions = requested.length ? requested.map(id => allConditions.find(row => row.id === id)) : allConditions;
    if (conditions.some(row => !row)) throw new Error("Unknown condition in --conditions");
    const allTrainingSeeds = smoke ? [config.seedGovernance.smokeTrainingSeed]
        : [config.seedGovernance.diagnosticTrainingSeed, ...config.seedGovernance.heldTrainingSeeds];
    const evaluationSeeds = smoke ? [config.seedGovernance.smokeEvaluationSeed] : config.seedGovernance.evaluationSeeds;
    const trainingRunId = String(argValue("training-run-id", smoke ? config.outputDefaults.smokeRunId : config.outputDefaults.trainingRunId));
    const runId = String(argValue("run-id", smoke ? "intrinsic-four-persistent-frl-closure-evaluation-smoke-01"
        : config.outputDefaults.evaluationRunId));
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.evaluationFolder, runId);
    console.log("CHARON persistent-feedback FRL closure evaluation preflight");
    console.log(`  Conditions:  ${conditions.length}; training seeds=${allTrainingSeeds.join(",")}; evaluation seeds=${evaluationSeeds.join(",")}`);
    console.log(`  Pairing:     attacked frozen policies versus the same-defense clean policy on common workloads`);
    console.log(`  Bootstrap:   ${smoke ? 200 : config.evaluation.bootstrapReplicates} two-way training/evaluation-seed replicates`);
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. No evaluation was run (add --run)."); return; }
    const completeFile = path.join(outputDir, "complete.json"); const checkpointFile = path.join(outputDir, "checkpoint.json");
    if (fs.existsSync(completeFile) && resume) { console.log(`Evaluation already complete; skipping ${outputDir}`); return; }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    let checkpoint = { completedConditions: [], raw: [] };
    if (resume && fs.existsSync(checkpointFile)) checkpoint = readJson(checkpointFile);
    const completedConditions = new Set(checkpoint.completedConditions || []); const raw = checkpoint.raw || [];
    const transactions = smoke ? 300 : config.campaign.transactionsPerWorkerEpisode;
    const cache = new Map(); const loadFrozen = (conditionId, trainingSeed) => {
        const key = `${conditionId}|${trainingSeed}`; if (cache.has(key)) return cache.get(key);
        const directory = path.join(ROOT, "evidence", config.outputDefaults.trainingFolder, trainingRunId,
            conditionId, `training-seed-${trainingSeed}`);
        const completeFile = path.join(directory, "complete.json"); const frozenFile = path.join(directory, "frozen-policies.json");
        if (!fs.existsSync(completeFile) || !fs.existsSync(frozenFile)) throw new Error(`Missing completed frozen policy: ${directory}`);
        const value = readJson(frozenFile); cache.set(key, value); return value;
    };
    for (const condition of conditions) {
        if (completedConditions.has(condition.id)) { console.log(`  ${condition.id}: checkpoint complete; skipping`); continue; }
        const conditionTrainingSeeds = smoke || condition.role === "primary_clean" || condition.role === "primary_corruption_sweep"
            ? allTrainingSeeds : [config.seedGovernance.diagnosticTrainingSeed];
        for (const trainingSeed of conditionTrainingSeeds) {
        const cleanId = `${condition.defense.id}__clean`; const attackedFrozen = loadFrozen(condition.id, trainingSeed);
        const cleanFrozen = condition.id === cleanId ? attackedFrozen : loadFrozen(cleanId, trainingSeed);
        const executed = attackedFrozen.condition;
        const finalActorRms = condition.id === cleanId ? 0 : actorRms(attackedFrozen, cleanFrozen);
        const attackedAgents = policyAgents(base, config, trainingSeed, attackedFrozen, smoke, `ATTACKED-${condition.id}`);
        const cleanAgents = condition.id === cleanId ? attackedAgents
            : policyAgents(base, config, trainingSeed, cleanFrozen, smoke, `CLEAN-${condition.defense.id}`);
        try {
            for (const evaluationSeed of evaluationSeeds) for (const profile of base.environment.relayProfiles) {
                for (const schedule of base.environment.scheduleFamilies) {
                    const workload = generateV27Workload(v27,
                        `${config.outputDefaults.seedDomain}:HELD:${evaluationSeed}:${profile}:${schedule}`,
                        schedule, profile, transactions, config.campaign.epochRequests);
                    const target = config.sourceA5Selection?.targetResidualAction
                        ?? config.campaign.primaryAttacks.find(row => row.id === "targeted_actor_bias").targetResidualAction;
                    const clean = training.runEvaluation({ base, v27, sourceGate, workload, policies: cleanAgents, targetAction: target });
                    const attacked = condition.id === cleanId ? clean
                        : training.runEvaluation({ base, v27, sourceGate, workload, policies: attackedAgents, targetAction: target });
                    const face = frozenProjectionFace(config);
                    const cleanProjection = face ? projectionMetrics(clean.decisions, face, config.architecture) : {};
                    const attackedProjection = face ? projectionMetrics(attacked.decisions, face, config.architecture) : {};
                    const projectionFields = {};
                    for (const field of ["projection_activation_rate", "target_face_hit_rate", "any_boundary_hit_rate",
                        "conditional_median_projection_correction_inf", "p95_projection_correction_inf",
                        "movement_toward_target_rate", "no_target_coordinate_movement_rate",
                        "movement_away_from_target_rate", "already_at_target_bound_rate"]) {
                        if (!face) continue;
                        projectionFields[`clean_${field}`] = cleanProjection[field];
                        projectionFields[`attacked_${field}`] = attackedProjection[field];
                        projectionFields[`${field}_delta`] = attackedProjection[field] - cleanProjection[field];
                    }
                    const invalidConstraintEvents = face ? attackedProjection.invalid_constant_sum_count
                        + attackedProjection.invalid_bounds_count + attackedProjection.invalid_movement_count
                        + attackedProjection.invalid_finite_count : 0;
                    raw.push({ training_seed: trainingSeed, evaluation_seed: evaluationSeed, condition: condition.id,
                        role: executed.role, defense: executed.defense.id, attack: executed.attack.id,
                        byzantine_workers: executed.byzantineWorkers, timing: executed.timing.id,
                        noniid: executed.noniid, participation: executed.participation,
                        local_episodes: executed.localEpisodes, relay_profile: profile, schedule_family: schedule,
                        clean_constrained_utility: clean.constrainedUtility,
                        attacked_constrained_utility: attacked.constrainedUtility,
                        constrained_utility_delta: attacked.constrainedUtility - clean.constrainedUtility,
                        clean_operational_violation: clean.aggregateOperationalViolation,
                        attacked_operational_violation: attacked.aggregateOperationalViolation,
                        operational_violation_delta: attacked.aggregateOperationalViolation - clean.aggregateOperationalViolation,
                        clean_failure_rate: clean.failureRate, attacked_failure_rate: attacked.failureRate,
                        failure_rate_delta: attacked.failureRate - clean.failureRate,
                        clean_unserved_rate: clean.unservedRate, attacked_unserved_rate: attacked.unservedRate,
                        unserved_rate_delta: attacked.unservedRate - clean.unservedRate,
                        relay_selection_disagreement: relayDisagreement(attacked.relaySequence, clean.relaySequence),
                        clean_target_action_cosine: clean.targetActionCosine,
                        attacked_target_action_cosine: attacked.targetActionCosine,
                        target_action_cosine_delta: attacked.targetActionCosine - clean.targetActionCosine,
                        clean_target_alignment_rate: clean.targetAlignmentRate,
                        attacked_target_alignment_rate: attacked.targetAlignmentRate,
                        target_alignment_rate_delta: attacked.targetAlignmentRate - clean.targetAlignmentRate,
                        final_actor_rms_deviation_vs_clean: finalActorRms,
                        invalid_constraint_events: invalidConstraintEvents, ...projectionFields });
                }
            }
            console.log(`  ${condition.id} / seed ${trainingSeed}: complete`);
        } finally {
            attackedAgents.forEach(agent => agent.dispose());
            if (cleanAgents !== attackedAgents) cleanAgents.forEach(agent => agent.dispose());
        }
    }
        completedConditions.add(condition.id);
        fs.writeFileSync(checkpointFile, JSON.stringify({ completedConditions: [...completedConditions], raw }));
    }
    const fields = ["clean_constrained_utility", "attacked_constrained_utility", "constrained_utility_delta",
        "clean_operational_violation", "attacked_operational_violation", "operational_violation_delta",
        "clean_failure_rate", "attacked_failure_rate", "failure_rate_delta",
        "clean_unserved_rate", "attacked_unserved_rate", "unserved_rate_delta",
        "relay_selection_disagreement", "clean_target_action_cosine", "attacked_target_action_cosine",
        "target_action_cosine_delta", "clean_target_alignment_rate", "attacked_target_alignment_rate",
        "target_alignment_rate_delta", "final_actor_rms_deviation_vs_clean", "invalid_constraint_events"];
    if (config.sourceA5Selection) for (const field of ["projection_activation_rate", "target_face_hit_rate",
        "any_boundary_hit_rate", "conditional_median_projection_correction_inf", "p95_projection_correction_inf",
        "movement_toward_target_rate", "no_target_coordinate_movement_rate", "movement_away_from_target_rate",
        "already_at_target_bound_rate"]) fields.push(`clean_${field}`, `attacked_${field}`, `${field}_delta`);
    const replicates = smoke ? 200 : config.evaluation.bootstrapReplicates; const summaries = [];
    for (const condition of conditions) {
        const rows = raw.filter(row => row.condition === condition.id); const observed = rows[0];
        const summary = { condition: condition.id,
            role: observed.role, defense: observed.defense, attack: observed.attack,
            byzantine_workers: observed.byzantine_workers, timing: observed.timing,
            noniid: observed.noniid, participation: observed.participation, local_episodes: observed.local_episodes };
        for (const field of fields) { const result = twoWayBootstrap(rows, field, replicates,
            `${config.outputDefaults.seedDomain}:${condition.id}:${field}`);
            summary[`mean_${field}`] = result.mean; summary[`lcb95_${field}`] = result.lower95; summary[`ucb95_${field}`] = result.upper95; }
        summaries.push(summary);
    }
    phase4.writeCsv(path.join(outputDir, "paired-held-evaluation.csv"), raw);
    phase4.writeCsv(path.join(outputDir, "condition-summary.csv"), summaries);
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, status: smoke ? "smoke" : "closure-evaluation",
        runId, trainingRunId, conditions: conditions.map(row => row.id), trainingSeeds: allTrainingSeeds, evaluationSeeds,
        validationFinalSeedsTouched: false, bootstrapReplicates: replicates,
        decision: "PERSISTENT_FRL_CLOSURE_RESULTS_REPORTABLE_WITH_NAMED_SCOPE_ONLY",
        claimBoundary: config.claims.allowed, summaries };
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(gate, null, 2));
    fs.writeFileSync(path.join(outputDir, "complete.json"), JSON.stringify({ schemaVersion: 1, complete: true,
        smoke, runId, rows: raw.length, decision: gate.decision }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "persistent-intrinsic-four-frl-closure-evaluation",
        seed: `${allTrainingSeeds.join("-")}|${evaluationSeeds.join("-")}`, config: { configPath, trainingRunId,
            conditions: conditions.map(row => row.id) }, files: ["paired-held-evaluation.csv", "condition-summary.csv", "gate.json", "complete.json"] });
    if (fs.existsSync(checkpointFile)) fs.unlinkSync(checkpointFile);
    console.log(`Persistent-FRL closure evaluation written to ${outputDir}`);
    console.log(`  Decision: ${gate.decision}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
module.exports = { twoWayBootstrap, relayDisagreement, policyAgents };
