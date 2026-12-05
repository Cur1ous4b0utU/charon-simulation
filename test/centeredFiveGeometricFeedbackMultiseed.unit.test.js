"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadProtocolConfig } = require("../script/lib/protocol-config");

const ROOT = path.join(__dirname, "..");
const config = loadProtocolConfig(path.join(ROOT, "configs",
    "post-final-centered-five-geometric-feedback-development-multiseed-v1.json"), ROOT);
const pilot = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedFeedbackPilot), "utf8"));
const pilotConfig = loadProtocolConfig(path.join(ROOT, "configs",
    "post-final-centered-five-geometric-feedback-byzantine-pilot-v1.json"), ROOT);
const runner = fs.readFileSync(path.join(ROOT, "script",
    "run-centered-five-geometric-feedback-development-multiseed.ps1"), "utf8");
const parallelHelper = fs.readFileSync(path.join(ROOT, "script",
    "run_centered_five_geometric_feedback_development_parallel.js"), "utf8");
const evaluator = fs.readFileSync(path.join(ROOT, "script",
    "evaluate_v291_feedback_byzantine.js"), "utf8");

test("multi-seed review is authorized only by the preserved passed feedback pilot", () => {
    const review = config.postFinalFeedbackDevelopmentReview;
    assert.equal(review.enabled, true);
    assert.equal(review.canonicalDevelopment, true);
    assert.equal(pilot.decision, review.requiredPilotDecision);
    assert.deepEqual(pilot.algorithmSeeds, review.requiredPilotTrainingSeeds);
    assert.deepEqual(pilot.environmentSeeds, review.requiredPilotEvaluationSeeds);
    assert.equal(pilot.canonical, false);
});

test("review uses five fresh training roles crossed with ten fresh evaluation roles", () => {
    assert.deepEqual(config.seedGovernance.canonicalAlgorithmAndTrainingSeeds,
        [861,862,863,864,865]);
    assert.deepEqual(config.seedGovernance.frozenDevelopmentGateSeeds,
        [871,872,873,874,875,876,877,878,879,880]);
    assert.deepEqual(config.seedGovernance.initializationAlgorithmSeeds, [801,802,803,804,805]);
    assert.equal(config.postFinalFeedbackDevelopmentReview.crossAllFrozenActorsOverAllEvaluationSeeds, true);
    assert.equal(config.postFinalFeedbackDevelopmentReview.commonRandomNumbersAcrossConditions, true);
});

test("architecture and all 9/30 attack arms remain frozen", () => {
    assert.equal(config.action.mappingId, "centered_five");
    assert.equal(config.action.stochasticDimension, 5);
    assert.equal(config.federation.aggregationStrategy, "geometric_median");
    assert.equal(config.federation.aggregationOptions.iterations, 10);
    assert.equal(config.postFinalFeedbackPilot.initializationIntegrity.runtimeAggregation,
        "geometric_median_actor_q1_q2_online_parameters");
    assert.deepEqual(config.poisoning.conditions, ["clean", "sign_flip", "model_replacement",
        "alie", "normalized", "low_norm_collusion", "min_max", "min_sum"]);
    assert.equal(config.poisoning.byzantineWorkers, 9);
    assert.equal(config.poisoning.broadcastPoisonedAggregate, true);
    assert.equal(config.poisoning.feedbackIntoSubsequentRounds, true);
});

test("paired CI and worst-cell thresholds exactly match the passed pilot", () => {
    assert.deepEqual(config.feedbackPilotGate, pilotConfig.feedbackPilotGate);
    assert.deepEqual(config.feedbackPilotGate, pilot.criteria);
});

test("fixed-point, validation, and final seed firewalls are disjoint and untouched", () => {
    const governance = config.seedGovernance;
    assert.deepEqual(governance.lockedFixedPointSeeds, [881,882,883,884,885]);
    assert.deepEqual(governance.lockedValidationSeeds,
        Array.from({ length: 20 }, (_, index) => 901 + index));
    assert.deepEqual(governance.lockedFinalSeeds,
        Array.from({ length: 20 }, (_, index) => 921 + index));
    const used = [...governance.canonicalAlgorithmAndTrainingSeeds,
        ...governance.frozenDevelopmentGateSeeds];
    const protectedSeeds = [...governance.lockedFixedPointSeeds,
        ...governance.lockedValidationSeeds, ...governance.lockedFinalSeeds];
    assert.equal(used.some(seed => protectedSeeds.includes(seed)), false);
    assert.equal(config.blockedUntilDevelopmentReviewPasses.fixedPointSeeds881To885, true);
    assert.equal(config.blockedUntilDevelopmentReviewPasses.validationSeeds901To920, true);
    assert.equal(config.blockedUntilDevelopmentReviewPasses.finalSeeds921To940, true);
});

test("parallel runner caps seed concurrency at two and sequences conditions per seed", () => {
    assert.match(runner, /\[ValidateRange\(1, 2\)\]/);
    assert.match(runner, /\[int\]\$Parallelism = 2/);
    assert.match(runner, /run_centered_five_geometric_feedback_development_parallel\.js/);
    assert.match(parallelHelper, /parallelism < 1 \|\| parallelism > 2/);
    assert.match(parallelHelper, /for \(const condition of conditions\) await runCondition\(seed, condition\)/);
    assert.match(parallelHelper, /Promise\.all/);
    assert.match(parallelHelper, /conditionComplete/);
    assert.match(runner, /--resume/);
});

test("evaluation constructs one common workload before iterating frozen actors", () => {
    const workloadIndex = evaluator.indexOf("const workload = generateV27Workload", evaluator.indexOf("async function main"));
    const actorLoopIndex = evaluator.indexOf("for (const item of models)", workloadIndex);
    assert.ok(workloadIndex > 0);
    assert.ok(actorLoopIndex > workloadIndex);
    assert.match(evaluator, /pair_key: `\$\{item\.algorithmSeed\}\|\$\{workloadKey\}`/);
    assert.match(evaluator, /commonRandomNumbersAcrossConditions: true/);
});
