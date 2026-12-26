"use strict";

const BN254_SCALAR_FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;

function assertSignedInt64(value, label = "value") {
    const integer = BigInt(value);
    if (integer < INT64_MIN || integer > INT64_MAX) {
        throw new RangeError(`${label} is outside signed int64`);
    }
    return integer;
}

function encodeSignedInt64(value) {
    const integer = assertSignedInt64(value);
    return integer < 0n ? BN254_SCALAR_FIELD + integer : integer;
}

function decodeSignedInt64(fieldValue) {
    const residue = BigInt(fieldValue);
    if (residue < 0n || residue >= BN254_SCALAR_FIELD) throw new RangeError("Non-canonical BN254 residue");
    if (residue <= INT64_MAX) return residue;
    const negativeFloor = BN254_SCALAR_FIELD + INT64_MIN;
    if (residue >= negativeFloor) return residue - BN254_SCALAR_FIELD;
    throw new RangeError("BN254 residue does not canonically encode signed int64");
}

function truncDivRem(dividend, divisor) {
    const numerator = BigInt(dividend);
    const denominator = BigInt(divisor);
    if (denominator === 0n) throw new RangeError("Division by zero");
    const quotient = numerator / denominator;
    const remainder = numerator % denominator;
    if (numerator !== quotient * denominator + remainder) throw new Error("Division identity failure");
    if (remainder !== 0n && (remainder < 0n) !== (numerator < 0n)) {
        throw new Error("Remainder sign failure");
    }
    return { quotient, remainder };
}

function abs(value) { return value < 0n ? -value : value; }
function sign(value) { return value < 0n ? -1n : value > 0n ? 1n : 0n; }

function roundDivTiesAway(dividend, divisor, options = {}) {
    const numerator = BigInt(dividend);
    const denominator = BigInt(divisor);
    if (denominator <= 0n) throw new RangeError("Rounding divisor must be positive");
    const { quotient, remainder } = truncDivRem(numerator, denominator);
    const rounded = 2n * abs(remainder) >= denominator
        ? quotient + sign(numerator)
        : quotient;
    if (options.signedInt64) assertSignedInt64(rounded, "rounded quotient");
    return { quotient, remainder, rounded };
}

function roundDivHalfUp(dividend, divisor) {
    const denominator = 2n * BigInt(divisor);
    if (denominator <= 0n) throw new RangeError("Rounding divisor must be positive");
    const numerator = 2n * BigInt(dividend) + BigInt(divisor);
    const quotient = numerator / denominator;
    return numerator < 0n && quotient * denominator !== numerator ? quotient - 1n : quotient;
}

function quantizeQ1e9(value, scale = 1_000_000_000) {
    if (!Number.isFinite(value)) throw new TypeError("Cannot quantize a non-finite value");
    const magnitude = Math.abs(value) * scale;
    if (!Number.isSafeInteger(Math.floor(magnitude))) throw new RangeError("Quantized magnitude exceeds exact JS integer range");
    const roundedMagnitude = BigInt(Math.floor(magnitude + 0.5));
    return assertSignedInt64(value < 0 ? -roundedMagnitude : roundedMagnitude, "quantized parameter");
}

function circuitSemanticsVector(dividend, divisor) {
    const numerator = BigInt(dividend);
    const denominator = BigInt(divisor);
    if (denominator <= 0n) throw new RangeError("Circuit divisor must be positive");
    const numeratorSign = numerator < 0n ? 1n : 0n;
    const numeratorMagnitude = abs(numerator);
    const quotientMagnitude = numeratorMagnitude / denominator;
    const remainderMagnitude = numeratorMagnitude - quotientMagnitude * denominator;
    const roundIncrement = 2n * remainderMagnitude >= denominator ? 1n : 0n;
    const roundedMagnitude = quotientMagnitude + roundIncrement;
    const signedQuotient = numeratorSign === 1n ? -quotientMagnitude : quotientMagnitude;
    const signedRemainder = numeratorSign === 1n ? -remainderMagnitude : remainderMagnitude;
    const signedRounded = numeratorSign === 1n ? -roundedMagnitude : roundedMagnitude;
    return {
        numeratorSign,
        numeratorMagnitude,
        divisor: denominator,
        quotientMagnitude,
        remainderMagnitude,
        roundIncrement,
        roundedMagnitude,
        quotient: signedQuotient,
        remainder: signedRemainder,
        rounded: signedRounded,
        roundedField: encodeSignedInt64(assertSignedInt64(signedRounded, "circuit rounded quotient")),
    };
}

function solidityInt256Semantics(dividend, divisor) {
    const result = roundDivTiesAway(dividend, divisor, { signedInt64: true });
    return { ...result, roundedField: encodeSignedInt64(result.rounded) };
}

function validatePadding(values, liveParameters, allocatedSlots) {
    if (values.length !== allocatedSlots) throw new RangeError("Unexpected padded vector length");
    for (let index = liveParameters; index < allocatedSlots; index += 1) {
        if (BigInt(values[index]) !== 0n) throw new RangeError(`Non-zero padding coordinate ${index}`);
    }
    return true;
}

module.exports = {
    BN254_SCALAR_FIELD,
    INT64_MAX,
    INT64_MIN,
    abs,
    assertSignedInt64,
    circuitSemanticsVector,
    decodeSignedInt64,
    encodeSignedInt64,
    quantizeQ1e9,
    roundDivHalfUp,
    roundDivTiesAway,
    solidityInt256Semantics,
    truncDivRem,
    validatePadding,
};
