"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
    BN254_SCALAR_FIELD, INT64_MAX, INT64_MIN, circuitSemanticsVector,
    decodeSignedInt64, encodeSignedInt64, quantizeQ1e9, roundDivTiesAway,
    solidityInt256Semantics, validatePadding,
} = require("../script/lib/review-phase8-signed-arithmetic");

test("signed int64 boundary values round-trip through canonical BN254 residues", () => {
    for (const value of [INT64_MIN, -1n, 0n, 1n, INT64_MAX]) {
        assert.equal(decodeSignedInt64(encodeSignedInt64(value)), value);
    }
    assert.throws(() => encodeSignedInt64(INT64_MAX + 1n), /outside signed int64/);
    assert.throws(() => decodeSignedInt64(INT64_MAX + 1n), /does not canonically encode/);
    assert.throws(() => decodeSignedInt64(BN254_SCALAR_FIELD), /Non-canonical/);
});

test("ties round away from zero and remainder follows the dividend", () => {
    const vectors = [
        [5n, 2n, 3n, 1n], [-5n, 2n, -3n, -1n],
        [3n, 2n, 2n, 1n], [-3n, 2n, -2n, -1n],
        [4n, 3n, 1n, 1n], [-4n, 3n, -1n, -1n],
    ];
    for (const [numerator, divisor, rounded, remainder] of vectors) {
        const result = roundDivTiesAway(numerator, divisor);
        assert.equal(result.rounded, rounded);
        assert.equal(result.remainder, remainder);
    }
});

test("BigInt, circuit semantics and Solidity int256 semantics agree", () => {
    const vectors = [[5n, 2n], [-5n, 2n], [7n, 4n], [-7n, 4n], [11n, 3n], [-11n, 3n], [0n, 19n]];
    for (const [numerator, divisor] of vectors) {
        const bigint = roundDivTiesAway(numerator, divisor, { signedInt64: true });
        const circuit = circuitSemanticsVector(numerator, divisor);
        const solidity = solidityInt256Semantics(numerator, divisor);
        assert.deepEqual([circuit.quotient, circuit.remainder, circuit.rounded],
            [bigint.quotient, bigint.remainder, bigint.rounded]);
        assert.deepEqual([solidity.quotient, solidity.remainder, solidity.rounded],
            [bigint.quotient, bigint.remainder, bigint.rounded]);
        assert.equal(circuit.roundedField, solidity.roundedField);
    }
});

test("Q1e9 quantization is symmetric at negative and positive half steps", () => {
    assert.equal(quantizeQ1e9(0.0000000005), 1n);
    assert.equal(quantizeQ1e9(-0.0000000005), -1n);
    assert.equal(quantizeQ1e9(1.25), 1_250_000_000n);
    assert.equal(quantizeQ1e9(-1.25), -1_250_000_000n);
});

test("six padding coordinates are zero-only and outside live semantics", () => {
    const values = Array.from({ length: 62224 }, () => 0n);
    values[62217] = -7n;
    assert.equal(validatePadding(values, 62218, 62224), true);
    values[62218] = 1n;
    assert.throws(() => validatePadding(values, 62218, 62224), /Non-zero padding/);
});
