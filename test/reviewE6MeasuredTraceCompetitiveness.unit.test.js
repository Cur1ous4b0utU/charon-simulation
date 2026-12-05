"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseCsv, quantile, summarizeMargins, buildCompetitiveWindows } = require("../script/lib/measured-trace-competitiveness");

test("E6 CSV parser preserves quoted JSON arrays and escaped quotes", () => {
    const rows = parseCsv('policy,weights,note\ncharon,"[12,31.6,24.5,12,19.9]","a ""quoted"" note"\n');
    assert.deepEqual(rows, [{ policy: "charon", weights: "[12,31.6,24.5,12,19.9]", note: 'a "quoted" note' }]);
});

test("E6 margin summary uses interpolated quartiles and strict thresholds", () => {
    const rows = [0.005, 0.01, 0.02, 0.08].map(score_margin => ({ score_margin }));
    const summary = summarizeMargins(rows, [0.01, 0.02, 0.05]);
    assert.equal(summary.median, 0.015);
    assert.equal(summary.count_lt_01, 1);
    assert.equal(summary.count_lt_02, 2);
    assert.equal(summary.count_lt_05, 3);
    assert.equal(quantile([0, 1, 2, 3], 0.25), 0.75);
});

test("E6 competitive windows use one frozen reference policy and detect divergence", () => {
    const common = { epoch_id: "p|t", calendar_day: "2026-08-03", path_id: "p", bucket_start_utc: "t",
        top2_provider: "layerzero", top2_score: 0.5 };
    const windows = buildCompetitiveWindows([
        { ...common, policy: "strongest_static", actor_seed: null, top1_provider: "hyperlane", top1_score: 0.515, score_margin: 0.015 },
        { ...common, policy: "objective_matched_causal", actor_seed: null, top1_provider: "hyperlane", top1_score: 0.514, score_margin: 0.014 },
        { ...common, policy: "charon", actor_seed: 1, top1_provider: "layerzero", top1_score: 0.513, score_margin: 0.013 }
    ], "strongest_static", 0.02);
    assert.equal(windows.length, 1);
    assert.equal(windows[0].primary_competitive, true);
    assert.equal(windows[0].provider_choice_divergence, true);
    assert.equal(windows[0].charon_median_margin, 0.013);
});
