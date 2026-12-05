"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { validateV28Config } = require("../script/lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "protocol-v2.8.4-conservative-sac-development.json"), "utf8"));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8"));
const gate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8"));

test("V2.8.4 preserves untouched validation/final roles and uses fresh development seeds", () => {
    validateV28Config(config, v27, gate);
    const groups = [config.seedGovernance.canonicalAlgorithmAndTrainingSeeds,
        config.seedGovernance.frozenDevelopmentGateSeeds,
        config.seedGovernance.consumedDiagnosticSeeds,
        config.seedGovernance.lockedValidationSeeds,
        config.seedGovernance.lockedFinalSeeds];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
    assert.equal(config.blockedUntilCentralizedGatePasses.validationSeeds, true);
    assert.equal(config.blockedUntilCentralizedGatePasses.finalSeeds, true);
});

test("V2.8.4 keeps a constant teacher anchor and lowers the actor learning rate", () => {
    assert.equal(config.trainingAssistance.behaviorCloningCoefficientAtSacStart, 1);
    assert.equal(config.trainingAssistance.behaviorCloningCoefficientAtSacEnd, 1);
    assert.ok(config.training.actorLearningRate < config.training.criticLearningRate);
    assert.equal(config.trainingAssistance.teacherAvailableAtRuntime, false);
    assert.equal(config.runtimeArchitecture.teacherProvidesRuntimeActions, false);
});

test("V2.8.4 checkpoint selection cannot relabel the episode-zero BC actor as SAC", () => {
    const selection = config.training.checkpointSelection;
    assert.equal(selection.enabled, true);
    assert.equal(selection.candidateEpisodes[0], 0);
    assert.ok(selection.minimumSelectedEpisode > 0);
    assert.ok(selection.candidateEpisodes.includes(selection.minimumSelectedEpisode));
    assert.ok(selection.candidateEpisodes.includes(config.training.episodesPerAlgorithmSeed));
    assert.equal(config.evaluation.includeBcOnlyBaseline, true);
});

test("V2.8.4 was predeclared from preserved full-SAC failure and BC-only success", () => {
    const failed = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceFailedSacEvidence), "utf8"));
    const bc = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceSuccessfulBcDiagnostic), "utf8"));
    const score = (report, policy) => report.aggregate.find(row => row.policy === policy).mean_constrained_utility;
    assert.ok(score(failed, "cumulative_sac") < score(failed, "retuned_best_static"));
    assert.ok(score(bc, "cumulative_sac") > score(bc, "retuned_best_static"));
    assert.ok(score(bc, "cumulative_sac") > score(failed, "cumulative_sac"));
});
