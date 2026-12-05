#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { loadProtocolConfig } = require("./lib/protocol-config");
const {
    generateV27Workload, emptyAccounting, addEvaluation, endpoint, requestEvaluation,
} = require("./lib/v27-governance-gate0");
const { chooseRelayV2, executeRouteV2 } = require("./lib/scenario1-v2");
const { moveTowardWeights } = require("./lib/v24-constrained-headroom");
const { V28CumulativeSacEnvironment } = require("./lib/v28-cumulative-sac-environment");
const { buildCausalPrototypes, expectedBatch } = require("./lib/review-phase3-causal");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-a2-equal-compute-v1.json");

function arg(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index < 0 ? fallback : process.argv[index + 1];
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function readJsonLines(file) {
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse) : [];
}
function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function sha256File(file) { return sha256(fs.readFileSync(file)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function percentile(values, probability) {
    if (!values.length) return 0;
    const sorted = [...values].sort((left, right) => left - right);
    const position = (sorted.length - 1) * probability;
    const lower = Math.floor(position), upper = Math.ceil(position);
    return lower === upper ? sorted[lower] : sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function relayDisagreement(left, right) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return 1;
    return mean(left.map((value, index) => Number(value !== right[index])));
}
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const text = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => encode(row[column])).join(","))].join("\n") + "\n");
}
function readSimpleCsv(file) {
    const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
    const columns = lines.shift().split(",");
    return lines.map(line => Object.fromEntries(line.split(",").map((value, index) => {
        const numeric = Number(value);
        return [columns[index], value !== "" && Number.isFinite(numeric) ? numeric : value];
    })));
}
function appendJsonLine(file, row) { fs.appendFileSync(file, JSON.stringify(row) + "\n"); }

function buildShortlist(phase3, gate) {
    const rows = readJsonLines(path.resolve(ROOT, phase3.sourceFiniteDirectory, "static-tuning-checkpoint.jsonl"))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility
            || left.candidateId - right.candidateId);
    const unique = new Map();
    for (const row of rows.slice(0, 32)) unique.set(weightKey(row.weights), row.weights);
    unique.set(weightKey(gate.bestStatic.weights), gate.bestStatic.weights);
    for (const row of gate.regimeOptima) unique.set(weightKey(row.weights), row.weights);
    return [...unique.values()];
}

function agentOptions(runtime, model, seed) {
    const training = runtime.training;
    return {
        seed, rng: seedrandom(String(seed)), stateSize: runtime.environment.stateDimension,
        actionDimension: runtime.action.stochasticDimension,
        actorHiddenUnits: model.actorArchitecture.slice(1, -1), criticHiddenUnits: training.criticHiddenUnits,
        actorLearningRate: training.actorLearningRate, criticLearningRate: training.criticLearningRate,
        discountFactor: training.discountFactorPerEpoch, batchSize: training.batchSize,
        replayCapacity: training.replayCapacity, warmupTransitions: training.replayWarmupTransitions,
        gradientStepsPerTransition: training.updateToDataRatio, targetPolyakTau: training.targetPolyakTau,
        automaticEntropyTuning: training.automaticEntropyTuning,
        initialAlpha: training.initialTemperatureAlpha, targetEntropy: training.targetEntropy,
        alphaLearningRate: training.alphaLearningRate,
        logStdMin: training.logStdBounds[0], logStdMax: training.logStdBounds[1],
    };
}

function validateActor(model, seed) {
    const hash = sha256(Buffer.from(Float64Array.from(model.flatActor).buffer));
    if (model.algorithmSeed !== seed || model.actorArchitecture?.join(",") !== "26,128,128,8"
        || model.actorParameterCount !== 21000 || model.flatActor?.length !== 21000
        || model.actionSemantics?.mappingId !== "intrinsic_four" || model.actorSha256 !== hash) {
        throw new Error(`A2 frozen actor integrity mismatch: ${seed}`);
    }
}

