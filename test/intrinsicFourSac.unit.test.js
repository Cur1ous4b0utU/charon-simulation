"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const { loadProtocolConfig } = require("../script/lib/protocol-config");
const { SACResidualAgentV28 } = require("../script/SACResidualAgentV28");
const { validateV28Config, residualActionToUpdate, actionForWeights }
    = require("../script/lib/v28-cumulative-sac-environment");
const { BASIS_ID, BASIS, intrinsicToCentered, centeredToIntrinsic,
    basisDiagnostics, covarianceAndEigenvalues } = require("../script/lib/intrinsic-four-action");

const config = loadProtocolConfig(path.join(ROOT, "configs", "review-intrinsic-four-sac-pilot-v1.json"), ROOT);
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8"));
const sourceGate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8"));

test("fixed Helmert basis is orthonormal and spans exactly the zero-sum subspace", () => {
    const diagnostic = basisDiagnostics();
    assert.equal(diagnostic.basisId, BASIS_ID);
    assert.equal(BASIS.length, 5);
    assert.ok(diagnostic.identityError < 1e-14);
    assert.ok(diagnostic.zeroSumError < 1e-14);
    const intrinsic = [0.8, -0.3, 0.5, -0.9];
    const centered = intrinsicToCentered(intrinsic);
    assert.ok(Math.abs(centered.reduce((sum, value) => sum + value, 0)) < 1e-14);
    const restored = centeredToIntrinsic(centered);
    assert.ok(Math.max(...restored.map((value, index) => Math.abs(value - intrinsic[index]))) < 1e-14);
    assert.ok(Math.max(...intrinsicToCentered([0.4,0.4,0.4,0.4]).map(Math.abs)) > 0.1,
        "equal intrinsic coordinates must not recreate a null common mode");
});

test("review pilot config preserves seed firewall and intrinsic critic/replay semantics", () => {
    validateV28Config(config, v27, sourceGate);
    assert.equal(config.action.mappingId, "intrinsic_four");
    assert.equal(config.action.stochasticDimension, 4);
    assert.equal(config.action.basisId, BASIS_ID);
    const protectedSeeds = new Set([...config.seedGovernance.lockedValidationSeeds,
        ...config.seedGovernance.lockedFinalSeeds]);
    assert.ok(config.seedGovernance.canonicalAlgorithmAndTrainingSeeds.every(seed => !protectedSeeds.has(seed)));
    assert.ok(config.seedGovernance.frozenDevelopmentGateSeeds.every(seed => !protectedSeeds.has(seed)));
});

test("intrinsic action maps to five centered coordinates before the existing projection", () => {
    const current = [20,20,20,20,20];
    const intrinsic = [0.7,-0.2,0.3,-0.6];
    const mapped = residualActionToUpdate(current, intrinsic, config);
    assert.equal(mapped.intrinsicAction.length, 4);
    assert.equal(mapped.centeredResidual.length, 5);
    assert.ok(Math.abs(mapped.commonMode) < 1e-14);
    const exactBz = intrinsicToCentered(intrinsic);
    assert.ok(Math.max(...mapped.direction.map((value, index) =>
        Math.abs(value - exactBz[index]))) < 1e-14, "pre-projection displacement must be exactly Bz");
    assert.ok(Math.abs(mapped.deltaWeights.reduce((sum, value) => sum + value, 0)) < 1e-10);
    assert.ok(mapped.proposedWeights.every(value => value >= 12 && value <= 38));
    assert.ok(mapped.maxCoordinateChange <= 4 + 1e-8);
});

test("teacher inversion returns a bounded intrinsic action and its actual projected weights", () => {
    const current = [20,20,20,20,20];
    const desired = [24,16,20,20,20];
    const action = actionForWeights(current, desired, config);
    assert.equal(action.residualAction.length, 4);
    assert.ok(action.residualAction.every(value => value >= -1 && value <= 1));
    assert.equal(action.centeredResidual.length, 5);
    const mapped = residualActionToUpdate(current, action.residualAction, config);
    assert.ok(Math.max(...mapped.proposedWeights.map((value, index) =>
        Math.abs(value - action.projectedWeights[index]))) < 1e-10);
    assert.ok(action.targetReachabilityScale > 0 && action.targetReachabilityScale <= 1);
});

test("SAC distribution, replay, and critics operate on four intrinsic coordinates with tanh correction", () => {
    const agent = new SACResidualAgentV28({ stateSize: 26, actionDimension: 4,
        actorHiddenUnits: [8], criticHiddenUnits: [8], batchSize: 2,
        replayCapacity: 4, warmupTransitions: 2, seed: "intrinsic-four-unit" });
    try {
        assert.equal(agent.actor.countParams(), (26 * 8 + 8) + (8 * 8 + 8));
        assert.equal(agent.q1.inputs[0].shape[1], 30);
        const zero = Array(26).fill(0);
        const action = agent.act(zero, { deterministic: true });
        assert.equal(action.residualAction.length, 4);
        const expectedAtMean = -0.5 * 4 * (-2 + Math.log(2 * Math.PI));
        assert.ok(Math.abs(action.logProbability - expectedAtMean) < 1e-5,
            "deterministic zero action must include Gaussian density and zero tanh Jacobian");
        assert.equal(agent.trainTransition({ state: zero, residualAction: action.residualAction,
            teacherAction: action.residualAction, reward: 0.1, nextState: zero, done: false }), null);
        const second = agent.act(zero, { deterministic: false });
        const metrics = agent.trainTransition({ state: zero, residualAction: second.residualAction,
            teacherAction: second.residualAction, reward: -0.1, nextState: zero, done: true });
        assert.ok(Number.isFinite(metrics.tdErrorMean));
        assert.ok(Number.isFinite(metrics.tdErrorMaximum));
        assert.equal(agent.replay[0].residualAction.length, 4);
    } finally { agent.dispose(); }
});

test("four-dimensional covariance audit returns deterministic ordered eigenvalues", () => {
    const result = covarianceAndEigenvalues([[1,0,0,0],[-1,0,0,0],[0,0.5,0,0],[0,-0.5,0,0]]);
    assert.equal(result.count, 4);
    assert.equal(result.eigenvalues.length, 4);
    assert.ok(result.eigenvalues.every((value, index) => index === 0 || result.eigenvalues[index - 1] >= value));
    assert.ok(result.eigenvalues[0] > result.eigenvalues[1]);
    assert.equal(result.eigenvalues[2], 0);
    assert.equal(result.eigenvalues[3], 0);
});
