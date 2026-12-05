"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadProtocolConfig } = require("../script/lib/protocol-config");
const { validateV28Config } = require("../script/lib/v28-cumulative-sac-environment");
const { SACLagrangianAgent } = require("../script/SACLagrangianAgent");
const fs = require("node:fs");

const ROOT = path.join(__dirname, "..");
const config = loadProtocolConfig(path.join(ROOT, "configs",
    "post-final-centered-five-sac-lagrangian-baseline-v1.json"), ROOT);
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8"));
const gate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8"));

function smallAgent(seed, options = {}) {
    return new SACLagrangianAgent({ seed, stateSize: 26, actionDimension: 5,
        actorHiddenUnits: [8], criticHiddenUnits: [8], batchSize: 2,
        replayCapacity: 8, warmupTransitions: 2, automaticEntropyTuning: false,
        initialLambda: options.initialLambda ?? 0.1,
        lambdaLearningRate: options.lambdaLearningRate ?? 0.5,
        constraintCostLimit: options.constraintCostLimit ?? 0.05,
        maximumLambda: 10 });
}

function trainPair(agent, cost) {
    const state = Array(26).fill(0.1); const next = Array(26).fill(0.2);
    const actionA = agent.act(state); const actionB = agent.act(next);
    assert.equal(agent.trainTransition({ state, residualAction: actionA.residualAction,
        reward: 0.1, constraintCost: cost, nextState: next, done: false }), null);
    return agent.trainTransition({ state: next, residualAction: actionB.residualAction,
        reward: 0.2, constraintCost: cost, nextState: state, done: true });
}

test("independent SAC-Lagrangian config preserves centered-five parity and seed firewalls", () => {
    assert.doesNotThrow(() => validateV28Config(config, v27, gate));
    assert.equal(config.environment.stateDimension, 26);
    assert.equal(config.action.mappingId, "centered_five");
    assert.equal(config.action.stochasticDimension, 5);
    assert.equal(config.action.maximumCoordinateDeltaPerEpoch, 4);
    assert.equal(config.trainingAssistance.causalOptimizerDemonstrations, false);
    assert.equal(config.trainingAssistance.dagger.enabled, false);
    assert.equal(config.empiricalSafeRlComparator.federatedInitialization, false);
    assert.equal(config.empiricalSafeRlComparator.formalSafetyGuarantee, false);
    assert.deepEqual(config.seedGovernance.canonicalAlgorithmAndTrainingSeeds, [941,942,943,944,945]);
    assert.deepEqual(config.seedGovernance.frozenDevelopmentGateSeeds,
        [951,952,953,954,955,956,957,958,959,960]);
    const active = [...config.seedGovernance.canonicalAlgorithmAndTrainingSeeds,
        ...config.seedGovernance.frozenDevelopmentGateSeeds];
    const protectedSeeds = [...config.seedGovernance.lockedValidationSeeds,
        ...config.seedGovernance.lockedFinalSeeds];
    assert.equal(active.some(seed => protectedSeeds.includes(seed)), false);
    assert.equal(active.includes(config.seedGovernance.smokeOnlyAlgorithmSeed), false);
    assert.equal(active.includes(config.seedGovernance.smokeOnlyEvaluationSeed), false);
});

test("SAC-Lagrangian learns with twin constraint critics and deterministic five-coordinate action", () => {
    const agent = smallAgent("safe-rl-train");
    try {
        const state = Array(26).fill(0.25);
        assert.deepEqual(agent.act(state, { deterministic: true }), agent.act(state, { deterministic: true }));
        assert.equal(agent.act(state, { deterministic: true }).residualAction.length, 5);
        const metrics = trainPair(agent, 0.2);
        assert.ok(metrics && Object.values(metrics).every(Number.isFinite));
        assert.ok(metrics.costQ1Loss >= 0 && metrics.costQ2Loss >= 0);
        assert.equal(agent.costCriticParameterCount(), agent.criticParameterCount());
    } finally { agent.dispose(); }
});

test("projected Lagrangian multiplier rises above budget and falls below budget", () => {
    const high = smallAgent("safe-rl-high", { initialLambda: 0.5,
        lambdaLearningRate: 0.5, constraintCostLimit: 0.05 });
    const low = smallAgent("safe-rl-low", { initialLambda: 0.5,
        lambdaLearningRate: 0.5, constraintCostLimit: 0.2 });
    try {
        const beforeHigh = high.lambdaValue(); const beforeLow = low.lambdaValue();
        trainPair(high, 0.2); trainPair(low, 0);
        assert.ok(high.lambdaValue() > beforeHigh);
        assert.ok(low.lambdaValue() < beforeLow);
        assert.ok(high.lambdaValue() >= 0 && low.lambdaValue() >= 0);
    } finally { high.dispose(); low.dispose(); }
});

test("constraint replay rejects missing, negative, or non-finite costs", () => {
    const agent = smallAgent("safe-rl-cost-validation"); const state = Array(26).fill(0);
    const action = agent.act(state);
    try {
        for (const constraintCost of [undefined, -1, Number.NaN]) {
            assert.throws(() => agent.trainTransition({ state,
                residualAction: action.residualAction, reward: 0, constraintCost,
                nextState: state, done: false }), /constraintCost/);
        }
    } finally { agent.dispose(); }
});
