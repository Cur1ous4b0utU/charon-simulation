// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title FixedPointInferenceVerifier
/// @notice Pure arithmetic adjudicator for CHARON's optimistic fixed-point actor trace.
/// @dev This contract verifies one committed neuron or the final deterministic tanh action.
///      It does not establish data availability or verify the MAUT projection/gate.
contract FixedPointInferenceVerifier {
    int256 public constant SCALE = 1_000_000_000;
    int256 public constant LN2 = 693_147_181;
    int256 public constant TANH_CLAMP = 8_000_000_000;
    uint256 public constant EXP_TAYLOR_TERMS = 18;

    bytes32 public constant MODEL_NEURON_DOMAIN = keccak256("CHARON_MODEL_NEURON_V1");
    bytes32 public constant MODEL_NODE_DOMAIN = keccak256("CHARON_MODEL_NODE_V1");
    bytes32 public constant VECTOR_DOMAIN = keccak256("CHARON_INFERENCE_VECTOR_V1");

    error InvalidLayer();
    error InvalidNeuron();
    error InvalidVectorWidth();
    error InvalidVectorCommitment();
    error InvalidModelProof();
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

    function vectorHash(int256[] calldata values) public pure returns (bytes32) {
        return sha256(abi.encode(VECTOR_DOMAIN, values));
    }

    function neuronLeaf(
        uint8 layerIndex,
        uint16 neuronIndex,
        bool relu,
        int256 bias,
        int256[] calldata weights
    ) public pure returns (bytes32) {
        if (weights.length > type(uint16).max) revert InvalidVectorWidth();
        return sha256(abi.encode(
            MODEL_NEURON_DOMAIN,
            layerIndex,
            neuronIndex,
            uint16(weights.length),
            relu,
            bias,
            weights
        ));
    }

    function verifyModelProof(
        bytes32 leaf,
        bytes32[] calldata proof,
        uint256 leafIndex,
        bytes32 root
    ) public pure returns (bool) {
        bytes32 computed = leaf;
        uint256 cursor = leafIndex;
        for (uint256 index = 0; index < proof.length; index++) {
            computed = (cursor & 1) == 0
                ? sha256(abi.encodePacked(MODEL_NODE_DOMAIN, computed, proof[index]))
                : sha256(abi.encodePacked(MODEL_NODE_DOMAIN, proof[index], computed));
            cursor >>= 1;
        }
        return computed == root;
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

    function recomputeNeuron(
        int256[] calldata inputVector,
        int256[] calldata neuronWeights,
        int256 bias,
        bool relu
    ) public pure returns (int256) {
        if (inputVector.length == 0 || inputVector.length != neuronWeights.length) revert InvalidVectorWidth();
        int256 accumulator = bias * SCALE;
        for (uint256 index = 0; index < inputVector.length; index++) {
            accumulator += inputVector[index] * neuronWeights[index];
        }
        int256 output = roundDiv(accumulator, SCALE);
        return relu && output < 0 ? int256(0) : output;
    }

    function adjudicateNeuron(
        bytes32 modelNeuronRoot,
        bytes32 expectedInputHash,
        bytes32 expectedOutputHash,
        NeuronChallenge calldata challenge
    ) external pure returns (bool fraudulent) {
        if (challenge.layerIndex > 2) revert InvalidLayer();
        if ((challenge.layerIndex < 2) != challenge.relu) revert InvalidLayer();
        (uint256 expectedInputWidth, uint256 expectedOutputWidth) = challenge.layerIndex == 0
            ? (uint256(26), uint256(128))
            : challenge.layerIndex == 1
                ? (uint256(128), uint256(128))
                : (uint256(128), uint256(8));
        if (challenge.inputVector.length != expectedInputWidth
            || challenge.neuronWeights.length != expectedInputWidth
            || challenge.outputVector.length != expectedOutputWidth) revert InvalidVectorWidth();
        if (challenge.neuronIndex >= challenge.outputVector.length) revert InvalidNeuron();
        if (vectorHash(challenge.inputVector) != expectedInputHash
            || vectorHash(challenge.outputVector) != expectedOutputHash) revert InvalidVectorCommitment();
        bytes32 leaf = neuronLeaf(challenge.layerIndex, challenge.neuronIndex,
            challenge.relu, challenge.bias, challenge.neuronWeights);
        if (!verifyModelProof(leaf, challenge.modelProof,
            challenge.modelLeafIndex, modelNeuronRoot)) revert InvalidModelProof();
        int256 recomputed = recomputeNeuron(challenge.inputVector,
            challenge.neuronWeights, challenge.bias, challenge.relu);
        return recomputed != challenge.outputVector[challenge.neuronIndex];
    }

    function expFixed(int256 value) public pure returns (int256) {
        int256 exponent = roundDiv(value, LN2);
        int256 remainder = value - exponent * LN2;
        int256 term = SCALE;
        int256 sum = SCALE;
        for (uint256 order = 1; order <= EXP_TAYLOR_TERMS; order++) {
            term = roundDiv(term * remainder, SCALE * int256(order));
            sum += term;
        }
        if (sum <= 0 || exponent > 63 || exponent < -63) revert ArithmeticOverflow();
        if (exponent >= 0) return sum << uint256(exponent);
        return roundDiv(sum, int256(uint256(1) << uint256(-exponent)));
    }

    function tanhFixed(int256 value) public pure returns (int256) {
        if (value >= TANH_CLAMP) return SCALE;
        if (value <= -TANH_CLAMP) return -SCALE;
        int256 exponential = expFixed(2 * value);
        int256 result = roundDiv((exponential - SCALE) * SCALE, exponential + SCALE);
        if (result > SCALE) return SCALE;
        if (result < -SCALE) return -SCALE;
        return result;
    }

    function adjudicateAction(
        bytes32 expectedLinearOutputHash,
        bytes32 expectedActionHash,
        int256[] calldata linearOutput,
        int256[] calldata action
    ) external pure returns (bool fraudulent) {
        if (linearOutput.length != 8 || action.length != 4) revert InvalidVectorWidth();
        if (vectorHash(linearOutput) != expectedLinearOutputHash
            || vectorHash(action) != expectedActionHash) revert InvalidVectorCommitment();
        for (uint256 index = 0; index < 4; index++) {
            if (tanhFixed(linearOutput[index]) != action[index]) return true;
        }
        return false;
    }
}
