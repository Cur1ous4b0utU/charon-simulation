"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), seedrandom = require("seedrandom");
const { geometricMedianFlat } = require("../lib/tensor-aggregation"), { fixedPointGeometricMedianSigned } = require("../lib/review-phase8-commitment-graph");
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1], time = f => { const t = process.hrtime.bigint(); f(); return Number(process.hrtime.bigint() - t) / 1e6; };
const rows = [];
for (const [N, d] of [[10, 62218], [30, 62218], [60, 62218], [100, 62218], [200, 62218], [30, 15554], [30, 31109], [30, 124436], [30, 248872]]) {
    const rng = seedrandom(`${N}|${d}`), models = Array.from({ length: N }, () => Float64Array.from({ length: d }, () => (rng() - 0.5) * 0.01));
    const q = models.map(m => BigInt64Array.from(m, x => BigInt(Math.round(x * 1e9)))); geometricMedianFlat(models);
    const floating = med(Array.from({ length: 5 }, () => time(() => geometricMedianFlat(models)))), fixed = med(Array.from({ length: N * d > 1.9e6 ? 1 : 3 }, () => time(() => fixedPointGeometricMedianSigned(q))));
    rows.push({ N, d, floatingMs: Math.round(floating), fixedPointWithCommitmentsMs: Math.round(fixed) }); console.log(rows.at(-1));
}
const out = path.resolve(__dirname, "../../revision-results"); fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "aggregation_cost.json"), JSON.stringify({ cpu: os.cpus()[0].model, node: process.version, rows }, null, 1));
