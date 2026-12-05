"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { validateV28Config } = require("../script/lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "protocol-v2.8.7-coverage-aware-federated-sac-development.json"), "utf8"));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8"));
const gate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8"));
const failed = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceFailedFederatedPilot), "utf8"));

test("V2.8.7 is predeclared from the preserved V2.8.6 failure", () => {
    validateV28Config(config, v27, gate);
    assert.equal(failed.decision, "FEDERATED_SAC_INFERIOR_STOP");
    assert.equal(failed.pilotDecision, "PILOT_FAIL_REVIEW_BEFORE_FULL_ENSEMBLE");
    assert.equal(config.blockedUntilFederatedGatePasses.validationSeeds, true);
    assert.equal(config.blockedUntilFederatedGatePasses.finalSeeds, true);
});

test("private and shared rounds exactly partition the unchanged budget", () => {
    const f = config.federation;
    const rounds = [...f.privateRounds, ...f.sharedCoverageRounds].sort((a, b) => a - b);
    assert.deepEqual(rounds, Array.from({ length: f.rounds }, (_, index) => index + 1));
    assert.equal(f.privateRounds.length, 8);
    assert.equal(f.sharedCoverageRounds.length, 12);
    assert.equal(f.localTransitionsPerWorker, config.training.epochTransitionsPerEpisode * f.rounds);
});

test("shared coverage is uniform and does not target the failed cell", () => {
    const f = config.federation;
    const cells = config.environment.scheduleFamilies.length * config.environment.relayProfiles.length;
    const counts = Array(cells).fill(0);
    for (const cell of f.sharedCoverageCellIndices) counts[cell]++;
    assert.deepEqual(counts, Array(cells).fill(f.sharedCoverageReplicatesPerCell));
    assert.equal(new Set(f.sharedCoverageCellIndices).size, cells);
});

test("V2.8.7 selection is paired and guards the worst schedule/profile cell", () => {
    const selection = config.training.checkpointSelection;
    assert.equal(selection.pairedToCentralizedInitialization, true);
    assert.match(selection.selectionScore, /paired/i);
    assert.match(selection.selectionScore, /minimum schedule\/profile/i);
    assert.equal(selection.minimumSelectedEpisode * config.training.epochTransitionsPerEpisode
        >= config.training.replayWarmupTransitions, true);
});

test("V2.8.7 uses fresh roles and retires every V2.8.6 role", () => {
    const g = config.seedGovernance;
    const groups = [g.canonicalAlgorithmAndTrainingSeeds, g.frozenDevelopmentGateSeeds,
        g.consumedDevelopmentSeeds, g.lockedValidationSeeds, g.lockedFinalSeeds];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
    assert.ok(Array.from({ length: 20 }, (_, index) => 261 + index)
        .every(seed => g.consumedDevelopmentSeeds.includes(seed)));
});
