"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { deterministicWorkerOrder, applyByzantineAttack } = require("../script/lib/byzantine-model-attacks");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "protocol-v2.9-byzantine-geometric-median-diagnostic.json"), "utf8"));
const adaptiveConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "post-final-adaptive-model-update-attacks-v1.json"), "utf8"));
const adaptiveR2Config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "post-final-adaptive-model-update-attacks-r2.json"), "utf8"));

test("Byzantine worker selection is deterministic and nested", () => {
    const left = deterministicWorkerOrder(30, "audit-seed");
    const right = deterministicWorkerOrder(30, "audit-seed");
    assert.deepEqual(left, right);
    assert.equal(new Set(left).size, 30);
    assert.deepEqual(new Set(left.slice(0, 5)), new Set(left.slice(0, 9).filter(index => left.slice(0, 5).includes(index))));
});

test("full-tensor attacks replace only declared workers and stay finite", () => {
    const models = Array.from({ length: 6 }, (_, worker) => Float64Array.from([worker + 1, worker + 2, worker + 3]));
    const anchor = Float64Array.from([1, 1, 1]);
    const clean = Float64Array.from([3.5, 4.5, 5.5]);
    for (const name of ["sign_flip", "model_replacement", "alie", "normalized", "low_norm_collusion",
        "min_max", "min_sum"]) {
        const attacked = applyByzantineAttack({ name, models, anchor, cleanAggregate: clean, attackerIndices: [1, 4] });
        assert.strictEqual(attacked[0], models[0]);
        assert.strictEqual(attacked[2], models[2]);
        assert.notStrictEqual(attacked[1], models[1]);
        assert.ok(attacked.flatMap(model => [...model]).every(Number.isFinite));
    }
});

test("adaptive min-max and min-sum attacks remain inside honest distance constraints", () => {
    const anchor = Float64Array.from([0, 0, 0]);
    const models = [[1.0, 0.2, 0.1], [0.9, 0.3, 0.0], [1.1, 0.1, 0.2],
        [0.8, 0.4, 0.1], [1.2, 0.0, 0.3], [0.95, 0.25, 0.05]]
        .map(values => Float64Array.from(values));
    const attackers = [4, 5];
    const honest = models.filter((_, index) => !attackers.includes(index));
    const squaredDistance = (left, right) => left.reduce((sum, value, index) =>
        sum + (value - right[index]) ** 2, 0);
    const maxPairwise = Math.max(...honest.flatMap((left, index) =>
        honest.slice(index + 1).map(right => squaredDistance(left, right))));
    const maxDistanceSum = Math.max(...honest.map(left => honest.reduce((sum, right) =>
        sum + squaredDistance(left, right), 0)));

    const minMax = applyByzantineAttack({ name: "min_max", models, anchor,
        cleanAggregate: anchor, attackerIndices: attackers, adaptiveBoundaryFraction: 0.99 });
    const minSum = applyByzantineAttack({ name: "min_sum", models, anchor,
        cleanAggregate: anchor, attackerIndices: attackers, adaptiveBoundaryFraction: 0.99 });
    const maxCandidateDistance = Math.max(...honest.map(model => squaredDistance(minMax[4], model)));
    const candidateDistanceSum = honest.reduce((sum, model) => sum + squaredDistance(minSum[4], model), 0);
    assert.ok(maxCandidateDistance <= maxPairwise * (1 + 1e-9));
    assert.ok(candidateDistanceSum <= maxDistanceSum * (1 + 1e-9));
    assert.deepEqual([...minMax[4]], [...minMax[5]]);
    assert.deepEqual([...minSum[4]], [...minSum[5]]);
});

