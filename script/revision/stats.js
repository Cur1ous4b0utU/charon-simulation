"use strict";
const fs = require("fs"), path = require("path"), readline = require("readline");
const { bootstrap } = require("./control");
const ROOT = path.resolve(__dirname, "../.."), OUT = path.join(ROOT, "revision-results"), E = path.resolve(process.argv[2]);
const FIELDS = ["constrainedUtility", "failureRate", "unservedRate", "meanE2eMs", "p95E2eMs", "meanCostGwei"];
const mean = a => a.reduce((s, x) => s + x, 0) / a.length, sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const lines = async (f, use) => { for await (const l of readline.createInterface({ input: fs.createReadStream(f) })) if (l.trim()) use(JSON.parse(l)); };
const phi = z => { const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2), x = Math.abs(z) / Math.SQRT2, e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return z >= 0 ? (1 + e) / 2 : (1 - e) / 2; };
(async () => {
    const rows = [], add = (policy, actor, seed, schedule, profile, m) => rows.push({ policy, ...(actor === null ? {} : { actor }), seed, schedule, profile, ...Object.fromEntries(FIELDS.filter(k => Number.isFinite(m[k])).map(k => [k, m[k]])) });
    await lines(path.join(E, "review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/cell-checkpoint.jsonl"), r => {
        if (r.key.startsWith("comparators|")) { add("static", null, r.workload_seed, r.schedule, r.profile, r.static); add("mpc8", null, r.workload_seed, r.schedule, r.profile, r.finite); add("search8", null, r.workload_seed, r.schedule, r.profile, r.objective); }
        if (r.key.startsWith("policies|")) { add("charon", r.actor_seed, r.workload_seed, r.schedule, r.profile, r.charon); add("rfa", r.actor_seed, r.workload_seed, r.schedule, r.profile, r.learned); } });
    const branches = new Set(), mpc = path.join(E, "review-phase11-mpc-rate-alignment-audit/intrinsic-four-mpc-rate-init-factorial-01/mpc-checkpoint.jsonl");
    if (fs.existsSync(mpc)) await lines(mpc, r => { const p = `mpc_${r.branch}_rate${r.rate}`; branches.add(p); add(p, null, r.workload_seed, r.schedule, r.profile, { constrainedUtility: r.constrained_utility }); });
    const out = { cells: Object.fromEntries([...new Set(rows.map(r => r.policy))].map(p => [p, rows.filter(r => r.policy === p).length])), means: {}, contrasts: {}, variation: {}, power: {} };
    for (const p of Object.keys(out.cells)) out.means[p] = Object.fromEntries(FIELDS.map(k => [k, rows.filter(r => r.policy === p && k in r).map(r => r[k])]).filter(([, a]) => a.length).map(([k, a]) => [k, mean(a)]));
    for (const other of ["static", "rfa", "mpc8", "search8", ...branches]) for (const k of FIELDS) if (k in out.means[other]) (out.contrasts[`charon-${other}`] ??= {})[k] = bootstrap(rows, "charon", other, k);
    const group = (field, p, ref) => { const base = new Map(rows.filter(r => r.policy === ref).map(r => [[r.seed, r.schedule, r.profile].join(), r.constrainedUtility])), g = {}; for (const r of rows) if (r.policy === p) (g[r[field]] ??= []).push(r.constrainedUtility - (ref ? base.get([r.seed, r.schedule, r.profile].join()) : 0)); return Object.values(g).map(mean); };
    for (const [name, ref] of [["utility", null], ["minus static", "static"], ...[...branches].map(b => [`minus ${b}`, b])]) { const a = group("actor", "charon", ref), w = group("seed", "charon", ref); out.variation[name] = { sdBetweenActors: sd(a), sdBetweenWorkloads: sd(w), minActor: Math.min(...a), maxActor: Math.max(...a) }; }
    for (const b of branches) { const c = bootstrap(rows, "charon", b, "constrainedUtility", 10000, 1 - 0.05 / 3), se = (c.upper - c.lower) / (2 * 2.39398), pow = (d, m) => phi((d + m) / se - 2.39398);
        out.power[b] = { ...c, standardError: se, powerIfEqual: pow(0, 0.003), powerAtObserved: pow(c.difference, 0.003), smallestMarginWith80PercentPowerIfEqual: (2.39398 + 0.84162) * se }; }
    fs.writeFileSync(path.join(OUT, "stats.json"), JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1));
})().catch(e => { console.error(e); process.exit(1); });
