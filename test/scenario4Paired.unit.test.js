"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    POLICIES, generateAggregationWindows, generateTrace, simulatePolicy,
    summarizeRows, runPairedSeed,
} = require("../script/lib/scenario4-paired");

const config = {
    durationMs: 60000,
    aggregationPeriodMs: 30000,
    aggregationDelayMinMs: 8000,
    aggregationDelayMaxMs: 15000,
    dispatchServiceMs: 10,
    deadlineMs: 15000,
    minThroughputRatio: 0.95,
    minDeadlineSuccessRate: 0.99,
    relays: 10,
};

test("Scenario 4 paired trace and aggregation windows are deterministic", () => {
    assert.deepEqual(generateTrace("42", 20, config), generateTrace("42", 20, config));
    assert.notDeepEqual(generateTrace("42", 20, config), generateTrace("43", 20, config));
    assert.deepEqual(generateAggregationWindows("42", config), generateAggregationWindows("42", config));
});

test("Dual-loop and Single-loop consume the exact same immutable transaction trace", () => {
    const trace = generateTrace("paired", 40, config);
    const snapshot = JSON.stringify(trace);
    const windows = generateAggregationWindows("paired", config);
    const dual = simulatePolicy({ seed: "paired", policy: POLICIES.DUAL, offeredLoadTps: 40, trace, windows, config });
    const single = simulatePolicy({ seed: "paired", policy: POLICIES.SINGLE, offeredLoadTps: 40, trace, windows, config });
    assert.equal(JSON.stringify(trace), snapshot);
    assert.equal(dual.length, single.length);
    for (let i = 0; i < dual.length; i++) {
        assert.equal(dual[i].arrivalMs, single[i].arrivalMs);
        assert.equal(dual[i].selectedRelay, single[i].selectedRelay);
        assert.equal(dual[i].networkServiceMs, single[i].networkServiceMs);
        assert.ok(dual[i].dispatchStartMs <= single[i].dispatchStartMs + 1e-9);
    }
});

test("Only Single-loop controller is blocked by background aggregation windows", () => {
    const { summaries, transactions } = runPairedSeed("blocking", [80], config);
    const dual = transactions.filter(row => row.policy === POLICIES.DUAL);
    const single = transactions.filter(row => row.policy === POLICIES.SINGLE);
    assert.equal(dual.reduce((sum, row) => sum + row.blockedByAggregation, 0), 0);
    assert.ok(single.some(row => row.blockedByAggregation === 1));
    const dualSummary = summaries.find(row => row.policy === POLICIES.DUAL);
    const singleSummary = summaries.find(row => row.policy === POLICIES.SINGLE);
    assert.ok(dualSummary.p95_e2e_ms < singleSummary.p95_e2e_ms);
    assert.ok(dualSummary.backlog_at_window_end <= singleSummary.backlog_at_window_end);
});

test("Summary reports finite paired capacity metrics", () => {
    const trace = generateTrace("summary", 10, config);
    const rows = simulatePolicy({
        seed: "summary", policy: POLICIES.DUAL, offeredLoadTps: 10,
        trace, windows: generateAggregationWindows("summary", config), config,
    });
    const summary = summarizeRows(rows, 10, config);
    for (const key of ["delivered_throughput_tps", "median_e2e_ms", "p95_e2e_ms", "deadline_success_rate"]) {
        assert.ok(Number.isFinite(summary[key]), key);
    }
    assert.equal(summary.transactions, trace.length);
});

test("Scenario 4 paired configuration rejects missing or overlapping aggregation windows", () => {
    assert.throws(() => runPairedSeed("invalid", [10], { ...config, durationMs: 30000 }), /must exceed/);
    assert.throws(() => runPairedSeed("invalid", [10], { ...config, aggregationDelayMaxMs: 30000 }), /must be below/);
});
