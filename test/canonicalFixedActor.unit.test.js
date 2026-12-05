"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    SCALE, quantize, dequantize, tanhFixed, convertFrozenActor, validateCanonicalActor,
    inferFixed, projectWeightsFixed, hashAction, hashWeights, inferenceStatementHash,
} = require("../script/lib/canonical-fixed-actor");

function sourceActor() {
    const flatActor = Array(21_000).fill(0);
    const outputBiasOffset = 20_992;
    [0.5, -0.5, 1, -1, -1, -1, -1, -1]
        .forEach((value, index) => { flatActor[outputBiasOffset + index] = value; });
    return {
        schemaVersion: 1,
        protocolVersion: "unit-test",
        algorithmSeed: 1,
        actorParameterCount: 21_000,
        actorSha256: "0".repeat(64),
        actorShapes: [[26,128],[128],[128,128],[128],[128,8],[8]],
        flatActor,
    };
}

test("canonical tanh is deterministic and accurately approximates Math.tanh", () => {
    let maximumError = 0;
    for (let index = -800; index <= 800; index++) {
        const value = index / 100;
        const actual = dequantize(tanhFixed(quantize(value)));
        maximumError = Math.max(maximumError, Math.abs(actual - Math.tanh(value)));
    }
    assert.ok(maximumError < 5e-7, `maximum tanh error was ${maximumError}`);
    assert.equal(tanhFixed(8n * SCALE), SCALE);
    assert.equal(tanhFixed(-8n * SCALE), -SCALE);
});

test("canonical actor conversion commits to every fixed parameter", () => {
    const canonical = convertFrozenActor(sourceActor(), { sourceArtifactSha256: "1".repeat(64) });
    assert.equal(validateCanonicalActor(canonical).length, 21_000);
    const tampered = structuredClone(canonical);
    tampered.flatParameters[0] = String(BigInt(tampered.flatParameters[0]) + 1n);
    assert.throws(() => validateCanonicalActor(tampered), /commitment mismatch/);
});

test("fixed actor inference uses deterministic mu coordinates and excludes log standard deviation", () => {
    const canonical = convertFrozenActor(sourceActor());
    const state = Array(26).fill(0.25);
    const first = inferFixed(canonical, state);
    const second = inferFixed(canonical, state);
    assert.deepEqual(first, second);
    const expected = [0.5, -0.5, 1, -1].map(Math.tanh);
    first.residualAction.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 2e-8));
    assert.match(first.observationHash, /^[0-9a-f]{64}$/);
});

test("canonical projection preserves bounds, rate limit, total and deterministic hashes", () => {
    const current = [20, 28, 28, 12, 12];
    const action = [0.8, -0.4, 0.2, -0.1].map(quantize);
    const projected = projectWeightsFixed(current, action);
    assert.ok(projected.weights.every(value => value >= 12 && value <= 38));
    assert.ok(projected.weights.every((value, index) => Math.abs(value - current[index]) <= 4 + 1e-9));
    assert.ok(Math.abs(projected.weights.reduce((sum, value) => sum + value, 0) - 100) < 1e-9);
    assert.equal(projected.weightHash, projectWeightsFixed(current, action).weightHash);

    const actionHash = hashAction(action);
    const currentWeightHash = hashWeights(current);
    const statement = inferenceStatementHash({
        modelHash: "1".repeat(64), observationHash: "2".repeat(64), currentWeightHash,
        actionHash, projectedWeightHash: projected.weightHash, telemetryEpoch: 7, policyEpoch: 9,
    });
    assert.equal(statement, inferenceStatementHash({
        modelHash: "1".repeat(64), observationHash: "2".repeat(64), currentWeightHash,
        actionHash, projectedWeightHash: projected.weightHash, telemetryEpoch: 7, policyEpoch: 9,
    }));
    assert.notEqual(statement, inferenceStatementHash({
        modelHash: "1".repeat(64), observationHash: "2".repeat(64), currentWeightHash,
        actionHash, projectedWeightHash: projected.weightHash, telemetryEpoch: 7, policyEpoch: 10,
    }));
});

test("canonical runtime rejects malformed observations and non-canonical models", () => {
    const canonical = convertFrozenActor(sourceActor());
    assert.throws(() => inferFixed(canonical, Array(25).fill(0)), /26 finite/);
    assert.throws(() => inferFixed(canonical, [...Array(25).fill(0), Number.NaN]), /26 finite/);
    assert.throws(() => projectWeightsFixed([20, 20, 20, 20, 19], Array(4).fill(0n)), /sum exactly/);
});
