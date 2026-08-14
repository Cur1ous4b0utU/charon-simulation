"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { aggregateFlat, geometricMedianFlatWithDiagnostics, aggregateModulesFlat,
    clippedFedAvgFlatWithDiagnostics, krumFlatWithDiagnostics, multiKrumFlatWithDiagnostics }
    = require("../script/lib/tensor-aggregation");

test("flat tensor FedAvg preserves every coordinate", () => {
    assert.deepEqual(Array.from(aggregateFlat([[1, 3], [3, 5]], "fedavg")), [2, 4]);
});

test("flat tensor robust aggregators resist a gross model outlier", () => {
    const updates = [[20, 20], [21, 19], [19, 21], [20, 20], [1000, -1000]];
    assert.deepEqual(Array.from(aggregateFlat(updates, "median")), [20, 20]);
    const trimmed = Array.from(aggregateFlat(updates, "trimmed_mean", { trimRatio: 0.2 }));
    assert.ok(Math.abs(trimmed[0] - 20) < 1);
    assert.ok(Math.abs(trimmed[1] - 20) < 1);
    const geometric = Array.from(aggregateFlat(updates, "geometric_median", { iterations: 30 }));
    assert.ok(Math.abs(geometric[0] - 20) < 1);
    assert.ok(Math.abs(geometric[1] - 20) < 1);
});

test("clipped FedAvg clips client updates relative to the supplied anchor", () => {
    const anchor = [10, 10];
    const updates = [[11, 10], [10, 11], [100, 100]];
    const unclipped = Array.from(aggregateFlat(updates, "fedavg"));
    const clipped = Array.from(aggregateFlat(updates, "clipped_fedavg",
        { anchor, clipMultiplier: 1 }));
    assert.ok(clipped[0] < unclipped[0]);
    assert.ok(clipped[1] < unclipped[1]);
    assert.ok(clipped.every(value => value >= 10));
    assert.throws(() => aggregateFlat(updates, "clipped_fedavg", { anchor: [10] }), /Anchor/);
});

test("median-L2 clipping exposes the frozen cap and zero-cap behavior", () => {
    const result = clippedFedAvgFlatWithDiagnostics([[3, 4], [0, 0], [6, 8]], [0, 0], 2);
    assert.equal(result.medianL2Norm, 5);
    assert.equal(result.cap, 10);
    assert.deepEqual(result.scales, [1, 1, 1]);
    const zero = clippedFedAvgFlatWithDiagnostics([[0, 0], [0, 0], [3, 4]], [0, 0], 2);
    assert.equal(zero.cap, 0);
    assert.deepEqual(zero.scales, [1, 1, 0]);
    assert.deepEqual(Array.from(zero.vector), [0, 0]);
});

test("Krum and Multi-Krum use the declared f and deterministic score ordering", () => {
    const vectors = [[0, 0], [0.1, 0], [0, 0.1], [0.1, 0.1], [100, -100]];
    const krum = krumFlatWithDiagnostics(vectors, 1);
    assert.equal(krum.selectedIndices.length, 1);
    assert.notEqual(krum.selectedIndices[0], 4);
    const multi = multiKrumFlatWithDiagnostics(vectors, 1, 2,
        { pairwiseDistances: krum.pairwiseDistances });
    assert.equal(multi.selectedIndices.length, 2);
    assert.equal(multi.selectedIndices.includes(4), false);
    assert.throws(() => krumFlatWithDiagnostics(vectors, 2), /n >= 2f \+ 3/);
    assert.throws(() => multiKrumFlatWithDiagnostics(vectors, 1, 3), /Multi-Krum m/);
});

test("flat tensor aggregation fails closed on malformed vectors", () => {
    assert.throws(() => aggregateFlat([[1], [2, 3]], "median"), /equal length/);
    assert.throws(() => aggregateFlat([[1], [2]], "unknown"), /Unsupported/);
});

test("Weiszfeld diagnostics expose a non-increasing objective and finite residuals", () => {
    const vectors = [[0, 0], [1, 0], [0, 1], [1, 1], [20, 20]];
    const short = geometricMedianFlatWithDiagnostics(vectors,
        { maximumIterations: 2, tolerance: 1e-12 });
    const converged = geometricMedianFlatWithDiagnostics(vectors,
        { maximumIterations: 200, tolerance: 1e-10 });
    assert.ok(short.trace.every((row, index) => index === 0
        || row.objective <= short.trace[index - 1].objective + 1e-10));
    assert.ok(converged.objective <= short.objective + 1e-10);
    assert.ok(Number.isFinite(converged.finalMovement));
    assert.ok(Number.isFinite(converged.finalStationarity));
    assert.ok(converged.finalStationarity >= 0);
});

test("module-wise aggregation covers actor and critics exactly", () => {
    const vectors = [[0, 0, 10, 10, 20, 20], [1, 1, 11, 11, 21, 21],
        [2, 2, 12, 12, 22, 22]];
    const modules = [{ name: "actor", start: 0, end: 2 },
        { name: "q1", start: 2, end: 4 }, { name: "q2", start: 4, end: 6 }];
    const result = aggregateModulesFlat(vectors, modules,
        "geometric_median_diagnostic", { maximumIterations: 50 });
    assert.equal(result.vector.length, 6);
    assert.deepEqual(result.diagnostics.map(row => row.module), ["actor", "q1", "q2"]);
    assert.ok(result.diagnostics.every(row => row.parameters === 2));
    assert.throws(() => aggregateModulesFlat(vectors,
        [{ name: "partial", start: 0, end: 2 }], "fedavg"), /cover/);
    assert.throws(() => aggregateModulesFlat(vectors,
        [{ start: 0, end: 4 }, { start: 3, end: 6 }], "fedavg"), /overlap/);
});
