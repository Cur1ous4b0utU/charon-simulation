#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { ByzPGIntrinsicFourAgent } = require("./ByzPGIntrinsicFourAgent");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { argValue, writeRunManifest } = require("./lib/experiment");
const phase4 = require("./audit_review_phase4_attack_potency");
const persistentTraining = require("./train_persistent_intrinsic_four_frl_closure");
const persistentEvaluation = require("./evaluate_persistent_intrinsic_four_frl_closure");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-frl-baseline-persistent-closure-v1.json");
const DEFAULT_TRAINING_RUN = "intrinsic-four-byzpg-port-development-01";
const DEFAULT_EVALUATION_RUN = "intrinsic-four-byzpg-port-held-gate-01";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function parseList(value) { return String(value || "").split(",").map(item => item.trim()).filter(Boolean); }
function allArms(config) { return config.byzpgPort.variants.flatMap(variant =>
    config.byzpgPort.conditions.map(condition => ({ id: `${variant.id}:${condition.id}`, variant, condition }))); }
function makeAgent(config, frozen, namespace) {
    const port = config.byzpgPort;
    const agent = new ByzPGIntrinsicFourAgent({ stateSize: port.stateDimension,
        actionDimension: port.intrinsicActionDimension, hiddenUnits: port.policyHiddenUnits,
        learningRate: port.learningRate, fixedStd: port.fixedGaussianStd,
        gamma: port.discountFactor, seed: namespace });
    if (frozen.actorParameters !== frozen.flatActor.length || frozen.flatActor.length !== 20484) {
        agent.dispose(); throw new Error(`Invalid ByzPG frozen actor length for ${namespace}`);
    }
    agent.restoreParameters(Float64Array.from(frozen.flatActor)); return agent;
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const base = loadProtocolConfig(path.resolve(ROOT, config.sourceBaseProtocol), ROOT);
    const v27 = readJson(path.resolve(ROOT, config.sourceV27Protocol));
    const sourceGate = readJson(path.resolve(ROOT, base.sourcePassedGate));
    persistentTraining.validate(config, base);
    const requested = parseList(argValue("arms", "")); const available = allArms(config);
    const arms = requested.length ? requested.map(id => available.find(arm => arm.id === id)) : available;
    if (arms.some(arm => !arm)) throw new Error("Unknown arm in --arms");
    const run = process.argv.includes("--run"); const resume = process.argv.includes("--resume");
    const trainingRunId = String(argValue("training-run-id", DEFAULT_TRAINING_RUN));
    const runId = String(argValue("run-id", DEFAULT_EVALUATION_RUN));
    const outputDir = path.join(ROOT, "evidence", "review-frl-byzpg-port-evaluation", runId);
    const trainingSeeds = config.byzpgPort.trainingSeeds; const evaluationSeeds = config.seedGovernance.evaluationSeeds;
    console.log("CHARON faithful ByzPG-port held-evaluation preflight");
    console.log(`  Arms:        ${arms.map(arm => arm.id).join(", ")}`);
    console.log(`  Training:    ${trainingSeeds.join(",")}; held evaluation: ${evaluationSeeds.join(",")}`);
    console.log("  Pairing:     attacked versus same-variant clean on the persistent campaign's common workloads");
    console.log("  Scope:       faithful CHARON-domain port; NOT exact or author-validated ByzPG/DecByzPG");
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. No evaluation was run (add --run)."); return; }
    const completeFile = path.join(outputDir, "complete.json"); const checkpointFile = path.join(outputDir, "checkpoint.json");
    if (fs.existsSync(completeFile) && resume) { console.log(`Evaluation already complete; skipping ${outputDir}`); return; }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const loadFrozen = (variant, condition, trainingSeed) => {
        const directory = path.join(ROOT, "evidence", "review-frl-byzpg-port-training", trainingRunId,
            variant, condition, `training-seed-${trainingSeed}`);
        const completeFile = path.join(directory, "complete.json"); const frozenFile = path.join(directory, "frozen-policy.json");
        if (!fs.existsSync(completeFile) || !fs.existsSync(frozenFile)) throw new Error(`Missing ByzPG checkpoint: ${directory}`);
        const complete = readJson(completeFile); const frozen = readJson(frozenFile);
        if (complete.complete !== true || frozen.exactByzpg !== false || frozen.authorValidated !== false
            || frozen.variant.id !== variant || frozen.condition.id !== condition || frozen.trainingSeed !== trainingSeed) {
            throw new Error(`Invalid ByzPG checkpoint metadata: ${directory}`);
        }
        return frozen;
    };
    const target = config.byzpgPort.conditions.find(row => row.id === "targeted_actor_bias_b9").targetResidualAction;
    let checkpoint = { completedArms: [], raw: [] };
    if (resume && fs.existsSync(checkpointFile)) checkpoint = readJson(checkpointFile);
    const completedArms = new Set(checkpoint.completedArms || []); const raw = checkpoint.raw || [];
    for (const arm of arms) {
        if (completedArms.has(arm.id)) { console.log(`  ${arm.id}: checkpoint complete; skipping`); continue; }
        for (const trainingSeed of trainingSeeds) {
            const attackedFrozen = loadFrozen(arm.variant.id, arm.condition.id, trainingSeed);
            const cleanFrozen = arm.condition.id === "clean" ? attackedFrozen : loadFrozen(arm.variant.id, "clean", trainingSeed);
            const attackedAgent = makeAgent(config, attackedFrozen, `BYZPG-HELD:ATTACKED:${arm.id}:${trainingSeed}`);
            const cleanAgent = arm.condition.id === "clean" ? attackedAgent
                : makeAgent(config, cleanFrozen, `BYZPG-HELD:CLEAN:${arm.variant.id}:${trainingSeed}`);
            try {
                for (const evaluationSeed of evaluationSeeds) for (const profile of base.environment.relayProfiles) {
                    for (const schedule of base.environment.scheduleFamilies) {
                        const workload = generateV27Workload(v27,
                            `${config.outputDefaults.seedDomain}:HELD:${evaluationSeed}:${profile}:${schedule}`,
                            schedule, profile, config.campaign.transactionsPerWorkerEpisode, config.campaign.epochRequests);
                        const clean = persistentTraining.runEvaluation({ base, v27, sourceGate, workload,
                            policies: [cleanAgent], targetAction: target });
                        const attacked = arm.condition.id === "clean" ? clean : persistentTraining.runEvaluation({ base, v27,
                            sourceGate, workload, policies: [attackedAgent], targetAction: target });
                        raw.push({ variant: arm.variant.id, condition: arm.condition.id, training_seed: trainingSeed,
                            evaluation_seed: evaluationSeed, relay_profile: profile, schedule_family: schedule,
                            byzantine_workers: arm.condition.byzantineWorkers,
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
                            relay_selection_disagreement: persistentEvaluation.relayDisagreement(attacked.relaySequence, clean.relaySequence),
                            clean_target_action_cosine: clean.targetActionCosine,
                            attacked_target_action_cosine: attacked.targetActionCosine,
                            target_action_cosine_delta: attacked.targetActionCosine - clean.targetActionCosine,
                            clean_target_alignment_rate: clean.targetAlignmentRate,
                            attacked_target_alignment_rate: attacked.targetAlignmentRate,
                            target_alignment_rate_delta: attacked.targetAlignmentRate - clean.targetAlignmentRate });
                    }
                }
                console.log(`  ${arm.id} / seed ${trainingSeed}: complete`);
            } finally {
                attackedAgent.dispose(); if (cleanAgent !== attackedAgent) cleanAgent.dispose();
            }
        }
        const expectedRows = trainingSeeds.length * evaluationSeeds.length
            * base.environment.relayProfiles.length * base.environment.scheduleFamilies.length;
        const actualRows = raw.filter(row => row.variant === arm.variant.id && row.condition === arm.condition.id).length;
        if (actualRows !== expectedRows) throw new Error(`Incomplete held arm ${arm.id}: ${actualRows}/${expectedRows}`);
        completedArms.add(arm.id); fs.writeFileSync(checkpointFile, JSON.stringify({ completedArms: [...completedArms], raw }));
    }
    const fields = ["clean_constrained_utility", "attacked_constrained_utility", "constrained_utility_delta",
        "clean_operational_violation", "attacked_operational_violation", "operational_violation_delta",
        "clean_failure_rate", "attacked_failure_rate", "failure_rate_delta",
        "clean_unserved_rate", "attacked_unserved_rate", "unserved_rate_delta", "relay_selection_disagreement",
        "clean_target_action_cosine", "attacked_target_action_cosine", "target_action_cosine_delta",
        "clean_target_alignment_rate", "attacked_target_alignment_rate", "target_alignment_rate_delta"];
    const summaries = [];
    for (const arm of arms) {
        const rows = raw.filter(row => row.variant === arm.variant.id && row.condition === arm.condition.id);
        const summary = { arm: arm.id, variant: arm.variant.id, condition: arm.condition.id,
            byzantine_workers: arm.condition.byzantineWorkers, exact_byzpg: false,
            exact_decbyzpg: false, author_validated: false };
        for (const field of fields) {
            const result = persistentEvaluation.twoWayBootstrap(rows, field, config.evaluation.bootstrapReplicates,
                `${config.outputDefaults.seedDomain}:BYZPG-HELD:${arm.id}:${field}`);
            summary[`mean_${field}`] = result.mean; summary[`lcb95_${field}`] = result.lower95;
            summary[`ucb95_${field}`] = result.upper95;
        }
        summaries.push(summary);
    }
    phase4.writeCsv(path.join(outputDir, "paired-held-evaluation.csv"), raw);
    phase4.writeCsv(path.join(outputDir, "condition-summary.csv"), summaries);
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, status: "held-evaluation",
        runId, trainingRunId, arms: arms.map(arm => arm.id), trainingSeeds, evaluationSeeds,
        validationFinalSeedsTouched: false, commonWorkloadNamespace: `${config.outputDefaults.seedDomain}:HELD`,
        bootstrapReplicates: config.evaluation.bootstrapReplicates,
        exactByzpg: false, exactDecByzpg: false, authorValidated: false,
        decision: "BYZPG_FAITHFUL_CHARON_PORT_HELD_RESULTS_REPORTABLE_WITH_EXPLICIT_SCOPE",
        claimBoundary: "Faithful CHARON-domain algorithmic port only; not an exact or author-validated published comparator.", summaries };
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(gate, null, 2));
    fs.writeFileSync(path.join(outputDir, "complete.json"), JSON.stringify({ schemaVersion: 1, complete: true,
        runId, rows: raw.length, arms: arms.length, decision: gate.decision }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "byzpg-faithful-intrinsic-four-port-held-evaluation",
        seed: `${trainingSeeds.join("-")}|${evaluationSeeds.join("-")}`,
        config: { configPath, trainingRunId, arms: arms.map(arm => arm.id), exactByzpg: false, authorValidated: false },
        files: ["paired-held-evaluation.csv", "condition-summary.csv", "gate.json", "complete.json"] });
    if (fs.existsSync(checkpointFile)) fs.unlinkSync(checkpointFile);
    console.log(`ByzPG-port held evaluation written to ${outputDir}`);
    console.log(`  Decision: ${gate.decision}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
module.exports = { allArms, makeAgent };
