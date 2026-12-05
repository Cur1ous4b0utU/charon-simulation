"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "protocol-v2.8.8-aggregation-operator-diagnostic.json"), "utf8"));
const base = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceBaseProtocol), "utf8"));
const failed = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceFailedCoveragePilot), "utf8"));

test("V2.8.8 starts only after preserving the failed V2.8.7 pilot", () => {
    assert.equal(failed.decision, "COVERAGE_AWARE_FEDERATED_SAC_INFERIOR_STOP");
    assert.equal(failed.pilotDecision, "PILOT_FAIL_REVIEW_BEFORE_FULL_ENSEMBLE");
    assert.equal(base.protocolVersion, "2.8.7-coverage-aware-federated-dagger-sac-development");
    assert.equal(config.blockedUntilDiagnosticPasses.validationSeeds, true);
    assert.equal(config.blockedUntilDiagnosticPasses.finalSeeds, true);
});

test("aggregation candidates receive common local models and none is broadcast", () => {
    const diagnostic = config.diagnostic;
    assert.equal(diagnostic.commonLocalModelsAcrossCandidates, true);
    assert.equal(diagnostic.candidateBroadcastDisabled, true);
    assert.equal(diagnostic.resetNetworkAndOptimizerToAnchorAfterEveryRound, true);
    assert.deepEqual(diagnostic.candidates.map(candidate => candidate.id), [
        "coordinate_median", "clipped_fedavg", "trimmed_mean_20", "geometric_median"]);
});

test("operator selection is paired to both centralized anchor and coordinate median", () => {
    const diagnostic = config.diagnostic;
    assert.match(diagnostic.selectionRule, /centralized anchor/i);
    assert.match(diagnostic.selectionRule, /coordinate median/i);
    assert.equal(diagnostic.advanceCriteria.minimumPairedLcbVersusCoordinateMedian, 0);
    assert.equal(diagnostic.advanceCriteria.centralizedNonInferiorityMargin, 0.003);
    assert.equal(diagnostic.advanceCriteria.maximumWorstCellMeanDegradationVersusCentralized, 0.005);
});

test("V2.8.8 seed roles are disjoint and validation/final remain locked", () => {
    const governance = config.seedGovernance;
    const groups = [governance.diagnosticSeeds, governance.consumedDevelopmentSeeds,
        governance.retiredWithoutExecution, governance.lockedValidationSeeds, governance.lockedFinalSeeds];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
    assert.equal(governance.pilotDiagnosticSeed, 301);
    assert.ok(governance.lockedValidationSeeds.includes(61));
    assert.ok(governance.lockedFinalSeeds.includes(41));
});
