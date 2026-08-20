#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const childProcess = require("child_process");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { runFrozenV28ActorEpisode } = require("./lib/v28-cumulative-sac-environment");
const { simulateInstrumentedPolicy } = require("./lib/review-phase3-causal");
const { deterministicWorkerOrder, applyByzantineAttack } = require("./lib/byzantine-model-attacks");
const { aggregateFlat } = require("./lib/tensor-aggregation");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase11-final-statistical-expansion-v1.json");
const DEFAULT_RUNTIME = path.join(ROOT, "configs", "review-phase11-charon-federation-v1.json");
const METRICS = ["constrainedUtility", "aggregateOperationalViolation", "meanSecurityScore",
    "meanLatencyScore", "meanCostScore", "meanLoadScore", "meanReliabilityScore", "failureRate",
    "failureCount", "unservedRate", "unservedCount", "meanCostGwei", "meanE2eMs", "p95E2eMs",
    "costBudgetOvershoot", "riskBudgetExcess"];

function arg(name, fallback = null) { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; }
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256Buffer(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function sha256File(file) { return sha256Buffer(fs.readFileSync(file)); }
function readJsonLines(file) { return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse) : []; }
function appendJsonLine(file, row) { fs.appendFileSync(file, JSON.stringify(row) + "\n"); }
function writeJsonLinesAtomic(file, rows) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, rows.map(row => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : ""));
    fs.renameSync(temporary, file);
}
function mergeJsonLineCheckpoints(target, sources) {
    const merged = new Map();
    for (const file of [target, ...sources]) for (const row of readJsonLines(file)) {
        if (typeof row.key !== "string" || !row.key) throw new Error(`Checkpoint row without key: ${file}`);
        const encoded = JSON.stringify(row);
        if (merged.has(row.key) && JSON.stringify(merged.get(row.key)) !== encoded) {
            throw new Error(`Conflicting checkpoint row for ${row.key}`);
        }
        merged.set(row.key, row);
    }
    const rows = [...merged.values()].sort((a, b) => a.key.localeCompare(b.key));
    writeJsonLinesAtomic(target, rows);
    return rows;
}
function runEvaluationShard(script, args, label) {
    return new Promise((resolve, reject) => {
        const child = childProcess.spawn(process.execPath, [script, ...args], {
            cwd: ROOT, windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
        });
        child.stdout.on("data", chunk => process.stdout.write(`[${label}] ${chunk}`));
        child.stderr.on("data", chunk => process.stderr.write(`[${label}] ${chunk}`));
        child.on("error", reject);
        child.on("exit", code => code === 0 ? resolve() : reject(new Error(`${label} exited with code ${code}`)));
    });
}
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function quantile(sorted, p) { return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1))))]; }
function csv(file, rows) {
    if (!rows.length) return; const columns = Object.keys(rows[0]);
    const enc = value => { const text = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(c => enc(row[c])).join(","))].join("\n") + "\n");
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function buildShortlist(phase3, gate) {
    const rows = readJsonLines(path.resolve(ROOT, phase3.sourceFiniteDirectory, "static-tuning-checkpoint.jsonl"))
        .sort((a, b) => b.meanConstrainedUtility - a.meanConstrainedUtility || a.candidateId - b.candidateId);
    const unique = new Map(); for (const row of rows.slice(0, 32)) unique.set(weightKey(row.weights), row.weights);
    unique.set(weightKey(gate.bestStatic.weights), gate.bestStatic.weights);
    for (const row of gate.regimeOptima) unique.set(weightKey(row.weights), row.weights);
    return [...unique.values()];
}
function agentOptions(runtime, model, seed) {
    const t = runtime.training; return { seed, rng: seedrandom(String(seed)), stateSize: runtime.environment.stateDimension,
        actionDimension: runtime.action.stochasticDimension, actorHiddenUnits: model.actorArchitecture.slice(1, -1),
        criticHiddenUnits: t.criticHiddenUnits, actorLearningRate: t.actorLearningRate,
        criticLearningRate: t.criticLearningRate, discountFactor: t.discountFactorPerEpoch,
        batchSize: t.batchSize, replayCapacity: t.replayCapacity, warmupTransitions: t.replayWarmupTransitions,
        gradientStepsPerTransition: t.updateToDataRatio, targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning, initialAlpha: t.initialTemperatureAlpha,
        targetEntropy: t.targetEntropy, alphaLearningRate: t.alphaLearningRate,
        logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] };
}
function validateActor(model, seed, prefix) {
    const hash = sha256Buffer(Buffer.from(Float64Array.from(model.flatActor).buffer));
    if (model.algorithmSeed !== seed || model.actorArchitecture?.join(",") !== "26,128,128,8"
        || model.actorParameterCount !== 21000 || model.flatActor?.length !== 21000
        || model.actionSemantics?.mappingId !== "intrinsic_four"
        || !String(model.protocolVersion).startsWith(prefix) || model.actorSha256 !== hash) {
        throw new Error(`Phase-11 frozen actor integrity mismatch: ${seed}`);
    }
}
function runActor(runtime, v27, sourceGate, workload, model, seed, gateEnabled = true) {
    const selectedRuntime = structuredClone(runtime); selectedRuntime.safetyShield.enabled = gateEnabled;
    const agent = new SACResidualAgentV28(agentOptions(selectedRuntime, model, seed));
    try { agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
        return runFrozenV28ActorEpisode({ config: selectedRuntime, v27Protocol: v27, sourceGate, workload, agent });
    } finally { agent.dispose(); }
}
function fields(result) {
    const row = {}; for (const metric of METRICS) row[metric] = Number(result[metric]);
    if (!Object.values(row).every(Number.isFinite)) throw new Error("Non-finite Phase-11 endpoint");
    row.safetyVetoRate = mean((result.decisions ?? []).map(d => Number(d.vetoed)));
    return row;
}
function loadTensorMatrix(seedDir) {
    const metadata = readJson(path.join(seedDir, "terminal-local-tensors.json"));
    const buffer = fs.readFileSync(path.join(seedDir, "terminal-local-tensors.f64"));
    if (sha256Buffer(buffer) !== metadata.fileSha256 || buffer.byteLength !== metadata.rows * metadata.columns * 8) {
        throw new Error(`Terminal local tensor checksum/shape mismatch: ${seedDir}`);
    }
    const values = new Float64Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 8); const rows = [];
    for (let r = 0; r < metadata.rows; r++) rows.push(Float64Array.from(values.slice(r * metadata.columns, (r + 1) * metadata.columns)));
    return { metadata, anchor: rows[metadata.anchorRow], models: rows.slice(metadata.workerRowStart) };
}
function relayDisagreement(left, right) {
    if (left.length !== right.length) throw new Error("Relay sequences have unequal lengths");
    return mean(left.map((value, index) => Number(value !== right[index])));
}
function sampleVariance(values) {
    if (values.length < 2) return 0; const center = mean(values);
    return values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1);
}
function varianceComponents(rows, actorSeeds, workloadSeeds) {
    const selected = rows.filter(row => row.policy === "charon");
    const actorMeans = actorSeeds.map(seed => mean(selected.filter(row => row.actor_seed === seed)
        .map(row => row.constrainedUtility)));
    const workloadMeans = workloadSeeds.map(seed => mean(selected.filter(row => row.workload_seed === seed)
        .map(row => row.constrainedUtility)));
    return { actorMeanVariance: sampleVariance(actorMeans), workloadMeanVariance: sampleVariance(workloadMeans),
        actorMeans, workloadMeans };
}
function operationalInterpretation(policyRows, target = 0.003) {
    const charon = policyRows.filter(row => row.policy === "charon");
    const lookup = new Map(policyRows.map(row => [`${row.policy}|${row.actor_seed}|${row.workload_seed}|${row.schedule}|${row.profile}`, row]));
    const comparators = ["continuous_refined_static", "finite_causal_mpc", "byzpg_inspired"];
    const candidates = [];
    for (const left of charon) for (const policy of comparators) {
        const right = lookup.get(`${policy}|${left.actor_seed}|${left.workload_seed}|${left.schedule}|${left.profile}`);
        if (!right) continue; const utility = left.constrainedUtility - right.constrainedUtility;
        if (Math.abs(utility) < 1e-9) continue; const high = utility > 0 ? left : right, low = utility > 0 ? right : left;
        const scale = target / Math.abs(utility);
        candidates.push({ distance: Math.abs(Math.abs(utility) - target), comparator: policy,
            failed_requests_per_1600: (low.failureRate - high.failureRate) * 1600 * scale,
            unserved_requests_per_1600: (low.unservedRate - high.unservedRate) * 1600 * scale,
            p95_e2e_ms: (low.p95E2eMs - high.p95E2eMs) * scale,
            mean_cost_gwei: (low.meanCostGwei - high.meanCostGwei) * scale,
            aggregate_operational_violation: (low.aggregateOperationalViolation - high.aggregateOperationalViolation) * scale,
            cost_budget_overshoot: (low.costBudgetOvershoot - high.costBudgetOvershoot) * scale,
            risk_budget_excess: (low.riskBudgetExcess - high.riskBudgetExcess) * scale });
    }
    const selected = candidates.sort((a, b) => a.distance - b.distance).slice(0, Math.min(100, candidates.length));
    const summary = {}; const fields = Object.keys(selected[0] ?? {}).filter(key => !["distance", "comparator"].includes(key));
    for (const field of fields) { const values = selected.map(row => row[field]).sort((a, b) => a - b);
        summary[field] = { median: quantile(values, .5), lower95: quantile(values, .025), upper95: quantile(values, .975) }; }
    return { targetAbsoluteUtilityDifference: target, selectedPairs: selected.length,
        selection: "100_nearest_matched_policy_pairs_then_linear_scaling", notUniversalConversion: true, summary };
}
function bootstrapTwoWay(rows, actorSeeds, workloadSeeds, left, right, confidence, replicates, label) {
    const cellGroups = [...new Set(rows.map(row => `${row.workload_seed}|${row.schedule}|${row.profile}`))];
    const lookup = new Map(rows.map(row => [`${row.policy}|${row.actor_seed}|${row.workload_seed}|${row.schedule}|${row.profile}`, row.constrainedUtility]));
    const matrix = actorSeeds.map(actor => workloadSeeds.map(workload => {
        const cells = cellGroups.filter(key => key.startsWith(`${workload}|`));
        return mean(cells.map(key => { const [, schedule, profile] = key.split("|");
            const l = lookup.get(`${left}|${actor}|${workload}|${schedule}|${profile}`);
            const rightActor = right === "charon_no_gate" ? actor : actor;
            const r = lookup.get(`${right}|${rightActor}|${workload}|${schedule}|${profile}`);
            if (!Number.isFinite(l) || !Number.isFinite(r)) throw new Error(`Incomplete Phase-11 contrast ${left}-${right}`);
            return l - r; }));
    }));
    const rng = seedrandom(`PHASE11-BOOT:${label}`), estimates = [];
    for (let n = 0; n < replicates; n++) { let total = 0;
        for (let a = 0; a < actorSeeds.length; a++) { const ar = Math.floor(rng() * actorSeeds.length);
            for (let w = 0; w < workloadSeeds.length; w++) total += matrix[ar][Math.floor(rng() * workloadSeeds.length)]; }
        estimates.push(total / (actorSeeds.length * workloadSeeds.length)); }
    estimates.sort((a, b) => a - b); const alpha = (1 - confidence) / 2;
    return { estimate: mean(matrix.flat()), lower: quantile(estimates, alpha), upper: quantile(estimates, 1 - alpha), confidence };
}
async function main() {
    const shouldRun = process.argv.includes("--run"), smoke = process.argv.includes("--smoke");
    let resume = process.argv.includes("--resume");
    const workerShard = process.argv.includes("--worker-shard");
    const computeOnly = process.argv.includes("--compute-only");
    const configPath = path.resolve(arg("config", DEFAULT_CONFIG));
    const runtimePath = path.resolve(arg("runtime-config", DEFAULT_RUNTIME));
    const config = readJson(configPath);
    const runtime = loadProtocolConfig(runtimePath, ROOT);
    const v27 = readJson(path.resolve(ROOT, runtime.sourceGateProtocol)); const sourceGate = readJson(path.resolve(ROOT, runtime.sourcePassedGate));
    const phase3 = readJson(path.resolve(ROOT, config.sourceBindings.causalConfig.file));
    const finiteGate = readJson(path.resolve(ROOT, phase3.sourceFiniteGate)); const shortlist = buildShortlist(phase3, finiteGate);
    if (shortlist.length !== 38 || config.comparators.causalPrimary.id !== "finite_causal_mpc"
        || config.comparators.causalSecondary.controlsGoNoGo !== false
        || config.comparators.learned.exactByzPG !== false
        || config.comparators.learned.implementationEquivalenceEstablished !== false) throw new Error("Phase-11 protocol lock changed");
    for (const binding of Object.values(config.implementationBindings)) {
        if (sha256File(path.resolve(ROOT, binding.file)) !== binding.sha256) {
            throw new Error(`Phase-11 implementation binding changed: ${binding.file}`);
        }
    }
    const actorSeeds = smoke ? [7192] : config.seedGovernance.federationSeeds;
    const learnedSeeds = smoke ? [7193] : config.seedGovernance.learnedBaselineTrainingSeeds;
    const allWorkloadSeeds = smoke ? [7194] : config.seedGovernance.evaluationSeeds;
    const shardCount = Number(arg("shard-count", 1));
    const shardIndex = Number(arg("shard-index", 0));
    if (!Number.isInteger(shardCount) || shardCount < 1 || !Number.isInteger(shardIndex)
        || shardIndex < 0 || shardIndex >= shardCount) throw new Error("Invalid evaluation shard assignment");
    const workloadSeeds = workerShard
        ? allWorkloadSeeds.filter((_, index) => index % shardCount === shardIndex)
        : allWorkloadSeeds;
    const schedules = smoke ? config.evaluation.scheduleFamilies.slice(0, 1) : config.evaluation.scheduleFamilies;
    const profiles = smoke ? config.evaluation.relayProfiles.slice(0, 1) : config.evaluation.relayProfiles;
    const transactions = smoke ? 200 : config.evaluation.transactionsPerCell;
    const replicates = smoke ? 500 : config.statistics.replicates;
    const learnedConfig = readJson(path.join(ROOT, "configs", "review-phase11-byzpg-inspired-rfa-sac-v1.json"));
    const charonRoot = path.resolve(arg("charon-dir", path.join(ROOT, "evidence", runtime.outputDefaults.trainingFolder,
        smoke ? runtime.outputDefaults.smokeTrainingRunId : runtime.outputDefaults.trainingRunId)));
    const learnedRoot = path.resolve(arg("learned-dir", path.join(ROOT, "evidence", learnedConfig.outputDefaults.trainingFolder,
        smoke ? learnedConfig.outputDefaults.smokeTrainingRunId : learnedConfig.outputDefaults.trainingRunId)));
    const runId = arg("run-id", smoke ? config.output.smokeEvaluationRunId : config.output.evaluationRunId);
    const outputDir = path.resolve(arg("output-dir", path.join(ROOT, "evidence", config.output.evaluationFolder, runId)));
    const actors = actorSeeds.map(seed => { const model = readJson(path.join(charonRoot, `algorithm-seed-${seed}`, "frozen-actor.json"));
        validateActor(model, seed, "review-phase11-intrinsic-four-final-v1"); return { seed, model }; });
    const learned = learnedSeeds.map(seed => { const model = readJson(path.join(learnedRoot, `algorithm-seed-${seed}`, "frozen-actor.json"));
        validateActor(model, seed, "review-phase11-intrinsic-four-byzpg-inspired-rfa-sac-v1");
        if (model.baselineMetadata?.exactPublishedReproduction !== false || model.baselineMetadata?.authorValidated !== false) throw new Error("ByzPG scope changed");
        return { seed, model }; });
    console.log(`CHARON Phase-11 ${smoke ? "end-to-end smoke" : "final statistical expansion"} preflight`);
    console.log(`  CHARON actors: ${actorSeeds.join(",")}; learned: ${learnedSeeds.join(",")}`);
    console.log(`  Workloads: ${workloadSeeds.join(",")}; cells/seed=${schedules.length * profiles.length}; transactions=${transactions}`);
    if (workerShard) console.log(`  Worker shard: ${shardIndex + 1}/${shardCount}; compute-only=${computeOnly}`);
    console.log("  Primary causal comparator: frozen 38-target finite MPC");
    console.log("  Secondary causal diagnostic: objective-matched equal-transition optimizer");
    console.log("  Learned baseline: ByzPG-inspired; not exact, not author validated");
    console.log(`  Output: ${outputDir}`);
    if (!shouldRun) { console.log("Preflight passed. No evaluation was run (add --run)."); return; }
    const requestedParallelism = Math.max(1, Number(arg("parallelism", config.evaluation.parallelism ?? 1)));
    if (!workerShard && !smoke && requestedParallelism > 1) {
        const effectiveParallelism = Math.min(requestedParallelism, allWorkloadSeeds.length);
        const shardRoot = path.join(outputDir, "shards");
        fs.mkdirSync(shardRoot, { recursive: true });
        console.log(`  Parallel evaluation: ${effectiveParallelism} workload-seed shards`);
        const script = path.resolve(__filename);
        const shardDirectories = Array.from({ length: effectiveParallelism }, (_, index) =>
            path.join(shardRoot, `shard-${index + 1}-of-${effectiveParallelism}`));
        const shardResults = await Promise.allSettled(shardDirectories.map((directory, index) => runEvaluationShard(script, [
            "--config", configPath, "--runtime-config", runtimePath, "--run", "--resume",
            "--worker-shard", "--compute-only", "--shard-index", String(index),
            "--shard-count", String(effectiveParallelism), "--output-dir", directory
        ], `evaluation-${index + 1}/${effectiveParallelism}`)));
        const shardFailures = shardResults.filter(result => result.status === "rejected");
        if (shardFailures.length) throw new Error(`Phase-11 evaluation shard failure(s): ${shardFailures.map(result => result.reason.message).join("; ")}`);
        fs.mkdirSync(outputDir, { recursive: true });
        mergeJsonLineCheckpoints(path.join(outputDir, "cell-checkpoint.jsonl"),
            shardDirectories.map(directory => path.join(directory, "cell-checkpoint.jsonl")));
        mergeJsonLineCheckpoints(path.join(outputDir, "robustness-checkpoint.jsonl"),
            shardDirectories.map(directory => path.join(directory, "robustness-checkpoint.jsonl")));
        resume = true;
        console.log("  Evaluation shards merged; running one canonical statistical analysis pass");
    }
    fs.mkdirSync(outputDir, { recursive: true }); const cellFile = path.join(outputDir, "cell-checkpoint.jsonl");
    if (!resume && fs.existsSync(cellFile)) throw new Error(`Refusing to overwrite ${cellFile}`);
    const existing = readJsonLines(cellFile); const done = new Set(existing.map(row => row.key)); const rows = [...existing];
    for (let wi = 0; wi < workloadSeeds.length; wi++) for (const schedule of schedules) for (const profile of profiles) {
        const workloadSeed = workloadSeeds[wi]; const keyBase = `${workloadSeed}|${schedule}|${profile}`;
        const workload = generateV27Workload(v27, workloadSeed, schedule, profile, transactions, config.evaluation.epochRequests);
        let comparator = null; const comparatorKey = `comparators|${keyBase}`;
        if (!done.has(comparatorKey)) {
            const common = { protocol: v27, workload, initialWeights: phase3.initialWeights };
            const staticResult = simulateInstrumentedPolicy({ ...common, initialWeights: config.comparators.static.weights,
                policyName: "continuous_static" });
            const finite = simulateInstrumentedPolicy({ ...common, policyName: "finite_causal_mpc", candidateTargets: shortlist });
            const objective = simulateInstrumentedPolicy({ ...common, policyName: "objective_equal_transitions",
                objectiveMode: "equal_transitions", finiteBudgets: finite.decisions, objectiveSteps: phase3.objectiveMatchedSearch.stepSchedule });
            comparator = { key: comparatorKey, workload_seed: workloadSeed, schedule, profile,
                static: fields(staticResult), finite: fields(finite), objective: fields(objective),
                finiteRelay: finite.relaySequence, objectiveRelay: objective.relaySequence,
                finiteDecisions: finite.decisions, objectiveDecisions: objective.decisions,
                equalTransitionBudget: finite.simulatorTransitions === objective.simulatorTransitions };
            if (!comparator.equalTransitionBudget) throw new Error(`Causal comparator transition accounting changed: ${keyBase}; finite=${finite.simulatorTransitions}; objective=${objective.simulatorTransitions}`);
            appendJsonLine(cellFile, comparator); rows.push(comparator); done.add(comparatorKey);
        } else comparator = rows.find(row => row.key === comparatorKey);
        for (let ai = 0; ai < actors.length; ai++) {
            const actor = actors[ai], learnedActor = learned[ai % learned.length]; const key = `policies|${actor.seed}|${keyBase}`;
            if (done.has(key)) continue;
            const charon = runActor(runtime, v27, sourceGate, workload, actor.model, `CHARON:${actor.seed}:${keyBase}`, true);
            const noGate = runActor(runtime, v27, sourceGate, workload, actor.model, `NOGATE:${actor.seed}:${keyBase}`, false);
            const baseline = runActor(runtime, v27, sourceGate, workload, learnedActor.model, `BYZPG:${learnedActor.seed}:${keyBase}`, true);
            const row = { key, actor_seed: actor.seed, learned_seed: learnedActor.seed, workload_seed: workloadSeed, schedule, profile,
                charon: fields(charon), noGate: fields(noGate), learned: fields(baseline),
                charonRelay: charon.relaySequence, noGateRelay: noGate.relaySequence, learnedRelay: baseline.relaySequence,
                charonDecisions: charon.decisions, noGateDecisions: noGate.decisions,
                learnedDecisions: baseline.decisions };
            appendJsonLine(cellFile, row); rows.push(row); done.add(key);
        }
        console.log(`  ${keyBase}: complete`);
    }
    // Terminal-round attack sensitivity is checkpointed independently so workload-seed shards
    // can be merged without changing actor, attack, or aggregation semantics.
    const robustnessFile = path.join(outputDir, "robustness-checkpoint.jsonl");
    if (!resume && fs.existsSync(robustnessFile)) throw new Error(`Refusing to overwrite ${robustnessFile}`);
    const robustnessRows = readJsonLines(robustnessFile);
    const robustnessDone = new Set(robustnessRows.map(row => row.key));
    for (const actor of actors) {
        const seedDir = path.join(charonRoot, `algorithm-seed-${actor.seed}`); const tensor = loadTensorMatrix(seedDir);
        const byzantine = smoke ? 1 : config.terminalRoundRobustness.byzantineWorkers;
        const attackers = deterministicWorkerOrder(tensor.models.length, `PHASE11:${actor.seed}:ATTACKERS`).slice(0, byzantine);
        const cleanFed = aggregateFlat(tensor.models, "fedavg");
        for (const operator of config.terminalRoundRobustness.operators) {
            const strategy = operator === "weiszfeld_10" ? "geometric_median" : "fedavg";
            const options = operator === "weiszfeld_10" ? { iterations: 10, tolerance: 1e-6 } : {};
            const clean = aggregateFlat(tensor.models, strategy, options);
            const cleanModel = { ...actor.model, flatActor: Array.from(clean.slice(0, 21000)),
                actorSha256: sha256Buffer(Buffer.from(clean.slice(0, 21000).buffer)) };
            const attackedModels = new Map(config.terminalRoundRobustness.attacks.map(attack => {
                const poisoned = applyByzantineAttack({ name: attack, models: tensor.models, anchor: tensor.anchor,
                    cleanAggregate: cleanFed, attackerIndices: attackers });
                const attacked = aggregateFlat(poisoned, strategy, options); const attackedActor = attacked.slice(0, 21000);
                return [attack, { ...actor.model, flatActor: Array.from(attackedActor),
                    actorSha256: sha256Buffer(Buffer.from(attackedActor.buffer)) }];
            }));
            for (const workloadSeed of workloadSeeds) for (const schedule of schedules) for (const profile of profiles) {
                const pendingAttacks = config.terminalRoundRobustness.attacks.filter(attack =>
                    !robustnessDone.has(`robustness|${actor.seed}|${operator}|${attack}|${workloadSeed}|${schedule}|${profile}`));
                if (!pendingAttacks.length) continue;
                const workload = generateV27Workload(v27, workloadSeed, schedule, profile, transactions, config.evaluation.epochRequests);
                const cleanResult = runActor(runtime, v27, sourceGate, workload, cleanModel,
                    `ROB-C:${actor.seed}:${operator}:${workloadSeed}:${schedule}:${profile}`, true);
                for (const attack of pendingAttacks) {
                    const key = `robustness|${actor.seed}|${operator}|${attack}|${workloadSeed}|${schedule}|${profile}`;
                    const attackedResult = runActor(runtime, v27, sourceGate, workload, attackedModels.get(attack),
                        `ROB-A:${actor.seed}:${operator}:${attack}:${workloadSeed}:${schedule}:${profile}`, true);
                    const row = { key, actor_seed: actor.seed, workload_seed: workloadSeed, schedule, profile, operator, attack,
                        byzantine_workers: byzantine,
                        utility_delta_attacked_minus_clean: attackedResult.constrainedUtility - cleanResult.constrainedUtility,
                        clean_utility: cleanResult.constrainedUtility, attacked_utility: attackedResult.constrainedUtility,
                        relay_selection_disagreement: relayDisagreement(cleanResult.relaySequence, attackedResult.relaySequence) };
                    appendJsonLine(robustnessFile, row); robustnessRows.push(row); robustnessDone.add(key);
                }
            }
        }
    }
    csv(path.join(outputDir, "terminal-robustness.csv"), robustnessRows);
    if (computeOnly) {
        console.log(`Phase-11 shard computation complete: ${outputDir}`);
        return;
    }
    const policyRows = [];
    for (const row of rows.filter(r => r.key.startsWith("policies|"))) {
        const comparator = rows.find(r => r.key === `comparators|${row.workload_seed}|${row.schedule}|${row.profile}`);
        for (const [policy, values] of [["charon", row.charon], ["charon_no_gate", row.noGate], ["byzpg_inspired", row.learned],
            ["continuous_refined_static", comparator.static], ["finite_causal_mpc", comparator.finite], ["objective_equal_transitions", comparator.objective]]) {
            policyRows.push({ policy, actor_seed: row.actor_seed, learned_seed: row.learned_seed,
                workload_seed: row.workload_seed, schedule: row.schedule, profile: row.profile, ...values });
        }
    }
    csv(path.join(outputDir, "policy-cells.csv"), policyRows);
    const decisionRows = [];
    for (const row of rows.filter(r => r.key.startsWith("policies|"))) {
        for (const [policy, decisions] of [["charon", row.charonDecisions], ["charon_no_gate", row.noGateDecisions],
            ["byzpg_inspired", row.learnedDecisions]]) for (const decision of decisions ?? []) {
            decisionRows.push({ policy, actor_seed: row.actor_seed, learned_seed: row.learned_seed,
                workload_seed: row.workload_seed, schedule: row.schedule, profile: row.profile,
                epoch: decision.epoch, accepted: decision.accepted, vetoed: decision.vetoed,
                hold_expected_score: decision.holdExpectedScore, proposed_expected_score: decision.proposedExpectedScore,
                accepted_delta_l1: decision.acceptedDeltaL1, proposed_weights: decision.proposedWeights,
                accepted_weights: decision.acceptedWeights });
        }
        const comparator = rows.find(r => r.key === `comparators|${row.workload_seed}|${row.schedule}|${row.profile}`);
        for (const [policy, decisions] of [["finite_causal_mpc", comparator.finiteDecisions],
            ["objective_equal_transitions", comparator.objectiveDecisions]]) for (const decision of decisions ?? []) {
            decisionRows.push({ policy, actor_seed: row.actor_seed, learned_seed: "", workload_seed: row.workload_seed,
                schedule: row.schedule, profile: row.profile, epoch: decision.epochIndex,
                accepted: true, vetoed: false, hold_expected_score: "", proposed_expected_score: decision.score,
                accepted_delta_l1: "", proposed_weights: decision.targetWeights, accepted_weights: decision.appliedWeights });
        }
    }
    csv(path.join(outputDir, "policy-decisions.csv"), decisionRows);
    const primaryConfidence = config.statistics.primaryPolicyFamilyConfidenceLevel;
    const contrasts = {
        charon_minus_continuous_refined_static: bootstrapTwoWay(policyRows, actorSeeds, workloadSeeds, "charon", "continuous_refined_static", primaryConfidence, replicates, "static"),
        charon_minus_finite_causal_mpc: bootstrapTwoWay(policyRows, actorSeeds, workloadSeeds, "charon", "finite_causal_mpc", primaryConfidence, replicates, "finite"),
        charon_minus_byzpg_inspired: bootstrapTwoWay(policyRows, actorSeeds, workloadSeeds, "charon", "byzpg_inspired", primaryConfidence, replicates, "learned"),
        charon_minus_objective_equal_transitions: bootstrapTwoWay(policyRows, actorSeeds, workloadSeeds, "charon", "objective_equal_transitions", .95, replicates, "objective"),
        current_gate_minus_no_gate_utility: bootstrapTwoWay(policyRows, actorSeeds, workloadSeeds, "charon", "charon_no_gate", .95, replicates, "gate-utility")
    };
    const gateRiskRows = policyRows.filter(r => r.policy === "charon" || r.policy === "charon_no_gate");
    const gateRisk = bootstrapTwoWay(gateRiskRows, actorSeeds, workloadSeeds, "charon", "charon_no_gate", .95, replicates, "gate-risk");
    // Recompute the risk contrast using the operational-violation endpoint.
    const riskRows = gateRiskRows.map(row => ({ ...row, constrainedUtility: row.aggregateOperationalViolation }));
    const violationContrast = bootstrapTwoWay(riskRows, actorSeeds, workloadSeeds, "charon", "charon_no_gate", .95, replicates, "gate-violation");
    const charonDecisions = decisionRows.filter(row => row.policy === "charon");
    const gateClassification = {
        decisions: charonDecisions.length,
        vetoRate: mean(charonDecisions.map(row => Number(row.vetoed))),
        harmfulAcceptanceRate: mean(charonDecisions.map(row => Number(row.accepted
            && Number(row.proposed_expected_score) < Number(row.hold_expected_score)))),
        beneficialRejectionRate: mean(charonDecisions.map(row => Number(row.vetoed
            && Number(row.proposed_expected_score) > Number(row.hold_expected_score))))
    };
    const rules = config.decisionRules;
    const primaryPass = contrasts.charon_minus_continuous_refined_static.lower > rules.staticSuperiorityAdjustedLowerBound
        && contrasts.charon_minus_finite_causal_mpc.lower >= rules.finiteMpcNonInferiorityAdjustedLowerBound
        && contrasts.charon_minus_byzpg_inspired.lower >= rules.learnedBaselineNonInferiorityAdjustedLowerBound;
    const gatePass = contrasts.current_gate_minus_no_gate_utility.lower >= rules.gateUtilityNonInferiorityLowerBound
        && violationContrast.upper < rules.gateRequiresAtLeastOneRiskUpperBoundBelow;
    const robustness = Object.fromEntries(config.terminalRoundRobustness.operators.map(operator => [operator, {
        meanRelayDisagreement: mean(robustnessRows.filter(r => r.operator === operator).map(r => r.relay_selection_disagreement)),
        meanUtilityDelta: mean(robustnessRows.filter(r => r.operator === operator).map(r => r.utility_delta_attacked_minus_clean)) }]));
    const relayBootstrapRows = robustnessRows.map(row => ({ policy: row.operator, actor_seed: row.actor_seed,
        workload_seed: row.workload_seed, schedule: `${row.schedule}:${row.attack}`, profile: row.profile,
        constrainedUtility: row.relay_selection_disagreement }));
    const firstAttack = config.terminalRoundRobustness.attacks[0];
    const cleanBootstrapRows = robustnessRows.filter(row => row.attack === firstAttack).map(row => ({
        policy: row.operator, actor_seed: row.actor_seed, workload_seed: row.workload_seed,
        schedule: row.schedule, profile: row.profile, constrainedUtility: row.clean_utility }));
    const robustnessContrasts = {
        weiszfeld_minus_fedavg_relay_disagreement: bootstrapTwoWay(relayBootstrapRows, actorSeeds,
            workloadSeeds, "weiszfeld_10", "fedavg", .95, replicates, "robust-relay"),
        weiszfeld_minus_fedavg_clean_utility: bootstrapTwoWay(cleanBootstrapRows, actorSeeds,
            workloadSeeds, "weiszfeld_10", "fedavg", .95, replicates, "robust-clean-utility")
    };
    const robustnessPass = robustnessContrasts.weiszfeld_minus_fedavg_clean_utility.lower
            >= rules.robustnessCleanUtilityLowerBound
        && robustnessContrasts.weiszfeld_minus_fedavg_relay_disagreement.upper
            < rules.robustnessSuperiorityRequiresUpperBoundBelow;
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, smoke,
        seeds: { actors: actorSeeds, learned: learnedSeeds, workloads: workloadSeeds, canonicalSeedsTouched: !smoke },
        causalComparator: { primary: "finite_causal_mpc", shortlistSize: shortlist.length,
            secondary: "objective_equal_transitions", secondaryControlsGoNoGo: false },
        learnedComparator: { label: "ByzPG-inspired robust federated RL baseline", exactByzPG: false,
            exactDecByzPG: false, authorValidated: false, implementationEquivalenceEstablished: false },
        contrasts, varianceComponents: varianceComponents(policyRows, actorSeeds, workloadSeeds),
        operationalInterpretation: operationalInterpretation(policyRows,
            config.operationalInterpretation.targetAbsoluteUtilityDifference),
        gateRisk: { utility: contrasts.current_gate_minus_no_gate_utility,
            aggregateOperationalViolation: violationContrast, classification: gateClassification,
            unusedGeneric: gateRisk },
        terminalRoundRobustness: { operators: robustness, contrasts: robustnessContrasts,
            decisionPass: robustnessPass },
        primaryDecisionPass: primaryPass, empiricalGateDecisionPass: gatePass,
        decision: smoke ? "PHASE11_END_TO_END_SMOKE_PASS"
            : primaryPass && gatePass && robustnessPass ? "PHASE11_FINAL_STATISTICAL_EXPANSION_GO_RESULTS_REPORTABLE"
                : "PHASE11_FINAL_STATISTICAL_EXPANSION_REPORT_AND_NARROW_NO_RETUNING" };
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(gate, null, 2) + "\n");
    console.log(`Phase-11 evidence written to ${outputDir}`);
    console.log(`  CHARON - finite MPC: ${contrasts.charon_minus_finite_causal_mpc.estimate.toFixed(6)} [${contrasts.charon_minus_finite_causal_mpc.lower.toFixed(6)}, ${contrasts.charon_minus_finite_causal_mpc.upper.toFixed(6)}]`);
    console.log(`  CHARON - refined static: ${contrasts.charon_minus_continuous_refined_static.estimate.toFixed(6)}`);
    console.log(`  CHARON - ByzPG-inspired: ${contrasts.charon_minus_byzpg_inspired.estimate.toFixed(6)}`);
    console.log(`  Decision: ${gate.decision}`);
}

if (require.main === module) {
    main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
}
module.exports = { buildShortlist, relayDisagreement, bootstrapTwoWay, mergeJsonLineCheckpoints };