function finiteScore(context, target, prototypes) {
    const batch = expectedBatch({ requests: prototypes, currentWeights: context.currentWeights,
        targetWeights: target, queue: context.queue, protocol: context.protocol });
    const evaluations = batch.rows.map(row => row.evaluation);
    const penalties = context.protocol.evaluation.terminalPenalties;
    return {
        target,
        score: mean(evaluations.map(row => row.reward))
            - penalties.latencyViolationArea * mean(evaluations.map(row => row.latencyViolation))
            - penalties.costViolationArea * mean(evaluations.map(row => row.costViolation))
            - penalties.loadViolationArea * mean(evaluations.map(row => row.loadViolation))
            - penalties.reliabilityShortfallArea * mean(evaluations.map(row => row.reliabilityShortfall))
            - penalties.securityShortfallArea * mean(evaluations.map(row => row.securityShortfall)),
        movement: target.reduce((sum, value, index) => sum + Math.abs(value - context.currentWeights[index]), 0),
    };
}

function orderedCandidates(currentWeights, targets) {
    const unique = new Map([[weightKey(currentWeights), currentWeights]]);
    for (const target of targets) unique.set(weightKey(target), target);
    return [...unique.values()];
}

function selectFiniteCandidate(context, targets, options = {}) {
    const started = process.hrtime.bigint();
    const prototypes = buildCausalPrototypes(context);
    if (!prototypes.length) return { target: [...context.currentWeights], score: -Infinity,
        evaluations: 0, elapsedNs: process.hrtime.bigint() - started, prototypeNs: process.hrtime.bigint() - started };
    const prototypeEnded = process.hrtime.bigint();
    const candidates = orderedCandidates(context.currentWeights, targets);
    const maximumEvaluations = options.maximumEvaluations === "full" || options.maximumEvaluations == null
        ? candidates.length : Math.max(1, Math.min(candidates.length, Number(options.maximumEvaluations)));
    const wallBudgetNs = options.wallBudgetNs == null ? null : BigInt(Math.max(1, Math.round(options.wallBudgetNs)));
    const reserveRatio = Number(options.reserveRatio ?? 1.25);
    let best = { target: context.currentWeights, score: -Infinity, movement: 0 };
    let evaluations = 0, maximumEvaluationNs = 0n;
    const evaluationTimes = [];
    for (const target of candidates) {
        if (evaluations >= maximumEvaluations) break;
        const elapsed = process.hrtime.bigint() - started;
        if (wallBudgetNs !== null && evaluations > 0) {
            const reserve = BigInt(Math.ceil(Number(maximumEvaluationNs) * reserveRatio));
            if (elapsed + reserve >= wallBudgetNs) break;
        }
        const evaluationStarted = process.hrtime.bigint();
        const candidate = finiteScore(context, target, prototypes);
        const evaluationNs = process.hrtime.bigint() - evaluationStarted;
        evaluationTimes.push(Number(evaluationNs));
        if (evaluationNs > maximumEvaluationNs) maximumEvaluationNs = evaluationNs;
        evaluations++;
        if (candidate.score > best.score + 1e-12
            || (Math.abs(candidate.score - best.score) <= 1e-12 && candidate.movement < best.movement)) best = candidate;
    }
    const elapsedNs = process.hrtime.bigint() - started;
    return { ...best, evaluations, elapsedNs, prototypeNs: prototypeEnded - started,
        evaluationTimesNs: evaluationTimes, budgetNs: wallBudgetNs, budgetOverrunNs: wallBudgetNs === null
            ? 0 : Math.max(0, Number(elapsedNs - wallBudgetNs)), candidatesAvailable: candidates.length };
}

function causalContext(protocol, workload, epochIndex, weights, accounting, queue, lastRequest) {
    return { protocol, workload, epochIndex, currentContext: workload.contexts[epochIndex],
        nextContext: workload.contexts[epochIndex + 1], currentWeights: weights,
        accounting, queue: { ...queue }, lastRequest };
}

