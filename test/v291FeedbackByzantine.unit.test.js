"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadProtocolConfig } = require("../script/lib/protocol-config");

const ROOT = path.join(__dirname, "..");
const config = loadProtocolConfig(path.join(ROOT, "configs",
    "protocol-v2.9.1-feedback-aware-byzantine-pilot.json"), ROOT);
const predecessor = JSON.parse(fs.readFileSync(path.join(ROOT,
    config.sourcePassedOperatorAudit), "utf8"));
const ensemble = loadProtocolConfig(path.join(ROOT, "configs",
    "protocol-v2.9.2-byzantine-robustness-ensemble.json"), ROOT);
const pilotGate = JSON.parse(fs.readFileSync(path.join(ROOT,
    ensemble.sourcePassedFeedbackPilot), "utf8"));
const validation = loadProtocolConfig(path.join(ROOT, "configs",
    "protocol-v2.9.3-byzantine-robustness-validation.json"), ROOT);
const developmentGate = JSON.parse(fs.readFileSync(path.join(ROOT,
    validation.sourcePassedDevelopmentEnsemble), "utf8"));
const finalConfig = loadProtocolConfig(path.join(ROOT, "configs",
    "protocol-v2.9.4-locked-final-evaluation.json"), ROOT);
const validationGate = JSON.parse(fs.readFileSync(path.join(ROOT,
    finalConfig.sourcePassedValidation), "utf8"));
const adaptiveFeedback = loadProtocolConfig(path.join(ROOT, "configs",
    "post-final-adaptive-feedback-byzantine-pilot-v1.json"), ROOT);
const adaptivePredecessor = JSON.parse(fs.readFileSync(path.join(ROOT,
    adaptiveFeedback.sourcePassedOperatorAudit), "utf8"));
const signalPoisoning = loadProtocolConfig(path.join(ROOT, "configs",
    "post-final-training-signal-poisoning-pilot-v1.json"), ROOT);
const signalPredecessor = JSON.parse(fs.readFileSync(path.join(ROOT,
    signalPoisoning.sourcePassedOperatorAudit), "utf8"));

test("V2.9.1 is authorized only by the passed paired operator audit", () => {
    assert.equal(predecessor.decision, "ADVANCE_TO_V291_END_TO_END_BYZANTINE_FEDERATION_PILOT");
    assert.equal(config.poisoning.broadcastPoisonedAggregate, true);
    assert.equal(config.poisoning.feedbackIntoSubsequentRounds, true);
});

test("V2.9.1 tests all primary attacks at the largest required Stage-A fraction", () => {
    assert.deepEqual(config.poisoning.conditions, ["clean", "sign_flip", "model_replacement", "alie"]);
    assert.equal(config.poisoning.byzantineWorkers, 9);
    assert.equal(config.poisoning.byzantineFraction, 0.3);
    assert.equal(config.poisoning.fixedFinalRoundEvaluation, true);
    assert.deepEqual(config.training.checkpointSelection.candidateEpisodes, [20]);
});

test("V2.9.1 uses fresh pilot roles and leaves validation/final/proofs locked", () => {
    const governance = config.seedGovernance;
    const groups = [governance.canonicalAlgorithmAndTrainingSeeds,
        governance.frozenDevelopmentGateSeeds, governance.consumedDevelopmentSeeds,
        governance.retiredWithoutExecution, governance.lockedValidationSeeds,
        governance.lockedFinalSeeds];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
    assert.deepEqual(governance.canonicalAlgorithmAndTrainingSeeds, [351]);
    assert.deepEqual(governance.frozenDevelopmentGateSeeds, [361]);
    assert.equal(config.blockedUntilFeedbackPilotPasses.cryptographicRebuild, true);
});

test("V2.9.2 advances only after the feedback pilot and reuses it exactly", () => {
    assert.equal(pilotGate.decision, "ADVANCE_TO_V292_BYZANTINE_ROBUSTNESS_ENSEMBLE_REVIEW");
    assert.deepEqual(ensemble.seedGovernance.canonicalAlgorithmAndTrainingSeeds, [351,352,353,354,355]);
    assert.deepEqual(ensemble.seedGovernance.frozenDevelopmentGateSeeds, [361,362,363,364,365]);
    assert.equal(ensemble.ensemblePromotion.pilotAlgorithmSeed, 351);
    assert.equal(ensemble.ensemblePromotion.copyExactCompletedArtifactPerCondition, true);
    assert.equal(ensemble.ensemblePromotion.requiresResumeFlag, true);
});

