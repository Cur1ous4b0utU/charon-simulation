// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ICanonicalLifecycleRouter {
    function confirmSource(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function confirmDestinationExecution(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function confirmDestinationFinality(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function failRoute(bytes32 routeDecisionHash, bytes32 messageId, bytes32 failureHash) external;
}

contract CanonicalRelayAdapterMock {
    address public immutable router;
    uint256 public nonce;
    mapping(bytes32 => bytes32) public routeMessages;

    constructor(address routerAddress) { router = routerAddress; }

    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash) external returns (bytes32 messageId) {
        require(msg.sender == router, "ONLY_ROUTER");
        require(routeMessages[routeDecisionHash] == bytes32(0), "ALREADY_DISPATCHED");
        messageId = keccak256(abi.encode("CHARON_MOCK_MESSAGE_V1", block.chainid,
            address(this), routeDecisionHash, payloadHash, nonce++));
        routeMessages[routeDecisionHash] = messageId;
    }

    function confirmSource(bytes32 routeDecisionHash, bytes32 receiptHash) external {
        ICanonicalLifecycleRouter(router).confirmSource(routeDecisionHash,
            routeMessages[routeDecisionHash], receiptHash);
    }
    function executeDestination(bytes32 routeDecisionHash, bytes32 receiptHash) external {
        ICanonicalLifecycleRouter(router).confirmDestinationExecution(routeDecisionHash,
            routeMessages[routeDecisionHash], receiptHash);
    }
    function finalizeDestination(bytes32 routeDecisionHash, bytes32 receiptHash) external {
        ICanonicalLifecycleRouter(router).confirmDestinationFinality(routeDecisionHash,
            routeMessages[routeDecisionHash], receiptHash);
    }
    function fail(bytes32 routeDecisionHash, bytes32 failureHash) external {
        ICanonicalLifecycleRouter(router).failRoute(routeDecisionHash,
            routeMessages[routeDecisionHash], failureHash);
    }
}
