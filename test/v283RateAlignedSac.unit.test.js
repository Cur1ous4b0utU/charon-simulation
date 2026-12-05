"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
    generateV27Workload, simulateV27Policy,
} = require("../script/lib/v27-governance-gate0");
const {
    validateV28Config, protocolWithActionRate, V28CumulativeSacEnvironment,
} = require("../script/lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "protocol-v2.8.3-rate-aligned-continuous-sac-development.json"), "utf8"));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8"));
const gate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8"));

function candidates() {
    const rows = fs.readFileSync(path.join(ROOT,
        "evidence", "v27-gate0", "v271-gate0-canonical-01", "static-tuning-checkpoint.jsonl"), "utf8")
        .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    return rows.slice(0, v27.governance.candidateShortlist).map(row => row.weights);
}

test("V2.8.3 uses fresh development roles and preserves validation/final locks", () => {
    validateV28Config(config, v27, gate);
    const groups = [
        config.seedGovernance.canonicalAlgorithmAndTrainingSeeds,
        config.seedGovernance.frozenDevelopmentGateSeeds,
        config.seedGovernance.consumedDiagnosticSeeds,
        config.seedGovernance.lockedValidationSeeds,
        config.seedGovernance.lockedFinalSeeds,
    ];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
    assert.equal(config.blockedUntilCentralizedGatePasses.validationSeeds, true);
    assert.equal(config.blockedUntilCentralizedGatePasses.finalSeeds, true);
});

test("V2.8.3 teacher emits the best effective action under the same rate-four envelope", () => {
    const workload = generateV27Workload(v27, 201, "persistent_blocks", "trace_grounded", 400, 100);
    const environment = new V28CumulativeSacEnvironment({
        config, v27Protocol: v27, sourceGate: gate, workload,
    });
    environment.reset();
    const profile = environment.causalActionModeProfile(candidates());
    const teacher = environment.causalTeacherAction(candidates());
    assert.equal(profile.actionRate, 4);
    assert.equal(config.action.teacherMaximumCoordinateDeltaPerEpoch, 4);
    assert.equal(config.action.causalMpcMaximumCoordinateDeltaPerEpoch, 4);
    assert.equal(teacher.classId, profile.best.canonicalClassId);
    assert.ok(teacher.nextWeights.every((value, index) =>
        Math.abs(value - environment.weights[index]) <= 4 + 1e-8));
});

test("rate-aligned causal MPC is reproducible and leaves the source protocol unchanged", () => {
    const aligned = protocolWithActionRate(v27, config.action.maximumCoordinateDeltaPerEpoch);
    const workload = generateV27Workload(v27, 211, "alternating_blocks", "pareto_stress", 400, 100);
    const options = {
        protocol: aligned, workload, policyName: "causal_mpc",
        initialWeights: gate.bestStatic.weights, controllerType: "causal_mpc",
        candidates: candidates(),
    };
    const left = simulateV27Policy(options);
    const right = simulateV27Policy(options);
    assert.equal(left.constrainedUtility, right.constrainedUtility);
    assert.equal(aligned.weightSpace.maxCoordinateDeltaPerEpoch, 4);
    assert.equal(v27.weightSpace.maxCoordinateDeltaPerEpoch, 8);
});

test("V2.8.3 runtime remains autonomous from teacher, MPC, and DAO actions", () => {
    assert.equal(config.runtimeArchitecture.daoSetsWeightsEveryEpoch, false);
    assert.equal(config.runtimeArchitecture.mpcProvidesRuntimeActions, false);
    assert.equal(config.runtimeArchitecture.teacherProvidesRuntimeActions, false);
    assert.equal(config.trainingAssistance.teacherAvailableAtRuntime, false);
    assert.equal(config.evaluation.allDynamicPoliciesUseSameActionEnvelope, true);
});
