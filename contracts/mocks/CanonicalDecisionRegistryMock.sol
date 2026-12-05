// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract CanonicalDecisionRegistryMock {
    struct Binding {
        uint8 status;
        bytes32 currentWeightHash;
        bytes32 projectedWeightHash;
        bytes32 acceptedWeightHash;
        int256 holdExpectedScore;
        int256 proposedExpectedScore;
        int256 maximumDegradation;
        bool accepted;
    }

    mapping(bytes32 => Binding) private _bindings;

    function setDecisionBinding(bytes32 proposalId, Binding calldata binding) external {
        _bindings[proposalId] = binding;
    }

    function getDecisionBinding(bytes32 proposalId) external view returns (
        uint8 status, bytes32 currentWeightHash, bytes32 projectedWeightHash,
        bytes32 acceptedWeightHash, int256 holdExpectedScore,
        int256 proposedExpectedScore, int256 maximumDegradation, bool accepted
    ) {
        Binding storage binding = _bindings[proposalId];
        return (binding.status, binding.currentWeightHash, binding.projectedWeightHash,
            binding.acceptedWeightHash, binding.holdExpectedScore,
            binding.proposedExpectedScore, binding.maximumDegradation, binding.accepted);
    }
}
