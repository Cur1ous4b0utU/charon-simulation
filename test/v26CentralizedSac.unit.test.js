"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { SACAgentV26 } = require("../script/SACAgentV26");
const { generateV25Workload } = require("../script/lib/v25-application-objectives");
const { validateV26Config, effectiveFromTarget, V26SacEnvironment } = require("../script/lib/v26-sac-environment");

const root = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(root, "configs", "protocol-v2.6-centralized-sac-characterization.json"), "utf8"));
const v25 = JSON.parse(fs.readFileSync(path.join(root, config.sourceObjectiveProtocol), "utf8"));

function smallAgent(seed, overrides = {}) {
    return new SACAgentV26({ seed, stateSize: 24, currentWeightOffset: 19,
        bounds: config.action.bounds, smoothingBeta: config.action.smoothingBeta,
        maxCoordinateDelta: config.action.maxCoordinateDeltaPerEpoch,
        actorHiddenUnits: [16, 16], criticHiddenUnits: [16, 16], batchSize: 2,
        warmupTransitions: 2, replayCapacity: 20, automaticEntropyTuning: true, ...overrides });
}

test("V2.6 protocol has disjoint environment roles and preserves V2.5", () => {
    assert.doesNotThrow(() => validateV26Config(config, v25));
    const g = config.seedGovernance;
    const roles = [g.environmentDevelopmentSeeds, g.frozenDevelopmentGateSeeds,
        g.lockedValidationSeeds, g.lockedFinalSeeds].flat();
    assert.equal(new Set(roles).size, roles.length);
    assert.equal(config.decisionRules.nonInferiorityMargin, 0.002);
});

test("affine target-to-effective transform is feasible and never clips", () => {
    const current = [20, 28, 28, 12, 12]; const target = [38, 12, 12, 12, 26];
    const result = effectiveFromTarget(current, target, config);
    assert.ok(result.maxCoordinateChange <= 8);
    assert.ok(Math.abs(result.effectiveWeights.reduce((sum, value) => sum + value, 0) - 100) < 1e-8);
    assert.deepEqual(result.effectiveWeights.map(value => Number(value.toFixed(1))), [25.4, 23.2, 23.2, 12, 16.2]);
});

test("V2.6 environment returns 24 causal features and dense rewards preserve the endpoint", () => {
    const workload = generateV25Workload(v25, 101, "smooth_tradeoff", 300, 100);
    const environment = new V26SacEnvironment({ config, v25Protocol: v25, workload });
    const reset = environment.reset(); assert.equal(reset.state.length, 24);
    let state = reset.state; let controlledReturn = 0;
    while (true) {
        const current = state.slice(19).map(value => value * 100);
        const transformed = effectiveFromTarget(current, current, config);
        const transition = environment.step({ rawLatent: [0,0,0,0], targetWeights: current,
            effectiveWeights: transformed.effectiveWeights, logProbability: 0 });
        controlledReturn += transition.unscaledReward; state = transition.nextState;
        if (transition.done) break;
    }
    const result = environment.result();
    assert.ok(Math.abs(controlledReturn + reset.initialUncontrolledContribution - result.constrainedUtility) < 1e-9);
});

test("V2.6 actor is deterministic at evaluation and emits audited effective actions", () => {
    const agent = smallAgent("v26-act");
    try {
        const state = [...Array(19).fill(0.25), 0.20, 0.28, 0.28, 0.12, 0.12];
        const first = agent.act(state, { deterministic: true });
        const second = agent.act(state, { deterministic: true });
        assert.deepEqual(first, second);
        assert.equal(first.rawLatent.length, 4); assert.equal(first.targetWeights.length, 5);
        assert.equal(first.effectiveWeights.length, 5); assert.ok(first.maxCoordinateChange <= 8);
        assert.notDeepEqual(agent.act(state).rawLatent, agent.act(state).rawLatent);
    } finally { agent.dispose(); }
});

test("V2.6 replay and critics train on effective rather than target weights", () => {
    const agent = smallAgent("v26-train");
    try {
        const state = [...Array(19).fill(0.2), 0.20, 0.28, 0.28, 0.12, 0.12];
        const next = [...Array(19).fill(0.3), 0.22, 0.25, 0.25, 0.14, 0.14];
        const first = agent.act(state); const second = agent.act(next);
        assert.equal(agent.trainTransition({ state, ...first, reward: 0.5, nextState: next, done: false }), null);
        const metrics = agent.trainTransition({ state: next, ...second, reward: 0.6, nextState: state, done: true });
        assert.ok(metrics && Object.values(metrics).every(Number.isFinite));
        assert.notDeepEqual(agent.replay[0].targetWeights, agent.replay[0].effectiveWeights);
        assert.deepEqual(agent.replay[0].effectiveWeights, first.effectiveWeights);
    } finally { agent.dispose(); }
});

test("V2.6 frozen actor round-trip is exact", () => {
    const source = smallAgent("v26-source"); const target = smallAgent("v26-target");
    try {
        const flat = source.extractActorParameters(); const shapes = source.actorShapes();
        target.restoreActorParameters(flat, shapes);
        assert.deepEqual(Array.from(target.extractActorParameters()), Array.from(flat));
    } finally { source.dispose(); target.dispose(); }
});
