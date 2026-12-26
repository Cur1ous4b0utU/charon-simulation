// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract SourceApp {
    event MessagePosted(address indexed sender, string message);
    event ContextSent(address to, bytes data, uint256 nonce);

    uint256 public nonce;

    function sendContext(address _to, bytes calldata _data) external {
        emit ContextSent(_to, _data, nonce);
        nonce++;
    }

    function postMessage(string calldata _message) external {
        emit MessagePosted(msg.sender, _message);
    }
}
