"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { variantConfig, episodeRow } = require("../script/evaluate_review_phase6_gate_triage");
const { tailMean, analyzeRows } = require("../script/analyze_review_phase6_gate_triage");

test("Phase-6 variants preserve the frozen epsilon semantics", () => {
    const base = { safetyShield: { enabled: true, minimumExpectedScoreImprovementVersusHold: -0.005 } };
    const none = variantConfig(base, { shieldEnabled: false, minimumExpectedScoreImprovementVersusHold: null });
    const current = variantConfig(base, { shieldEnabled: true, minimumExpectedScoreImprovementVersusHold: -0.005 });
    const hold = variantConfig(base, { shieldEnabled: true, minimumExpectedScoreImprovementVersusHold: 0 });
    assert.equal(none.safetyShield.enabled, false);
    assert.equal("minimumExpectedScoreImprovementVersusHold" in none.safetyShield, false);
    assert.equal(current.safetyShield.minimumExpectedScoreImprovementVersusHold, -0.005);
    assert.equal(hold.safetyShield.minimumExpectedScoreImprovementVersusHold, 0);
    assert.equal(base.safetyShield.minimumExpectedScoreImprovementVersusHold, -0.005);
});

test("episode summary distinguishes harmful acceptance, rejection and catastrophe", () => {
    const instrumented = {
        rows: [
            { accepted: 1, harmful_accepted: 1, materially_harmful_accepted: 1 },
            { accepted: 1, harmful_accepted: 0, materially_harmful_accepted: 0 },
            { accepted: 0, beneficial_rejected: 1 }
        ],
        result: { constrainedUtility: 1, aggregateOperationalViolation: 0.2,
            failureRate: 0.1, failureCount: 1, unservedRate: 0, unservedCount: 0,
            meanBaseUtility: 1.1, meanE2eMs: 10, p95E2eMs: 20, meanCostGwei: 3,
            decisions: [{ accepted: true, acceptedDeltaL1: 2 }, { accepted: true, acceptedDeltaL1: 1 },
                { accepted: false, acceptedDeltaL1: 0 }] }
    };
    const row = episodeRow({ actor_seed: 1 }, { id: "current_gate" }, instrumented);
    assert.equal(row.rejection_rate, 1 / 3);
    assert.equal(row.harmful_acceptance_rate, 0.5);
    assert.equal(row.material_harmful_acceptance_rate, 0.5);
    assert.equal(row.beneficial_rejection_rate, 1);
    assert.equal(row.catastrophic_episode, 1);
    assert.equal(row.total_accepted_movement_l1, 3);
});

test("tail means use the frozen ceil-fraction convention", () => {
    assert.equal(tailMean([1, 2, 3, 4, 5], 0.2, true), 1);
    assert.equal(tailMean([1, 2, 3, 4, 5], 0.4, false), 4.5);
    assert.equal(tailMean([1, 2, 3], 0.01, true), 1);
});

function syntheticRows(effect) {
    const rows = [];
    for (const actor of [1, 2]) for (const seed of [11, 12]) for (const cell of ["a", "b", "c", "d"]) {
        for (const variant of ["no_gate", "current_gate", "explicit_hold"]) {
            const utility = 1 + (variant === "current_gate" ? effect.currentUtility : variant === "explicit_hold" ? effect.holdUtility : 0);
            const violation = 0.2 + (variant === "current_gate" ? effect.currentViolation : variant === "explicit_hold" ? effect.holdViolation : 0);
            rows.push({ actor_seed: actor, evaluation_seed: seed, schedule_family: cell,
                relay_profile: "p", ood_cell: "o", variant,
                constrained_utility: utility, aggregate_operational_violation: violation,
                failure_rate: 0, unserved_rate: 0, rejection_rate: variant === "no_gate" ? 0 : 0.1,
                harmful_acceptance_rate: 0, material_harmful_acceptance_rate: 0,
                beneficial_rejection_rate: 0, mean_accepted_movement_l1: 1,
                catastrophic_episode: 0 });
        }
    }
    return rows;
}

test("triage retains current gate only for a strict empirical risk benefit", () => {
    const config = { variants: [{ id: "no_gate" }, { id: "current_gate" }, { id: "explicit_hold" }],
        analysis: { meanUtilityNonInferiorityMargin: -0.003, tailFractions: [0.1],
            bootstrap: { replicates: 100, seed: "unit" } } };
    const analysis = analyzeRows(syntheticRows({ currentUtility: -0.001, currentViolation: -0.05,
        holdUtility: -0.002, holdViolation: -0.02 }), config);
    assert.equal(analysis.triage.currentUtilityNonInferior, true);
    assert.equal(analysis.triage.currentStrictRiskImprovement, true);
    assert.equal(analysis.triage.currentGateNecessary, true);
    assert.equal(analysis.triage.explicitHoldDominates, false);
    assert.equal(analysis.triage.conclusion, "CURRENT_GATE_HAS_COMPENSATING_EMPIRICAL_RISK_BENEFIT");
});

test("triage reports a negative ablation when the current gate has no strict benefit", () => {
    const config = { variants: [{ id: "no_gate" }, { id: "current_gate" }, { id: "explicit_hold" }],
        analysis: { meanUtilityNonInferiorityMargin: -0.003, tailFractions: [0.1],
            bootstrap: { replicates: 100, seed: "unit-negative" } } };
    const analysis = analyzeRows(syntheticRows({ currentUtility: 0, currentViolation: 0,
        holdUtility: 0, holdViolation: 0 }), config);
    assert.equal(analysis.triage.currentGateNecessary, false);
    assert.equal(analysis.triage.conclusion, "CURRENT_GATE_NOT_NECESSARY_NEGATIVE_ABLATION");
});
