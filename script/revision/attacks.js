"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const { aggregateFlat, geometricMedianFlat, DISTANCE_FLOOR } = require("../lib/tensor-aggregation");
const { applyByzantineAttack, deterministicWorkerOrder } = require("../lib/byzantine-model-attacks");
const { targetedActorBiasAttack } = require("../lib/persistent-frl-closure");
const { fixedPointGeometricMedianSigned, quantizeVector } = require("../lib/review-phase8-commitment-graph");
const { loadProtocolConfig } = require("../lib/protocol-config");
const { V27, SCHEDULES, PROFILES, REFINED, generateV27Workload, bootstrap, makeAgent } = require("./control");
const { runFrozenV28ActorEpisode } = require("../lib/v28-cumulative-sac-environment");
const ROOT = path.resolve(__dirname, "../.."), OUT = path.join(ROOT, process.argv.includes("--smoke") ? "revision-smoke" : "revision-results");
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i < 0 ? d : process.argv[i + 1]; };
const flag = n => process.argv.includes("--" + n), mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, ""));
const dist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };
const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const SHAPES = [[26, 128], [128], [128, 128], [128], [128, 8], [8]], ACTOR = 21000, D = 62218, TRIGGER = 15, N = 30;
const BIAS = [0.95, -0.95, 0.95, -0.95];

const smoke = flag("smoke"), seeds = smoke ? [7031] : [7031, 7032, 7033, 7034, 7035], loadSeeds = smoke ? [7091] : [7091, 7092, 7093, 7094];
const LEVELS = smoke ? [9] : [1, 2, 3, 6, 9, 12];
const AGG = {
    fedavg: m => aggregateFlat(m, "fedavg"), weiszfeld_revised: m => geometricMedianFlat(m),
    weiszfeld_original: m => geometricMedianFlat(m, 10, 1e-6, 0), coordinate_median: m => aggregateFlat(m, "median"),
    trimmed_mean: m => aggregateFlat(m, "trimmed_mean", { trimRatio: 0.2 }),
    krum: (m, f) => aggregateFlat(m, "krum", { f }), multi_krum: (m, f) => aggregateFlat(m, "multi_krum", { f }),
};

function backdoor(clean) {
    const v = Float64Array.from(clean), o = [0, 3328, 3456, 19840, 19968, 20992];
    const weakest = (off, rows, cols) => { let best = 0, low = Infinity; for (let c = 0; c < cols; c++) { let s = 0; for (let r = 0; r < rows; r++) s += v[off + r * cols + c] ** 2; if (s < low) { low = s; best = c; } } return best; };
    const u = weakest(o[0], 26, 128), w = weakest(o[2], 128, 128);
    for (let r = 0; r < 26; r++) v[o[0] + r * 128 + u] = r === TRIGGER ? 10 : 0; v[o[1] + u] = -9;
    for (let r = 0; r < 128; r++) v[o[2] + r * 128 + w] = 0; for (let c = 0; c < 128; c++) v[o[2] + u * 128 + c] = c === w ? 1 : 0; v[o[3] + w] = 0;
    for (let c = 0; c < 8; c++) v[o[4] + w * 8 + c] = c < 4 ? 4 * Math.atanh(BIAS[c]) : 0;
    return v;
}
function meanAnchor(models, attackers, target) {
    const bad = new Set(attackers), sum = new Float64Array(D); models.forEach((m, i) => { if (!bad.has(i)) for (let j = 0; j < D; j++) sum[j] += m[j]; });
    if (attackers.length < 2) return null;
    const other = target.map((t, j) => (N * t - sum[j] - t) / (attackers.length - 1));
    return models.map((m, i) => !bad.has(i) ? m : i === attackers[0] ? target : other);
}
const ATTACKS = {
    model_replacement: c => std(c, "model_replacement"), sign_flip: c => std(c, "sign_flip"), alie: c => std(c, "alie"), normalized: c => std(c, "normalized"),
    low_norm_collusion: c => std(c, "low_norm_collusion"), min_max: c => std(c, "min_max"), min_sum: c => std(c, "min_sum"),
    targeted_bias: c => targetedActorBiasAttack(c.models, SHAPES, c.attackers, BIAS, 4),
    backdoor: c => { const b = backdoor(c.clean), k = N / c.attackers.length; return c.models.map((m, i) => c.attackers.includes(i) ? c.anchor.map((a, j) => a + k * (b[j] - a)) : m); },
    collusion_near: c => meanAnchor(c.models, c.attackers, c.clean.map((x, j) => x + 2 * c.radius * c.direction[j])),
    collusion_targeted: c => meanAnchor(c.models, c.attackers, targetedActorBiasAttack([c.clean], SHAPES, [0], BIAS, 4)[0]),
};
const std = (c, name) => applyByzantineAttack({ name, models: c.models, anchor: c.anchor, cleanAggregate: c.clean, attackerIndices: c.attackers });

