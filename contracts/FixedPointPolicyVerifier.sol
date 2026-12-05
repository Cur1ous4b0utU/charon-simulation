// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title FixedPointPolicyVerifier
/// @notice Canonical residual-to-MAUT projection and deterministic accept/hold adjudicator.
/// @dev Scores are committed inputs. Recomputing their telemetry-derived values belongs to
///      the candidate/routing statement integrated at E2.
contract FixedPointPolicyVerifier {
    int256 public constant SCALE = 1_000_000_000;
    int256 public constant MIN_WEIGHT = 12_000_000_000;
    int256 public constant MAX_WEIGHT = 38_000_000_000;
    int256 public constant TOTAL_WEIGHT = 100_000_000_000;
    int256 public constant MAXIMUM_DELTA = 4_000_000_000;
    bytes32 public constant VECTOR_DOMAIN = keccak256("CHARON_INFERENCE_VECTOR_V1");

    error InvalidVectorWidth();
    error InvalidCurrentWeights();
    error InvalidAction();
    error ProjectionFailure();
    error ArithmeticOverflow();

    struct PolicyChallenge {
        int256[] currentWeights;
        int256[] action;
        int256[] projectedWeights;
        int256[] acceptedWeights;
    }

    function vectorHash(int256[] calldata values) public pure returns (bytes32) {
        return sha256(abi.encode(VECTOR_DOMAIN, values));
    }

    function roundDiv(int256 numerator, int256 denominator) public pure returns (int256) {
        if (denominator == 0) revert ArithmeticOverflow();
        if (numerator == type(int256).min || denominator == type(int256).min) revert ArithmeticOverflow();
        bool negative = (numerator < 0) != (denominator < 0);
        uint256 n = uint256(numerator < 0 ? -numerator : numerator);
        uint256 d = uint256(denominator < 0 ? -denominator : denominator);
        uint256 quotient = n / d;
        uint256 remainder = n % d;
        if (remainder * 2 >= d) quotient += 1;
        if (quotient > uint256(type(int256).max)) revert ArithmeticOverflow();
        return negative ? -int256(quotient) : int256(quotient);
    }

    function _clamp(int256 value, int256 lower, int256 upper) private pure returns (int256) {
        return value < lower ? lower : value > upper ? upper : value;
    }

    function _validateCurrent(int256[] calldata currentWeights) private pure {
        if (currentWeights.length != 5) revert InvalidVectorWidth();
        int256 total;
        for (uint256 index = 0; index < 5; index++) {
            int256 value = currentWeights[index];
            if (value < MIN_WEIGHT || value > MAX_WEIGHT) revert InvalidCurrentWeights();
            total += value;
        }
        if (total != TOTAL_WEIGHT) revert InvalidCurrentWeights();
    }

    function projectWeights(
        int256[] calldata currentWeights,
        int256[] calldata action
    ) public pure returns (int256[] memory projected) {
        _validateCurrent(currentWeights);
        if (action.length != 4) revert InvalidVectorWidth();
        int256[5] memory raw;
        int256 actionSum;
        for (uint256 index = 0; index < 4; index++) {
            if (action[index] < -SCALE || action[index] > SCALE) revert InvalidAction();
            raw[index] = action[index];
            actionSum += action[index];
        }
        raw[4] = -actionSum;

        int256 denominator = SCALE;
        for (uint256 index = 0; index < 5; index++) {
            int256 absolute = raw[index] < 0 ? -raw[index] : raw[index];
            if (absolute > denominator) denominator = absolute;
        }

        int256[5] memory desired;
        int256[5] memory lower;
        int256[5] memory upper;
        int256 low;
        int256 high;
        for (uint256 index = 0; index < 5; index++) {
            int256 direction = roundDiv(raw[index] * SCALE, denominator);
            lower[index] = currentWeights[index] - MAXIMUM_DELTA < MIN_WEIGHT
                ? MIN_WEIGHT : currentWeights[index] - MAXIMUM_DELTA;
            upper[index] = currentWeights[index] + MAXIMUM_DELTA > MAX_WEIGHT
                ? MAX_WEIGHT : currentWeights[index] + MAXIMUM_DELTA;
            desired[index] = currentWeights[index] + roundDiv(MAXIMUM_DELTA * direction, SCALE);
            int256 lowCandidate = desired[index] - upper[index];
            int256 highCandidate = desired[index] - lower[index];
            if (index == 0 || lowCandidate < low) low = lowCandidate;
            if (index == 0 || highCandidate > high) high = highCandidate;
        }

        while (low <= high) {
            int256 middle = (low + high) >> 1;
            int256 sum;
            for (uint256 index = 0; index < 5; index++) {
                sum += _clamp(desired[index] - middle, lower[index], upper[index]);
            }
            if (sum > TOTAL_WEIGHT) low = middle + 1;
            else high = middle - 1;
        }

        projected = new int256[](5);
        int256 projectedSum;
        for (uint256 index = 0; index < 5; index++) {
            projected[index] = _clamp(desired[index] - low, lower[index], upper[index]);
            projectedSum += projected[index];
        }
        int256 residual = TOTAL_WEIGHT - projectedSum;
        if (residual < 0 || residual > 5) revert ProjectionFailure();
        for (uint256 index = 0; residual > 0 && index < 5; index++) {
            if (projected[index] < upper[index]) {
                projected[index] += 1;
                residual -= 1;
            }
        }
        if (residual != 0) revert ProjectionFailure();
    }

    function adjudicatePolicy(
        bytes32 expectedCurrentWeightHash,
        bytes32 expectedActionHash,
        bytes32 expectedProjectedWeightHash,
        bytes32 expectedAcceptedWeightHash,
        int256 holdExpectedScore,
        int256 proposedExpectedScore,
        int256 maximumDegradation,
        bool committedAccepted,
        PolicyChallenge calldata challenge
    ) external pure returns (bool fraudulent) {
        if (challenge.currentWeights.length != 5 || challenge.action.length != 4
            || challenge.projectedWeights.length != 5 || challenge.acceptedWeights.length != 5) {
            revert InvalidVectorWidth();
        }
        if (maximumDegradation < 0) revert InvalidAction();
        if (vectorHash(challenge.currentWeights) != expectedCurrentWeightHash
            || vectorHash(challenge.action) != expectedActionHash
            || vectorHash(challenge.projectedWeights) != expectedProjectedWeightHash
            || vectorHash(challenge.acceptedWeights) != expectedAcceptedWeightHash) {
            return true;
        }
        int256[] memory recomputed = projectWeights(challenge.currentWeights, challenge.action);
        for (uint256 index = 0; index < 5; index++) {
            if (recomputed[index] != challenge.projectedWeights[index]) return true;
        }
        bool shouldAccept = proposedExpectedScore >= holdExpectedScore - maximumDegradation;
        if (committedAccepted != shouldAccept) return true;
        for (uint256 index = 0; index < 5; index++) {
            int256 expected = shouldAccept ? recomputed[index] : challenge.currentWeights[index];
            if (challenge.acceptedWeights[index] != expected) return true;
        }
        return false;
    }
}