function simulateLimitedMpc({ protocol, workload, initialWeights, targets, maximumEvaluations = "full",
    wallBudgetNs = null, reserveRatio = 1.25 }) {
    const accounting = emptyAccounting(workload), queue = {};
    let weights = [...initialWeights]; const decisions = [];
    for (let epochIndex = 0; epochIndex < workload.contexts.length; epochIndex++) {
        const start = epochIndex * workload.epochRequests;
        const end = Math.min(workload.requests.length, start + workload.epochRequests);
        for (let index = start; index < end; index++) {
            const request = workload.requests[index];
            const choice = chooseRelayV2(request, weights, queue,
                { routing: protocol.routing, telemetryStalenessMs: 10000 });
            const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
            const outcome = executeRouteV2(request, choice, queue, draw);
            addEvaluation(accounting, request, choice, outcome,
                requestEvaluation(request, choice, outcome, protocol, false));
        }
        if (epochIndex + 1 >= workload.contexts.length) continue;
        const context = causalContext(protocol, workload, epochIndex, weights, accounting, queue,
            workload.requests[end - 1]);
        const selected = selectFiniteCandidate(context, targets,
            { maximumEvaluations, wallBudgetNs, reserveRatio });
        weights = moveTowardWeights(weights, selected.target,
            protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
        decisions.push({ epochIndex, appliedWeights: [...weights], targetWeights: [...selected.target],
            score: selected.score, evaluations: selected.evaluations, latencyNs: Number(selected.elapsedNs),
            prototypeNs: Number(selected.prototypeNs), budgetNs: wallBudgetNs,
            budgetOverrunNs: selected.budgetOverrunNs, candidatesAvailable: selected.candidatesAvailable });
    }
    return { ...endpoint(accounting, workload, protocol), relaySequence: [...accounting.relaySequence],
        finalWeights: weights, decisions };
}

function runTimedActor({ runtime, protocol, sourceGate, workload, model, seed, targets, interleave = true }) {
    const timedRuntime = structuredClone(runtime);
    timedRuntime.instrumentation = { ...(timedRuntime.instrumentation ?? {}), measureControlDecisionLatency: true };
    const agent = new SACResidualAgentV28(agentOptions(timedRuntime, model, seed));
    agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
    const environment = new V28CumulativeSacEnvironment({ config: timedRuntime, v27Protocol: protocol,
        sourceGate, workload });
    let state = environment.reset().state; const samples = [];
    try {
        let decisionIndex = 0;
        while (true) {
            const epochIndex = environment.completedEpoch;
            const end = Math.min(workload.requests.length, (epochIndex + 1) * workload.epochRequests);
            const context = causalContext(protocol, workload, epochIndex, [...environment.weights],
                environment.accounting, environment.queue, workload.requests[end - 1]);
            let mpcTiming;
            if (interleave && decisionIndex % 2 === 0) mpcTiming = selectFiniteCandidate(context, targets);
            const actorStarted = process.hrtime.bigint();
            const action = agent.act(state, { deterministic: true });
            const actorInferenceNs = process.hrtime.bigint() - actorStarted;
            if (!mpcTiming) mpcTiming = selectFiniteCandidate(context, targets);
            const transition = environment.step(action);
            const mappingGateNs = transition.diagnostics.controlDecisionLatencyNs;
            samples.push({ decision_index: decisionIndex, epoch_index: epochIndex,
                actor_inference_ns: Number(actorInferenceNs), actor_mapping_projection_gate_ns: mappingGateNs,
                charon_total_ns: Number(actorInferenceNs) + mappingGateNs,
                mpc_total_ns: Number(mpcTiming.elapsedNs), mpc_prototype_ns: Number(mpcTiming.prototypeNs),
                mpc_evaluations: mpcTiming.evaluations });
            state = transition.nextState; decisionIndex++;
            if (transition.done) break;
        }
        return { result: environment.result(), samples };
    } finally { agent.dispose(); }
}

function bootstrapTwoWay(charonRows, comparatorRows, actorSeeds, workloadSeeds, confidence, replicates, label) {
    const charon = new Map(charonRows.map(row => [
        `${row.actor_seed}|${row.workload_seed}|${row.schedule}|${row.profile}`, row.constrained_utility]));
    const comparator = new Map(comparatorRows.map(row => [
        `${row.workload_seed}|${row.schedule}|${row.profile}`, row.constrained_utility]));
    const schedulesProfiles = [...new Set(comparatorRows.map(row => `${row.schedule}|${row.profile}`))];
    const matrix = actorSeeds.map(actor => workloadSeeds.map(workload => mean(schedulesProfiles.map(cell => {
        const [schedule, profile] = cell.split("|");
        const left = charon.get(`${actor}|${workload}|${schedule}|${profile}`);
        const right = comparator.get(`${workload}|${schedule}|${profile}`);
        if (!Number.isFinite(left) || !Number.isFinite(right)) throw new Error(`Incomplete A2 contrast at ${actor}/${workload}/${cell}`);
        return left - right;
    }))));
    const rng = seedrandom(`REVIEW-A2:${label}`), estimates = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        let total = 0;
        for (let actorIndex = 0; actorIndex < actorSeeds.length; actorIndex++) {
            const selectedActor = Math.floor(rng() * actorSeeds.length);
            for (let workloadIndex = 0; workloadIndex < workloadSeeds.length; workloadIndex++) {
                total += matrix[selectedActor][Math.floor(rng() * workloadSeeds.length)];
            }
        }
        estimates.push(total / (actorSeeds.length * workloadSeeds.length));
    }
    const alpha = (1 - confidence) / 2;
    return { estimate: mean(matrix.flat()), lower: percentile(estimates, alpha),
        upper: percentile(estimates, 1 - alpha), confidence, replicates };
}

