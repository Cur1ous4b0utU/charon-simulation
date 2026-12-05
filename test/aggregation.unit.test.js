"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { aggregate } = require("../script/lib/aggregation");

test("FedAvg returns the arithmetic coordinate mean", () => {
    assert.deepEqual(aggregate([[1, 3], [3, 5]], "fedavg"), [2, 4]);
});

test("median and trimmed mean reject one obvious outlier", () => {
    const updates = [[20, 20], [21, 19], [19, 21], [20, 20], [1000, -1000]];
    assert.deepEqual(aggregate(updates, "median"), [20, 20]);
    const trimmed = aggregate(updates, "trimmed_mean", { trimRatio: 0.2 });
    assert.ok(Math.abs(trimmed[0] - 20) < 1);
    assert.ok(Math.abs(trimmed[1] - 20) < 1);
});

test("unknown aggregation strategies fail closed", () => {
    assert.throws(() => aggregate([[1], [2]], "magic"), /Unsupported aggregation strategy/);
});
