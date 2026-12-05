"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { attackUpdates, meanVector, rfaAggregateUpdates } = require("../script/lib/byzpg-inspired-rfa");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT,
    "configs", "centered-five-byzpg-inspired-rfa-sac-v1.json"), "utf8"));
const trainerSource = fs.readFileSync(path.join(ROOT,
    "script", "train_centered_five_byzpg_inspired_rfa_sac.js"), "utf8");

test("RFA translation remains close to the honest cluster under one extreme update", () => {
    const vectors = [[1, 1], [1.1, 0.9], [0.9, 1.1], [1000, -1000]];
    const result = rfaAggregateUpdates(vectors, { iterations: 8, nu: 0.1 }).vector;
    assert.ok(Math.abs(result[0] - 1) < 0.2);
    assert.ok(Math.abs(result[1] - 1) < 0.2);
});

test("AvgZero adaptation cancels under plain averaging but remains explicit", () => {
    const attacked = attackUpdates([[1], [2], [3], [4]], [0], "avg_zero");
    assert.ok(Math.abs(meanVector(attacked)[0]) < 1e-12);
});

test("comparator is explicitly inspired and seed roles are disjoint", () => {
    assert.equal(config.scope.exactByzPG, false);
    assert.equal(config.scope.exactDecByzPG, false);
    assert.equal(config.initialization.independentFreshSeededNetworks, true);
    assert.equal(config.initialization.charonCheckpointUsed, false);
    assert.equal(config.initialization.teacherOrDaggerUsed, false);
    assert.equal(config.baselineMetadata.baselineId, "byzpg_inspired_robust_frl");
    assert.equal(config.baselineMetadata.trainingSemantics,
        "independent_robust_frl_no_charon_initialization");
    assert.equal(config.baselineMetadata.independentTraining, true);
    assert.equal(config.baselineMetadata.charonInitializationUsed, false);
    assert.equal(config.baselineMetadata.teacherUsedAtRuntime, false);
    assert.match(config.scope.comparatorLabel, /inspired/i);
    assert.deepEqual(config.trainingSeeds, [946,947,948,949,950]);
    assert.deepEqual(config.evaluationSeeds, [951,952,953,954,955,956,957,958,959,960]);
    const locked = new Set([...config.governance.lockedValidationSeeds, ...config.governance.lockedFinalSeeds]);
    assert.ok(config.trainingSeeds.every(seed => !locked.has(seed)));
    assert.ok(config.evaluationSeeds.every(seed => !locked.has(seed)));
    assert.ok(!locked.has(config.smokeTrainingSeed) && !locked.has(config.smokeEvaluationSeed));
});

test("independent comparator has no CHARON checkpoint initialization path", () => {
    assert.doesNotMatch(trainerSource, /sourceTrainingDirectory|sourceActorSeeds|centralized-initialization-actor/);
    assert.match(trainerSource, /FRESH-COMMON-NETWORK/);
    assert.equal(config.baselineMetadata.trainingSemantics,
        "independent_robust_frl_no_charon_initialization");
});
