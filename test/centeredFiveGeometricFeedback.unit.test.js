"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { loadProtocolConfig } = require("../script/lib/protocol-config");

const ROOT = path.join(__dirname, "..");
const config = loadProtocolConfig(path.join(ROOT, "configs",
    "post-final-centered-five-geometric-feedback-byzantine-pilot-v1.json"), ROOT);
const predecessor = JSON.parse(fs.readFileSync(path.join(ROOT,
    config.sourcePassedOperatorAudit), "utf8"));
const cleanGate = JSON.parse(fs.readFileSync(path.join(ROOT,
    config.sourcePassedCleanFederatedGate), "utf8"));
const sourceActorFile = path.join(ROOT, config.sourceCentralizedTrainingDir,
    "algorithm-seed-801", "frozen-actor.json");
const sourceActor = JSON.parse(fs.readFileSync(sourceActorFile, "utf8"));

test("centered-five feedback pilot is authorized by the passed operator and clean gates", () => {
    assert.equal(predecessor.decision,
        config.postFinalFeedbackPilot.requiredOperatorDecision);
    assert.equal(cleanGate.decision,
        "ADVANCE_TO_CENTERED_FIVE_GEOMETRIC_MEDIAN_ENSEMBLE_REVIEW");
    assert.equal(config.postFinalFeedbackPilot.architecture,
        "centered_five_geometric_median");
});

test("centered-five feedback pilot freezes the exact source actor and action mapping", () => {
    const integrity = config.postFinalFeedbackPilot.initializationIntegrity;
    const vectorHash = crypto.createHash("sha256")
        .update(Buffer.from(Float64Array.from(sourceActor.flatActor).buffer)).digest("hex");
    assert.equal(sourceActor.algorithmSeed, 801);
    assert.equal(sourceActor.flatActor.length, 21258);
    assert.equal(sourceActor.actorSha256, integrity.actorSha256BySeed["801"]);
    assert.equal(vectorHash, sourceActor.actorSha256);
    assert.equal(config.action.mappingId, "centered_five");
    assert.equal(config.action.stochasticDimension, 5);
    assert.equal(config.federation.aggregationStrategy, "geometric_median");
    assert.equal(config.federation.aggregationOptions.iterations, 10);
});

test("feedback pilot evaluates all seven attacks only at 9 of 30 workers", () => {
    assert.deepEqual(config.poisoning.conditions, ["clean", "sign_flip", "model_replacement",
        "alie", "normalized", "low_norm_collusion", "min_max", "min_sum"]);
    assert.equal(config.poisoning.byzantineWorkers, 9);
    assert.equal(config.poisoning.byzantineFraction, 0.3);
    assert.equal(config.poisoning.broadcastPoisonedAggregate, true);
    assert.equal(config.poisoning.feedbackIntoSubsequentRounds, true);
    assert.equal(config.poisoning.fixedFinalRoundEvaluation, true);
    assert.equal(config.poisoning.conditions.some(condition => condition.includes("b15")), false);
});

test("feedback pilot consumes only reserved development seeds and locks validation/final", () => {
    const governance = config.seedGovernance;
    assert.deepEqual(governance.canonicalAlgorithmAndTrainingSeeds, [851]);
    assert.deepEqual(governance.frozenDevelopmentGateSeeds, [852]);
    assert.deepEqual(governance.reservedFeedbackSeeds,
        [851,852,853,854,855,856,857,858,859,860]);
    const used = [...governance.canonicalAlgorithmAndTrainingSeeds,
        ...governance.frozenDevelopmentGateSeeds];
    assert.equal(used.some(seed => governance.lockedValidationSeeds.includes(seed)), false);
    assert.equal(used.some(seed => governance.lockedFinalSeeds.includes(seed)), false);
    assert.deepEqual(governance.lockedValidationSeeds,
        Array.from({ length: 20 }, (_, index) => 901 + index));
    assert.deepEqual(governance.lockedFinalSeeds,
        Array.from({ length: 20 }, (_, index) => 921 + index));
});

