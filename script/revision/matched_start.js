"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process"), seedrandom = require("seedrandom");
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i < 0 ? d : process.argv[i + 1]; };
const ROOT = path.resolve(__dirname, "../.."), OUT = path.join(ROOT, "revision-results"), START = [12, 36, 24, 12, 16];
const { generateV27Workload } = require("../lib/v27-governance-gate0"), { simulateInstrumentedPolicy } = require("../lib/review-phase3-causal");
const { runFrozenV28ActorEpisode } = require("../lib/v28-cumulative-sac-environment"), { loadProtocolConfig } = require("../lib/protocol-config");
const { simulateLimitedMpc } = require("../audit_review_a2_equal_compute"), { makeAgent, SCHEDULES, PROFILES, REFINED, V27 } = require("./control");
const { rescore } = require("../audit_review_b9_penalty_sensitivity.js"), mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "")), rate = d => ({ ...V27, weightSpace: { ...V27.weightSpace, maxCoordinateDeltaPerEpoch: d } });
const FIELDS = ["constrainedUtility", "meanBaseUtility", "costBudgetOvershoot", "riskBudgetExcess", "meanLatencyViolation", "meanCostViolation", "meanLoadViolation", "meanReliabilityShortfall", "meanSecurityShortfall", "aggregateOperationalViolation", "failureRate", "unservedRate", "meanE2eMs", "p95E2eMs", "meanCostGwei"];

