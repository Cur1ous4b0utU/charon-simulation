"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { aggregatePhase5, krumDomain, scopeApplicable }
    = require("../script/lib/review-phase5-aggregation");

const config = JSON.parse(fs.readFileSync(path.resolve(__dirname,
    "../configs/review-phase5-robust-aggregation-v1.json"), "utf8"));
const operators = new Map(config.operators.map(operator => [operator.id, operator]));
const modules = [{ id: "actor", start: 0, end: 2, parameters: 2 },
    { id: "q1", start: 2, end: 4, parameters: 2 },
    { id: "q2", start: 4, end: 6, parameters: 2 }];
const anchor = new Float64Array(6);
const vectors = [
    [0.1, 0, 1, 1, 2, 2],
    [0, 0.1, 1.1, 1, 2.1, 2],
    [0.1, 0.1, 1, 1.1, 2, 2.1],
    [0.05, 0.05, 1.05, 1.05, 2.05, 2.05],
    [100, -100, 100, -100, 100, -100]
];

test("Phase-5 Krum domain follows n >= 2f+3 without fallback", () => {
    assert.deepEqual(krumDomain(30, 12), { applicable: true, f: 12, neighbors: 16, multiKrumM: 16 });
    assert.deepEqual(krumDomain(30, 14), { applicable: false, f: 14, reason: "30 < 2*14+3" });
    assert.equal(scopeApplicable("module_normalized_joint", "coordinate_median", 30, 9).applicable, false);
});

test("joint, actor-only and module-wise scopes have distinct frozen semantics", () => {
    const joint = aggregatePhase5({ vectors, anchor, modules, scopeId: "joint_actor_q1_q2",
        operatorId: "coordinate_median", f: 1, operatorConfigById: operators });
    const actor = aggregatePhase5({ vectors, anchor, modules, scopeId: "actor_only",
        operatorId: "coordinate_median", f: 1, operatorConfigById: operators });
    const moduleWise = aggregatePhase5({ vectors, anchor, modules, scopeId: "module_wise",
        operatorId: "coordinate_median", f: 1, operatorConfigById: operators });
    assert.equal(joint.vector.length, 6);
    assert.deepEqual(Array.from(actor.vector.slice(2)), [0, 0, 0, 0]);
    assert.equal(moduleWise.diagnostics.modules.length, 3);
});

test("module-normalized diagnostics are limited to distance-based operators", () => {
    const result = aggregatePhase5({ vectors, anchor, modules, scopeId: "module_normalized_joint",
        operatorId: "weiszfeld_10", f: 1, operatorConfigById: operators });
    assert.equal(result.applicable, true);
    assert.equal(result.diagnostics.moduleScales.length, 3);
    assert.equal(result.diagnostics.normalizedJoint.iterations, 10);
    const rejected = aggregatePhase5({ vectors, anchor, modules, scopeId: "module_normalized_joint",
        operatorId: "trimmed_mean_20", f: 1, operatorConfigById: operators });
    assert.equal(rejected.applicable, false);
});

test("Krum and Multi-Krum exclude a gross outlier under every applicable scope", () => {
    for (const operatorId of ["krum", "multi_krum"]) {
        for (const scopeId of ["joint_actor_q1_q2", "actor_only", "module_wise", "module_normalized_joint"]) {
            const result = aggregatePhase5({ vectors, anchor, modules, scopeId,
                operatorId, f: 1, operatorConfigById: operators });
            assert.equal(result.applicable, true);
            assert.ok(Math.abs(result.vector[0]) < 1);
            assert.ok(Math.abs(result.vector[1]) < 1);
        }
    }
});
