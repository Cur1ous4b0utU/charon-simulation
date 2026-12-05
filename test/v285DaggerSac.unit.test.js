"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { validateV28Config } = require("../script/lib/v28-cumulative-sac-environment");
const { SACResidualAgentV28 } = require("../script/SACResidualAgentV28");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "protocol-v2.8.5-dagger-conservative-sac-development.json"), "utf8"));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8"));
const gate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8"));

test("V2.8.5 uses fresh train/development roles and preserves validation/final locks", () => {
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

test("V2.8.5 locks actor-state DAgger while keeping the teacher out of runtime", () => {
    const dagger = config.trainingAssistance.dagger;
    assert.equal(dagger.enabled, true);
    assert.equal(dagger.rounds, 5);
    assert.equal(dagger.actorRolloutEpisodesPerRound % 6, 0);
    assert.equal(dagger.actorVisitedTransitionsPerRound,
        dagger.actorRolloutEpisodesPerRound * config.training.epochTransitionsPerEpisode);
    assert.equal(dagger.executesDeterministicActorAction, true);
    assert.equal(dagger.teacherLabelsActorVisitedStateOnly, true);
    assert.equal(config.trainingAssistance.teacherAvailableAtRuntime, false);
    assert.equal(config.runtimeArchitecture.teacherProvidesRuntimeActions, false);
});

test("V2.8.5 uses short strongly anchored SAC and robust training-only selection", () => {
    assert.equal(config.training.episodesPerAlgorithmSeed, 200);
    assert.equal(config.trainingAssistance.behaviorCloningCoefficientAtSacStart, 5);
    assert.equal(config.trainingAssistance.behaviorCloningCoefficientAtSacEnd, 5);
    assert.ok(config.training.actorLearningRate < config.training.criticLearningRate);
    const selection = config.training.checkpointSelection;
    assert.equal(selection.replicatesPerProfileScheduleCell, 10);
    assert.equal(selection.minimumSelectedEpisode, 25);
    assert.equal(selection.minimumSacGradientUpdates, 1);
    assert.ok(125 * config.training.epochTransitionsPerEpisode
        >= config.training.replayWarmupTransitions);
    assert.ok(selection.lowerConfidenceZ > 0);
    assert.equal(config.evaluation.includeTrainingAssistanceOnlyBaseline, true);
});

test("V2.8.5 is motivated by a fixed-final-round DAgger recovery, not best-round selection", () => {
    const diagnostic = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceDaggerDiagnostic), "utf8"));
    assert.equal(diagnostic.decision, "DAGGER_HYPOTHESIS_SUPPORTED_PREDECLARE_FRESH_PROTOCOL");
    assert.equal(diagnostic.fixedFinalRound.round, diagnostic.design.rounds);
    assert.ok(diagnostic.finalMinusInitialBc >= 0.002);
    assert.equal(diagnostic.governance.roundSelectionAuthorized, false);
});

test("V2.8 SAC exposes a round-trippable actor plus twin-online-critic federation tensor", () => {
    const options = { stateSize: 26, actorHiddenUnits: [8,8], criticHiddenUnits: [8,8],
        batchSize: 4, replayCapacity: 16, warmupTransitions: 4, seed: "federation-round-trip" };
    const source = new SACResidualAgentV28(options);
    const target = new SACResidualAgentV28({ ...options, seed: "different-initialization" });
    try {
        const flat = source.extractFederatedParameters();
        assert.equal(flat.length, source.federatedParameterCount());
        target.restoreFederatedParameters(flat, { resetOptimizers: true });
        assert.deepEqual(Array.from(target.extractFederatedParameters()), Array.from(flat));
    } finally { source.dispose(); target.dispose(); }
});