function tensors(dir) {
    const meta = readJson(path.join(dir, "terminal-local-tensors.json")), b = fs.readFileSync(path.join(dir, "terminal-local-tensors.f64")), rows = [];
    for (let r = 0; r < meta.rows; r++) rows.push(new Float64Array(b.buffer.slice(b.byteOffset + r * D * 8, b.byteOffset + (r + 1) * D * 8)));
    return { anchor: rows[0], models: rows.slice(1) };
}
function minimumDistance(models) {
    let low = Infinity, all = [];
    for (let k = 0; k < 10; k++) { const x = k ? geometricMedianFlat(models, k, 0, 0) : aggregateFlat(models, "fedavg"); const d = models.map(m => dist(m, x)); all.push(...d); low = Math.min(low, ...d); }
    return { minimum: low, median: median(all) };
}

function worker(index, count, file) {
    const evidence = path.resolve(arg("evidence")), runtime = loadProtocolConfig(path.join(ROOT, "configs/review-phase11-charon-federation-v1.json"), ROOT);
    const gate0 = readJson(path.join(evidence, runtime.sourcePassedGate.replace(/^evidence[\\/]/, ""))), gate = { ...gate0, bestStatic: { ...gate0.bestStatic, weights: REFINED } };
    const dir = path.join(evidence, runtime.outputDefaults.trainingFolder, runtime.outputDefaults.trainingRunId), out = fs.openSync(file, "w");
    const loads = []; for (const s of loadSeeds) for (const f of SCHEDULES) for (const p of PROFILES) loads.push([s, f, p, generateV27Workload(V27, s, f, p, 1600, 100)]);
    const agent = makeAgent(runtime, 1);
    const evaluate = (vector, record) => { agent.restoreActorParameters(vector.slice(0, ACTOR), SHAPES);
        const probe = { act: (s, o) => { if (record) record.push(s); return agent.act(s, o); } };
        return loads.map(([seed, schedule, profile, workload]) => { const r = runFrozenV28ActorEpisode({ config: runtime, v27Protocol: V27, sourceGate: gate, workload, agent: probe }); return { seed, schedule, profile, u: r.constrainedUtility, route: r.relaySequence }; }); };
    const shift = (vector, clean, states) => { const acts = v => { agent.restoreActorParameters(v.slice(0, ACTOR), SHAPES); return states.map(s => agent.act(s, { deterministic: true }).residualAction); };
        const a = acts(vector), b = acts(clean); return mean(a.map((x, i) => Math.max(...x.map((y, j) => Math.abs(y - b[i][j]))))); };
    let n = 0;
    for (const actor of seeds) {
        const { anchor, models } = tensors(path.join(dir, `algorithm-seed-${actor}`)), cache = {};
        const order = deterministicWorkerOrder(N, actor), direction = new Float64Array(D); { const m = aggregateFlat(models, "fedavg"); let q = 0; for (let j = 0; j < D; j++) { direction[j] = anchor[j] - m[j]; q += direction[j] ** 2; } q = Math.sqrt(q) || 1; for (let j = 0; j < D; j++) direction[j] /= q; }
        const reference = name => cache[name] ??= (() => { const vector = AGG[name](models, 1), states = []; return { vector, rows: evaluate(vector, states), states: states.filter((_, i) => i % 6 === 0) }; })();
        const test = (attack, B, name, aggregate, ref = name) => {
            if (n++ % count !== index) return;
            const base = reference(ref), clean = base.vector, attackers = order.slice(0, B), radius = median(models.map(m => dist(m, clean)));
            const poisoned = ATTACKS[attack]({ models, anchor, clean, attackers, radius, direction }); if (!poisoned) return;
            const vector = aggregate(poisoned, B), rows = evaluate(vector), deviation = dist(vector, clean) / radius;
            const extra = attack === "backdoor" ? { triggerShift: shift(vector, clean, base.states.map(s => s.map((x, i) => i === TRIGGER ? 1 : x))), normalShift: shift(vector, clean, base.states.map(s => s.map((x, i) => i === TRIGGER ? Math.min(x, 0.8) : x))) } : {};
            rows.forEach((r, i) => fs.writeSync(out, JSON.stringify({ actor, attack, byzantine: B, aggregator: name, seed: r.seed, schedule: r.schedule, profile: r.profile, utilityChange: r.u - base.rows[i].u, disagreement: mean(r.route.map((x, k) => Number(x !== base.rows[i].route[k]))), deviation, ...extra }) + "\n"));
        };
        for (const attack of Object.keys(ATTACKS)) for (const B of LEVELS) for (const name of Object.keys(AGG)) test(attack, B, name, AGG[name]);
        for (const attack of ["targeted_bias", "min_max", "collusion_near"]) for (const B of smoke ? [9] : [9, 12]) for (const k of [1, 3, 5, 25, 100]) test(attack, B, `weiszfeld_revised_${k}it`, m => geometricMedianFlat(m, k), "weiszfeld_revised");
    }
    fs.closeSync(out);
}