function classify(interval, margin) {
    if (interval.lower > 0) return "SUPERIOR";
    if (interval.lower >= margin) return "PASS_NON_INFERIOR";
    if (interval.upper < margin) return "FAIL_INFERIOR";
    return "INCONCLUSIVE_AROUND_MARGIN";
}

function summarizeFrontier(rows) {
    const keys = [...new Set(rows.map(row => `${row.frontier_type}|${row.budget_label}`))];
    return keys.map(key => {
        const [frontierType, budgetLabel] = key.split("|");
        const selected = rows.filter(row => row.frontier_type === frontierType && row.budget_label === budgetLabel);
        const latencies = selected.flatMap(row => row.decision_latencies_ns);
        const evaluations = selected.flatMap(row => row.decision_evaluations);
        const overruns = selected.flatMap(row => row.budget_overruns_ns);
        return { frontier_type: frontierType, budget_label: budgetLabel,
            cells: selected.length, mean_constrained_utility: mean(selected.map(row => row.constrained_utility)),
            median_decision_ms: percentile(latencies, .5) / 1e6,
            p95_decision_ms: percentile(latencies, .95) / 1e6,
            p99_decision_ms: percentile(latencies, .99) / 1e6,
            mean_evaluations_per_decision: mean(evaluations),
            fraction_decisions_over_budget: mean(overruns.map(value => Number(value > 0))),
            p95_budget_overrun_ms: percentile(overruns, .95) / 1e6,
            maximum_budget_overrun_ms: Math.max(0, ...overruns) / 1e6 };
    });
}

function validateProtocol(config, shortlist) {
    if (config.status !== "predeclared-post-review-diagnostic-before-a2-outcomes"
        || config.governance.noRetraining !== true || config.governance.noCandidateReordering !== true
        || config.authority.maximumCoordinateDeltaPerEpoch !== 4
        || JSON.stringify(config.authority.initialWeights) !== JSON.stringify([12,31.6,24.5,12,19.9])
        || shortlist.length !== 38 || config.frontier.primaryEqualWallFactor !== 1
        || config.statistics.nonInferiorityMargin !== -0.003) throw new Error("A2 protocol lock changed");
    return true;
}

function bindingFiles(config) {
    return Object.entries(config.sourceBindings).filter(([, binding]) => binding.file && binding.sha256);
}

function markdown(gate) {
    const primary = gate.primaryEqualWallContrast;
    return `# Review A2 equal-compute diagnostic\n\n`
        + `Decision: **${gate.decision}**\n\n`
        + `This is a post-review, outcome-independent diagnostic on frozen Phase-11 actors and workloads. `
        + `It is not the historical \"Objective equal time\" comparator.\n\n`
        + `- Median CHARON decision kernel: ${gate.timing.charonMedianMs.toFixed(6)} ms.\n`
        + `- Median full 38-target MPC decision kernel: ${gate.timing.fullMpcMedianMs.toFixed(6)} ms.\n`
        + `- Equal-wall CHARON - MPC: ${primary.estimate.toFixed(6)} `
        + `[${primary.lower.toFixed(6)}, ${primary.upper.toFixed(6)}].\n`
        + `- Frozen non-inferiority margin: ${gate.protocol.nonInferiorityMargin}.\n\n`
        + `Wall-clock results are hardware/runtime specific. The candidate-count frontier is the portable anchor.\n`;
}

