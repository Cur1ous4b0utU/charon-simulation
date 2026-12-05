"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const seedrandom = require("seedrandom");
const { SACAgent } = require("../script/SACAgent");
const {
    boundedStickBreaking, smoothTargetWeights, FEDERATED_MODEL_PARAMETER_COUNT,
} = require("../script/lib/controller-v23");
const fs = require("node:fs");
const path = require("node:path");
const { buildAuditWorkload } = require("../script/lib/scenario1-v2-audit");
const { delayMatchedContinuousOracle } = require("../script/lib/sac-v23-evaluation");
const { postRouteExpectedTarget } = require("../script/lib/scenario1-sac-v23");

const v23Config = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "configs", "protocol-v2.3-sac-development-candidate.json"), "utf8"));

test("bounded stick-breaking always returns an exact feasible MAUT vector", () => {
    for (const latent of [[0,0,0,0], [20,-20,5,-5], [-8,9,-3,7]]) {
        const result = boundedStickBreaking(latent);
        assert.equal(result.weights.length, 5);
        assert.ok(result.weights.every(value => value >= 12 - 1e-7 && value <= 38 + 1e-7));
        assert.ok(Math.abs(result.weights.reduce((sum, value) => sum + value, 0) - 100) < 1e-8);
        assert.ok(Number.isFinite(result.logAbsDetJacobian));
    }
});

test("neutral-centred stick-breaking maps the zero latent action to equal MAUT weights", () => {
    const { weights } = boundedStickBreaking([0, 0, 0, 0]);
    weights.forEach(value => assert.ok(Math.abs(value - 20) < 1e-8));
});

test("smoothing preserves feasibility and enforces the per-decision rate limit", () => {
    const result = smoothTargetWeights([20,20,20,20,20], [38,12,12,12,26], { beta: 0.35, maxDelta: 4 });
    assert.ok(Math.abs(result.weights.reduce((sum, value) => sum + value, 0) - 100) < 1e-8);
    assert.ok(result.weights.every(value => value >= 12 && value <= 38));
    assert.ok(result.maxAbsoluteChange <= 4 + 1e-9);
});

test("SAC actor is stochastic in training and deterministic at evaluation", () => {
    const agent = new SACAgent({ rng: seedrandom("sac-v23-act-test") });
    try {
        assert.equal(agent.countFederatedParameters(), FEDERATED_MODEL_PARAMETER_COUNT);
        const state = Array(15).fill(0.25);
        const first = agent.act(state, { deterministic: true }).weights;
        const second = agent.act(state, { deterministic: true }).weights;
        assert.deepEqual(first, second);
        assert.notDeepEqual(agent.act(state).weights, agent.act(state).weights);
    } finally { agent.dispose(); }
});

test("federated round-trip restores actor and twin online critics", () => {
    const source = new SACAgent({ seed: "sac-source" });
    const target = new SACAgent({ seed: "sac-target" });
    try {
        const flat = source.extractFederatedParameters();
        target.restoreFederatedParameters(flat);
        assert.deepEqual(Array.from(target.extractFederatedParameters()), Array.from(flat));
    } finally { source.dispose(); target.dispose(); }
});

test("one SAC gradient update is finite", () => {
    const agent = new SACAgent({ seed: "sac-train", batchSize: 2, warmupTransitions: 2 });
    try {
        const state = Array(15).fill(0.1); const next = Array(15).fill(0.2);
        const action = agent.act(state).weights;
        assert.equal(agent.trainTransition(state, action, 0.5, next), null);
        const metrics = agent.trainTransition(next, agent.act(next).weights, 0.6, state);
        assert.ok(metrics && Object.values(metrics).every(Number.isFinite));
    } finally { agent.dispose(); }
});

test("continuous oracle applies the same smoothing, activation delay, and decision horizon", () => {
    const workload = buildAuditWorkload(v23Config, 21, 40, "nominal");
    const result = delayMatchedContinuousOracle({
        workload, decisionIndex: 0, currentWeights: [20,20,20,20,20], availability: {}, config: v23Config,
        candidateTargets: [[20,20,20,20,20], [38,12,12,12,26]],
    });
    assert.equal(result.activationDelay, 1);
    assert.equal(result.horizon, 10);
    assert.equal(result.affectedRequests, 10);
    assert.ok(result.appliedWeights.every((value, index) => Math.abs(value - 20) <= 4 + 1e-9));
});

test("post-route continuous oracle starts from the next request without replaying the completed request", () => {
    const workload = buildAuditWorkload(v23Config, 21, 40, "nominal");
    const result = postRouteExpectedTarget({ workload, decisionIndex: 0,
        currentWeights: [20,20,20,20,20], availability: { RC1: workload.requests[0].arrivalTimeMs + 500 },
        candidateTargets: [[20,20,20,20,20], [38,12,12,12,26]], config: v23Config });
    assert.equal(result.affected, 10);
    assert.ok(result.appliedWeights.every(Number.isFinite));
});

test("continuous oracle can add the exact off-grid current vector as a hold action", () => {
    const workload = buildAuditWorkload(v23Config, 21, 40, "nominal");
    const current = [14.666666666666666, 28, 14.666666666666666, 14.666666666666666, 28];
    const result = postRouteExpectedTarget({ workload, decisionIndex: 0,
        currentWeights: current, availability: {}, candidateTargets: [[20,20,20,20,20]],
        config: v23Config, includeCurrentHold: true });
    const hold = result.isExactHold ? result : null;
    assert.ok(result.candidateId === -1 || hold === null);
    // Inspecting all candidates through the standalone helper verifies that
    // the exact current vector is admitted even when it is absent from grid targets.
    const standalone = delayMatchedContinuousOracle({ workload, decisionIndex: 0,
        currentWeights: current, availability: {}, candidateTargets: [[20,20,20,20,20]],
        config: v23Config, includeCurrentHold: true });
    const exact = standalone.candidates.find(candidate => candidate.isExactHold);
    assert.ok(exact);
    assert.deepEqual(exact.targetWeights, current);
    assert.deepEqual(exact.appliedWeights, current);
});
