// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract CanonicalDestinationAppMock {
    bytes32 public lastValue;
    uint256 public executions;
    event Applied(bytes32 indexed value, uint256 indexed execution);

    function applyValue(bytes32 value) external returns (bytes32) {
        lastValue = value;
        executions++;
        emit Applied(value, executions);
        return keccak256(abi.encode(value, executions));
    }
}
