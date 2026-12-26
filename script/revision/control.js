"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const seedrandom = require("seedrandom");
const { generateV27Workload } = require("../lib/v27-governance-gate0");
const { simulateInstrumentedPolicy } = require("../lib/review-phase3-causal");
const { projectWeights } = require("../lib/maut");
const { loadProtocolConfig } = require("../lib/protocol-config");
const ROOT = path.resolve(__dirname, "../.."), OUT = path.join(ROOT, process.argv.includes("--smoke") ? "revision-smoke" : "revision-results");
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i < 0 ? d : process.argv[i + 1]; };
const flag = n => process.argv.includes("--" + n), mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, ""));
const V27 = readJson(path.join(ROOT, "configs/protocol-v2.7-governance-gate0.json"));
const SCHEDULES = V27.workload.scheduleFamilies, PROFILES = V27.workload.relayProfileFamilies;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const REFINED = [12, 31.6, 24.5, 12, 19.9];
const STATIC = { refined_static: REFINED, acheron_equal: [20, 20, 20, 20, 20],
    acheron_security: [70, 7.5, 7.5, 7.5, 7.5], acheron_cost: [7.5, 7.5, 70, 7.5, 7.5],
    acheron_fitted: [0, 38, 20, 4, 38], fitted_bounded: [18, 36, 21, 12, 13] };
const STRESS = ["clean", "outage", "congestion", "fee_spike"];
const METRICS = ["constrainedUtility", "failureRate", "unservedRate", "meanE2eMs", "p95E2eMs", "meanCostGwei"];

const protocolWith = (delta, bounds = [12, 38]) => ({ ...V27, weightSpace: { ...V27.weightSpace, min: bounds[0], max: bounds[1], maxCoordinateDeltaPerEpoch: delta } });

function stress(workload, kind) {
    if (kind === "clean") return workload;
    const base = simulateInstrumentedPolicy({ protocol: V27, workload, policyName: "continuous_static", initialWeights: REFINED });
    const count = {}; for (const r of base.relaySequence) count[r] = (count[r] || 0) + 1; delete count.UNSERVED;
    const targets = new Set(Object.keys(count).sort((a, b) => count[b] - count[a] || a.localeCompare(b)).slice(0, 2));
    const n = workload.requests.length, from = Math.round(n * 5 / 16), to = Math.round(n * 10 / 16);
    const change = { outage: r => ({ ...r, eligible: false }),
        congestion: r => ({ ...r, latencyMs: r.latencyMs * 3, capacity: r.capacity / 2, load: Math.min(0.99, r.load + 0.3) }),
        fee_spike: r => ({ ...r, gasGwei: r.gasGwei * 3 }) }[kind];
    return { ...workload, requests: workload.requests.map((q, i) => i < from || i >= to ? q : { ...q, relays: q.relays.map(r => targets.has(r.name) ? change(r) : r) }) };
}
function summarize(r, weights) {
    const row = Object.fromEntries(METRICS.map(k => [k, r[k]]));
    let sw = 0; for (let i = 1; i < r.relaySequence.length; i++) sw += r.relaySequence[i] !== r.relaySequence[i - 1];
    row.relaySwitchRate = sw / (r.relaySequence.length - 1);
    row.meanL1Move = weights.length > 1 ? mean(weights.slice(1).map((w, i) => w.reduce((s, x, j) => s + Math.abs(x - weights[i][j]), 0))) : 0;
    return row;
}
function runStatic(workload, w) { return summarize(simulateInstrumentedPolicy({ protocol: V27, workload, policyName: "continuous_static", initialWeights: w }), []); }
function runSearch(workload, delta, bounds = [12, 38], start = REFINED) {
    const budgets = Array.from({ length: workload.contexts.length }, () => ({ evaluations: 38 }));
    const r = simulateInstrumentedPolicy({ protocol: protocolWith(delta, bounds), workload, policyName: "search", initialWeights: start,
        finiteBudgets: budgets, objectiveMode: "equal_transitions" });
    return summarize(r, [start, ...r.decisions.map(d => d.appliedWeights)]);
}

function fitWeights(seeds, start, [min, max] = [0, 100]) {
    const loads = []; for (const s of seeds) for (const f of SCHEDULES) for (const p of PROFILES) loads.push(generateV27Workload(V27, s, f, p, 1600, 100));
    const cache = new Map(), value = w => { const k = w.map(x => x.toFixed(3)).join(); if (!cache.has(k)) cache.set(k, mean(loads.map(l => runStatic(l, w).constrainedUtility))); return cache.get(k); };
    let best = start, score = value(start);
    for (const step of [8, 4, 2, 1]) for (let improved = true; improved;) {
        improved = false; let next = null;
        for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) if (a !== b && best[a] - step >= min && best[b] + step <= max) {
            const w = [...best]; w[a] -= step; w[b] += step; const v = value(w); if (v > score + 1e-12) { score = v; next = w; } }
        if (next) { best = next; improved = true; }
    }
    return { weights: best, developmentUtility: score, evaluated: cache.size };
}

