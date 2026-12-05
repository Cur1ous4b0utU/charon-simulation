"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const test = require("node:test");

const ROOT = path.join(__dirname, "..");
const {
    BASIS_ID, BASIS_HASH, liftIntrinsic, normalizeFrozenActor,
    inferIntrinsic, projectMappedWeights, projectIntrinsicWeights,
} = require("../script/lib/intrinsic-four-fixed-runtime");
const { intrinsicToCentered } = require("../script/lib/intrinsic-four-action");
const { applyPolicyGate, buildPolicyDecision } = require("../script/lib/intrinsic-four-trust-v1");

const frozenActorPath = path.join(ROOT, "evidence", "review-phase11-charon-federated-training",
    "intrinsic-four-final-charon-training-20seed-01", "algorithm-seed-7031", "frozen-actor.json");

test("Q1e9 Helmert lift is domain-separated and exactly zero-sum", () => {
    assert.equal(BASIS_ID, "helmert_zero_sum_5x4_q1e9_v1");
    assert.match(BASIS_HASH, /^[0-9a-f]{64}$/);
    const lifted = liftIntrinsic([500_000_000n, -250_000_000n, 125_000_000n, -750_000_000n]);
    assert.equal(lifted.length, 5);
    assert.equal(lifted.reduce((sum, value) => sum + value, 0n), 0n);
});

test("fixed intrinsic-four inference binds Phase-11 seed 7031 and preserves policy constraints", () => {
    const source = JSON.parse(fs.readFileSync(frozenActorPath, "utf8"));
    const model = normalizeFrozenActor(source);
    const observation = [0.83, 0.12, 0.16, 0.27, 0.0, 0.19, 0.97, 0.7, 1.0, 0.05,
        0.2, 0.28, 0.28, 0.12, 0.12, 0.15, 0.2, 0.05, 0.9, 0.4, 0.1, 0.7, 0.3, 0.2, 0.6, 0.5];
    const trace = inferIntrinsic(model, observation);
    assert.equal(trace.intrinsicAction.length, 4);
    assert.equal(trace.mappedAction.length, 5);
    assert.equal(trace.mappedAction.reduce((sum, value) => sum + value, 0n), 0n);
    const projected = projectIntrinsicWeights([20, 20, 20, 20, 20], trace.intrinsicAction);
    assert.equal(projected.quantizedWeights.reduce((sum, value) => sum + value, 0n), 100_000_000_000n);
    assert.ok(projected.quantizedWeights.every(value => value >= 12_000_000_000n && value <= 38_000_000_000n));
    assert.ok(projected.maximumCoordinateDelta <= 4_000_000_000n);
    const mappedProjection = projectMappedWeights([20, 20, 20, 20, 20], trace.mappedAction);
    assert.deepEqual(mappedProjection.quantizedWeights, projected.quantizedWeights);
});

test("Q1e9 lift remains within quantization tolerance of the real Helmert lift", () => {
    const input = [0.37, -0.23, 0.61, -0.44];
    const fixed = liftIntrinsic(input.map(value => BigInt(Math.round(value * 1e9))))
        .map(value => Number(value) / 1e9);
    const floating = intrinsicToCentered(input);
    assert.ok(Math.max(...fixed.map((value, index) => Math.abs(value - floating[index]))) < 3e-9);
});

test("separated intrinsic-four gate is semantically identical to the public decision helper", () => {
    const action = [250_000_000n, -100_000_000n, 350_000_000n, -200_000_000n];
    const current = [20n, 28n, 28n, 12n, 12n].map(value => value * 1_000_000_000n);
    const projected = projectIntrinsicWeights(current.map(value => Number(value) / 1e9), action).quantizedWeights;
    const scores = { holdExpectedScore: 100n, proposedExpectedScore: 96n, maximumDegradation: 5n };
    const root = `0x${"42".repeat(32)}`;
    assert.deepEqual(applyPolicyGate(current, projected, scores, root),
        buildPolicyDecision(current, action, scores, root));
});