test("V2.9.3 freezes the passed ensemble before opening validation exactly once", () => {
    assert.equal(developmentGate.decision, "ADVANCE_TO_BYZANTINE_ROBUSTNESS_VALIDATION_REVIEW");
    assert.equal(validation.validationGate.oneTimeEvaluation, true);
    assert.equal(validation.validationGate.architectureAndThresholdsFrozen, true);
    assert.equal(Object.keys(validation.validationGate.frozenActorSha256).length, 20);
    assert.deepEqual(validation.validationGate.evaluationSeeds,
        Array.from({ length: 20 }, (_, index) => 61 + index));
    assert.deepEqual(validation.seedGovernance.lockedFinalSeeds,
        Array.from({ length: 20 }, (_, index) => 41 + index));
    assert.equal(validation.blockedUntilValidationPasses.finalSeeds, true);
});

test("V2.9.4 opens final seeds only after validation and freezes DAO comparators", () => {
    assert.equal(validationGate.decision, "ADVANCE_TO_LOCKED_FINAL_EVALUATION_REVIEW");
    assert.equal(finalConfig.validationGate.enabled, false);
    assert.equal(finalConfig.finalGate.enabled, true);
    assert.equal(finalConfig.finalGate.oneTimeEvaluation, true);
    assert.equal(finalConfig.finalGate.architectureAndThresholdsFrozen, true);
    assert.deepEqual(finalConfig.finalGate.evaluationSeeds,
        Array.from({ length: 20 }, (_, index) => 41 + index));
    assert.ok(finalConfig.finalGate.comparators.includes("periodic_dao_delay_5"));
    assert.ok(finalConfig.finalGate.comparators.includes("event_dao_delay_5"));
    assert.equal(Object.keys(finalConfig.validationGate.frozenActorSha256).length, 20);
});

test("post-final adaptive feedback pilot is authorized by R2 and uses fresh roles", () => {
    assert.equal(adaptiveFeedback.postFinalFeedbackPilot.enabled, true);
    assert.equal(adaptivePredecessor.decision,
        adaptiveFeedback.postFinalFeedbackPilot.requiredOperatorDecision);
    assert.deepEqual(adaptiveFeedback.poisoning.conditions, ["clean", "min_max", "min_sum"]);
    assert.equal(adaptiveFeedback.poisoning.byzantineWorkers, 9);
    assert.equal(adaptiveFeedback.poisoning.broadcastPoisonedAggregate, true);
    assert.equal(adaptiveFeedback.poisoning.feedbackIntoSubsequentRounds, true);
    assert.deepEqual(adaptiveFeedback.seedGovernance.canonicalAlgorithmAndTrainingSeeds, [771]);
    assert.deepEqual(adaptiveFeedback.seedGovernance.frozenDevelopmentGateSeeds, [772]);
    const protectedSeeds = [...adaptiveFeedback.seedGovernance.lockedValidationSeeds,
        ...adaptiveFeedback.seedGovernance.lockedFinalSeeds];
    assert.equal([771, 772].some(seed => protectedSeeds.includes(seed)), false);
});

test("training-signal poisoning pilot is authorized by Stage B and has measurable attack scope", () => {
    assert.equal(signalPredecessor.decision,
        signalPoisoning.postFinalFeedbackPilot.requiredOperatorDecision);
    assert.deepEqual(signalPoisoning.poisoning.conditions,
        ["clean", "telemetry_inversion", "reward_sign_flip"]);
    assert.deepEqual(signalPoisoning.poisoning.signalPoisoning.telemetryFeatureIndices,
        [0,1,2,3,4,5,6,7,8,9]);
    assert.equal(signalPoisoning.poisoning.signalPoisoning.rewardMultiplier, -1);
    assert.equal(signalPoisoning.poisoning.byzantineWorkers, 9);
    assert.deepEqual(signalPoisoning.seedGovernance.canonicalAlgorithmAndTrainingSeeds, [781]);
    assert.deepEqual(signalPoisoning.seedGovernance.frozenDevelopmentGateSeeds, [782]);
    const protectedSeeds = [...signalPoisoning.seedGovernance.lockedValidationSeeds,
        ...signalPoisoning.seedGovernance.lockedFinalSeeds];
    assert.equal([781, 782].some(seed => protectedSeeds.includes(seed)), false);
});
