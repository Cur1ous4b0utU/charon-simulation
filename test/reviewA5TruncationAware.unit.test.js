"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { actorOutputBiasDirection, colludingRayAttack, maximumRadiusAboutCenter,
    fixedWeiszfeldSnapshots, l2Distance } = require("../script/lib/review-a5-truncation-aware");

test("A5 targeted output-bias direction occupies only intrinsic mean-bias coordinates", () => {
    const shapes = [[2, 3], [3], [3, 4], [4], [4, 8], [8]];
    const direction = actorOutputBiasDirection(shapes, [0.95, -0.95, 0.95, -0.95], 70);
    const actorParameters = 65;
    const biasOffset = actorParameters - 8;
    assert.ok(Math.abs(Math.hypot(...direction) - 1) < 1e-12);
    assert.deepEqual([...direction].map((value, index) => value !== 0 ? index : null).filter(Number.isInteger),
        [biasOffset, biasOffset + 1, biasOffset + 2, biasOffset + 3]);
});

test("A5 colluding ray obeys the frozen radial envelope", () => {
    const models = [Float64Array.from([1, 0]), Float64Array.from([0, 1]), Float64Array.from([2, 2])];
    const center = Float64Array.from([0.5, 0.5]);
    const direction = Float64Array.from([1, 0]);
    const attacked = colludingRayAttack(models, [0, 2], center, direction, 2);
    assert.deepEqual([...attacked[0]], [2.5, 0.5]);
    assert.equal(attacked[1], models[1]);
    assert.equal(l2Distance(attacked[2], center), 2);
    assert.equal(maximumRadiusAboutCenter(attacked, [0, 2], center), 2);
});

test("A5 fixed Weiszfeld search captures the requested deterministic endpoints", () => {
    const snapshots = fixedWeiszfeldSnapshots([
        Float64Array.from([0, 0]), Float64Array.from([2, 0]), Float64Array.from([1, 1])
    ], [1, 3, 5], 1e-12);
    assert.deepEqual([...snapshots.keys()], [1, 3, 5]);
    assert.equal(snapshots.get(5).length, 2);
});