async function main() {
    const shouldRun = process.argv.includes("--run"), smoke = process.argv.includes("--smoke");
    const resume = process.argv.includes("--resume");
    const configPath = path.resolve(arg("config", DEFAULT_CONFIG));
    const config = readJson(configPath);
    for (const [name, binding] of bindingFiles(config)) {
        const file = path.resolve(ROOT, binding.file);
        if (sha256File(file) !== binding.sha256) throw new Error(`A2 source binding changed: ${name} (${binding.file})`);
    }
    const runtime = loadProtocolConfig(path.resolve(ROOT, config.sourceBindings.phase11Runtime.file), ROOT);
    const protocol = readJson(path.resolve(ROOT, config.sourceBindings.v27Protocol.file));
    protocol.weightSpace.maxCoordinateDeltaPerEpoch = config.authority.maximumCoordinateDeltaPerEpoch;
    const sourceGate = readJson(path.resolve(ROOT, config.sourceBindings.sourceGate.file));
    const phase3 = readJson(path.resolve(ROOT, config.sourceBindings.phase3Config.file));
    const finiteGate = readJson(path.resolve(ROOT, phase3.sourceFiniteGate));
    const shortlist = buildShortlist(phase3, finiteGate);
    validateProtocol(config, shortlist);

    const actorSeeds = smoke ? [config.frozenDomain.timingActorSeed] : config.frozenDomain.actorSeeds;
    const workloadSeeds = smoke ? [config.frozenDomain.workloadSeeds[0]] : config.frozenDomain.workloadSeeds;
    const schedules = smoke ? config.frozenDomain.scheduleFamilies.slice(0, 1) : config.frozenDomain.scheduleFamilies;
    const profiles = smoke ? config.frozenDomain.relayProfiles.slice(0, 1) : config.frozenDomain.relayProfiles;
    const transactions = smoke ? 200 : config.frozenDomain.transactionsPerCell;
    const deterministicLimits = smoke ? [4, "full"] : config.frontier.deterministicEvaluationLimits;
    const wallFactors = smoke ? [1] : config.frontier.wallBudgetFactors;
    const wallReplicates = smoke ? 1 : config.frontier.wallClockReplicatesPerCell;
    const bootstrapReplicates = smoke ? 500 : config.statistics.replicates;
    const runId = arg("run-id", smoke ? config.output.smokeRunId : config.output.runId);
    const outputDir = path.resolve(arg("output-dir", path.join(ROOT, "evidence", config.output.folder, runId)));
    console.log(`CHARON Review A2 equal-compute ${smoke ? "smoke" : "canonical"} preflight`);
    console.log(`  Frozen domain: actors=${actorSeeds.length}; workloads=${workloadSeeds.length}; cells/workload=${schedules.length * profiles.length}`);
    console.log(`  Comparator:    finite causal MPC; rate=4; ordered targets=${shortlist.length}`);
    console.log(`  Timing:        prepared state/context to accepted/selected weights; common downstream routing excluded`);
    console.log(`  Frontiers:     K=${deterministicLimits.join(",")}; wall=${wallFactors.map(value => `${value}x`).join(",")}`);
    console.log(`  Output:        ${outputDir}`);
    if (!shouldRun) { console.log("Preflight passed. No diagnostic was run (add --run)."); return; }
    fs.mkdirSync(outputDir, { recursive: true });
    const checkpoint = path.join(outputDir, "frontier-checkpoint.jsonl");
    if (!resume && fs.existsSync(checkpoint)) throw new Error(`Refusing to overwrite ${checkpoint}`);

    const phase11Rows = readJsonLines(path.resolve(ROOT, config.sourceBindings.phase11Checkpoint.file));
    const phase11aRows = readJsonLines(path.resolve(ROOT, config.sourceBindings.phase11aCheckpoint.file));
    const phase11Lookup = new Map(phase11Rows.map(row => [row.key, row]));
    const phase11aLookup = new Map(phase11aRows.map(row => [row.key, row]));
    const timingActorPath = path.resolve(ROOT, config.sourceBindings.timingActor.file);
    const timingActor = readJson(timingActorPath); validateActor(timingActor, config.frozenDomain.timingActorSeed);

    const timingFile = path.join(outputDir, "timing-kernel-samples.csv");
    let timingRows = [], timedActorCells = new Map();
    if (resume && fs.existsSync(timingFile)) {
        timingRows = readSimpleCsv(timingFile);
        console.log(`  Reusing ${timingRows.length} frozen timing samples from checkpoint`);
    } else {
        // Warm TensorFlow and both decision kernels without recording these samples.
        for (let warmup = 0; warmup < config.timingBoundary.warmupEpisodes; warmup++) {
            const workload = generateV27Workload(protocol, 7194 + warmup, schedules[0], profiles[0], transactions,
                config.frozenDomain.epochRequests);
            runTimedActor({ runtime, protocol, sourceGate, workload, model: timingActor,
                seed: `A2-WARMUP-${warmup}`, targets: shortlist });
        }
        for (const workloadSeed of workloadSeeds) for (const schedule of schedules) for (const profile of profiles) {
            const workload = generateV27Workload(protocol, workloadSeed, schedule, profile, transactions,
                config.frozenDomain.epochRequests);
            const timed = runTimedActor({ runtime, protocol, sourceGate, workload, model: timingActor,
                seed: `A2-TIMING:${workloadSeed}:${schedule}:${profile}`, targets: shortlist });
            timedActorCells.set(`${workloadSeed}|${schedule}|${profile}`, timed.result);
            const source = phase11Lookup.get(`policies|${config.frozenDomain.timingActorSeed}|${workloadSeed}|${schedule}|${profile}`);
            if (!smoke && !source) throw new Error(`Missing Phase-11 actor source cell ${workloadSeed}/${schedule}/${profile}`);
            if (!smoke) {
                const utilityError = Math.abs(timed.result.constrainedUtility - source.charon.constrainedUtility);
                const disagreement = relayDisagreement(timed.result.relaySequence, source.charonRelay);
                if (utilityError > config.reproductionGate.maximumAbsoluteCharonUtilityError
                    || disagreement > config.reproductionGate.maximumCharonRelayDisagreement) {
                    throw new Error(`CHARON reproduction gate failed at ${workloadSeed}/${schedule}/${profile}: utility=${utilityError}; relay=${disagreement}`);
                }
            }
            for (const row of timed.samples) timingRows.push({ workload_seed: workloadSeed, schedule, profile, ...row });
            console.log(`  timing ${workloadSeed}|${schedule}|${profile}: complete`);
        }
        csv(timingFile, timingRows);
    }
    const charonMedianNs = percentile(timingRows.map(row => row.charon_total_ns), .5);

    const existing = readJsonLines(checkpoint); const done = new Set(existing.map(row => row.key));
    const frontierRows = [...existing];
    for (const workloadSeed of workloadSeeds) for (const schedule of schedules) for (const profile of profiles) {
        const workload = generateV27Workload(protocol, workloadSeed, schedule, profile, transactions,
            config.frozenDomain.epochRequests);
        for (const limit of deterministicLimits) {
            const label = String(limit); const key = `count|${label}|${workloadSeed}|${schedule}|${profile}`;
            if (done.has(key)) continue;
            const result = simulateLimitedMpc({ protocol, workload, initialWeights: config.authority.initialWeights,
                targets: shortlist, maximumEvaluations: limit,
                reserveRatio: Number(String(config.frontier.nonPreemptibleCandidatePolicy).includes("125") ? 1.25 : 1.25) });
            if (!smoke && limit === "full") {
                const source = phase11aLookup.get(`B|${workloadSeed}|${schedule}|${profile}`);
                const utilityError = Math.abs(result.constrainedUtility - source.constrained_utility);
                const disagreement = relayDisagreement(result.relaySequence, source.relay_sequence);
                if (utilityError > config.reproductionGate.maximumAbsoluteFullMpcUtilityError
                    || disagreement > config.reproductionGate.maximumFullMpcRelayDisagreement) {
                    throw new Error(`Full MPC reproduction gate failed at ${workloadSeed}/${schedule}/${profile}: utility=${utilityError}; relay=${disagreement}`);
                }
            }
            const row = { key, frontier_type: "candidate_count", budget_label: label,
                workload_seed: workloadSeed, schedule, profile, replicate: 0,
                constrained_utility: result.constrainedUtility,
                aggregate_operational_violation: result.aggregateOperationalViolation,
                decision_latencies_ns: result.decisions.map(decision => decision.latencyNs),
                decision_evaluations: result.decisions.map(decision => decision.evaluations),
                budget_overruns_ns: result.decisions.map(decision => decision.budgetOverrunNs) };
            appendJsonLine(checkpoint, row); frontierRows.push(row); done.add(key);
        }
        for (const factor of wallFactors) for (let replicate = 0; replicate < wallReplicates; replicate++) {
            const label = `${factor}x`; const key = `wall|${label}|${replicate}|${workloadSeed}|${schedule}|${profile}`;
            if (done.has(key)) continue;
            const result = simulateLimitedMpc({ protocol, workload, initialWeights: config.authority.initialWeights,
                targets: shortlist, wallBudgetNs: charonMedianNs * factor, reserveRatio: 1.25 });
            const row = { key, frontier_type: "wall_clock", budget_label: label,
                workload_seed: workloadSeed, schedule, profile, replicate,
                constrained_utility: result.constrainedUtility,
                aggregate_operational_violation: result.aggregateOperationalViolation,
                decision_latencies_ns: result.decisions.map(decision => decision.latencyNs),
                decision_evaluations: result.decisions.map(decision => decision.evaluations),
                budget_overruns_ns: result.decisions.map(decision => decision.budgetOverrunNs) };
            appendJsonLine(checkpoint, row); frontierRows.push(row); done.add(key);
        }
        console.log(`  frontier ${workloadSeed}|${schedule}|${profile}: complete`);
    }

    const charonRows = [];
    if (smoke) {
        for (const workloadSeed of workloadSeeds) for (const schedule of schedules) for (const profile of profiles) {
            const timed = timingRows.filter(row => row.workload_seed === workloadSeed && row.schedule === schedule && row.profile === profile);
            const result = timedActorCells.get(`${workloadSeed}|${schedule}|${profile}`);
            if (!result) throw new Error("Smoke timing result unavailable during fresh analysis");
            charonRows.push({ actor_seed: actorSeeds[0], workload_seed: workloadSeed, schedule, profile,
                constrained_utility: result.constrainedUtility, timing_samples: timed.length });
        }
    } else for (const row of phase11Rows.filter(item => item.key.startsWith("policies|"))) {
        charonRows.push({ actor_seed: row.actor_seed, workload_seed: row.workload_seed, schedule: row.schedule,
            profile: row.profile, constrained_utility: row.charon.constrainedUtility });
    }
    const averagedComparator = (type, label) => {
        const selected = frontierRows.filter(row => row.frontier_type === type && row.budget_label === label);
        const groups = new Map();
        for (const row of selected) {
            const key = `${row.workload_seed}|${row.schedule}|${row.profile}`;
            if (!groups.has(key)) groups.set(key, []); groups.get(key).push(row);
        }
        return [...groups.entries()].map(([key, rows]) => {
            const [workloadSeed, schedule, profile] = key.split("|");
            return { workload_seed: Number(workloadSeed), schedule, profile,
                constrained_utility: mean(rows.map(row => row.constrained_utility)) };
        });
    };
    const contrasts = [];
    for (const limit of deterministicLimits) {
        const interval = bootstrapTwoWay(charonRows, averagedComparator("candidate_count", String(limit)),
            actorSeeds, workloadSeeds, .95, bootstrapReplicates, `count-${limit}`);
        contrasts.push({ frontier_type: "candidate_count", budget_label: String(limit), ...interval,
            classification: classify(interval, config.statistics.nonInferiorityMargin) });
    }
    for (const factor of wallFactors) {
        const interval = bootstrapTwoWay(charonRows, averagedComparator("wall_clock", `${factor}x`),
            actorSeeds, workloadSeeds, .95, bootstrapReplicates, `wall-${factor}`);
        contrasts.push({ frontier_type: "wall_clock", budget_label: `${factor}x`, ...interval,
            classification: classify(interval, config.statistics.nonInferiorityMargin) });
    }
    const primary = contrasts.find(row => row.frontier_type === "wall_clock"
        && row.budget_label === `${config.frontier.primaryEqualWallFactor}x`);
    const timingSummary = {
        charonMedianMs: charonMedianNs / 1e6,
        charonP95Ms: percentile(timingRows.map(row => row.charon_total_ns), .95) / 1e6,
        charonP99Ms: percentile(timingRows.map(row => row.charon_total_ns), .99) / 1e6,
        fullMpcMedianMs: percentile(timingRows.map(row => row.mpc_total_ns), .5) / 1e6,
        fullMpcP95Ms: percentile(timingRows.map(row => row.mpc_total_ns), .95) / 1e6,
        fullMpcP99Ms: percentile(timingRows.map(row => row.mpc_total_ns), .99) / 1e6,
        fullMpcMedianSlowdown: percentile(timingRows.map(row => row.mpc_total_ns), .5) / charonMedianNs,
        samples: timingRows.length,
    };
    const gate = {
        schemaVersion: 1, protocolVersion: config.protocolVersion, smoke,
        decision: smoke ? "REVIEW_A2_SMOKE_PASS" : `REVIEW_A2_EQUAL_COMPUTE_${primary.classification}`,
        protocol: { matchedAuthorityRate: 4, targetCount: shortlist.length,
            nonInferiorityMargin: config.statistics.nonInferiorityMargin,
            oldObjectiveEqualWallReused: false, wallClockPortabilityClaim: false },
        timing: timingSummary, frontierSummary: summarizeFrontier(frontierRows), contrasts,
        primaryEqualWallContrast: primary,
        environment: { hostname: os.hostname(), platform: os.platform(), release: os.release(),
            architecture: os.arch(), cpuModel: os.cpus()[0]?.model ?? null,
            logicalCores: os.cpus().length, totalMemoryBytes: os.totalmem(),
            nodeVersion: process.version, v8Version: process.versions.v8 },
        provenance: { configFile: path.relative(ROOT, configPath).replace(/\\/g, "/"),
            configSha256: sha256File(configPath), runnerFile: path.relative(ROOT, __filename).replace(/\\/g, "/"),
            runnerSha256: sha256File(__filename), sourceBindings: config.sourceBindings },
        scope: "post-review diagnostic on frozen Phase-11 actors/workloads; no retraining or retuning",
    };
    csv(timingFile, timingRows);
    csv(path.join(outputDir, "frontier-cells.csv"), frontierRows.map(row => ({ ...row,
        decision_latencies_ns: JSON.stringify(row.decision_latencies_ns),
        decision_evaluations: JSON.stringify(row.decision_evaluations),
        budget_overruns_ns: JSON.stringify(row.budget_overruns_ns) })));
    csv(path.join(outputDir, "frontier-summary.csv"), gate.frontierSummary);
    csv(path.join(outputDir, "paired-contrasts.csv"), contrasts);
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(gate, null, 2) + "\n");
    fs.writeFileSync(path.join(outputDir, "RESULTS.md"), markdown(gate));
    fs.writeFileSync(path.join(outputDir, "config.snapshot.json"), JSON.stringify(config, null, 2) + "\n");
    const manifestFiles = ["config.snapshot.json", "frontier-checkpoint.jsonl", "timing-kernel-samples.csv", "frontier-cells.csv",
        "frontier-summary.csv", "paired-contrasts.csv", "gate.json", "RESULTS.md"];
    fs.writeFileSync(path.join(outputDir, "sha256sums.json"), JSON.stringify(Object.fromEntries(manifestFiles.map(file =>
        [file, sha256File(path.join(outputDir, file))])), null, 2) + "\n");
    console.log(`Review A2 equal-compute evidence written to ${outputDir}`);
    console.log(`  CHARON decision: median=${timingSummary.charonMedianMs.toFixed(3)}ms p95=${timingSummary.charonP95Ms.toFixed(3)}ms`);
    console.log(`  Full MPC decision: median=${timingSummary.fullMpcMedianMs.toFixed(3)}ms (${timingSummary.fullMpcMedianSlowdown.toFixed(2)}x)`);
    console.log(`  CHARON - MPC@equal-wall: ${primary.estimate.toFixed(6)} [${primary.lower.toFixed(6)}, ${primary.upper.toFixed(6)}]`);
    console.log(`  Decision: ${gate.decision}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { orderedCandidates, selectFiniteCandidate, simulateLimitedMpc,
    bootstrapTwoWay, classify, validateProtocol, summarizeFrontier };
