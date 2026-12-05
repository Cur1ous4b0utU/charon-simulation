"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { DQNAgent } = require("../script/DQNAgent");
const { assertDisjoint, sha256Value, summarizeRows } = require("../script/lib/scenario1-frozen");

test("DQNAgent preserves epsilon=0 for frozen evaluation", () => {
    const agent = new DQNAgent({ epsilon: 0, epsilonMin: 0, epsilonDecay: 1 });
    try { assert.equal(agent.epsilon, 0); } finally { agent.dispose(); }
});

test("held-out guard rejects any train/evaluation seed overlap", () => {
    assert.doesNotThrow(() => assertDisjoint(["1", "2"], ["3", "4"]));
    assert.throws(() => assertDisjoint(["1", "2"], ["2", "3"]), /leakage/);
});

test("frozen brain hash is canonical with respect to object key order", () => {
    assert.equal(sha256Value({ a: 1, b: [2, 3] }), sha256Value({ b: [2, 3], a: 1 }));
});

test("load summary applies the declared sustainable criterion", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
        arrivalTimeMs: i * 100, completionTimeMs: i * 100 + 50,
        queueWaitMs: 0, e2eLatencyMs: 50, success: 1,
        costGwei: 1, evaluationUtility: 0.9,
    }));
    const summary = summarizeRows({ seed: "x", policy: "p", offeredLoadTps: 10, rows });
    assert.equal(summary.sustainable_under_declared_criterion, true);
});
