"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { validateV28Config } = require("../script/lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "protocol-v2.8.6-federated-dagger-sac-development.json"), "utf8"));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8"));
const gate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8"));
const centralizedGate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceCentralizedGate), "utf8"));

test("V2.8.6 is authorized by the canonical V2.8.5 centralized gate", () => {
    validateV28Config(config, v27, gate);
    assert.equal(centralizedGate.canonical, true);
    assert.equal(centralizedGate.decision, "ADVANCE_TO_FEDERATED_DAGGER_CONSERVATIVE_SAC_REVIEW");
    assert.equal(config.blockedUntilFederatedGatePasses.validationSeeds, true);
    assert.equal(config.blockedUntilFederatedGatePasses.finalSeeds, true);
});

test("V2.8.6 uses fresh federated/development roles and only consumed centralized initializers", () => {
    const g = config.seedGovernance;
    const disjoint = [g.canonicalAlgorithmAndTrainingSeeds, g.frozenDevelopmentGateSeeds,
        g.consumedDevelopmentSeeds, g.lockedValidationSeeds, g.lockedFinalSeeds];
    assert.equal(new Set(disjoint.flat()).size, disjoint.flat().length);
    assert.equal(g.initializationAlgorithmSeeds.length, g.canonicalAlgorithmAndTrainingSeeds.length);
    assert.ok(g.initializationAlgorithmSeeds.every(seed => g.consumedDevelopmentSeeds.includes(seed)));
});

test("V2.8.6 locks 30 balanced Non-IID workers and a complete robust online tensor", () => {
    assert.equal(config.federation.workers, 30);
    const cells = config.environment.scheduleFamilies.length * config.environment.relayProfiles.length;
    assert.equal(config.federation.workers % cells, 0);
    assert.equal(config.federation.aggregation, "coordinate_median_actor_q1_q2_online_parameters");
    assert.equal(config.federation.commonInitializationWithinReplica, true);
    assert.equal(config.federation.broadcastBlendTau, 1);
    assert.equal(config.federation.resetOptimizerMomentsAfterAggregation, true);
    assert.equal(config.federation.targetCriticsHardSyncedAfterAggregation, true);
    assert.equal(config.federation.aggregateReplayBuffers, false);
    assert.equal(config.federation.byzantineWorkersPrimaryGate, 0);
});

test("V2.8.6 reports both per-worker and system-wide interaction budgets", () => {
    const transitions = config.federation.rounds * config.training.epochTransitionsPerEpisode;
    assert.equal(config.federation.localTransitionsPerWorker, transitions);
    assert.equal(transitions, 300);
    assert.equal(transitions * config.federation.workers, 9000);
    assert.ok(config.training.checkpointSelection.minimumSelectedEpisode
        * config.training.epochTransitionsPerEpisode >= config.training.replayWarmupTransitions);
});

test("V2.8.6 requires non-inferiority to its paired centralized initialization", () => {
    assert.equal(config.evaluation.includeCentralizedInitializationBaseline, true);
    assert.ok(config.evaluation.comparators.includes("paired_v285_centralized_initialization"));
    assert.ok(config.decisionRules.sacNonInferiorityToCentralizedInitializationMargin >= 0);
    assert.ok(config.decisionRules.maximumMeanProfileScheduleDegradationVsCentralized >= 0);
});
