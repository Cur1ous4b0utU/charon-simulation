"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
    softTargets, temperatureFromMargins, summarizeModes, nearestNeighborDisagreement,
} = require("../script/lib/v282-action-mode");
const {
    protocolWithActionRate, V28CumulativeSacEnvironment,
} = require("../script/lib/v28-cumulative-sac-environment");
const { generateV27Workload } = require("../script/lib/v27-governance-gate0");

const ROOT = path.join(__dirname, "..");
const diagnostic = JSON.parse(fs.readFileSync(path.join(ROOT,
    "configs", "protocol-v2.8.2.1-action-mode-diagnostic.json"), "utf8"));
const representation = JSON.parse(fs.readFileSync(path.join(ROOT,
    diagnostic.sourceRepresentationalProtocol), "utf8"));
const controller = JSON.parse(fs.readFileSync(path.join(ROOT,
    diagnostic.sourceControllerProtocol), "utf8"));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, diagnostic.sourceGateProtocol), "utf8"));
const gate = JSON.parse(fs.readFileSync(path.join(ROOT, diagnostic.sourcePassedGate), "utf8"));

test("rate-aligned protocol does not mutate the V2.7 source protocol", () => {
    const aligned = protocolWithActionRate(v27, controller.action.maximumCoordinateDeltaPerEpoch);
    assert.equal(v27.weightSpace.maxCoordinateDeltaPerEpoch, 8);
    assert.equal(aligned.weightSpace.maxCoordinateDeltaPerEpoch, 4);
    assert.notEqual(aligned.weightSpace, v27.weightSpace);
});

test("soft action-mode targets are normalized and favor the best causal score", () => {
    const probabilities = softTargets([0.7,0.6,0.1], 0.05);
    assert.ok(Math.abs(probabilities.reduce((sum, value) => sum + value, 0) - 1) < 1e-12);
    assert.ok(probabilities[0] > probabilities[1]);
    assert.ok(probabilities[1] > probabilities[2]);
    assert.ok(temperatureFromMargins([{ margin: 0 }, { margin: 0.02 }, { margin: 0.04 }]) > 0);
});

test("mode summary and normalized-state nearest-neighbor disagreement are deterministic", () => {
    const records = [
        { hardClassId: 1, margin: 0.1, topTwoL1: 4, state: [0,0] },
        { hardClassId: 2, margin: 0.2, topTwoL1: 8, state: [1,1] },
    ];
    const summary = summarizeModes(records, 4);
    assert.equal(summary.activeClasses, 2);
    assert.ok(Math.abs(summary.normalizedEntropy - 1) < 1e-12);
    assert.equal(nearestNeighborDisagreement(records, [
        { hardClassId: 1, state: [0.01,0.01] },
        { hardClassId: 1, state: [0.99,0.99] },
    ]), 0.5);
});

test("causal teacher canonicalizes effective modes under the controller's rate limit", () => {
    const workload = generateV27Workload(v27, 181, "persistent_blocks", "trace_grounded", 400, 100);
    const environment = new V28CumulativeSacEnvironment({
        config: controller, v27Protocol: v27, sourceGate: gate, workload,
    });
    environment.reset();
    const candidates = [
        gate.bestStatic.weights,
        gate.bestStatic.weights.map((value, index) => value + [4,-4,0,0,0][index]),
    ];
    const profile = environment.causalActionModeProfile(candidates);
    assert.equal(profile.actionRate, 4);
    assert.equal(profile.originalProtocolActionRate, 8);
    assert.ok(profile.modes.length >= 2);
    assert.ok(profile.modes.every(mode => mode.nextWeights.every((value, index) =>
        Math.abs(value - environment.weights[index]) <= 4 + 1e-8)));
    assert.equal(environment.stateForRepresentation("relayAware116", representation).length, 116);
});

test("diagnostic governance keeps validation and final seeds untouched", () => {
    const groups = [
        diagnostic.seedGovernance.consumedDiagnosticTrainingSeeds,
        diagnostic.seedGovernance.consumedDiagnosticEvaluationSeeds,
        diagnostic.seedGovernance.reservedV283TrainingSeeds,
        diagnostic.seedGovernance.reservedV283DevelopmentSeeds,
        diagnostic.seedGovernance.lockedValidationSeeds,
        diagnostic.seedGovernance.lockedFinalSeeds,
    ];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
    assert.equal(diagnostic.blocked.validationSeeds, true);
    assert.equal(diagnostic.blocked.finalSeeds, true);
    assert.equal(diagnostic.interpretation.noSacTraining, true);
});