function makeAgent(runtime, seed) {
    const { SACResidualAgentV28 } = require("../SACResidualAgentV28"), t = runtime.training;
    return new SACResidualAgentV28({ seed, rng: seedrandom(String(seed)), stateSize: runtime.environment.stateDimension,
        actionDimension: runtime.action.stochasticDimension, actorHiddenUnits: [128, 128], criticHiddenUnits: t.criticHiddenUnits,
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate, discountFactor: t.discountFactorPerEpoch, batchSize: t.batchSize,
        replayCapacity: 1000, warmupTransitions: t.replayWarmupTransitions, gradientStepsPerTransition: t.updateToDataRatio, targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning, initialAlpha: t.initialTemperatureAlpha, targetEntropy: t.targetEntropy,
        alphaLearningRate: t.alphaLearningRate, logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] });
}

function actorRunner(evidence) {
    const { runFrozenV28ActorEpisode } = require("../lib/v28-cumulative-sac-environment");
    const runtime = loadProtocolConfig(path.join(ROOT, "configs/review-phase11-charon-federation-v1.json"), ROOT);
    const gate = readJson(path.join(evidence, runtime.sourcePassedGate.replace(/^evidence[\\/]/, "")));
    const dir = arg("actors", path.join(evidence, runtime.outputDefaults.trainingFolder, runtime.outputDefaults.trainingRunId)), agents = new Map();
    const load = seed => {
        if (agents.has(seed)) return agents.get(seed);
        const m = readJson(path.join(dir, `algorithm-seed-${seed}`, "frozen-actor.json")), agent = makeAgent(runtime, seed);
        agent.restoreActorParameters(Float64Array.from(m.flatActor), m.actorShapes); agents.set(seed, agent); return agent;
    };
    return (seed, workload, delta, bounds) => {
        const start = projectWeights(REFINED, { min: bounds[0], max: bounds[1], total: 100 });
        const config = structuredClone(runtime);
        config.action.maximumCoordinateDeltaPerEpoch = delta; config.action.bounds = { min: bounds[0], max: bounds[1], total: 100 };
        const protocol = delta === 4 && bounds[0] === 12 && bounds[1] === 38 ? V27 : protocolWith(Math.max(8, delta), bounds);
        const r = runFrozenV28ActorEpisode({ config, v27Protocol: protocol, sourceGate: { ...gate, bestStatic: { ...gate.bestStatic, weights: start } }, workload, agent: load(seed) });
        return summarize(r, [start, ...r.decisions.map(d => d.acceptedWeights)]);
    };
}

const TAG = arg("actors", null) ? "_retrained" : "";
const smoke = flag("smoke"), evidence = arg("evidence", null);
const seeds = smoke ? [7091] : range(7091, 7110), actors = smoke ? [7031] : range(7031, 7050);
const DELTAS = [1, 2, 4, 8, 16], CHARON_VARIANTS = [[4, [12, 38]], [1, [12, 38]], [2, [12, 38]], [8, [12, 38]], [4, [8, 44]], [4, [5, 60]], [4, [15, 30]]];

function* tasks() { for (const s of seeds) for (const f of SCHEDULES) for (const p of PROFILES) yield [s, f, p]; }

async function worker(index, count, file) {
    const out = fs.openSync(file, "w");
    const emit = row => fs.writeSync(out, JSON.stringify(row) + "\n"), charon = evidence ? actorRunner(path.resolve(evidence)) : null;
    let i = 0;
    for (const [seed, schedule, profile] of tasks()) {
        if (i++ % count !== index) continue;
        const base = generateV27Workload(V27, seed, schedule, profile, 1600, 100);
        for (const scenario of STRESS) {
            const load = stress(base, scenario), key = { scenario, seed, schedule, profile };
            for (const [policy, w] of Object.entries(STATIC)) emit({ ...key, policy, ...runStatic(load, w) });
            for (const d of scenario === "clean" ? DELTAS : [4]) emit({ ...key, policy: `search_d${d}`, ...runSearch(load, d) });
            if (charon) for (const [d, b] of scenario === "clean" ? CHARON_VARIANTS : CHARON_VARIANTS.slice(0, 1)) for (const actor of actors)
                emit({ ...key, policy: `charon_d${d}_b${b.join("-")}`, actor, ...charon(actor, load, d, b) });
        }
    }
    fs.closeSync(out);
}

