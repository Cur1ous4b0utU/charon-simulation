"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { loadProtocolConfig } = require("../script/lib/protocol-config");
const ROOT = path.resolve(__dirname, "..");
const load = relative => loadProtocolConfig(path.join(ROOT, relative), ROOT);
test("all final arms use exactly 921--940 and cannot retune", () => {
    const baseline = load("configs/centered-five-independent-baseline-final-v1.json");
    const ood = load("configs/centered-five-safe-gate-ood-final-v1.json");
    const byzantine = load("configs/centered-five-geometric-feedback-final-v1.json");
    const expected = Array.from({ length: 20 }, (_, index) => 921 + index);
    assert.deepEqual(baseline.evaluation.sharedEnvironmentSeeds, expected);
    assert.deepEqual(ood.campaign.freshSeeds, expected);
    assert.deepEqual(byzantine.finalGate.evaluationSeeds, expected);
    assert.equal(baseline.governance.noRetuningAfterFinal, true);
    assert.equal(ood.governance.noRetuningAfterFinal, true);
    assert.equal(byzantine.finalGate.oneTimeEvaluation, true);
});
test("final execution remains authorized only by the passed composite validation", () => {
    const gate = JSON.parse(fs.readFileSync(path.join(ROOT,
        "evidence/centered-five-validation/centered-five-validation-composite-01/gate.json"), "utf8"));
    assert.equal(gate.decision, "CENTERED_FIVE_VALIDATION_PASS_AUTHORIZE_LOCKED_FINAL_REVIEW");
    assert.equal(gate.criteria.finalSeedsUntouched, true);
});
test("all final arms bind the same immutable final freeze", () => {
    const baseline = load("configs/centered-five-independent-baseline-final-v1.json");
    const ood = load("configs/centered-five-safe-gate-ood-final-v1.json");
    const byzantine = load("configs/centered-five-geometric-feedback-final-v1.json");
    const expectedPath = "evidence/centered-five-final-freeze/centered-five-final-freeze-03/freeze.json";
    const expectedHash = "ec06ad39842882bf71ea24089a4b01d1dbe0234749e2bd25eb22660042efa12f";
    assert.equal(baseline.finalFreeze.path, expectedPath);
    assert.equal(ood.finalFreeze.path, expectedPath);
    assert.equal(byzantine.finalGate.authorizationFreeze, expectedPath);
    assert.equal(baseline.finalFreeze.sha256, expectedHash);
    assert.equal(ood.finalFreeze.sha256, expectedHash);
    assert.equal(byzantine.finalGate.authorizationFreezeSha256, expectedHash);
});
