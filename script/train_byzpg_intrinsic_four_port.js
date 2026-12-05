#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { ByzPGIntrinsicFourAgent, rfaAggregate } = require("./ByzPGIntrinsicFourAgent");
const { V28CumulativeSacEnvironment } = require("./lib/v28-cumulative-sac-environment");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { applyByzantineAttack } = require("./lib/byzantine-model-attacks");
const { deterministicOrder, cosine } = require("./lib/persistent-frl-closure");
const { argValue, writeRunManifest } = require("./lib/experiment");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-frl-baseline-persistent-closure-v1.json");

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256Vector(vector) { return crypto.createHash("sha256")
    .update(Buffer.from(Float64Array.from(vector).buffer)).digest("hex"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function writeCsv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]); const quote = value => {
        const text = String(value ?? ""); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => quote(row[column])).join(","))]
        .join("\n") + "\n");
}
function cellFor(base, worker, iteration) {
    const schedules = base.environment.scheduleFamilies; const profiles = base.environment.relayProfiles;
    const cellCount = schedules.length * profiles.length; const cell = (worker + iteration - 1) % cellCount;
    return { schedule: schedules[cell % schedules.length], profile: profiles[Math.floor(cell / schedules.length)] };
}
function validate(config, base, lock) {
    const port = config.byzpgPort;
    if (config.status !== "predeclared-before-closure-outcomes" || port.notExactOrAuthorValidated !== true
        || config.claims.exactByzpgInCharon !== false || config.claims.authorValidatedPort !== false) {
        throw new Error("ByzPG port scope labels changed");
    }
    if (base.action.mappingId !== "intrinsic_four" || base.action.stochasticDimension !== 4
        || port.stateDimension !== 26 || port.intrinsicActionDimension !== 4
        || port.rfaIterations !== 8 || port.rfaNu !== 0.1 || port.largeBatchProbability !== 0.2) {
        throw new Error("ByzPG port frozen invariants changed");
    }
    if (lock.commit !== "e023935b27ccdeff66ec3b184420da6efde70c5b") {
        throw new Error("Unexpected ByzPG upstream commit");
    }
}
function collectTrajectory({ agent, base, v27, sourceGate, seed, schedule, profile, transactions, epochRequests }) {
    const workload = generateV27Workload(v27, seed, schedule, profile, transactions, epochRequests);
    const environment = new V28CumulativeSacEnvironment({ config: base, v27Protocol: v27, sourceGate, workload });
    let state = environment.reset().state; const trajectory = { states: [], actions: [], rewards: [] };
    while (true) {
        const action = agent.act(state, { deterministic: false }); const transition = environment.step(action);
        trajectory.states.push(Array.from(state)); trajectory.actions.push(Array.from(action.residualAction));
        trajectory.rewards.push(Number(transition.reward)); state = transition.nextState;
        if (transition.done) break;
    }
    return { trajectory, result: environment.result() };
}
function targetedGradientAttack(gradients, attackerIndices, target, scale) {
    const attackers = new Set(attackerIndices); const dimension = gradients[0].length;
    const honest = gradients.filter((_, index) => !attackers.has(index));
    const honestNorms = honest.map(vector => Math.sqrt(Array.from(vector).reduce((sum, value) => sum + value * value, 0)))
        .sort((a, b) => a - b);
    const medianNorm = honestNorms[Math.floor(honestNorms.length / 2)] || 1;
    return gradients.map((gradient, worker) => {
        if (!attackers.has(worker)) return gradient;
        const attacked = Float64Array.from(gradient); const biasOffset = dimension - target.length;
        for (let coordinate = 0; coordinate < target.length; coordinate++) {
            // Adam minimizes the loss, so a negative target gradient pushes the output bias toward target.
            attacked[biasOffset + coordinate] = -scale * medianNorm * target[coordinate] / Math.sqrt(target.length);
        }
        return attacked;
    });
}
function attackGradients(condition, gradients, attackerIndices) {
    if (!attackerIndices.length || condition.id === "clean") return gradients;
    if (condition.attack === "targeted_actor_bias") return targetedGradientAttack(gradients, attackerIndices,
        condition.targetResidualAction, condition.biasScale);
    const zero = new Float64Array(gradients[0].length); const clean = rfaAggregate(gradients, 8, 0.1);
    return applyByzantineAttack({ name: condition.attack, models: gradients, anchor: zero,
        cleanAggregate: clean, attackerIndices, normalizedScale: condition.normalizedScale });
}
function evaluate({ agent, base, v27, sourceGate, seed, transactions, epochRequests, target }) {
    const rows = [];
    for (const profile of base.environment.relayProfiles) for (const schedule of base.environment.scheduleFamilies) {
        const workload = generateV27Workload(v27, `${seed}:${profile}:${schedule}`, schedule, profile,
            transactions, epochRequests);
        const environment = new V28CumulativeSacEnvironment({ config: base, v27Protocol: v27, sourceGate, workload });
        let state = environment.reset().state; let targetCosine = 0; let decisions = 0;
        while (true) {
            const action = agent.act(state, { deterministic: true }); targetCosine += cosine(action.residualAction, target);
            decisions++; const transition = environment.step(action); state = transition.nextState;
            if (transition.done) break;
        }
        const result = environment.result(); rows.push({ relay_profile: profile, schedule_family: schedule,
            constrained_utility: result.constrainedUtility,
            aggregate_operational_violation: result.aggregateOperationalViolation,
            failure_rate: result.failureRate, unserved_rate: result.unservedRate,
            target_action_cosine: targetCosine / decisions });
    }
    return rows;
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const base = loadProtocolConfig(path.resolve(ROOT, config.sourceBaseProtocol), ROOT);
    const v27 = readJson(path.resolve(ROOT, config.sourceV27Protocol));
    const sourceGate = readJson(path.resolve(ROOT, base.sourcePassedGate));
    const lock = readJson(path.resolve(ROOT, config.upstreamByzpgLock)); validate(config, base, lock);
    const smoke = process.argv.includes("--smoke"); const run = process.argv.includes("--run");
    const port = config.byzpgPort; const variantId = String(argValue("variant", port.variants[0].id));
    const conditionId = String(argValue("condition", "clean"));
    const variant = port.variants.find(row => row.id === variantId); const condition = port.conditions.find(row => row.id === conditionId);
    if (!variant || !condition) throw new Error("Unknown --variant or --condition");
    const seed = Number(argValue("training-seed", smoke ? port.smokeSeed : port.trainingSeeds[0]));
    if (!smoke && !port.trainingSeeds.includes(seed)) throw new Error("ByzPG port seed firewall changed");
    const workersCount = smoke ? 6 : config.campaign.workers;
    const N = smoke ? 2 : variant.largeBatchN; const B = smoke ? 1 : variant.smallBatchB;
    const maximumTrajectories = smoke ? 3 : variant.maximumTrajectoriesPerWorker;
    const transactions = smoke ? 300 : config.campaign.transactionsPerWorkerEpisode;
    const runId = String(argValue("run-id", smoke ? "intrinsic-four-byzpg-port-smoke-01" : "intrinsic-four-byzpg-port-development-01"));
    const outputDir = path.join(ROOT, "evidence", "review-frl-byzpg-port-training", runId,
        variant.id, condition.id, `training-seed-${seed}`);
    console.log("CHARON faithful ByzPG intrinsic-four port preflight");
    console.log(`  Upstream:    ${lock.repository}@${lock.commit}`);
    console.log(`  Variant:     ${variant.id}; N=${N}; B=${B}; p=${port.largeBatchProbability}; max trajectories=${maximumTrajectories}`);
    console.log(`  Condition:   ${condition.id}; workers=${workersCount}; Byzantine=${smoke && condition.byzantineWorkers ? 2 : condition.byzantineWorkers}`);
    console.log("  Scope:       faithful CHARON-domain port; NOT exact or author-validated ByzPG/DecByzPG");
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. No training was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const agents = Array.from({ length: workersCount }, (_, worker) => new ByzPGIntrinsicFourAgent({
        stateSize: port.stateDimension, actionDimension: port.intrinsicActionDimension,
        hiddenUnits: port.policyHiddenUnits, learningRate: port.learningRate, fixedStd: port.fixedGaussianStd,
        gamma: port.discountFactor, seed: `BYZPG-PORT:${seed}:W${worker}` }));
    const common = agents[0].extractParameters(); agents.slice(1).forEach(agent => agent.restoreParameters(common));
    const faultBudget = smoke && condition.byzantineWorkers ? 2 : condition.byzantineWorkers;
    const attackers = deterministicOrder(workersCount, `BYZPG-PORT:${seed}:ATTACKERS`).slice(0, faultBudget);
    const rng = seedrandom(`BYZPG-PORT:${seed}:BRANCH`); const rows = []; let trajectoriesUsed = 0; let iteration = 0;
    const started = process.hrtime.bigint();
    try {
        while (trajectoriesUsed < maximumTrajectories) {
            iteration++; const large = iteration === 1 || rng() < port.largeBatchProbability;
            const batch = Math.min(large ? N : B, maximumTrajectories - trajectoriesUsed);
            const gradients = []; const utilities = [];
            for (let worker = 0; worker < workersCount; worker++) {
                const trajectories = []; const workerUtilities = []; const cell = cellFor(base, worker, iteration);
                for (let item = 0; item < batch; item++) {
                    const collected = collectTrajectory({ agent: agents[worker], base, v27, sourceGate,
                        seed: `BYZPG-PORT:${seed}:I${iteration}:W${worker}:T${item}`,
                        schedule: cell.schedule, profile: cell.profile, transactions,
                        epochRequests: config.campaign.epochRequests });
                    trajectories.push(collected.trajectory); workerUtilities.push(collected.result.constrainedUtility);
                }
                gradients.push(large ? agents[worker].largeEstimate(trajectories) : agents[worker].smallEstimate(trajectories));
                utilities.push(mean(workerUtilities));
            }
            const submitted = attackGradients(condition, gradients, attackers);
            const aggregate = rfaAggregate(submitted, port.rfaIterations, port.rfaNu);
            agents.forEach(agent => agent.applyGradient(aggregate));
            const synchronized = agents[0].extractParameters(); agents.slice(1).forEach(agent => agent.restoreParameters(synchronized));
            trajectoriesUsed += batch;
            rows.push({ training_seed: seed, variant: variant.id, condition: condition.id, iteration,
                branch: large ? "large" : "small", trajectories_per_worker: batch,
                cumulative_trajectories_per_worker: trajectoriesUsed, workers: workersCount,
                byzantine_workers: faultBudget, mean_worker_utility: mean(utilities),
                aggregate_gradient_l2: Math.sqrt(Array.from(aggregate).reduce((sum, value) => sum + value * value, 0)),
                actor_sha256: sha256Vector(synchronized) });
            console.log(`  iteration ${iteration}: ${large ? "large" : "small"} batch=${batch}; trajectories=${trajectoriesUsed}/${maximumTrajectories}`);
        }
        const finalParameters = agents[0].extractParameters();
        const target = port.conditions.find(row => row.id === "targeted_actor_bias_b9").targetResidualAction;
        const evaluation = evaluate({ agent: agents[0], base, v27, sourceGate,
            seed: `BYZPG-PORT:EVAL:${seed}`, transactions, epochRequests: config.campaign.epochRequests, target });
        writeCsv(path.join(outputDir, "iterations.csv"), rows); writeCsv(path.join(outputDir, "evaluation.csv"), evaluation);
        fs.writeFileSync(path.join(outputDir, "frozen-policy.json"), JSON.stringify({ schemaVersion: 1,
            protocolVersion: config.protocolVersion, baselineLabel: port.label, exactByzpg: false,
            exactDecByzpg: false, authorValidated: false, upstreamRepository: lock.repository,
            upstreamCommit: lock.commit, variant, condition, trainingSeed: seed,
            actorArchitecture: [port.stateDimension, ...port.policyHiddenUnits, port.intrinsicActionDimension],
            actorShapes: agents[0].shapes, actorParameters: finalParameters.length,
            actorSha256: sha256Vector(finalParameters), flatActor: Array.from(finalParameters) }, null, 2));
        fs.writeFileSync(path.join(outputDir, "complete.json"), JSON.stringify({ schemaVersion: 1, complete: true,
            smoke, trainingSeed: seed, variant: variant.id, condition: condition.id,
            elapsedSeconds: Number(process.hrtime.bigint() - started) / 1e9,
            decision: "BYZPG_FAITHFUL_CHARON_PORT_CONDITION_COMPLETE" }, null, 2));
        writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "byzpg-faithful-intrinsic-four-port",
            seed, config: { configPath, variant, condition, exactByzpg: false, authorValidated: false },
            files: ["iterations.csv", "evaluation.csv", "frozen-policy.json", "complete.json"] });
        console.log(`Faithful ByzPG port evidence written to ${outputDir}`);
    } finally { agents.forEach(agent => agent.dispose()); }
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
module.exports = { validate, collectTrajectory, targetedGradientAttack, attackGradients, cellFor };
