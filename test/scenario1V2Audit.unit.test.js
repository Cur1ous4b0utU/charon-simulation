"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { feasibleSignedActions, applySignedAction } = require("../script/lib/maut");
const {
    buildAuditWorkload,
    simulateStaticWeights,
    simulateStaticWeightsPhases,
    rolloutExpectedAction,
    enumerateBoundedSimplex,
} = require("../script/lib/scenario1-v2-audit");

const config = JSON.parse(fs.readFileSync(
    path.join(__dirname, "..", "configs", "protocol-v2.2-development-candidate.json"), "utf8"
));

test("coarse bounded-simplex grid is exact, unique, and deterministic", () => {
    const first = enumerateBoundedSimplex({ min: 12, max: 38, total: 100, step: 4 });
    const second = enumerateBoundedSimplex({ min: 12, max: 38, total: 100, step: 4 });
    assert.equal(first.length, 826);
    assert.deepEqual(first, second);
    assert.equal(new Set(first.map(values => values.join("|"))).size, first.length);
    for (const weights of first) {
        assert.equal(weights.reduce((sum, value) => sum + value, 0), 100);
        assert.ok(weights.every(value => value >= 12 && value <= 38));
    }
});

test("static ceiling simulation is reproducible on immutable common workloads", () => {
    const workload = buildAuditWorkload(config, 21, 25, "capacity");
    const weights = config.baselines.acheronWeights;
    const first = simulateStaticWeights(workload, weights, config);
    const second = simulateStaticWeights(workload, weights, config);
    assert.deepEqual(first, second);
    assert.equal(workload.disturbance.type, "capacity");
});

test("phase simulation preserves the full-run reward and queue continuity", () => {
    const workload = buildAuditWorkload(config, 21, 40, "reliability");
    const weights = config.baselines.acheronWeights;
    const full = simulateStaticWeights(workload, weights, config);
    const phased = simulateStaticWeightsPhases(workload, weights, config, 20);
    assert.equal(phased.pre.requests, 20);
    assert.equal(phased.post.requests, 20);
    assert.ok(Math.abs((phased.pre.meanReward + phased.post.meanReward) / 2 - full.meanReward) < 1e-12);
});

test("counterfactual rollout compares every feasible action from one cloned queue state", () => {
    const workload = buildAuditWorkload(config, 21, 30, "latency");
    const base = config.baselines.acheronWeights;
    const actions = feasibleSignedActions(base, config.controller.actionDelta);
    const rows = actions.map(action => rolloutExpectedAction({
        workload,
        decisionIndex: 0,
        baseWeights: base,
        candidateWeights: applySignedAction(base, action, config.controller.actionDelta),
        availability: {},
        config,
        activationDelay: 1,
        horizon: 10,
    }));
    assert.equal(rows.length, actions.length);
    assert.ok(rows.every(row => row.affectedRequests === 10));
    assert.ok(rows.every(row => Number.isFinite(row.cumulativeReward)));
});
