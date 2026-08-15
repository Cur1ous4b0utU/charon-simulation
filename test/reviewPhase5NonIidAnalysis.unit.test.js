"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { analyze, validateNonIidSeedGate } = require("../script/analyze_review_phase5_noniid_sensitivity");

const config = JSON.parse(fs.readFileSync(path.resolve(__dirname,
    "../configs/review-phase5-noniid-sensitivity-v1.json"), "utf8"));

function syntheticRows(regime) {
    const rows = [];
    for (const seed of config.diagnosticSeeds) for (const operator of config.frozenCampaign.analyzedOperators) {
        rows.push({ diagnostic_seed: String(seed), workload_key: "clean", replicate: "1",
            scope: config.frozenCampaign.primaryScope, operator, attack: "clean", byzantine_workers: "0",
            constrained_utility: operator === "fedavg" ? "1" : "0.9999", relay_selection_disagreement: "0" });
        for (const attack of config.frozenCampaign.attacks) for (const b of [3,6,9]) rows.push({
            diagnostic_seed: String(seed), workload_key: "cell", replicate: "1",
            scope: config.frozenCampaign.primaryScope, operator, attack, byzantine_workers: String(b),
            relay_selection_disagreement: String(operator === "fedavg" ? 0.2
                : operator === "weiszfeld_10" ? 0.1 : 0.11), constrained_utility: "1",
            utility_delta_vs_clean: "0", operational_violation_delta_vs_clean: "0",
            failure_rate_delta_vs_clean: "0", mean_policy_action_rms_deviation: "0",
            mean_accepted_weight_l1_deviation: "0" });
    }
    return rows.map(row => ({ ...row, synthetic_regime: regime }));
}

test("Non-IID analyzer preserves the fixed operator conclusion across three regimes", () => {
    const regimeRows = new Map(["low","current","high"].map(regime => [regime, syntheticRows(regime)]));
    const output = analyze(regimeRows, { ...config, analysis: { ...config.analysis,
        bootstrap: { ...config.analysis.bootstrap, replicates: 1000 } } });
    assert.equal(output.regimeOperatorRows.length, 9);
    assert.equal(output.operatorContrasts.length, 6);
    assert.equal(output.cleanRetention.every(row => row.nonInferior), true);
    assert.equal(output.operatorContrasts.every(row => row.robustImprovement), true);
    assert.equal(output.continuityConclusion,
        "WEISZFELD_ROBUSTNESS_PERSISTS_ACROSS_EVALUATED_NONIID_RANGE");
});

test("Non-IID seed gate binds severity and protected-seed status", () => {
    const gate = { protocolVersion: config.protocolVersion, status: "noniid-low-paired-sensitivity",
        smoke: false, seedGovernance: { diagnosticSeed: 1182, validationSeedsTouched: false,
            finalSeedsTouched: false }, nonIidRegime: { id: "low" },
        decision: "PHASE5_NONIID_SEVERITY_SEED_COMPLETE_AWAIT_ANALYSIS" };
    assert.doesNotThrow(() => validateNonIidSeedGate(gate, 1182, "low", config));
    assert.throws(() => validateNonIidSeedGate({ ...gate, nonIidRegime: { id: "high" } },
        1182, "low", config), /Invalid low/);
});
