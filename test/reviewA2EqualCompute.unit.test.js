"use strict";

const assert = require("assert");
const test = require("node:test");
const {
    orderedCandidates, bootstrapTwoWay, classify, validateProtocol, summarizeFrontier,
} = require("../script/audit_review_a2_equal_compute");

test("A2 candidate order keeps hold first and deduplicates without reordering", () => {
    const hold = [12, 31.6, 24.5, 12, 19.9];
    const one = [12, 32, 24, 12, 20];
    const two = [13, 31, 24, 12, 20];
    assert.deepEqual(orderedCandidates(hold, [one, hold, two, one]), [hold, one, two]);
});

test("A2 classification distinguishes superiority, NI, inconclusive, and inferiority", () => {
    assert.equal(classify({ lower: 0.001, upper: 0.002 }, -0.003), "SUPERIOR");
    assert.equal(classify({ lower: -0.002, upper: 0.001 }, -0.003), "PASS_NON_INFERIOR");
    assert.equal(classify({ lower: -0.004, upper: -0.002 }, -0.003), "INCONCLUSIVE_AROUND_MARGIN");
    assert.equal(classify({ lower: -0.006, upper: -0.004 }, -0.003), "FAIL_INFERIOR");
});

test("A2 two-way bootstrap preserves the exact paired point estimate", () => {
    const actors = [1, 2], workloads = [10, 20];
    const charon = [], comparator = [];
    for (const workload of workloads) {
        comparator.push({ workload_seed: workload, schedule: "s", profile: "p", constrained_utility: 1 });
        for (const actor of actors) charon.push({ actor_seed: actor, workload_seed: workload,
            schedule: "s", profile: "p", constrained_utility: 1 + actor / 10 + workload / 100 });
    }
    const result = bootstrapTwoWay(charon, comparator, actors, workloads, .95, 200, "unit");
    assert.ok(Math.abs(result.estimate - .3) < 1e-12);
});

test("A2 protocol lock rejects outcome-driven or authority changes", () => {
    const config = {
        status: "predeclared-post-review-diagnostic-before-a2-outcomes",
        governance: { noRetraining: true, noCandidateReordering: true },
        authority: { maximumCoordinateDeltaPerEpoch: 4, initialWeights: [12,31.6,24.5,12,19.9] },
        frontier: { primaryEqualWallFactor: 1 },
        statistics: { nonInferiorityMargin: -0.003 },
    };
    assert.equal(validateProtocol(config, Array(38).fill([12,31.6,24.5,12,19.9])), true);
    assert.throws(() => validateProtocol({ ...config, authority: { ...config.authority,
        maximumCoordinateDeltaPerEpoch: 8 } }, Array(38).fill([])), /protocol lock changed/);
});

test("A2 frontier summary reports latency and actual evaluation budget", () => {
    const rows = [{ frontier_type: "wall_clock", budget_label: "1x", constrained_utility: 2,
        decision_latencies_ns: [1e6, 3e6], decision_evaluations: [2, 4], budget_overruns_ns: [0, 5e5] }];
    const summary = summarizeFrontier(rows)[0];
    assert.equal(summary.mean_constrained_utility, 2);
    assert.equal(summary.median_decision_ms, 2);
    assert.equal(summary.mean_evaluations_per_decision, 3);
    assert.equal(summary.maximum_budget_overrun_ms, .5);
});
