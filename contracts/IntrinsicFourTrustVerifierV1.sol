// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IntrinsicFourTrustVerifierV1
/// @notice Arithmetic adjudicator for the frozen Phase-11 intrinsic-four fixed actor.
/// @dev This is namespaced away from the centered-five 21,258-parameter/5D verifier.
contract IntrinsicFourTrustVerifierV1 {
    int256 public constant SCALE = 1_000_000_000;
    int256 public constant LN2 = 693_147_181;
    int256 public constant TANH_CLAMP = 8_000_000_000;
    int256 public constant MIN_WEIGHT = 12_000_000_000;
    int256 public constant MAX_WEIGHT = 38_000_000_000;
    int256 public constant TOTAL_WEIGHT = 100_000_000_000;
    int256 public constant MAXIMUM_DELTA = 4_000_000_000;
    uint256 public constant EXP_TAYLOR_TERMS = 18;
    uint32 public constant PARAMETER_COUNT = 21_000;

    bytes32 public constant MODEL_NEURON_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_MODEL_NEURON_V1");
    bytes32 public constant MODEL_NODE_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_MODEL_NODE_V1");
    bytes32 public constant MODEL_BINDING_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_MODEL_BINDING_V1");
    bytes32 public constant VECTOR_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_VECTOR_V1");

    error InvalidLayer();
    error InvalidNeuron();
    error InvalidVectorWidth();
    error InvalidVectorCommitment();
    error InvalidModelProof();
    error InvalidWeights();
    error InvalidAction();
    error ProjectionFailure();
    error ArithmeticOverflow();

    struct NeuronChallenge {
        uint8 layerIndex;
        uint16 neuronIndex;
        bool relu;
        int256 bias;
        int256[] neuronWeights;
        int256[] inputVector;
        int256[] outputVector;
        uint256 modelLeafIndex;
        bytes32[] modelProof;
    }

    struct ActionChallenge {
        int256[] linearOutput;
        int256[] intrinsicAction;
        int256[] mappedAction;
    }

    struct PolicyChallenge {
        int256[] currentWeights;
        int256[] intrinsicAction;
        int256[] mappedAction;
        int256[] projectedWeights;
        int256[] acceptedWeights;
    }

    function vectorHash(int256[] calldata values) public pure returns (bytes32) {
        return sha256(abi.encode(VECTOR_DOMAIN, values));
    }

    function modelBindingHash(bytes32 canonicalModelCommitment, bytes32 modelNeuronRoot)
        public pure returns (bytes32) {
        uint16[4] memory architecture = [uint16(26), uint16(128), uint16(128), uint16(8)];
        return sha256(abi.encode(MODEL_BINDING_DOMAIN, canonicalModelCommitment,
            modelNeuronRoot, PARAMETER_COUNT, architecture));
    }

    function neuronLeaf(uint8 layerIndex, uint16 neuronIndex, bool relu,
        int256 bias, int256[] calldata weights) public pure returns (bytes32) {
        if (weights.length > type(uint16).max) revert InvalidVectorWidth();
        return sha256(abi.encode(MODEL_NEURON_DOMAIN, layerIndex, neuronIndex,
            uint16(weights.length), relu, bias, weights));
    }

    function verifyModelProof(bytes32 leaf, bytes32[] calldata proof,
        uint256 leafIndex, bytes32 root) public pure returns (bool) {
        bytes32 computed = leaf; uint256 cursor = leafIndex;
        for (uint256 index = 0; index < proof.length; index++) {
            computed = (cursor & 1) == 0
                ? sha256(abi.encodePacked(MODEL_NODE_DOMAIN, computed, proof[index]))
                : sha256(abi.encodePacked(MODEL_NODE_DOMAIN, proof[index], computed));
            cursor >>= 1;
        }
        return computed == root;
    }

    function roundDiv(int256 numerator, int256 denominator) public pure returns (int256) {
        if (denominator == 0 || numerator == type(int256).min
            || denominator == type(int256).min) revert ArithmeticOverflow();
        bool negative = (numerator < 0) != (denominator < 0);
        uint256 n = uint256(numerator < 0 ? -numerator : numerator);
        uint256 d = uint256(denominator < 0 ? -denominator : denominator);
        uint256 quotient = n / d; uint256 remainder = n % d;
        if (remainder * 2 >= d) quotient += 1;
        if (quotient > uint256(type(int256).max)) revert ArithmeticOverflow();
        return negative ? -int256(quotient) : int256(quotient);
    }

    function recomputeNeuron(int256[] calldata inputVector, int256[] calldata weights,
        int256 bias, bool relu) public pure returns (int256) {
        if (inputVector.length == 0 || inputVector.length != weights.length) revert InvalidVectorWidth();
        int256 accumulator = bias * SCALE;
        for (uint256 index = 0; index < inputVector.length; index++) {
            accumulator += inputVector[index] * weights[index];
        }
        int256 result = roundDiv(accumulator, SCALE);
        return relu && result < 0 ? int256(0) : result;
    }

    function adjudicateNeuron(bytes32 modelNeuronRoot, bytes32 expectedInputHash,
        bytes32 expectedOutputHash, NeuronChallenge calldata challenge)
        external pure returns (bool fraudulent) {
        if (challenge.layerIndex > 2 || ((challenge.layerIndex < 2) != challenge.relu)) revert InvalidLayer();
        (uint256 inputWidth, uint256 outputWidth) = challenge.layerIndex == 0
            ? (uint256(26), uint256(128))
            : challenge.layerIndex == 1 ? (uint256(128), uint256(128)) : (uint256(128), uint256(8));
        if (challenge.inputVector.length != inputWidth || challenge.neuronWeights.length != inputWidth
            || challenge.outputVector.length != outputWidth) revert InvalidVectorWidth();
        if (challenge.neuronIndex >= outputWidth) revert InvalidNeuron();
        if (vectorHash(challenge.inputVector) != expectedInputHash
            || vectorHash(challenge.outputVector) != expectedOutputHash) revert InvalidVectorCommitment();
        bytes32 leaf = neuronLeaf(challenge.layerIndex, challenge.neuronIndex,
            challenge.relu, challenge.bias, challenge.neuronWeights);
        if (!verifyModelProof(leaf, challenge.modelProof,
            challenge.modelLeafIndex, modelNeuronRoot)) revert InvalidModelProof();
        return recomputeNeuron(challenge.inputVector, challenge.neuronWeights,
            challenge.bias, challenge.relu) != challenge.outputVector[challenge.neuronIndex];
    }

    function expFixed(int256 value) public pure returns (int256) {
        int256 exponent = roundDiv(value, LN2);
        int256 remainder = value - exponent * LN2;
        int256 term = SCALE; int256 sum = SCALE;
        for (uint256 order = 1; order <= EXP_TAYLOR_TERMS; order++) {
            term = roundDiv(term * remainder, SCALE * int256(order)); sum += term;
        }
        if (sum <= 0 || exponent > 63 || exponent < -63) revert ArithmeticOverflow();
        return exponent >= 0 ? sum << uint256(exponent)
            : roundDiv(sum, int256(uint256(1) << uint256(-exponent)));
    }

    function tanhFixed(int256 value) public pure returns (int256) {
        if (value >= TANH_CLAMP) return SCALE;
        if (value <= -TANH_CLAMP) return -SCALE;
        int256 exponential = expFixed(2 * value);
        int256 result = roundDiv((exponential - SCALE) * SCALE, exponential + SCALE);
        return result > SCALE ? SCALE : result < -SCALE ? -SCALE : result;
    }

    function liftIntrinsic(int256[] calldata intrinsicAction) public pure returns (int256[] memory mapped) {
        if (intrinsicAction.length != 4) revert InvalidVectorWidth();
        for (uint256 index = 0; index < 4; index++) {
            if (intrinsicAction[index] < -SCALE || intrinsicAction[index] > SCALE) revert InvalidAction();
        }
        mapped = new int256[](5);
        mapped[0] = roundDiv(707_106_781 * intrinsicAction[0]
            + 408_248_290 * intrinsicAction[1]
            + 288_675_135 * intrinsicAction[2]
            + 223_606_798 * intrinsicAction[3], SCALE);
        mapped[1] = roundDiv(-707_106_781 * intrinsicAction[0]
            + 408_248_290 * intrinsicAction[1]
            + 288_675_135 * intrinsicAction[2]
            + 223_606_798 * intrinsicAction[3], SCALE);
        mapped[2] = roundDiv(-816_496_580 * intrinsicAction[1]
            + 288_675_135 * intrinsicAction[2]
            + 223_606_798 * intrinsicAction[3], SCALE);
        mapped[3] = roundDiv(-866_025_405 * intrinsicAction[2]
            + 223_606_798 * intrinsicAction[3], SCALE);
        mapped[4] = -(mapped[0] + mapped[1] + mapped[2] + mapped[3]);
    }

    function adjudicateAction(bytes32 expectedLinearOutputHash, bytes32 expectedIntrinsicActionHash,
        bytes32 expectedMappedActionHash, ActionChallenge calldata challenge)
        external pure returns (bool fraudulent) {
        if (challenge.linearOutput.length != 8 || challenge.intrinsicAction.length != 4
            || challenge.mappedAction.length != 5) revert InvalidVectorWidth();
        if (vectorHash(challenge.linearOutput) != expectedLinearOutputHash
            || vectorHash(challenge.intrinsicAction) != expectedIntrinsicActionHash
            || vectorHash(challenge.mappedAction) != expectedMappedActionHash) {
            revert InvalidVectorCommitment();
        }
        for (uint256 index = 0; index < 4; index++) {
            if (tanhFixed(challenge.linearOutput[index]) != challenge.intrinsicAction[index]) return true;
        }
        int256[] memory mapped = liftIntrinsic(challenge.intrinsicAction);
        for (uint256 index = 0; index < 5; index++) {
            if (mapped[index] != challenge.mappedAction[index]) return true;
        }
        return false;
    }

    function _validateCurrent(int256[] calldata currentWeights) private pure {
        if (currentWeights.length != 5) revert InvalidVectorWidth();
        int256 total;
        for (uint256 index = 0; index < 5; index++) {
            if (currentWeights[index] < MIN_WEIGHT || currentWeights[index] > MAX_WEIGHT) revert InvalidWeights();
            total += currentWeights[index];
        }
        if (total != TOTAL_WEIGHT) revert InvalidWeights();
    }

    function _clamp(int256 value, int256 lower, int256 upper) private pure returns (int256) {
        return value < lower ? lower : value > upper ? upper : value;
    }

    function projectWeights(int256[] calldata currentWeights, int256[] calldata mappedAction)
        public pure returns (int256[] memory projected) {
        _validateCurrent(currentWeights);
        if (mappedAction.length != 5) revert InvalidVectorWidth();
        for (uint256 index = 0; index < 5; index++) {
            if (mappedAction[index] < -2 * SCALE || mappedAction[index] > 2 * SCALE) revert InvalidAction();
        }
        int256[5] memory desired; int256[5] memory lower; int256[5] memory upper;
        int256 low; int256 high;
        for (uint256 index = 0; index < 5; index++) {
            lower[index] = currentWeights[index] - MAXIMUM_DELTA < MIN_WEIGHT
                ? MIN_WEIGHT : currentWeights[index] - MAXIMUM_DELTA;
            upper[index] = currentWeights[index] + MAXIMUM_DELTA > MAX_WEIGHT
                ? MAX_WEIGHT : currentWeights[index] + MAXIMUM_DELTA;
            desired[index] = currentWeights[index] + roundDiv(MAXIMUM_DELTA * mappedAction[index], SCALE);
            int256 lo = desired[index] - upper[index]; int256 hi = desired[index] - lower[index];
            if (index == 0 || lo < low) low = lo;
            if (index == 0 || hi > high) high = hi;
        }
        while (low <= high) {
            int256 middle = (low + high) >> 1; int256 total;
            for (uint256 index = 0; index < 5; index++) {
                total += _clamp(desired[index] - middle, lower[index], upper[index]);
            }
            if (total > TOTAL_WEIGHT) low = middle + 1; else high = middle - 1;
        }
        projected = new int256[](5); int256 projectedTotal;
        for (uint256 index = 0; index < 5; index++) {
            projected[index] = _clamp(desired[index] - low, lower[index], upper[index]);
            projectedTotal += projected[index];
        }
        int256 residual = TOTAL_WEIGHT - projectedTotal;
        if (residual < 0 || residual > 5) revert ProjectionFailure();
        for (uint256 index = 0; residual > 0 && index < 5; index++) {
            if (projected[index] < upper[index]) { projected[index] += 1; residual -= 1; }
        }
        if (residual != 0) revert ProjectionFailure();
    }

    function adjudicatePolicy(bytes32 expectedCurrentWeightHash, bytes32 expectedIntrinsicActionHash,
        bytes32 expectedMappedActionHash, bytes32 expectedProjectedWeightHash,
        bytes32 expectedAcceptedWeightHash, int256 holdExpectedScore, int256 proposedExpectedScore,
        int256 maximumDegradation, bool committedAccepted, PolicyChallenge calldata challenge)
        external pure returns (bool fraudulent) {
        if (challenge.currentWeights.length != 5 || challenge.intrinsicAction.length != 4
            || challenge.mappedAction.length != 5 || challenge.projectedWeights.length != 5
            || challenge.acceptedWeights.length != 5) revert InvalidVectorWidth();
        if (maximumDegradation < 0) revert InvalidAction();
        if (vectorHash(challenge.currentWeights) != expectedCurrentWeightHash
            || vectorHash(challenge.intrinsicAction) != expectedIntrinsicActionHash
            || vectorHash(challenge.mappedAction) != expectedMappedActionHash
            || vectorHash(challenge.projectedWeights) != expectedProjectedWeightHash
            || vectorHash(challenge.acceptedWeights) != expectedAcceptedWeightHash) return true;
        int256[] memory mapped = liftIntrinsic(challenge.intrinsicAction);
        int256[] memory projected = projectWeights(challenge.currentWeights, challenge.mappedAction);
        bool shouldAccept = proposedExpectedScore >= holdExpectedScore - maximumDegradation;
        if (committedAccepted != shouldAccept) return true;
        for (uint256 index = 0; index < 5; index++) {
            if (mapped[index] != challenge.mappedAction[index]
                || projected[index] != challenge.projectedWeights[index]
                || challenge.acceptedWeights[index] != (shouldAccept ? projected[index] : challenge.currentWeights[index])) {
                return true;
            }
        }
        return false;
    }
}
