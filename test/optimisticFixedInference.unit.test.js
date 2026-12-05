"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { convertFrozenActor } = require("../script/lib/canonical-fixed-actor");
const {
    buildInferenceTrace, buildNeuronChallenge, buildActionChallenge,
    withFraudulentNeuronOutput, withFraudulentAction,
    neuronClaimIsFraudulent, actionClaimIsFraudulent,
} = require("../script/lib/optimistic-fixed-inference");

function canonicalActor() {
    const flatActor = Array(21_000).fill(0);
    // Make every hidden unit a small positive affine function and keep the final actor non-trivial.
    for (let input = 0; input < 26; input++) for (let output = 0; output < 128; output++) {
        flatActor[input * 128 + output] = (output % 7 - 3) * 0.0005;
    }
    const firstBias = 26 * 128;
    for (let index = 0; index < 128; index++) flatActor[firstBias + index] = 0.1;
    const secondKernel = firstBias + 128;
    for (let input = 0; input < 128; input++) for (let output = 0; output < 128; output++) {
        flatActor[secondKernel + input * 128 + output] = input === output ? 0.5 : 0;
    }
    const secondBias = secondKernel + 128 * 128;
    const finalKernel = secondBias + 128;
    for (let input = 0; input < 128; input++) for (let output = 0; output < 8; output++) {
        flatActor[finalKernel + input * 8 + output] = output < 4 && input === output ? 1 : 0;
    }
    return convertFrozenActor({ schemaVersion: 1, protocolVersion: "test", algorithmSeed: 1,
        actorParameterCount: 21_000, actorSha256: "0".repeat(64),
        actorShapes: [[26,128],[128],[128,128],[128],[128,8],[8]], flatActor });
}

test("optimistic model commits all 264 neuron blocks and verifies every sampled proof", () => {
    const trace = buildInferenceTrace(canonicalActor(), Array.from({ length: 26 }, (_, index) => index / 50));
    assert.equal(trace.modelTree.blocks.length, 264);
    for (const [layer, neuron] of [[0,0],[0,127],[1,63],[2,0],[2,7]]) {
        const challenge = buildNeuronChallenge(trace, layer, neuron);
        assert.equal(neuronClaimIsFraudulent(trace, challenge), false);
    }
});

test("one incorrect committed neuron output is a compact fraud witness", () => {
    const valid = buildInferenceTrace(canonicalActor(), Array(26).fill(0.25));
    const fraudulent = withFraudulentNeuronOutput(valid, 1, 42, 1n);
    const challenge = buildNeuronChallenge(fraudulent, 1, 42);
    assert.equal(neuronClaimIsFraudulent(fraudulent, challenge), true);
});

test("action challenge binds linear outputs and detects incorrect canonical tanh", () => {
    const valid = buildInferenceTrace(canonicalActor(), Array(26).fill(0.4));
    assert.equal(actionClaimIsFraudulent(valid, buildActionChallenge(valid)), false);
    const fraudulent = withFraudulentAction(valid, 2, 1n);
    assert.equal(actionClaimIsFraudulent(fraudulent, buildActionChallenge(fraudulent)), true);
});

test("model proof and vector substitution fail closed before arithmetic adjudication", () => {
    const trace = buildInferenceTrace(canonicalActor(), Array(26).fill(0.1));
    const wrongProof = buildNeuronChallenge(trace, 0, 1);
    wrongProof.modelProof[0] = "0x" + "00".repeat(32);
    assert.throws(() => neuronClaimIsFraudulent(trace, wrongProof), /model proof mismatch/);

    const wrongVector = buildNeuronChallenge(trace, 2, 0);
    wrongVector.inputVector[0] += 1n;
    assert.throws(() => neuronClaimIsFraudulent(trace, wrongVector), /vector commitment mismatch/);
});
