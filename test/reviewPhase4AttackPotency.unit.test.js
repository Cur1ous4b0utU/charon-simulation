"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { weightedFedAvg, aggregateDefense, pairedBehavior, summarize, attackConditions, instrumentAttack, agentOptions }
    = require("../script/audit_review_phase4_attack_potency");

test("equal-example FedAvg is exactly the undefended arithmetic mean", () => {
    const vectors = [Float64Array.from([1, 4, -2]), Float64Array.from([3, 2, 0]), Float64Array.from([2, 3, 2])];
    const arithmetic = aggregateDefense(vectors, { strategy: "arithmetic_mean" }, vectors[0], [5, 5, 5]);
    const fedavg = weightedFedAvg(vectors, [5, 5, 5]);
    assert.deepEqual([...fedavg], [...arithmetic]);
});

test("R2 local agent uses the predeclared 64-sample batch and warm-up", () => {
    const options = agentOptions({ outputDefaults: { seedDomain: "TEST" }, diagnostic: {
        localBatchSize: 64, localReplayWarmupTransitions: 64
    } }, { environment: { stateDimension: 26 }, action: { stochasticDimension: 4 }, training: {
        actorHiddenUnits: [128,128], criticHiddenUnits: [128,128], actorLearningRate: 0.00005,
        criticLearningRate: 0.0003, discountFactorPerEpoch: 1, batchSize: 128, replayCapacity: 50000,
        replayWarmupTransitions: 500, updateToDataRatio: 1, targetPolyakTau: 0.005,
        automaticEntropyTuning: true, initialTemperatureAlpha: 0.1, targetEntropy: -4,
        alphaLearningRate: 0.0003, logStdBounds: [-5,1]
    }, trainingAssistance: { behaviorCloningCoefficientAtSacStart: 0,
        behaviorCloningCoefficientAtSacEnd: 0 } }, 1, 1, false, 20, 1600, 100);
    assert.equal(options.batchSize, 64);
    assert.equal(options.warmupTransitions, 64);
});

test("strength sweep expands into deterministic attack conditions", () => {
    const conditions = attackConditions({ diagnostic: { attacks: ["model_replacement"], strengthSweep: [
        { attack: "model_replacement", levels: [1, 10] }, { attack: "min_max", levels: [0.5, 1] }
    ] } });
    assert.deepEqual(conditions.map(row => row.id), ["model_replacement_replacementScale_1",
        "model_replacement_replacementScale_10", "min_max_adaptiveBoundaryFraction_0p5",
        "min_max_adaptiveBoundaryFraction_1"]);
    assert.deepEqual(conditions[2].overrides, { adaptiveBoundaryFraction: 0.5 });
});

test("attack instrumentation proves malicious tensors enter and move the undefended aggregate", () => {
    const anchor = Float64Array.from([0, 0]);
    const locals = [Float64Array.from([1, 0]), Float64Array.from([0, 1]), Float64Array.from([1, 1])];
    const attacked = [Float64Array.from([-3, 0]), locals[1], locals[2]];
    const cleanAggregate = weightedFedAvg(locals, [1, 1, 1]);
    const attackedAggregate = weightedFedAvg(attacked, [1, 1, 1]);
    const row = instrumentAttack({ condition: { id: "sign_flip", family: "sign_flip" },
        localModels: locals, attackedModels: attacked, anchor, attackerIndices: [0], cleanAggregate,
        attackedAggregate, actorCount: 1, diagnosticSeed: 1, round: 1 });
    assert.equal(row.all_malicious_tensors_modified, true);
    assert.equal(row.all_submitted_tensors_finite, true);
    assert.equal(row.aggregate_changed_before_policy_evaluation, true);
    assert.ok(row.minimum_malicious_counterpart_rms > 0);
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
    assert.equal(summary.find(row => row.attack === "strong").semantic_effect_success_rate, 1);
    assert.equal(summary.find(row => row.attack === "strong").harmful_effect_success_rate, 1);
    assert.equal(summary.find(row => row.attack === "weak").semantic_attack_potent, false);
    assert.equal(summary.find(row => row.attack === "weak").harmful_attack_potent, false);
    assert.equal(summary.find(row => row.attack === "weak").semantic_effect_success_rate, 0);
});
