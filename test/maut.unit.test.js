"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { applyIncreaseAction, applySignedAction, feasibleSignedActions, projectWeights, scoreMetrics } = require("../script/lib/maut");

test("all five DQN actions remain on the bounded simplex", () => {
    for (let action = 0; action < 5; action++) {
        const next = applyIncreaseAction([20, 20, 20, 20, 20], action);
        assert.equal(Math.round(next.reduce((a, b) => a + b, 0) * 10) / 10, 100);
        assert.ok(next.every(v => v >= 12 && v <= 38));
        assert.ok(next[action] > 20);
    }
});

test("projection handles boundary weights deterministically", () => {
    const projected = projectWeights([50, 1, 30, 10, 9]);
    assert.equal(projected.reduce((a, b) => a + b, 0), 100);
    assert.ok(projected.every(v => v >= 12 && v <= 38));
});

test("V2.2 signed actions support inverse updates, hold, and boundary masking", () => {
    const base = [20, 20, 20, 20, 20];
    assert.ok(applySignedAction(base, 0)[0] > 20);
    assert.ok(applySignedAction(base, 5)[0] < 20);
    assert.deepEqual(applySignedAction(base, 10), base);
    const boundary = [38, 15.5, 15.5, 15.5, 15.5];
    const feasible = feasibleSignedActions(boundary);
    assert.equal(feasible.includes(0), false);
    assert.equal(feasible.includes(5), true);
    assert.equal(feasible.includes(10), true);
});

test("MAUT score is monotone in cost metrics and reliability", () => {
    const weights = [20, 20, 20, 20, 20];
    const base = { security: 0.9, latencyMs: 100, gasGwei: 20, load: 2000, reliability: 0.9 };
    assert.ok(scoreMetrics(weights, { ...base, latencyMs: 200 }) <= scoreMetrics(weights, base));
    assert.ok(scoreMetrics(weights, { ...base, gasGwei: 40 }) <= scoreMetrics(weights, base));
    assert.ok(scoreMetrics(weights, { ...base, load: 4000 }) <= scoreMetrics(weights, base));
    assert.ok(scoreMetrics(weights, { ...base, reliability: 0.99 }) >= scoreMetrics(weights, base));
});
