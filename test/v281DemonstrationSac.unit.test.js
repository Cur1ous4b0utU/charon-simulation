"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { SACResidualAgentV28 } = require("../script/SACResidualAgentV28");
const { generateV27Workload } = require("../script/lib/v27-governance-gate0");
const { validateV28Config, residualActionToUpdate, V28CumulativeSacEnvironment,
    runFrozenV28ActorEpisode } = require("../script/lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT,
    "configs", "protocol-v2.8.1-demonstration-sac-development.json"), "utf8"));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8"));
const gatePath = path.join(ROOT, config.sourcePassedGate);
const gate = JSON.parse(fs.readFileSync(gatePath, "utf8"));

function candidates() {
    const rows = fs.readFileSync(path.join(path.dirname(gatePath), "static-tuning-checkpoint.jsonl"), "utf8")
        .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    const key = weights => weights.map(value => Number(value).toFixed(9)).join("|");
    const selected = new Map();
    for (const row of rows.slice(0, v27.governance.candidateShortlist)) selected.set(key(row.weights), row.weights);
    selected.set(key(gate.bestStatic.weights), gate.bestStatic.weights);
    for (const row of gate.regimeOptima) selected.set(key(row.weights), row.weights);
    return [...selected.values()];
}

function agent(seed) {
    return new SACResidualAgentV28({ seed, stateSize: config.environment.stateDimension,
        actorHiddenUnits: [16,16], criticHiddenUnits: [16,16], batchSize: 4,
        warmupTransitions: 4, replayCapacity: 50,
        behaviorCloningCoefficientStart: 1, behaviorCloningCoefficientEnd: 0.05,
        behaviorCloningDecaySteps: 20 });
}

test("V2.8.1 predeclares fresh seeds and forbids teacher, DAO, and MPC runtime actions", () => {
    assert.doesNotThrow(() => validateV28Config(config, v27, gate));
    const groups = [config.seedGovernance.canonicalAlgorithmAndTrainingSeeds,
        config.seedGovernance.frozenDevelopmentGateSeeds, config.seedGovernance.consumedV28PilotSeeds,
        config.seedGovernance.lockedValidationSeeds, config.seedGovernance.lockedFinalSeeds];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
    assert.equal(config.runtimeArchitecture.daoSetsWeightsEveryEpoch, false);
    assert.equal(config.runtimeArchitecture.mpcProvidesRuntimeActions, false);
    assert.equal(config.runtimeArchitecture.teacherProvidesRuntimeActions, false);
    assert.equal(config.trainingAssistance.teacherAvailableAtRuntime, false);
    assert.equal(config.evaluation.teacherAvailable, false);
});

test("causal teacher action is invertible, bounded, and sees no future outcome draw", () => {
    const workload = generateV27Workload(v27, 161, "persistent_blocks", "trace_grounded", 400, 100);
    const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate: gate, workload });
    environment.reset();
    const teacher = environment.causalTeacherAction(candidates());
    assert.equal(teacher.trainingOnly, true);
    assert.equal(teacher.residualAction.length, 4);
    assert.ok(teacher.residualAction.every(value => value >= -1 && value <= 1));
    const mapped = residualActionToUpdate(gate.bestStatic.weights, teacher.residualAction, config);
    assert.ok(mapped.proposedWeights.every((value, index) =>
        Math.abs(value - teacher.nextWeights[index]) < 1e-7));
    assert.ok(mapped.maxCoordinateChange <= 4 + 1e-8);
});

test("V2.8.1 remains cumulative and movement shaping is accounted separately from endpoint utility", () => {
    const workload = generateV27Workload(v27, 162, "alternating_blocks", "pareto_stress", 400, 100);
    const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate: gate, workload });
    const reset = environment.reset(); let shapedReward = 0; let penalties = 0;
    while (true) {
        const teacher = environment.causalTeacherAction(candidates());
        const transition = environment.step(teacher);
        shapedReward += transition.unscaledReward;
        penalties += transition.diagnostics.movementPenalty;
        if (transition.done) break;
    }
    const result = environment.result();
    assert.ok(Math.abs(shapedReward + reset.initialUncontrolledContribution + penalties
        - result.constrainedUtility) < 1e-9);
    assert.ok(result.finalWeights.every(value => value >= 12 - 1e-9 && value <= 38 + 1e-9));
});

test("behavior-cloning warm start reduces deterministic teacher-action error", () => {
    const workload = generateV27Workload(v27, 163, "random_persistent", "trace_grounded", 400, 100);
    const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate: gate, workload });
    const demonstrations = []; let state = environment.reset().state;
    while (true) {
        const teacher = environment.causalTeacherAction(candidates());
        demonstrations.push({ state: [...state], teacherAction: [...teacher.residualAction] });
        const transition = environment.step(teacher); state = transition.nextState;
        if (transition.done) break;
    }
    const model = agent("v281-bc");
    const error = () => demonstrations.reduce((sum, item) => {
        const action = model.act(item.state, { deterministic: true }).residualAction;
        return sum + action.reduce((subtotal, value, index) =>
            subtotal + (value - item.teacherAction[index]) ** 2, 0);
    }, 0) / (demonstrations.length * 4);
    try {
        const before = error();
        const summary = model.behaviorClone(demonstrations, 100, 4);
        const after = error();
        assert.ok(Number.isFinite(summary.finalLoss));
        assert.ok(after < before, `expected BC error ${after} < ${before}`);
    } finally { model.dispose(); }
});

test("frozen evaluation calls only the autonomous deterministic actor", () => {
    const workload = generateV27Workload(v27, 171, "persistent_blocks", "trace_grounded", 400, 100);
    const model = agent("v281-frozen");
    try {
        const resultA = runFrozenV28ActorEpisode({ config, v27Protocol: v27, sourceGate: gate, workload, agent: model });
        const resultB = runFrozenV28ActorEpisode({ config, v27Protocol: v27, sourceGate: gate, workload, agent: model });
        assert.deepEqual(resultA.finalWeights, resultB.finalWeights);
        assert.equal(resultA.decisions.length, 3);
    } finally { model.dispose(); }
});