function bootstrap(rows, left, right, metric, reps = 10000, level = 0.95) {
    const cell = r => [r.schedule, r.profile].join(), byPolicy = p => rows.filter(r => r.policy === p);
    const L = byPolicy(left), R = byPolicy(right), base = new Map(R.map(r => [[r.seed, cell(r), r.actor ?? ""].join(), r[metric]]));
    const acts = [...new Set(L.map(r => r.actor ?? ""))], ss = [...new Set(L.map(r => r.seed))], m = acts.map(() => ss.map(() => []));
    for (const r of L) { const k = [r.seed, cell(r)].join(); const v = base.get(k + "," + (r.actor ?? "")) ?? base.get(k + ","); m[acts.indexOf(r.actor ?? "")][ss.indexOf(r.seed)].push(r[metric] - v); }
    const c = m.map(a => a.map(mean)), rng = seedrandom(`${left}|${right}|${metric}`), est = [];
    for (let b = 0; b < reps; b++) { const as = acts.map(() => Math.floor(rng() * acts.length)), w = ss.map(() => Math.floor(rng() * ss.length)); let t = 0; for (const x of as) for (const y of w) t += c[x][y]; est.push(t / (as.length * w.length)); }
    est.sort((a, b) => a - b); const q = p => est[Math.min(reps - 1, Math.floor(p * reps))];
    return { difference: mean(c.flat()), lower: q((1 - level) / 2), upper: q((1 + level) / 2) };
}

async function main() {
    if (flag("worker")) return worker(Number(arg("index")), Number(arg("count")), arg("file"));
    fs.mkdirSync(OUT, { recursive: true });
    const jobs = Number(arg("jobs", Math.max(1, Math.min(10, os.cpus().length - 2)))), files = range(0, jobs - 1).map(i => path.join(OUT, `control-${i}.part`));
    await Promise.all(files.map((file, i) => new Promise((ok, no) => {
        const c = cp.spawn(process.execPath, [__filename, "--worker", "--index", i, "--count", jobs, "--file", file, ...(evidence ? ["--evidence", evidence] : []), ...(arg("actors", null) ? ["--actors", arg("actors")] : []), ...(smoke ? ["--smoke"] : [])].map(String), { stdio: "inherit" });
        c.on("exit", code => code ? no(new Error("worker failed")) : ok()); })));
    const text = files.map(f => fs.readFileSync(f, "utf8")).join(""); fs.writeFileSync(path.join(OUT, `control${TAG}_cells.jsonl`), text); files.forEach(f => fs.unlinkSync(f));
    const rows = text.trim().split("\n").map(JSON.parse), summary = [];
    for (const scenario of STRESS) {
        const sub = rows.filter(r => r.scenario === scenario), policies = [...new Set(sub.map(r => r.policy))];
        for (const policy of policies) {
            const own = sub.filter(r => r.policy === policy), line = { scenario, policy, cells: own.length };
            for (const k of [...METRICS, "relaySwitchRate", "meanL1Move"]) line[k] = mean(own.map(r => r[k]));
            if (policy !== "refined_static") line.minusStatic = bootstrap(sub, policy, "refined_static", "constrainedUtility");
            if (policy.startsWith("charon_d4_b12-38")) for (const other of ["acheron_equal", "acheron_security", "acheron_cost", "acheron_fitted", "fitted_bounded", "search_d4"]) line["minus_" + other] = bootstrap(sub, policy, other, "constrainedUtility");
            summary.push(line);
        }
    }
    fs.writeFileSync(path.join(OUT, `control${TAG}_summary.json`), JSON.stringify(summary, null, 1));
    console.table(summary.map(s => ({ scenario: s.scenario, policy: s.policy, utility: s.constrainedUtility.toFixed(4), fail: s.failureRate.toFixed(4), unserved: s.unservedRate.toFixed(4), p95ms: s.p95E2eMs.toFixed(0), gwei: s.meanCostGwei.toFixed(1), l1: s.meanL1Move.toFixed(2), dStatic: s.minusStatic ? `${s.minusStatic.difference.toFixed(4)} [${s.minusStatic.lower.toFixed(4)}, ${s.minusStatic.upper.toFixed(4)}]` : "" })));
}
module.exports = { bootstrap, fitWeights, runStatic, runSearch, tasks, makeAgent, actorRunner, generateV27Workload, V27, SCHEDULES, PROFILES, REFINED, stress, summarize };
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
