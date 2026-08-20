"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const test = require("node:test");
const ROOT = path.resolve(__dirname, "..");
const protocol = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "protocol-v2.7-governance-gate0.json")));
const { generateV27Workload, simulateV27Policy } = require("../script/lib/v27-governance-gate0");
const { simulateInstrumentedPolicy, transferNeighbors } = require("../script/lib/review-phase3-causal");

const initialWeights = [12, 31.6, 24.5, 12, 19.9];
const candidates = [[12, 36, 24, 12, 16], [16, 36, 12, 20, 16],
    [16, 20, 36, 12, 16], [12, 32, 12, 12, 32]];

test("pairwise transfer candidates stay in the bounded local simplex", () => {
    const rows = transferNeighbors(initialWeights, initialWeights, 1, protocol.weightSpace,
        protocol.weightSpace.maxCoordinateDeltaPerEpoch);
    assert.ok(rows.length > 0);
    for (const weights of rows) {
        assert.ok(weights.every(value => value >= 12 - 1e-9 && value <= 38 + 1e-9));
        assert.ok(weights.every((value, index) => Math.abs(value - initialWeights[index]) <= 8 + 1e-9));
        assert.ok(Math.abs(weights.reduce((sum, value) => sum + value, 0) - 100) < 1e-9);
    }
});

test("instrumented finite MPC exactly reproduces the frozen finite controller endpoint", () => {
    const workload = generateV27Workload(protocol, 1197, "persistent_blocks", "trace_grounded", 400, 100);
    const frozen = simulateV27Policy({ protocol, workload, policyName: "causal_mpc", initialWeights,
        controllerType: "causal_mpc", candidates });
    const instrumented = simulateInstrumentedPolicy({ protocol, workload, policyName: "finite_causal_mpc",
        initialWeights, candidateTargets: candidates });
    assert.equal(instrumented.constrainedUtility, frozen.constrainedUtility);
    assert.deepEqual(instrumented.finalWeights, frozen.finalWeights);
    assert.equal(instrumented.decisionCount, 3);
});

test("equal-transition objective search consumes the exact finite MPC transition budget", () => {
    const workload = generateV27Workload(protocol, 1198, "alternating_blocks", "pareto_stress", 400, 100);
    const finite = simulateInstrumentedPolicy({ protocol, workload, policyName: "finite_causal_mpc",
        initialWeights, candidateTargets: candidates });
    const matched = simulateInstrumentedPolicy({ protocol, workload, policyName: "objective_equal_transitions",
        initialWeights, objectiveMode: "equal_transitions", finiteBudgets: finite.decisions });
    assert.equal(matched.decisionCount, finite.decisionCount);
    for (let index = 0; index < finite.decisions.length; index++) {
        assert.equal(matched.decisions[index].evaluations, finite.decisions[index].evaluations);
        assert.equal(matched.decisions[index].simulatedTransitions, finite.decisions[index].simulatedTransitions);
    }
});

test("equal-transition accounting pads a search that exhausts its neighborhood early", () => {
    const workload = generateV27Workload(protocol, 1199, "random_persistent", "pareto_stress", 400, 100);
    const finite = simulateInstrumentedPolicy({ protocol, workload, policyName: "finite_causal_mpc",
        initialWeights, candidateTargets: candidates });
    const matched = simulateInstrumentedPolicy({ protocol, workload, policyName: "objective_equal_transitions",
        initialWeights, objectiveMode: "equal_transitions", finiteBudgets: finite.decisions,
        objectiveSteps: [] });
    assert.equal(matched.simulatorTransitions, finite.simulatorTransitions);
    assert.ok(matched.decisions.every(row => row.paddingEvaluations > 0));
});
