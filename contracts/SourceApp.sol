// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title SourceApp
 * @notice Entry point on the Source Chain. Users send cross-chain context here.
 * @dev Emits ContextSent for off-chain Provers to pick up and route through Relay Chains.
 */
contract SourceApp {
    event MessagePosted(address indexed sender, string message);
    event ContextSent(address to, bytes data, uint256 nonce);

    uint256 public nonce;

    /// @notice Send a cross-chain context payload
    /// @param _to   Intended destination address (TargetReceiver or relay)
    /// @param _data Arbitrary payload to relay
    function sendContext(address _to, bytes calldata _data) external {
        emit ContextSent(_to, _data, nonce);
        nonce++;
    }

    /// @notice Simple message posting (for testing)
    function postMessage(string calldata _message) external {
        emit MessagePosted(msg.sender, _message);
    }
}
