"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { convertFrozenActor } = require("../script/lib/canonical-fixed-actor");
const { parameterErrorStats, relayDifference, canonicalCurrentWeights }
    = require("../script/audit_e0_fixed_actor_r2");

function actor() {
    const flatActor = Array.from({ length: 21_000 }, (_, index) =>
        (index % 2 ? -1 : 1) * (0.1234567894 + (index % 17) * 1e-7));
    return {
        schemaVersion: 1,
        protocolVersion: "e0-r2-unit-test",
        algorithmSeed: 1,
        actorParameterCount: 21_000,
        actorSha256: "0".repeat(64),
        actorShapes: [[26,128],[128],[128,128],[128],[128,8],[8]],
        flatActor,
    };
}

test("E0-r2 reports bounded parameter quantization error for every actor tensor", () => {
    const source = actor();
    const fixed = convertFrozenActor(source);
    const stats = parameterErrorStats(source, fixed, 1);
    assert.equal(stats.aggregate.count, 21_000);
    assert.equal(stats.tensorRows.length, 6);
    assert.equal(stats.tensorRows.reduce((sum, row) => sum + row.parameter_count, 0), 21_000);
    assert.ok(stats.aggregate.maximumAbsolute <= 5.1e-10);
    assert.ok(stats.aggregate.rmse <= 5.1e-10);
});

test("E0-r2 paired comparison counts relay disagreement and canonicalizes the simplex", () => {
    assert.equal(relayDifference(["r1","r2","r3"], ["r1","r4","r3"]), 1);
    assert.throws(() => relayDifference(["r1"], ["r1","r2"]), /different request counts/);
    const weights = canonicalCurrentWeights([20, 28, 28, 12, 12 + 1e-10]);
    assert.equal(weights.reduce((sum, value) => sum + value, 0), 100);
});
