"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadProtocolConfig } = require("../script/lib/protocol-config");
const { validateV28Config } = require("../script/lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const config = loadProtocolConfig(path.join(ROOT, "configs",
    "protocol-v2.8.9-geometric-median-federated-sac-development.json"), ROOT);
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8"));
const sourceGate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8"));
const aggregationGate = JSON.parse(fs.readFileSync(path.join(ROOT,
    config.sourcePassedAggregationDiagnostic), "utf8"));
const ensembleConfig = loadProtocolConfig(path.join(ROOT, "configs",
    "protocol-v2.8.9.1-geometric-median-federated-ensemble.json"), ROOT);
const pilotGate = JSON.parse(fs.readFileSync(path.join(ROOT,
    ensembleConfig.sourcePassedPilotGate), "utf8"));

test("V2.8.9 inherits the frozen V2.8.7 workload and passes schema validation", () => {
    validateV28Config(config, v27, sourceGate);
    assert.equal(config.environment.transactions, 1600);
    assert.equal(config.federation.workers, 30);
    assert.equal(config.federation.rounds, 20);
    assert.deepEqual(config.federation.sharedCoverageRounds, [2,3,5,6,8,9,11,12,14,15,17,18]);
});

test("V2.8.9 changes only the diagnosed server operator", () => {
    assert.equal(aggregationGate.decision, "ADVANCE_TO_V289_GEOMETRIC_MEDIAN_FEDERATED_PILOT");
    assert.equal(aggregationGate.selectedCandidate, "geometric_median");
    assert.equal(config.federation.aggregationStrategy, "geometric_median");
    assert.deepEqual(config.federation.aggregationOptions, { iterations: 10, tolerance: 1e-6 });
    assert.equal(config.federation.broadcastBlendTau, 1);
    assert.equal(config.training.actorLearningRate, 0.00005);
});

test("V2.8.9 is locked to a fresh paired pilot", () => {
    assert.equal(config.developmentPilotLock.enabled, true);
    assert.equal(config.developmentPilotLock.trainingSeed, 311);
    assert.equal(config.developmentPilotLock.evaluationSeed, 321);
    assert.equal(config.seedGovernance.initializationAlgorithmSeeds[0], 241);
    const groups = [config.seedGovernance.canonicalAlgorithmAndTrainingSeeds,
        config.seedGovernance.frozenDevelopmentGateSeeds,
        config.seedGovernance.consumedDevelopmentSeeds,
        config.seedGovernance.lockedValidationSeeds,
        config.seedGovernance.lockedFinalSeeds];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
});

test("V2.8.9 keeps runtime autonomous and downstream evidence blocked", () => {
    assert.equal(config.runtimeArchitecture.daoSetsWeightsEveryEpoch, false);
    assert.equal(config.runtimeArchitecture.mpcProvidesRuntimeActions, false);
    assert.equal(config.runtimeArchitecture.teacherProvidesRuntimeActions, false);
    assert.equal(config.blockedUntilFederatedGatePasses.validationSeeds, true);
    assert.equal(config.blockedUntilFederatedGatePasses.finalSeeds, true);
    assert.equal(config.blockedUntilFederatedGatePasses.cryptographicRebuild, true);
});

test("V2.8.9.1 advances only after the passed pilot and preserves its exact seed", () => {
    assert.equal(pilotGate.pilotDecision, "PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE");
    assert.equal(ensembleConfig.developmentPilotLock.enabled, false);
    assert.equal(ensembleConfig.ensemblePromotion.enabled, true);
    assert.equal(ensembleConfig.ensemblePromotion.pilotAlgorithmSeed, 311);
    assert.equal(ensembleConfig.ensemblePromotion.copyExactCompletedArtifact, true);
    assert.equal(ensembleConfig.ensemblePromotion.requiresResumeFlag, true);
    assert.deepEqual(ensembleConfig.seedGovernance.canonicalAlgorithmAndTrainingSeeds,
        [311,312,313,314,315,316,317,318,319,320]);
    assert.deepEqual(ensembleConfig.seedGovernance.frozenDevelopmentGateSeeds,
        [321,322,323,324,325,326,327,328,329,330]);
});
