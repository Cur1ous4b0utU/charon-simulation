"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const read = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));

test("post-final safe-gate campaign uses fresh seeds and explicit OOD cells", () => {
    const config = read("configs/post-final-safe-gate-ood-v1.json");
    assert.equal(config.governance.postFinalDiagnosticOnly, true);
    assert.equal(config.governance.noRetuningFromResults, true);
    assert.equal(config.campaign.freshSeeds.length, 20);
    assert.equal(new Set(config.campaign.freshSeeds).size, 20);
    assert.ok(config.campaign.freshSeeds.every(seed => !config.governance.forbiddenSeeds.includes(seed)));
    const cells = new Set(config.campaign.oodCells.map(cell => cell.kind));
    for (const kind of ["nominal", "latency_scale", "fee_scale", "disable_relays",
        "telemetry_dropout", "load_stress", "joint_unannounced"]) assert.ok(cells.has(kind));
});

test("post-final conformal gate freezes a one-sided margin on a disjoint calibration split", () => {
    const config = read("configs/post-final-safe-gate-conformal-v1.json");
    assert.equal(config.calibration.enabled, true);
    assert.equal(config.calibration.oneSidedQuantile, 0.95);
    const calibration = new Set(config.calibration.calibrationSeeds);
    assert.equal(calibration.size, 10);
    assert.equal(config.campaign.freshSeeds.length, 10);
    assert.ok(config.campaign.freshSeeds.every(seed => !calibration.has(seed)));
    assert.ok([...calibration, ...config.campaign.freshSeeds]
        .every(seed => !config.governance.forbiddenSeeds.includes(seed)));
    assert.match(config.calibration.sourceEvidenceDirectory, /safe-gate-ood-calibration-canonical-01/);
});

test("post-final Byzantine campaign sweeps normalized and low-norm attacks below the boundary", () => {
    const config = read("configs/post-final-normalized-low-norm-aggregation-v1.json");
    assert.deepEqual(config.diagnostic.attacks, ["normalized", "low_norm_collusion"]);
    assert.deepEqual(config.diagnostic.byzantineWorkerCounts, [1, 3, 6, 9, 12, 15]);
    assert.ok(config.diagnostic.requiredPassWorkerCounts.every(count => count * 2 < config.diagnostic.workers));
    assert.equal(config.diagnostic.boundaryCharacterizationWorkerCount * 2, config.diagnostic.workers);
    assert.equal(config.diagnostic.weiszfeldDiagnostics.moduleWise, true);
    assert.ok(config.diagnostic.weiszfeldDiagnostics.maximumIterations
        > config.diagnostic.weiszfeldDiagnostics.fixedIterations);
});

test("one-command workflow has verify, smoke, canonical, and secret exclusion", () => {
    const reproduce = fs.readFileSync(path.join(ROOT, "script", "reproduce-post-final.ps1"), "utf8");
    const freeze = fs.readFileSync(path.join(ROOT, "script", "freeze-q1-artifact.ps1"), "utf8");
    assert.match(reproduce, /ValidateSet\("Verify", "Smoke", "Canonical"\)/);
    assert.match(reproduce, /Public-chain transactions are never sent/);
    assert.match(reproduce, /post-final-safe-gate-conformal-v1\.json/);
    assert.match(freeze, /Filter "\.env"/);
    assert.match(freeze, /git -C \$snapshot bundle create/);
    assert.match(freeze, /git -C \$snapshot archive/);
});

test("review-closure campaign uses fresh seeds, disaggregated objectives, and a causal adaptive baseline", () => {
    const config = read("configs/post-final-review-closure-v1.json");
    assert.equal(config.protocolVersion, "post-final-review-closure-v1");
    assert.deepEqual(config.environmentSeeds, Array.from({ length: 20 }, (_, index) => 741 + index));
    const forbidden = new Set([...config.governance.lockedFinalSeeds,
        ...config.governance.lockedValidationSeeds]);
    assert.ok(config.environmentSeeds.every(seed => !forbidden.has(seed)));
    assert.equal(config.governance.lockedEvidenceModified, false);
    assert.ok(config.objectiveProfiles.some(profile => profile.id === "latency_priority"));
    assert.ok(config.objectiveProfiles.some(profile => profile.id === "cost_priority"));
    assert.ok(config.objectiveProfiles.some(profile => profile.id === "trust_priority"));
    const runner = fs.readFileSync(path.join(ROOT, "script", "audit_post_final_review_closure.js"), "utf8");
    assert.match(runner, /online_mirror_descent/);
    assert.match(runner, /meanReliabilityShortfall/);
    assert.match(runner, /meanSecurityShortfall/);
    assert.match(runner, /lockedFinalEvidenceModified: false/);
});
