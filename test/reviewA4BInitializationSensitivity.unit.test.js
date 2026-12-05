"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { interval } = require("../script/audit_review_a4b_weiszfeld_initialization");

test("A4-B held-seed interval is deterministic and preserves contrast direction", () => {
    const values = new Map([
        ["1182", [-0.01, -0.02]], ["1183", [-0.02, -0.03]],
        ["1184", [-0.01, -0.01]], ["1185", [-0.03, -0.02]]
    ]);
    const config = { analysis: { bootstrapSeed: "A4B_TEST", bootstrapReplicates: 1000 } };
    const first = interval(values, config, "relay", true);
    const second = interval(values, config, "relay", true);
    assert.deepEqual(first, second);
    assert.ok(first.estimate < 0);
    assert.ok(first.ci95_high < 0);
});