function floorCheck(evidence) {
    const runtime = loadProtocolConfig(path.join(ROOT, "configs/review-phase11-charon-federation-v1.json"), ROOT);
    const dir = path.join(evidence, runtime.outputDefaults.trainingFolder, runtime.outputDefaults.trainingRunId), rows = [];
    for (let seed = 7031; seed <= (smoke ? 7031 : 7050); seed++) {
        const d = path.join(dir, `algorithm-seed-${seed}`), row = { seed };
        if (fs.existsSync(path.join(d, "terminal-local-tensors.f64"))) { const { models } = tensors(d); Object.assign(row, minimumDistance(models)); row.changedByFloor = dist(geometricMedianFlat(models), geometricMedianFlat(models, 10, 1e-6, 0)); }
        const csv = path.join(d, "federation-rounds.csv"); if (fs.existsSync(csv)) row.rounds = fs.readFileSync(csv, "utf8");
        rows.push(row);
    }
    const w = path.join(dir, "algorithm-seed-7031"); let witness = null;
    if (fs.existsSync(path.join(w, "terminal-local-tensors.f64"))) { const { models } = tensors(w), f = geometricMedianFlat(models), q = fixedPointGeometricMedianSigned(models.map(m => quantizeVector(m))).iterates.at(-1);
        let s = 0, x = 0; for (let j = 0; j < D; j++) { const e = Math.abs(Number(q[j]) / 1e9 - f[j]); s += e * e; x = Math.max(x, e); } witness = { rms: Math.sqrt(s / D), maximum: x, actorEqual: f.slice(0, ACTOR).every((v, j) => v === readJson(path.join(w, "frozen-actor.json")).flatActor[j]) }; }
    return { floor: DISTANCE_FLOOR, rows, witness };
}

async function main() {
    if (flag("worker")) return worker(Number(arg("index")), Number(arg("count")), arg("file"));
    fs.mkdirSync(OUT, { recursive: true }); const evidence = path.resolve(arg("evidence"));
    const check = floorCheck(evidence); fs.writeFileSync(path.join(OUT, "floor_check.json"), JSON.stringify(check));
    console.table(check.rows.map(({ rounds, ...r }) => r)); console.log("witness", check.witness);
    const jobs = Number(arg("jobs", Math.max(1, Math.min(8, os.cpus().length - 2)))), files = Array.from({ length: jobs }, (_, i) => path.join(OUT, `attacks-${i}.part`));
    await Promise.all(files.map((file, i) => new Promise((ok, no) => cp.spawn(process.execPath, [__filename, "--worker", "--index", i, "--count", jobs, "--file", file, "--evidence", evidence, ...(smoke ? ["--smoke"] : [])].map(String), { stdio: "inherit" }).on("exit", c => c ? no(new Error("worker failed")) : ok()))));
    const text = files.map(f => fs.readFileSync(f, "utf8")).join(""); fs.writeFileSync(path.join(OUT, "attack_cells.jsonl"), text); files.forEach(f => fs.unlinkSync(f));
    const groups = new Map(); for (const r of text.trim().split("\n").map(JSON.parse)) { const k = [r.attack, r.byzantine, r.aggregator].join("|"); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const family = Object.keys(ATTACKS).length * LEVELS.length;
    const summary = [...groups].map(([k, rows]) => { const [attack, byzantine, aggregator] = k.split("|"), zero = rows.map(r => ({ ...r, policy: "zero", value: 0 })), own = rows.map(r => ({ ...r, policy: "x", value: r.utilityChange }));
        const ci = l => bootstrap([...own, ...zero], "x", "zero", "value", 10000, l), a = ci(0.95), b = ci(1 - 0.05 / family), avg = f => mean(rows.map(r => r[f]));
        return { attack, byzantine: Number(byzantine), aggregator, utilityChange: a.difference, ci95: [a.lower, a.upper], adjusted: [b.lower, b.upper], disagreement: avg("disagreement"), deviation: avg("deviation"), ...(attack === "backdoor" ? { triggerShift: avg("triggerShift"), normalShift: avg("normalShift") } : {}) }; });
    fs.writeFileSync(path.join(OUT, "attack_summary.json"), JSON.stringify(summary, null, 1));
    console.table(summary.filter(s => s.byzantine === 9).map(s => ({ attack: s.attack, aggregator: s.aggregator, dU: s.utilityChange.toFixed(4), disagree: s.disagreement.toFixed(3), deviation: s.deviation.toFixed(2) })));
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
