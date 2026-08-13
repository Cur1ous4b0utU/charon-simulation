"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { weightedFedAvg, aggregateDefense, pairedBehavior, summarize }
    = require("../script/audit_review_phase4_attack_potency");

test("equal-example FedAvg is exactly the undefended arithmetic mean", () => {
    const vectors = [Float64Array.from([1, 4, -2]), Float64Array.from([3, 2, 0]), Float64Array.from([2, 3, 2])];
    const arithmetic = aggregateDefense(vectors, { strategy: "arithmetic_mean" }, vectors[0], [5, 5, 5]);
    const fedavg = weightedFedAvg(vectors, [5, 5, 5]);
    assert.deepEqual([...fedavg], [...arithmetic]);
});

test("sample-weighted FedAvg respects unequal local example counts", () => {
    const result = weightedFedAvg([Float64Array.from([0, 2]), Float64Array.from([4, 6])], [1, 3]);
    assert.deepEqual([...result], [3, 5]);
});

test("paired policy behavior reports action, accepted-weight and relay deviations", () => {
    const clean = { decisions: [{ residualAction: [0, 0, 0, 0], acceptedWeights: [20,20,20,20,20] }],
        relaySequence: ["A", "B"] };
    const attacked = { decisions: [{ residualAction: [1, 0, 0, 0], acceptedWeights: [21,19,20,20,20] }],
        relaySequence: ["A", "C"] };
    const row = pairedBehavior(attacked, clean);
    assert.equal(row.mean_policy_action_rms_deviation, 0.5);
    assert.equal(row.mean_accepted_weight_l1_deviation, 2);
    assert.equal(row.relay_selection_disagreement, 0.5);
});

test("potency rule flags semantic effects and leaves negligible attacks unflagged", () => {
    const config = { diagnostic: { byzantineWorkers: 9,
        attacks: ["strong", "weak"], defenses: [{ id: "arithmetic_mean_no_defense" }],
        potencyThresholds: { minimumAbsoluteUtilityDelta: 0.001, minimumOperationalViolationIncrease: 0.001,
            minimumFailureRateIncrease: 0.001, minimumRelaySelectionDisagreement: 0.01,
            minimumMeanAcceptedWeightL1Deviation: 0.1, minimumMeanPolicyActionRmsDeviation: 0.02 } } };
    const base = { defense: "arithmetic_mean_no_defense", constrained_utility: 0,
        operational_violation_delta_vs_clean: 0, failure_rate_delta_vs_clean: 0,
        mean_accepted_weight_l1_deviation: 0,
        mean_policy_action_rms_deviation: 0, relay_selection_disagreement: 0, failure_rate: 0, unserved_rate: 0 };
    const rows = [{ ...base, attack: "strong", utility_delta_vs_clean: -0.002 },
        { ...base, attack: "weak", utility_delta_vs_clean: -0.0001 }];
    const params = ["strong", "weak"].map(attack => ({ defense: "arithmetic_mean_no_defense", attack,
        full_parameter_rms_deviation: 1, full_parameter_nrmse: 1, actor_parameter_rms_deviation: 1,
        actor_parameter_nrmse: 1 }));
    const summary = summarize(rows, params, config);
    assert.equal(summary.find(row => row.attack === "strong").semantic_attack_potent, true);
    assert.equal(summary.find(row => row.attack === "strong").harmful_attack_potent, true);
    assert.equal(summary.find(row => row.attack === "weak").semantic_attack_potent, false);
    assert.equal(summary.find(row => row.attack === "weak").harmful_attack_potent, false);
});
