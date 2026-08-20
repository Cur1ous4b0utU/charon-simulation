"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { relayDisagreement, bootstrapTwoWay } = require("../script/evaluate_review_phase11_final_statistics");

test("Phase 11 relay disagreement is an exact paired sequence fraction", () => {
    assert.equal(relayDisagreement(["a", "b", "c", "d"], ["a", "x", "c", "y"]), 0.5);
    assert.throws(() => relayDisagreement(["a"], ["a", "b"]), /unequal lengths/);
});

test("Phase 11 two-way bootstrap preserves a fully crossed constant contrast", () => {
    const rows = [];
    for (const actor_seed of [1, 2]) for (const workload_seed of [11, 12]) {
        for (const policy of ["left", "right"]) rows.push({ policy, actor_seed, workload_seed,
            schedule: "s", profile: "p", constrainedUtility: policy === "left" ? 1.25 : 1 });
    }
    const result = bootstrapTwoWay(rows, [1, 2], [11, 12], "left", "right", .95, 200, "unit");
    assert.equal(result.estimate, 0.25);
    assert.equal(result.lower, 0.25);
    assert.equal(result.upper, 0.25);
});
