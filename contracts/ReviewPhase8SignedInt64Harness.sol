// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract ReviewPhase8SignedInt64Harness {
    uint256 public constant SNARK_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;
    int256 public constant INT64_MIN_VALUE = -9_223_372_036_854_775_808;
    int256 public constant INT64_MAX_VALUE = 9_223_372_036_854_775_807;

    error SignedInt64Overflow();
    error NonCanonicalFieldResidue();
    error InvalidDivisor();

    function encode(int256 value) public pure returns (uint256) {
        if (value < INT64_MIN_VALUE || value > INT64_MAX_VALUE) revert SignedInt64Overflow();
        return value < 0 ? SNARK_FIELD - uint256(-value) : uint256(value);
    }

    function decode(uint256 residue) public pure returns (int256) {
        if (residue >= SNARK_FIELD) revert NonCanonicalFieldResidue();
        if (residue <= uint256(INT64_MAX_VALUE)) return int256(residue);
        uint256 negativeFloor = SNARK_FIELD - (1 << 63);
        if (residue < negativeFloor) revert NonCanonicalFieldResidue();
        return int256(residue) - int256(SNARK_FIELD);
    }

    function divideAndRound(int256 dividend, int256 divisor)
        external pure returns (int256 quotient, int256 remainder, int256 rounded, uint256 roundedField)
    {
        if (divisor <= 0) revert InvalidDivisor();
        quotient = dividend / divisor;
        remainder = dividend % divisor;
        uint256 magnitude = uint256(remainder < 0 ? -remainder : remainder);
        rounded = quotient;
        if (2 * magnitude >= uint256(divisor)) rounded += dividend < 0 ? int256(-1) : int256(1);
        roundedField = encode(rounded);
    }
}
