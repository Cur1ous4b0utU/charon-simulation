"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    SCALE, convertFrozenActor, validateCanonicalActor, inferFixed, projectWeightsFixed, quantize,
} = require("../script/lib/canonical-fixed-actor");

function centeredActor() {
    const shapes = [[26,128],[128],[128,128],[128],[128,10],[10]];
    const flatActor = Array.from({ length: 21_258 }, (_, index) =>
        (index % 11 - 5) * 1e-4);
    return {
        schemaVersion: 1,
        protocolVersion: "centered-five-fixed-unit-test",
        algorithmSeed: 801,
        actorParameterCount: flatActor.length,
        actorSha256: "0".repeat(64),
        actorArchitecture: [26,128,128,10],
        actorShapes: shapes,
        flatActor,
    };
}

test("canonical fixed actor supports the centered-five 26-128-128-10 architecture", () => {
    const fixed = convertFrozenActor(centeredActor(), { actionMapping: "centered_five" });
    assert.equal(fixed.parameterCount, 21_258);
    assert.equal(fixed.actionSemantics.mappingId, "centered_five");
    assert.equal(validateCanonicalActor(fixed).length, 21_258);
    const inference = inferFixed(fixed, Array(26).fill(0.1));
    assert.equal(inference.quantizedResidualAction.length, 5);
    assert.equal(inference.residualAction.length, 5);
});

test("centered-five fixed projection removes the constant-action null direction", () => {
    const current = [20, 28, 28, 12, 12];
    const hold = projectWeightsFixed(current, Array(5).fill(SCALE / 2n), {
        actionMapping: "centered_five", minimumWeight: 12, maximumWeight: 38,
        maximumCoordinateDelta: 4, totalWeight: 100,
    });
    assert.deepEqual(hold.weights, current);

    const moved = projectWeightsFixed(current, [1, -1, 0, 0, 0].map(quantize), {
        actionMapping: "centered_five", minimumWeight: 12, maximumWeight: 38,
        maximumCoordinateDelta: 4, totalWeight: 100,
    });
    assert.equal(moved.weights.reduce((sum, value) => sum + value, 0), 100);
    assert.ok(moved.weights.every(value => value >= 12 && value <= 38));
    assert.notDeepEqual(moved.weights, current);
});

