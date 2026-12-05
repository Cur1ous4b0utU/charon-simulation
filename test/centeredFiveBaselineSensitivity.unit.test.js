"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const ROOT = path.join(__dirname, "..");
const read = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, file))).digest("hex");

test("centered-five closure locks fresh diagnostic, validation, and final roles", () => {
    const config = read("configs/centered-five-baseline-sensitivity-closure-v1.json");
    assert.deepEqual(config.algorithmSeeds, Array.from({ length: 10 }, (_, index) => 801 + index));
    assert.deepEqual(config.environmentSeeds, Array.from({ length: 10 }, (_, index) => 891 + index));
    assert.deepEqual(config.governance.lockedValidationSeeds, Array.from({ length: 20 }, (_, index) => 901 + index));
    assert.deepEqual(config.governance.lockedFinalSeeds, Array.from({ length: 20 }, (_, index) => 921 + index));
    const roles = [config.environmentSeeds, config.governance.lockedValidationSeeds,
        config.governance.lockedFinalSeeds].map(values => new Set(values));
    assert.equal(new Set([...roles[0], ...roles[1], ...roles[2]]).size, 50);
    assert.equal(config.governance.oldClosureEvidenceModified, false);
});

test("centered-five closure locks source evidence and all actor pairs by checksum", () => {
    const config = read("configs/centered-five-baseline-sensitivity-closure-v1.json");
    assert.equal(sha256(config.sourceRuntimeConfig), config.sourceRuntimeConfigSha256);
    assert.equal(sha256(config.sourceDevelopmentGate), config.sourceDevelopmentGateSha256);
    assert.equal(sha256(config.trainingIndex), config.trainingIndexSha256);
    for (const seed of config.algorithmSeeds) {
        const root = `${config.trainingDirectory}/algorithm-seed-${seed}`;
        assert.equal(sha256(`${root}/frozen-actor.json`), config.artifactSha256[seed].frozen);
        assert.equal(sha256(`${root}/centralized-initialization-actor.json`), config.artifactSha256[seed].centralized);
    }
});

test("closure compares aligned adaptive policies and declares missing baseline classes", () => {
    const config = read("configs/centered-five-baseline-sensitivity-closure-v1.json");
    assert.deepEqual(config.comparators, ["retuned_static", "causal_mpc", "online_mirror_descent",
        "periodic_dao_delay_5", "event_dao_delay_5", "paired_centralized_initialization"]);
    assert.equal(config.governance.sameMaximumCoordinateDeltaPerEpoch, 4);
    assert.match(config.governance.sameActivationDelay, /one epoch/);
    assert.ok(config.knownMissingBaselines.some(value => /safe-RL/.test(value)));
    assert.ok(config.knownMissingBaselines.some(value => /robust-FRL/.test(value)));
    for (const attribute of ["security", "latency", "cost", "load", "reliability"]) {
        assert.ok(config.objectiveProfiles.some(profile => profile.id === `${attribute}_priority`));
    }
});

test("runner emits raw tails, per-constraint outcomes, paired deltas, and checkpoint guards", () => {
    const runner = fs.readFileSync(path.join(ROOT, "script", "audit_centered_five_baseline_sensitivity.js"), "utf8");
    for (const field of ["p95E2eMs", "p99E2eMs", "costBudgetOvershoot", "riskBudgetExcess",
        "meanSecurityShortfall", "meanReliabilityShortfall", "meanLoadViolation", "failureRate", "unservedRate"]) {
        assert.match(runner, new RegExp(field));
    }
    assert.match(runner, /raw-attribute-metrics\.csv/);
    assert.match(runner, /paired-deltas\.csv/);
    assert.match(runner, /already checkpointed/);
    assert.match(runner, /Refusing to overwrite/);
    assert.match(runner, /oldClosureEvidenceModified: false/);
});
