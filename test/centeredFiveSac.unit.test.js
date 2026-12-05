"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadProtocolConfig } = require("../script/lib/protocol-config");
const { residualActionToUpdate, actionForWeights }
    = require("../script/lib/v28-cumulative-sac-environment");
const { SACResidualAgentV28 } = require("../script/SACResidualAgentV28");
const { geometricMedianFlatWithDiagnostics, aggregateModulesFlat }
    = require("../script/lib/tensor-aggregation");

const ROOT = path.join(__dirname, "..");
const config = loadProtocolConfig(path.join(ROOT,
    "configs", "post-final-centered-five-dagger-sac-development-v1.json"), ROOT);
const geometricPilot = loadProtocolConfig(path.join(ROOT,
    "configs", "post-final-centered-five-geometric-median-federated-pilot-v1.json"), ROOT);
const geometricEnsemble = loadProtocolConfig(path.join(ROOT,
    "configs", "post-final-centered-five-geometric-median-federated-ensemble-v1.json"), ROOT);
const byzantineWeiszfeldPilot = loadProtocolConfig(path.join(ROOT,
    "configs", "post-final-centered-five-geometric-byzantine-weiszfeld-pilot-v1.json"), ROOT);

test("centered-five action mapping treats all objectives symmetrically", () => {
    const weights = [20, 28, 28, 12, 12];
    const action = [0.8, -0.2, 0.4, -0.7, 0.1];
    const permutation = [3, 0, 4, 1, 2];
    const original = residualActionToUpdate(weights, action, config);
    const permuted = residualActionToUpdate(permutation.map(index => weights[index]),
        permutation.map(index => action[index]), config);
    assert.deepEqual(permuted.proposedWeights.map(value => Number(value.toFixed(9))),
        permutation.map(index => Number(original.proposedWeights[index].toFixed(9))));
});

test("centered-five teacher inversion reproduces a feasible mapped update", () => {
    const weights = [20, 28, 28, 12, 12];
    const mapped = residualActionToUpdate(weights, [0.8, -0.2, 0.4, -0.7, 0.1], config);
    const inverse = actionForWeights(weights, mapped.proposedWeights, config);
    const reconstructed = residualActionToUpdate(weights, inverse.residualAction, config);
    assert.ok(Math.max(...reconstructed.proposedWeights.map((value, index) =>
        Math.abs(value - mapped.proposedWeights[index]))) < 1e-7);
});

test("SAC residual agent supports a versioned five-dimensional action head", () => {
    const agent = new SACResidualAgentV28({ stateSize: 26, actionDimension: 5,
        actorHiddenUnits: [8], criticHiddenUnits: [8], batchSize: 2,
        replayCapacity: 4, warmupTransitions: 2, seed: "centered-five-unit" });
    try {
        const action = agent.act(Array(26).fill(0), { deterministic: true });
        assert.equal(action.residualAction.length, 5);
        assert.deepEqual(agent.actorShapes().at(-1), [10]);
    } finally {
        agent.dispose();
    }
});

test("new centered-five canonical candidate retains ten-step geometric median on fresh roles", () => {
    assert.equal(geometricPilot.action.mappingId, "centered_five");
    assert.equal(geometricPilot.action.stochasticDimension, 5);
    assert.equal(geometricPilot.federation.aggregationStrategy, "geometric_median");
    assert.deepEqual(geometricPilot.federation.aggregationOptions,
        { iterations: 10, tolerance: 1e-6 });
    assert.deepEqual(geometricPilot.seedGovernance.canonicalAlgorithmAndTrainingSeeds, [801]);
    assert.deepEqual(geometricPilot.seedGovernance.frozenDevelopmentGateSeeds, [811]);
    const protectedSeeds = [...geometricPilot.seedGovernance.lockedValidationSeeds,
        ...geometricPilot.seedGovernance.lockedFinalSeeds];
    assert.equal([801, 811].some(seed => protectedSeeds.includes(seed)), false);
});

