// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title CanonicalDestinationApplication
/// @notice Minimal state-changing application used by the canonical E2C profile.
contract CanonicalDestinationApplication {
    error OnlyReceiver();
    error AlreadyApplied();

    address public immutable receiver;
    mapping(bytes32 => bytes32) public values;
    uint256 public appliedCount;

    event ValueApplied(bytes32 indexed requestKey, bytes32 indexed value, uint256 appliedCount);

    constructor(address receiverAddress) {
        if (receiverAddress == address(0)) revert OnlyReceiver();
        receiver = receiverAddress;
    }

    function applyValue(bytes32 requestKey, bytes32 value) external returns (bytes32 applicationReceipt) {
        if (msg.sender != receiver) revert OnlyReceiver();
        if (requestKey == bytes32(0) || values[requestKey] != bytes32(0)) revert AlreadyApplied();
        values[requestKey] = value;
        appliedCount++;
        applicationReceipt = keccak256(abi.encode(
            "CHARON_DESTINATION_APPLICATION_RECEIPT_V1", block.chainid,
            address(this), requestKey, value, appliedCount
        ));
        emit ValueApplied(requestKey, value, appliedCount);
    }
}
