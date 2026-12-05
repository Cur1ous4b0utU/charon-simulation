"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    RSA_2048_MODULUS,
    deriveChallengePrime,
    deriveInput,
    evaluate,
    fixedWidthHex,
    verify,
} = require("../script/lib/wesolowski-vdf");

test("Wesolowski evaluator performs T squarings and emits a valid proof", () => {
    const result = evaluate("unit-seed-1", 256);
    let independentlyEvaluated = deriveInput("unit-seed-1").x;
    for (let i = 0; i < 256; i += 1) independentlyEvaluated = independentlyEvaluated ** 2n % RSA_2048_MODULUS;
    assert.equal(result.output, independentlyEvaluated);
    assert.equal(verify(result.seedBytes32, result.delay, result.output, result.proof), true);
    assert.equal(result.outputHex.length, 2 + 512);
    assert.equal(result.proofHex.length, 2 + 512);
});

test("Wesolowski proof binds seed, delay, output, and proof", () => {
    const result = evaluate("unit-seed-2", 192);
    assert.equal(verify("wrong-seed", result.delay, result.output, result.proof), false);
    assert.equal(verify(result.seedBytes32, result.delay + 1, result.output, result.proof), false);
    assert.equal(verify(result.seedBytes32, result.delay, (result.output + 1n) % RSA_2048_MODULUS, result.proof), false);
    assert.equal(verify(result.seedBytes32, result.delay, result.output, (result.proof + 1n) % RSA_2048_MODULUS), false);
});

test("hash-to-prime is deterministic and output-sensitive", () => {
    const result = evaluate("unit-seed-3", 64);
    const a = deriveChallengePrime(result.seedBytes32, result.delay, result.outputHex);
    const b = deriveChallengePrime(result.seedBytes32, result.delay, result.outputHex);
    const c = deriveChallengePrime(result.seedBytes32, result.delay, fixedWidthHex(result.output + 1n));
    assert.deepEqual(a, b);
    assert.notEqual(a.prime, c.prime);
});