test("geometric-median ensemble promotes the passed pilot and keeps seed roles disjoint", () => {
    assert.equal(geometricEnsemble.protocolVersion, geometricPilot.protocolVersion);
    assert.deepEqual(geometricEnsemble.seedGovernance.canonicalAlgorithmAndTrainingSeeds,
        [801, 802, 803, 804, 805, 806, 807, 808, 809, 810]);
    assert.deepEqual(geometricEnsemble.seedGovernance.frozenDevelopmentGateSeeds,
        [811, 812, 813, 814, 815, 816, 817, 818, 819, 820]);
    assert.deepEqual(geometricEnsemble.seedGovernance.initializationAlgorithmSeeds,
        [661, 662, 663, 664, 665, 666, 667, 668, 669, 670]);
    assert.equal(geometricEnsemble.ensemblePromotion.pilotAlgorithmSeed, 801);
    const roles = [geometricEnsemble.seedGovernance.canonicalAlgorithmAndTrainingSeeds,
        geometricEnsemble.seedGovernance.frozenDevelopmentGateSeeds,
        geometricEnsemble.seedGovernance.lockedValidationSeeds,
        geometricEnsemble.seedGovernance.lockedFinalSeeds];
    for (let left = 0; left < roles.length; left++) {
        for (let right = left + 1; right < roles.length; right++) {
            assert.equal(roles[left].some(seed => roles[right].includes(seed)), false);
        }
    }
});

test("centered-five Byzantine/Weiszfeld pilot uses only fresh development roles", () => {
    assert.equal(byzantineWeiszfeldPilot.action.mappingId, "centered_five");
    assert.equal(byzantineWeiszfeldPilot.action.stochasticDimension, 5);
    assert.deepEqual(byzantineWeiszfeldPilot.seedGovernance.initializationAlgorithmSeeds,
        [801,802,803,804,805,806,807,808,809,810]);
    assert.deepEqual(byzantineWeiszfeldPilot.seedGovernance.diagnosticSeeds,
        [841,842,843,844,845,846,847,848,849,850]);
    assert.deepEqual(byzantineWeiszfeldPilot.seedGovernance.followupFeedbackSeeds,
        [851,852,853,854,855,856,857,858,859,860]);
    const active = [...byzantineWeiszfeldPilot.seedGovernance.diagnosticSeeds,
        ...byzantineWeiszfeldPilot.seedGovernance.followupFeedbackSeeds];
    const protectedSeeds = [...byzantineWeiszfeldPilot.seedGovernance.lockedValidationSeeds,
        ...byzantineWeiszfeldPilot.seedGovernance.lockedFinalSeeds];
    assert.equal(active.some(seed => protectedSeeds.includes(seed)), false);
    assert.deepEqual(byzantineWeiszfeldPilot.diagnostic.requiredPassWorkerCounts, [9]);
    assert.equal(byzantineWeiszfeldPilot.diagnostic.boundaryCharacterizationWorkerCount, 15);
});

test("module-wise Weiszfeld exposes an exact fixed-10 versus converged comparison", () => {
    const vectors = [
        Float64Array.from([0, 0, 10, 10]),
        Float64Array.from([1, 1, 9, 9]),
        Float64Array.from([2, 2, 8, 8]),
        Float64Array.from([40, -20, 7, 7]),
    ];
    const modules = [{ name: "actor", start: 0, end: 2 }, { name: "critic", start: 2, end: 4 }];
    const fixed = aggregateModulesFlat(vectors, modules, "geometric_median_diagnostic",
        { maximumIterations: 10, tolerance: 1e-12 });
    const converged = aggregateModulesFlat(vectors, modules, "geometric_median_diagnostic",
        { maximumIterations: 100, tolerance: 1e-12 });
    assert.equal(fixed.diagnostics.length, 2);
    assert.equal(converged.diagnostics.length, 2);
    for (let index = 0; index < modules.length; index++) {
        assert.ok(fixed.diagnostics[index].iterations <= 10);
        assert.ok(converged.diagnostics[index].iterations <= 100);
        assert.ok(converged.diagnostics[index].objective <= fixed.diagnostics[index].objective + 1e-9);
    }
    const joint = geometricMedianFlatWithDiagnostics(vectors,
        { maximumIterations: 10, tolerance: 1e-12 });
    assert.equal(joint.vector.length, fixed.vector.length);
});
