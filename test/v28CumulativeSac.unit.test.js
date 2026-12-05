"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { SACResidualAgentV28 } = require("../script/SACResidualAgentV28");
const { generateV27Workload } = require("../script/lib/v27-governance-gate0");
const { validateV28Config, residualActionToUpdate, V28CumulativeSacEnvironment }
    = require("../script/lib/v28-cumulative-sac-environment");
const { loadProtocolConfig } = require("../script/lib/protocol-config");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "protocol-v2.8-cumulative-sac-development.json"), "utf8"));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8"));
const gate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8"));

function smallAgent(seed) {
    return new SACResidualAgentV28({ seed, stateSize: config.environment.stateDimension,
        actorHiddenUnits: [16,16], criticHiddenUnits: [16,16], batchSize: 2,
        warmupTransitions: 2, replayCapacity: 20, automaticEntropyTuning: true });
}

test("V2.8 is autonomous from DAO/MPC actions and preserves all seed firewalls", () => {
    assert.doesNotThrow(() => validateV28Config(config, v27, gate));
    assert.equal(config.runtimeArchitecture.daoSetsWeightsEveryEpoch, false);
    assert.equal(config.runtimeArchitecture.mpcProvidesRuntimeActions, false);
    assert.equal(config.safetyShield.mayReplaceActionWithMpc, false);
    const groups = [config.seedGovernance.canonicalAlgorithmAndTrainingSeeds,
        config.seedGovernance.frozenDevelopmentGateSeeds, config.seedGovernance.lockedValidationSeeds,
        config.seedGovernance.lockedFinalSeeds];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
});

test("zero residual holds exactly and every update remains on the bounded simplex", () => {
    const current = gate.bestStatic.weights;
    const hold = residualActionToUpdate(current, [0,0,0,0], config);
    assert.deepEqual(hold.proposedWeights, current);
    assert.ok(hold.deltaWeights.every(value => Math.abs(value) < 1e-12));
    const update = residualActionToUpdate(current, [0.8,-0.4,0.3,-0.2], config);
    assert.ok(update.proposedWeights.every(value => value >= 12 - 1e-9 && value <= 38 + 1e-9));
    assert.ok(Math.abs(update.proposedWeights.reduce((sum, value) => sum + value, 0) - 100) < 1e-8);
    assert.ok(Math.abs(update.deltaWeights.reduce((sum, value) => sum + value, 0)) < 1e-8);
    assert.ok(update.maxCoordinateChange <= 8 + 1e-8);
});

test("cumulative residual updates can move far from bootstrap without anchoring to it", () => {
    const initial = gate.bestStatic.weights; let current = [...initial];
    for (let step = 0; step < 4; step++) current = residualActionToUpdate(current, [1,-1,0,0], config).proposedWeights;
    const distance = current.reduce((sum, value, index) => sum + Math.abs(value - initial[index]), 0);
    assert.ok(distance > config.action.maximumCoordinateDeltaPerEpoch);
    assert.ok(Math.abs(current.reduce((sum, value) => sum + value, 0) - 100) < 1e-8);
});

test("V2.8 state is causal 26D and dense rewards reproduce the endpoint", () => {
    const workload = generateV27Workload(v27, 151, "alternating_blocks", "trace_grounded", 400, 100);
    const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate: gate, workload });
    const reset = environment.reset(); assert.equal(reset.state.length, 26);
    let state = reset.state; let controlled = 0;
    while (true) {
        const transition = environment.step({ rawLatent: [0,0,0,0], residualAction: [0,0,0,0], logProbability: 0 });
        controlled += transition.unscaledReward; state = transition.nextState;
        const row = transition.diagnostics;
        assert.ok(row.acceptedWeights.every((value, index) => Math.abs(value
            - (row.accepted ? row.proposedWeights[index] : row.previousWeights[index])) < 1e-8));
        if (transition.done) break;
    }
    assert.equal(state.length, 26);
    const result = environment.result();
    assert.ok(Math.abs(controlled + reset.initialUncontrolledContribution - result.constrainedUtility) < 1e-9);
});

test("V2.8 accepts an externally audited projection only when it matches the action", () => {
    const workload = generateV27Workload(v27, 152, "persistent_blocks", "trace_grounded", 300, 100);
    const action = { rawLatent: [0.2,-0.1,0.3,-0.2], residualAction: [0.2,-0.1,0.3,-0.2],
        logProbability: 0 };
    const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27,
        sourceGate: gate, workload });
    environment.reset();
    const projected = residualActionToUpdate(environment.weights, action.residualAction, config).proposedWeights;
    const transition = environment.stepWithProjectedWeights(action, projected);
    assert.equal(transition.diagnostics.externallyAuditedProjection, true);
    assert.ok(transition.diagnostics.projectionMismatch <= 1e-12);

    const invalid = new V28CumulativeSacEnvironment({ config, v27Protocol: v27,
        sourceGate: gate, workload });
    invalid.reset();
    assert.throws(() => invalid.stepWithProjectedWeights(action, [...invalid.weights]),
        /does not match the action/);
});

