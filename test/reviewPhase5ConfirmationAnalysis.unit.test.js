"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { hierarchicalBootstrap, perSeedCellMacro, pairedMaps, analyzeRows }
    = require("../script/analyze_review_phase5_confirmation");

const config = JSON.parse(fs.readFileSync(path.resolve(__dirname,
    "../configs/review-phase5-robust-aggregation-confirmation-v1.json"), "utf8"));

test("hierarchical bootstrap is deterministic and preserves a constant estimate", () => {
    const values = new Map([["1182", [1,1]], ["1183", [1,1]]]);
    const one = hierarchicalBootstrap(values, { replicates: 1000, label: "constant", rngSeed: "test" });
    const two = hierarchicalBootstrap(values, { replicates: 1000, label: "constant", rngSeed: "test" });
    assert.deepEqual(one, two); assert.equal(one.estimate, 1); assert.equal(one.ci95Low, 1); assert.equal(one.ci95High, 1);
});

test("macro endpoint equally weights attack and corruption cells", () => {
    const rows = [];
    for (const attack of config.frozenCampaign.attacks) for (const b of [3,6,9]) rows.push({
        diagnostic_seed: "1182", workload_key: "cell", replicate: "1",
        scope: config.frozenCampaign.primaryScope, operator: "weiszfeld_10", attack,
        byzantine_workers: String(b), relay_selection_disagreement: String(b / 100) });
    const macro = perSeedCellMacro(rows, "weiszfeld_10", "relay_selection_disagreement", config);
    assert.ok(Math.abs(macro.get("1182")[0] - 0.06) < 1e-12);
});

test("paired maps subtract in a common seed-cell order", () => {
    assert.deepEqual([...pairedMaps(new Map([["1", [1,3]]]), new Map([["1", [0.5,1]]])).get("1")], [0.5,2]);
});

test("analysis reports an inconclusive candidate contrast when candidates tie", () => {
    const rows = [];
    for (const seed of config.confirmationSeeds) {
        for (const operator of config.frozenCampaign.operators) {
            rows.push({ diagnostic_seed: String(seed), workload_key: "clean", replicate: "1",
                scope: config.frozenCampaign.primaryScope, operator, attack: "clean", byzantine_workers: "0",
                constrained_utility: "1", relay_selection_disagreement: "0" });
            for (const attack of config.frozenCampaign.attacks) for (const b of [3,6,9]) rows.push({
                diagnostic_seed: String(seed), workload_key: "cell", replicate: "1",
                scope: config.frozenCampaign.primaryScope, operator, attack, byzantine_workers: String(b),
                constrained_utility: "1", utility_delta_vs_clean: "0",
                operational_violation_delta_vs_clean: "0", failure_rate_delta_vs_clean: "0",
                mean_policy_action_rms_deviation: "0", mean_accepted_weight_l1_deviation: "0",
                relay_selection_disagreement: operator === "fedavg" ? "0.2" : "0.1" });
        }
    }
    const output = analyzeRows(rows, { ...config, analysis: { ...config.analysis,
        bootstrap: { ...config.analysis.bootstrap, replicates: 1000 } } });
    assert.equal(output.candidateConclusion, "CANDIDATE_DIFFERENCE_INCONCLUSIVE");
    assert.equal(output.cleanRows.every(row => row.nonInferior), true);
    assert.equal(output.operatorRows.length, 7);
    assert.equal(output.secondaryRows.length, 35);
});