function shortlist(E, gate) {
    const rows = fs.readFileSync(path.join(E, "v27-gate0/v271-gate0-canonical-01/static-tuning-checkpoint.jsonl"), "utf8").trim().split("\n").map(JSON.parse)
        .sort((a, b) => b.meanConstrainedUtility - a.meanConstrainedUtility || a.candidateId - b.candidateId).slice(0, 32);
    const all = new Map([...rows, gate.bestStatic, ...gate.regimeOptima].map(r => [r.weights.map(x => x.toFixed(9)).join(), r.weights]));
    if (all.size !== 38) throw new Error(`Expected 38 targets, found ${all.size}`); return [...all.values()];
}
function worker(index, count, file) {
    const E = path.resolve(arg("evidence")), out = fs.openSync(file, "w"), runtime = loadProtocolConfig(path.join(ROOT, "configs/review-phase11-charon-federation-v1.json"), ROOT);
    const gate = readJson(path.join(E, runtime.sourcePassedGate.replace(/^evidence[\\/]/, ""))), targets = shortlist(E, gate), open = structuredClone(runtime); open.safetyShield.enabled = false;
    const dir = path.join(E, runtime.outputDefaults.trainingFolder, runtime.outputDefaults.trainingRunId), agents = [];
    for (let a = 7031; a <= 7050; a++) { const m = readJson(path.join(dir, `algorithm-seed-${a}`, "frozen-actor.json")), g = makeAgent(runtime, a); g.restoreActorParameters(Float64Array.from(m.flatActor), m.actorShapes); agents.push([a, g]); }
    let i = 0;
    for (let seed = 7091; seed <= 7110; seed++) for (const schedule of SCHEDULES) for (const profile of PROFILES) {
        if (i++ % count !== index) continue;
        const workload = generateV27Workload(V27, seed, schedule, profile, 1600, 100);
        const put = (policy, r, actor = 0) => fs.writeSync(out, JSON.stringify({ policy, actor, seed, schedule, profile, ...Object.fromEntries(FIELDS.filter(k => Number.isFinite(r[k])).map(k => [k, r[k]])) }) + "\n");
        put("static", simulateInstrumentedPolicy({ protocol: V27, workload, policyName: "continuous_static", initialWeights: REFINED }));
        for (const n of [2, 4, 8, 16, 24, "full"]) put(`mpc_E${n}`, simulateLimitedMpc({ protocol: rate(4), workload, initialWeights: START, targets, maximumEvaluations: n }));
        put("mpc_rate8", simulateLimitedMpc({ protocol: rate(8), workload, initialWeights: START, targets, maximumEvaluations: "full" }));
        const budgets = workload.contexts.map(() => ({ evaluations: 38 }));
        for (const d of [4, 8]) put(`search_rate${d}`, simulateInstrumentedPolicy({ protocol: rate(d), workload, policyName: "search", initialWeights: START, finiteBudgets: budgets, objectiveMode: "equal_transitions" }));
        for (const [a, agent] of agents) for (const [name, config] of [["charon", runtime], ["charon_no_hold", open]]) put(name, runFrozenV28ActorEpisode({ config, v27Protocol: V27, sourceGate: { ...gate, bestStatic: { ...gate.bestStatic, weights: START } }, workload, agent }), a);
    }
    fs.closeSync(out);
}
function matrix(rows, value) {
    const actors = [...new Set(rows.map(r => r.actor))].sort(), seeds = [...new Set(rows.map(r => r.seed))].sort(), m = actors.map(() => seeds.map(() => []));
    for (const r of rows) m[actors.indexOf(r.actor)][seeds.indexOf(r.seed)].push(value(r)); return m.map(a => a.map(mean));
}
function crossed(left, right, label, reps = 20000) {
    const d = left.map((a, i) => a.map((x, j) => x - (right[i] ?? right[0])[j])), A = d.length, W = d[0].length, rng = seedrandom(label), est = [], draw = n => Array.from({ length: n }, () => Math.floor(rng() * n));
    for (let b = 0; b < reps; b++) { const as = draw(A), ws = draw(W); let t = 0; for (const x of as) for (const y of ws) t += d[x][y]; est.push(t / (A * W)); }
    est.sort((x, y) => x - y); const q = p => est[Math.min(reps - 1, Math.floor(p * reps))], m = mean(est);
    return { difference: mean(d.flat()), ci95: [q(0.025), q(0.975)], ci9833: [q(0.05 / 6), q(1 - 0.05 / 6)], standardError: Math.sqrt(mean(est.map(x => (x - m) ** 2))) };
}
async function main() {
    if (process.argv.includes("--worker")) return worker(Number(arg("index")), Number(arg("count")), arg("file"));
    fs.mkdirSync(OUT, { recursive: true }); const jobs = Number(arg("jobs", Math.max(1, os.cpus().length - 2))), files = Array.from({ length: jobs }, (_, i) => path.join(OUT, `matched-${i}.part`));
    await Promise.all(files.map((file, i) => new Promise((ok, no) => cp.spawn(process.execPath, [__filename, "--worker", "--evidence", arg("evidence"), "--index", i, "--count", jobs, "--file", file], { stdio: ["ignore", "ignore", "inherit"] }).on("exit", c => c ? no(new Error("worker failed")) : ok()))));
    const text = files.map(f => fs.readFileSync(f, "utf8")).join(""); files.forEach(f => fs.unlinkSync(f)); fs.writeFileSync(path.join(OUT, "matched_cells.jsonl"), text);
    const rows = text.trim().split("\n").map(JSON.parse), of = p => rows.filter(r => r.policy === p), policies = [...new Set(rows.map(r => r.policy))], U = r => r.constrainedUtility, C = matrix(of("charon"), U);
    const report = { start: START, means: {}, charonMinus: {}, holdRule: {}, sensitivity: {}, variation: {} };
    for (const p of policies) report.means[p] = Object.fromEntries(FIELDS.map(k => [k, of(p).map(r => r[k]).filter(Number.isFinite)]).filter(([, a]) => a.length).map(([k, a]) => [k, mean(a)]));
    for (const p of policies) if (p !== "charon") report.charonMinus[p] = crossed(C, matrix(of(p), U), p);
    if (of("charon")[0].aggregateOperationalViolation !== undefined) report.holdRule.violation = crossed(matrix(of("charon"), r => r.aggregateOperationalViolation), matrix(of("charon_no_hold"), r => r.aggregateOperationalViolation), "violation");
    report.variation = { sdBetweenActors: sd(C.map(mean)), sdOfDifferenceBetweenWorkloads: Object.fromEntries(["static", "mpc_Efull"].map(p => { const R = matrix(of(p), U)[0]; return [p, sd(R.map((x, j) => mean(C.map(a => a[j])) - x))]; })) };
    const parts = r => ({ mean_base_utility: r.meanBaseUtility, cost_budget_overshoot: r.costBudgetOvershoot, risk_budget_excess: r.riskBudgetExcess, soft_violation_area: r.meanLatencyViolation + r.meanCostViolation + r.meanLoadViolation, hard_shortfall_area: r.meanReliabilityShortfall + r.meanSecurityShortfall });
    for (const s of readJson(path.join(ROOT, "configs/review-b9-penalty-sensitivity-v1.json")).settings) { const v = r => rescore(parts(r), s), c = matrix(of("charon"), v);
        report.sensitivity[s.id] = { means: Object.fromEntries(["static", "charon", "mpc_Efull"].map(p => [p, mean(of(p).map(v))])), minusStatic: crossed(c, matrix(of("static"), v), s.id + "s"), minusMpc: crossed(c, matrix(of("mpc_Efull"), v), s.id + "m") }; }
    fs.writeFileSync(path.join(OUT, "matched_summary.json"), JSON.stringify(report, null, 1));
    const f = x => x.toFixed(4), i = c => `${f(c.difference)} 95% [${c.ci95.map(f)}] 98.33% [${c.ci9833.map(f)}] se ${c.standardError.toFixed(5)}`;
    for (const p of policies) console.log(p.padEnd(16), report.means[p].constrainedUtility.toFixed(6), report.charonMinus[p] ? i(report.charonMinus[p]) : "");
    if (report.holdRule.violation) console.log("hold rule, violation", i(report.holdRule.violation)); console.log(report.variation);
    for (const [k, s] of Object.entries(report.sensitivity)) console.log(k.padEnd(20), Object.values(s.means).map(f).join(" "), "| static", i(s.minusStatic), "| mpc", i(s.minusMpc));
}
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
module.exports = { crossed, matrix, shortlist };
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
