pragma circom 2.0.0;

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";

/*
 * Audit circuit for the signed-int64 arithmetic used by the intrinsic-four
 * deployment profile. The numerator is supplied as sign+magnitude because a
 * negative integer is otherwise only a field residue inside Circom.
 */
template ReviewPhase8SignedArithmetic() {
    var FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;

    signal input numeratorSign;
    signal input numeratorMagnitude;
    signal input divisor;
    signal input quotientMagnitude;
    signal input remainderMagnitude;
    signal input roundIncrement;
    signal input roundedMagnitude;
    signal input roundedField;

    numeratorSign * (numeratorSign - 1) === 0;
    roundIncrement * (roundIncrement - 1) === 0;

    component numeratorBits = Num2Bits(128);
    numeratorBits.in <== numeratorMagnitude;
    component divisorBits = Num2Bits(96);
    divisorBits.in <== divisor;
    component quotientBits = Num2Bits(64);
    quotientBits.in <== quotientMagnitude;
    component remainderBits = Num2Bits(96);
    remainderBits.in <== remainderMagnitude;
    component roundedBits = Num2Bits(64);
    roundedBits.in <== roundedMagnitude;

    numeratorMagnitude === quotientMagnitude * divisor + remainderMagnitude;
    component remainderBound = LessThan(97);
    remainderBound.in[0] <== remainderMagnitude;
    remainderBound.in[1] <== divisor;
    remainderBound.out === 1;

    component halfComparison = LessThan(98);
    halfComparison.in[0] <== 2 * remainderMagnitude;
    halfComparison.in[1] <== divisor;
    roundIncrement === 1 - halfComparison.out;
    roundedMagnitude === quotientMagnitude + roundIncrement;

    // Positive signed-int64 values may not set bit 63. Negative values may
    // have magnitude 2^63, but no larger value fits signed int64.
    quotientBits.out[63] * (1 - numeratorSign) === 0;
    roundedBits.out[63] * (1 - numeratorSign) === 0;
    signal negativeHighBit;
    negativeHighBit <== numeratorSign * roundedBits.out[63];
    negativeHighBit * (roundedMagnitude - (1 << 63)) === 0;
    roundedField === roundedMagnitude + numeratorSign * (FIELD - 2 * roundedMagnitude);
}

component main { public [numeratorSign, numeratorMagnitude, divisor,
    quotientMagnitude, remainderMagnitude, roundIncrement, roundedMagnitude,
    roundedField] } = ReviewPhase8SignedArithmetic();
