"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const { validateBaselineArtifact, twoEnsembleBootstrap, classifyUtility, validateCross,
    validateProtocol } = require("../script/evaluate_centered_five_independent_baselines");

function floatHash(values) {
    return crypto.createHash("sha256").update(Buffer.from(Float64Array.from(values).buffer)).digest("hex");
}

test("independent baseline gate locks disjoint training and shared CRN evaluation roles", () => {
    const config = JSON.parse(fs.readFileSync(path.join(ROOT,
        "configs/post-final-centered-five-independent-baseline-gate-v1.json"), "utf8"));
    assert.deepEqual(config.baselines[0].trainingSeeds, [941,942,943,944,945]);
    assert.deepEqual(config.baselines[1].trainingSeeds, [946,947,948,949,950]);
    assert.deepEqual(config.evaluation.sharedEnvironmentSeeds, [951,952,953,954,955,956,957,958,959,960]);
    assert.equal(config.evaluation.objectiveProfiles.length, 8);
    assert.equal(config.governance.commonRandomNumbersAcrossAllPolicies, true);
    assert.equal(config.governance.allFrozenActorsCrossedOverAllSharedEvaluationSeeds, true);
    validateProtocol(config, 981);
    assert.throws(() => validateProtocol(config, 951), /outside governed seeds/);
});

test("baseline artifact contract rejects CHARON initialization and runtime teachers", () => {
    const flatActor = [0.25, -0.5];
    const contract = { actorArchitecture: [1,2], actorParameterCount: 2,
        actionMapping: "centered_five", actionDimension: 5, independentTraining: true,
        charonInitializationUsed: false, teacherUsedAtRuntime: false,
        runtimeActionSource: "frozen_actor_only" };
    const metadata = { baselineId: "independent_sac_lagrangian",
        trainingSemantics: "independent_constrained_sac_no_charon_initialization",
        independentTraining: true, charonInitializationUsed: false,
        teacherUsedAtRuntime: false, runtimeActionSource: "frozen_actor_only" };
    const model = { algorithmSeed: 941, actorArchitecture: [1,2], actorParameterCount: 2,
        flatActor, actorSha256: floatHash(flatActor), protocolVersion: "centered-five-independent-sac-lagrangian-v1",
        actionSemantics: { mappingId: "centered_five", residualActionDimension: 5 },
        baselineMetadata: metadata };
    const completion = { algorithmSeed: 941, actorSha256: model.actorSha256,
        baselineId: metadata.baselineId, baselineMetadata: metadata };
    const baseline = { id: metadata.baselineId, seed: 941,
        requiredProtocolPrefix: "centered-five-independent-sac-lagrangian",
        requiredTrainingSemantics: metadata.trainingSemantics };
    assert.equal(validateBaselineArtifact(model, completion, baseline, contract), true);
    assert.throws(() => validateBaselineArtifact({ ...model,
        baselineMetadata: { ...metadata, charonInitializationUsed: true } }, completion, baseline, contract),
    /artifact contract mismatch/);
    assert.throws(() => validateBaselineArtifact({ ...model,
        baselineMetadata: { ...metadata, teacherUsedAtRuntime: true } }, completion, baseline, contract),
    /artifact contract mismatch/);
});

test("two-ensemble bootstrap preserves paired cells while resampling model ensembles", () => {
    const rows = [];
    for (const cell of ["a", "b", "c"]) {
        for (const seed of [801,802]) rows.push({ policy: "CHARON", actor_seed: seed,
            cell_key: cell, constrainedUtility: 0.7 });
        for (const seed of [941,942]) rows.push({ policy: "independent_sac_lagrangian", actor_seed: seed,
            cell_key: cell, constrainedUtility: 0.6 });
    }
    const interval = twoEnsembleBootstrap(rows, [801,802], [941,942],
        "constrainedUtility", 200, "unit");
    assert.ok(Math.abs(interval.mean - 0.1) < 1e-12);
    assert.ok(Math.abs(interval.low - 0.1) < 1e-12);
    assert.ok(Math.abs(interval.high - 0.1) < 1e-12);
    assert.equal(validateCross(rows, [801,802], [941,942], "independent_sac_lagrangian", 3), true);
    assert.equal(validateCross(rows.slice(1), [801,802], [941,942], "independent_sac_lagrangian", 3), false);
});

test("utility classification separates superiority, non-inferiority, inferiority, and ambiguity", () => {
    const rules = { superiorityThreshold: 0, nonInferiorityMargin: 0.003 };
    assert.equal(classifyUtility({ low: 0.001, high: 0.004 }, rules), "CHARON_SUPERIOR");
    assert.equal(classifyUtility({ low: -0.002, high: 0.001 }, rules), "CHARON_NONINFERIOR_NOT_SUPERIOR");
    assert.equal(classifyUtility({ low: -0.006, high: -0.004 }, rules), "CHARON_INFERIOR_BEYOND_MARGIN");
    assert.equal(classifyUtility({ low: -0.006, high: -0.001 }, rules), "INCONCLUSIVE");
});

