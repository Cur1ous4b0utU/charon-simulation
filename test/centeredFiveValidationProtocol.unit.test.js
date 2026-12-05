"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const read = relative => JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8"));

test("validation freeze locks current architecture and preserves final seeds", () => {
    const freeze = read("evidence/centered-five-validation-freeze/centered-five-validation-freeze-01/freeze.json");
    assert.equal(freeze.decision, "CENTERED_FIVE_ARCHITECTURE_FROZEN_AUTHORIZE_ONE_TIME_VALIDATION");
    assert.equal(freeze.architecture.actorParameterCount, 21258);
    assert.equal(freeze.architecture.jointParameterCount, 62732);
    assert.deepEqual(freeze.seedFirewall.validationSeeds, Array.from({ length: 20 }, (_, i) => 901 + i));
    assert.deepEqual(freeze.seedFirewall.finalSeeds, Array.from({ length: 20 }, (_, i) => 921 + i));
});

test("all validation arms use exactly 901--920 and lock 921--940", () => {
    const baseline = read("configs/centered-five-independent-baseline-validation-v1.json");
    const ood = read("configs/centered-five-safe-gate-ood-validation-v1.json");
    const byzantine = read("configs/centered-five-geometric-feedback-validation-v1.json");
    const validation = Array.from({ length: 20 }, (_, i) => 901 + i);
    const final = Array.from({ length: 20 }, (_, i) => 921 + i);
    assert.deepEqual(baseline.evaluation.sharedEnvironmentSeeds, validation);
    assert.deepEqual(ood.campaign.freshSeeds, validation);
    assert.deepEqual(byzantine.validationGate.evaluationSeeds, validation);
    assert.deepEqual(baseline.governance.forbiddenSeeds, final);
    assert.deepEqual(ood.governance.forbiddenSeeds, final);
    assert.deepEqual(byzantine.seedGovernance.lockedFinalSeeds, final);
});
