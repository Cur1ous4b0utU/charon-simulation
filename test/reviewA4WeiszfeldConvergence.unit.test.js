"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { geometricMedianTrajectory, attackConditions } = require("../script/audit_review_a4_weiszfeld_convergence");

test("A4 trajectory captures fixed profiles and a strict converged reference", () => {
    const vectors = [
        Float64Array.from([0, 0]),
        Float64Array.from([2, 0]),
        Float64Array.from([1, 1])
    ];
    const result = geometricMedianTrajectory(vectors, {
        snapshotIterations: [1, 3, 5], maximumIterations: 200,
        distanceTolerance: 1e-12, movementTolerance: 1e-10, stationarityEpsilon: 1e-12
    });
    assert.deepEqual([...result.snapshots.keys()], [1, 3, 5]);
    assert.ok(result.converged.iteration <= 200);
    assert.equal(result.converged.convergenceReason, "movement_tolerance");
    assert.ok(result.converged.movement < 1e-10);
});

test("A4 condition expansion is the frozen three-by-three factorial", () => {
    const rows = attackConditions({ campaign: {
        maliciousWorkers: [9, 12, 14],
        attacks: [
            { id: "model_replacement", replacementScale: 10 },
            { id: "normalized", normalizedScale: 2 },
            { id: "min_max", adaptiveBoundaryFraction: 1 }
        ]
    } });
    assert.equal(rows.length, 9);
    assert.equal(rows[0].id, "model_replacement_b9");
    assert.equal(rows.at(-1).id, "min_max_b14");
});

test("A4-B changes only the deterministic Weiszfeld initializer", () => {
    const vectors = [
        Float64Array.from([0, 0]),
        Float64Array.from([0, 1]),
        Float64Array.from([1, 0]),
        Float64Array.from([20, 20])
    ];
    const common = { snapshotIterations: [1, 10], maximumIterations: 1000,
        distanceTolerance: 1e-12, movementTolerance: 1e-12, stationarityEpsilon: 1e-12 };
    const mean = geometricMedianTrajectory(vectors, { ...common, initializer: "arithmetic_mean" });
    const median = geometricMedianTrajectory(vectors, { ...common, initializer: "coordinate_median" });
    assert.notDeepEqual(Array.from(mean.snapshots.get(1).vector), Array.from(median.snapshots.get(1).vector));
    assert.ok(rms(mean.converged.vector, median.converged.vector) < 1e-8);
    assert.throws(() => geometricMedianTrajectory(vectors, { ...common, initializer: "unsupported" }),
        /Unsupported Weiszfeld initializer/);
});

function rms(left, right) {
    let squared = 0;
    for (let index = 0; index < left.length; index++) squared += (left[index] - right[index]) ** 2;
    return Math.sqrt(squared / left.length);
}