test("normalized and low-norm attacks stay inside the declared norm envelope", () => {
    const anchor = Float64Array.from([0, 0]);
    const models = [[1, 0], [0, 1], [1, 1], [2, 0], [0, 2], [0.5, 0.5]]
        .map(values => Float64Array.from(values));
    const attackers = [4, 5];
    const honestNorms = models.filter((_, index) => !attackers.includes(index))
        .map(model => Math.hypot(model[0], model[1])).sort((a, b) => a - b);
    const honestMedian = (honestNorms[1] + honestNorms[2]) / 2;
    const normalized = applyByzantineAttack({ name: "normalized", models, anchor,
        cleanAggregate: anchor, attackerIndices: attackers, normalizedScale: 1 });
    const lowNorm = applyByzantineAttack({ name: "low_norm_collusion", models, anchor,
        cleanAggregate: anchor, attackerIndices: attackers, lowNormScale: 0.4 });
    for (const index of attackers) {
        assert.ok(Math.abs(Math.hypot(...normalized[index]) - honestMedian) < 1e-12);
        assert.ok(Math.abs(Math.hypot(...lowNorm[index]) - honestMedian * 0.4) < 1e-12);
    }
    assert.throws(() => applyByzantineAttack({ name: "low_norm_collusion", models, anchor,
        cleanAggregate: anchor, attackerIndices: attackers, lowNormScale: 1 }), /\(0,1\)/);
});

test("V2.9 predeclares standard attacks, nested fractions, and the 50-percent boundary", () => {
    assert.deepEqual(config.diagnostic.attacks, ["sign_flip", "model_replacement", "alie"]);
    assert.deepEqual(config.diagnostic.byzantineWorkerCounts, [1, 5, 9, 15]);
    assert.deepEqual(config.diagnostic.requiredPassWorkerCounts, [1, 5, 9]);
    assert.equal(config.diagnostic.boundaryCharacterizationWorkerCount, 15);
    assert.equal(config.diagnostic.commonLocalModelsAcrossConditions, true);
    assert.equal(config.diagnostic.attackFeedbackDisabled, true);
});

test("V2.9 keeps validation, final, proof rebuild, and publication claims locked", () => {
    const governance = config.seedGovernance;
    const groups = [governance.diagnosticSeeds, governance.consumedDevelopmentSeeds,
        governance.lockedValidationSeeds, governance.lockedFinalSeeds];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
    assert.equal(governance.pilotDiagnosticSeed, 341);
    assert.equal(config.blockedUntilOperatorAuditPasses.cryptographicRebuild, true);
    assert.equal(config.blockedUntilOperatorAuditPasses.validationSeeds, true);
    assert.equal(config.blockedUntilOperatorAuditPasses.finalSeeds, true);
});

test("post-final adaptive pilot uses fresh governance and limits its primary gate to 9 of 30", () => {
    assert.deepEqual(adaptiveConfig.diagnostic.attacks, ["min_max", "min_sum"]);
    assert.deepEqual(adaptiveConfig.diagnostic.byzantineWorkerCounts, [3, 6, 9, 12, 15]);
    assert.deepEqual(adaptiveConfig.diagnostic.requiredPassWorkerCounts, [3, 6, 9]);
    assert.equal(adaptiveConfig.diagnostic.boundaryCharacterizationWorkerCount, 15);
    assert.equal(adaptiveConfig.diagnostic.attackFeedbackDisabled, true);
    const governance = adaptiveConfig.seedGovernance;
    const protectedSeeds = [...governance.lockedValidationSeeds, ...governance.lockedFinalSeeds];
    assert.equal(governance.diagnosticSeeds.some(seed => protectedSeeds.includes(seed)), false);
});

test("adaptive R2 preserves the failure and changes only round alignment plus fresh seed", () => {
    assert.equal(adaptiveR2Config.correction.originalDecision,
        "ADAPTIVE_MODEL_UPDATE_PILOT_FAIL_LIMIT_ROBUSTNESS_CLAIM");
    assert.equal(adaptiveR2Config.correction.retuning, false);
    assert.deepEqual(adaptiveR2Config.diagnostic.evaluationRounds, [5, 10, 15, 20]);
    assert.equal(adaptiveR2Config.diagnostic.parameterInferenceRounds, "same as evaluationRounds");
    assert.deepEqual(adaptiveR2Config.seedGovernance.diagnosticSeeds, [762]);
    assert.deepEqual(adaptiveR2Config.seedGovernance.initializationAlgorithmSeeds, [242]);
});
