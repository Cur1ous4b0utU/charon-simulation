"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const { fitWeights, runStatic, runSearch, bootstrap, tasks, generateV27Workload, V27 } = require("./control");
const OUT = path.resolve(__dirname, "../../revision-results"), CASES = { "0-100": [20, 20, 20, 20, 20], "5-60": [20, 20, 20, 20, 20], "8-44": [20, 20, 20, 20, 20], "12-38": [20, 20, 20, 20, 20], "15-30": [20, 20, 20, 20, 20] };
if (process.argv[2]) {
    const key = process.argv[2], bounds = key.split("-").map(Number), fit = fitWeights(Array.from({ length: 10 }, (_, i) => 1151 + i), CASES[key], bounds), rows = [];
    for (const [seed, schedule, profile] of tasks()) { const load = generateV27Workload(V27, seed, schedule, profile, 1600, 100);
        for (const [kind, r] of [["fixed", runStatic(load, fit.weights)], ["search", runSearch(load, 4, bounds, fit.weights)]]) rows.push({ policy: `${kind} ${key}`, seed, schedule, profile, ...r }); }
    process.stdout.write(JSON.stringify({ key, weights: fit.weights, rows }));
} else Promise.all(Object.keys(CASES).map(k => new Promise((ok, no) => cp.execFile(process.execPath, [__filename, k], { maxBuffer: 1e8 }, (e, out) => e ? no(e) : ok(JSON.parse(out)))))).then(all => {
    const rows = all.flatMap(a => a.rows), mean = a => a.reduce((s, x) => s + x, 0) / a.length, table = [];
    for (const { key, weights } of all) for (const kind of ["fixed", "search"]) { const policy = `${kind} ${key}`, own = rows.filter(r => r.policy === policy), d = key === "12-38" ? null : bootstrap(rows, policy, `${kind} 12-38`, "constrainedUtility");
        table.push({ policy, start: weights.join("/"), utility: mean(own.map(r => r.constrainedUtility)), failure: mean(own.map(r => r.failureRate)), p95: mean(own.map(r => r.p95E2eMs)), l1: mean(own.map(r => r.meanL1Move)), minus12to38: d }); }
    fs.writeFileSync(path.join(OUT, "bounds.json"), JSON.stringify(table, null, 1)); console.table(table.map(t => ({ ...t, minus12to38: t.minus12to38 && Object.values(t.minus12to38).map(x => x.toFixed(4)).join(" ") })));
});
