"use strict";
const { geometricMedianFlat } = require("../lib/tensor-aggregation"), seedrandom = require("seedrandom"), fs = require("fs"), path = require("path");
const N = 30, D = 62218, norm = v => { let s = 0; for (const x of v) s += x * x; return Math.sqrt(s); }, table = [];
for (const RADIUS of [0.2, 0.5, 1]) { const rng = seedrandom("collusion"), gauss = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
    const all = Array.from({ length: N }, () => { const v = Float64Array.from({ length: D }, gauss), n = norm(v); return v.map(x => x * RADIUS / n); });
    for (const B of [1, 2, 3, 6, 9, 10, 11, 12]) { const honest = all.slice(0, N - B), sum = new Float64Array(D); for (const v of honest) for (let j = 0; j < D; j++) sum[j] += v[j]; const row = { RADIUS, B, original: 0, revised: 0, converged: 0 };
        for (const far of [0.5, 1, 2, 5, 20]) { const t = new Float64Array(D).fill(far * RADIUS / Math.sqrt(D)), other = t.map((x, j) => (N * x - sum[j] - x) / Math.max(1, B - 1)), models = B === 1 ? [...honest, t.map((x, j) => (N * x - sum[j]))] : [...honest, t, ...Array(B - 1).fill(other)];
            const reach = v => norm(v) / RADIUS; row.original = Math.max(row.original, reach(geometricMedianFlat(models, 10, 1e-6, 0))); row.revised = Math.max(row.revised, reach(geometricMedianFlat(models))); row.converged = Math.max(row.converged, reach(geometricMedianFlat(models, 200))); }
        table.push(row); } }
console.table(table); fs.writeFileSync(path.resolve(__dirname, "../../revision-results/collusion.json"), JSON.stringify(table, null, 1));