test("V2.8 actor is stochastic in training, deterministic in evaluation, and trainable", () => {
    const agent = smallAgent("v28-agent");
    try {
        const state = Array(26).fill(0.25); const next = Array(26).fill(0.30);
        const deterministicA = agent.act(state, { deterministic: true });
        const deterministicB = agent.act(state, { deterministic: true });
        assert.deepEqual(deterministicA, deterministicB);
        assert.notDeepEqual(agent.act(state).residualAction, agent.act(state).residualAction);
        const first = agent.act(state); const second = agent.act(next);
        assert.equal(agent.trainTransition({ state, residualAction: first.residualAction,
            reward: 0.5, nextState: next, done: false }), null);
        const metrics = agent.trainTransition({ state: next, residualAction: second.residualAction,
            reward: 0.6, nextState: state, done: true });
        assert.ok(metrics && Object.values(metrics).every(Number.isFinite));
    } finally { agent.dispose(); }
});

test("V2.8 frozen actor round-trip is exact", () => {
    const source = smallAgent("v28-source"); const target = smallAgent("v28-target");
    try {
        const flat = source.extractActorParameters(); target.restoreActorParameters(flat, source.actorShapes());
        assert.deepEqual(Array.from(target.extractActorParameters()), Array.from(flat));
    } finally { source.dispose(); target.dispose(); }
});

test("component ablation configs preserve the seed firewall and change only the declared component", () => {
    const load = name => loadProtocolConfig(path.join(ROOT, "configs", name), ROOT);
    const a1 = load("protocol-v2.9.5-ablation-a1-no-dagger.json");
    const a2 = load("protocol-v2.9.5-ablation-a2-no-shared-coverage.json");
    const a3 = load("protocol-v2.9.5-ablation-a3-fedavg.json");
    for (const candidate of [a1, a2, a3]) {
        assert.doesNotThrow(() => validateV28Config(candidate, v27, gate));
        assert.deepEqual(candidate.seedGovernance.canonicalAlgorithmAndTrainingSeeds, [351,352,353,354,355]);
        assert.deepEqual(candidate.seedGovernance.frozenDevelopmentGateSeeds,
            Array.from({ length: 20 }, (_, index) => 421 + index));
        assert.equal(candidate.componentAblation.enabled, true);
    }
    assert.equal(a1.componentAblation.variant, "a1_no_dagger");
    assert.equal(a1.trainingAssistance.dagger.enabled, false);
    assert.equal(a2.componentAblation.variant, "a2_no_shared_coverage");
    assert.equal(a2.federation.coverageAware, false);
    assert.deepEqual(a2.federation.privateRounds, Array.from({ length: 20 }, (_, index) => index + 1));
    assert.deepEqual(a2.federation.sharedCoverageRounds, []);
    assert.equal(a3.componentAblation.variant, "a3_fedavg");
    assert.equal(a3.federation.aggregationStrategy, "fedavg");
});

test("A4 disables only the runtime safety veto while retaining bounded residual updates", () => {
    const workload = generateV27Workload(v27, 421, "persistent_blocks", "trace_grounded", 400, 100);
    const noShield = JSON.parse(JSON.stringify(config));
    noShield.componentAblation = { enabled: true, variant: "A4_no_safety_shield" };
    noShield.safetyShield.enabled = false;
    noShield.safetyShield.maximumExpectedScoreDegradationVersusHold = -1;
    const environment = new V28CumulativeSacEnvironment({ config: noShield,
        v27Protocol: v27, sourceGate: gate, workload });
    environment.reset();
    const transition = environment.step({ rawLatent: [1,-1,1,-1],
        residualAction: [0.75,-0.75,0.5,-0.5], logProbability: 0 });
    assert.equal(transition.diagnostics.shieldEnabled, false);
    assert.equal(transition.diagnostics.accepted, true);
    assert.ok(transition.diagnostics.acceptedWeights.every(value => value >= 12 && value <= 38));
    assert.ok(Math.abs(transition.diagnostics.acceptedWeights.reduce((sum, value) => sum + value, 0) - 100) < 1e-8);
});
