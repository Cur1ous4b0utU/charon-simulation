"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), seedrandom = require("seedrandom");
const { geometricMedianFlat, DISTANCE_FLOOR } = require("../script/lib/tensor-aggregation");
const { fixedPointGeometricMedian, inverseDistanceWeight, NUM_WORKERS, MODEL_SIZE, OFFSET,
    DISTANCE_FLOOR: FIXED_FLOOR } = require("../script/lib/geometric-median-fraud-proof");
const { fixedPointGeometricMedianSigned } = require("../script/lib/review-phase8-commitment-graph");
const { roundDivHalfUp } = require("../script/lib/review-phase8-signed-arithmetic");

const norm = v => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
function attacked(B, d, radius, targetRadii = 2) {
    const rng = seedrandom("revised-aggregation"), honest = [];
    for (let i = 0; i < NUM_WORKERS - B; i++) { const v = Float64Array.from({ length: d }, () => rng() - 0.5); const n = norm(v); honest.push(v.map(x => x * radius / n)); }
    const target = new Float64Array(d).fill(targetRadii * radius / Math.sqrt(d));
    const sum = new Float64Array(d); for (const v of honest) for (let i = 0; i < d; i++) sum[i] += v[i];
    const other = target.map((t, i) => (NUM_WORKERS * t - sum[i] - t) / (B - 1));
    return { models: [...honest, target, ...Array.from({ length: B - 1 }, () => other)], target, honest };
}
const capture = (v, t) => v.reduce((s, x, i) => s + x * t[i], 0) / t.reduce((s, x) => s + x * x, 0);

test("two colluders capture the original rule but not the floored rule", () => {
    for (const B of [2, 6, 9]) {
        const { models, target } = attacked(B, 4000, 0.3);
        assert.ok(capture(geometricMedianFlat(models, 10, 1e-6, 0), target) > 0.99, `original B=${B}`);
        assert.ok(capture(geometricMedianFlat(models), target) < 0.35, `revised B=${B}`);
    }
});

test("the floor changes nothing when every distance exceeds it", () => {
    const { honest } = attacked(2, 4000, 0.3);
    assert.deepEqual(geometricMedianFlat(honest), geometricMedianFlat(honest, 10, 0, 0));
    const early = geometricMedianFlat(honest, 10, 1e-6, 0);
    assert.ok(geometricMedianFlat(honest).every((x, i) => Math.abs(x - early[i]) < 1e-6));
});

test("float, fixed-point, and circuit floors are equal", () => {
    assert.equal(BigInt(DISTANCE_FLOOR * 1e9), FIXED_FLOOR);
    assert.equal(inverseDistanceWeight(0n).inverseWeight, (1n << 64n) / FIXED_FLOOR);
    const circuit = require("fs").readFileSync(require("path").join(__dirname, "../circuits/geometric_median_inverse.circom"), "utf8");
    assert.equal(BigInt(circuit.match(/DISTANCE_FLOOR = (\d+)/)[1]), FIXED_FLOOR);
});

test("ties round upward for either sign", () => {
    assert.deepEqual([[5, 2], [-5, 2], [-7, 2], [7, 3], [-7, 3], [-6, 3]].map(([a, b]) => Number(roundDivHalfUp(a, b))), [3, -2, -3, 2, -2, -2]);
});

test("signed and offset traces agree at every iterate", () => {
    const rng = seedrandom("agreement");
    const signed = Array.from({ length: NUM_WORKERS }, () => BigInt64Array.from({ length: MODEL_SIZE }, () => BigInt(Math.round((rng() - 0.5) * 4e6))));
    const offset = signed.map(m => Uint32Array.from(m, x => Number(x) + OFFSET));
    const a = fixedPointGeometricMedianSigned(signed, { iterations: 2 }), b = fixedPointGeometricMedian(offset, 2);
    a.iterates.forEach((it, h) => it.forEach((x, i) => { if (Number(x) + OFFSET !== b.iterates[h][i]) assert.fail(`iterate ${h}, coordinate ${i}`); }));
});
