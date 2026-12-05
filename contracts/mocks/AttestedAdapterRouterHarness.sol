// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../CanonicalAttestedSourceAdapter.sol";

interface IAttestedAdapterDispatch {
    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash) external returns (bytes32 messageId);
}

contract AttestedAdapterRouterHarness {
    enum Status { None, Dispatched, SourceConfirmed, DestinationExecuted, DestinationFinalized, Failed }
    address public immutable adapter;
    bytes32 public routeDecisionHash;
    bytes32 public messageId;
    Status public status;

    constructor(
        uint256 destinationChainId,
        address destinationReceiver,
        address[] memory reporters,
        uint256 threshold,
        uint64 minimumConfirmations
    ) {
        adapter = address(new CanonicalAttestedSourceAdapter(address(this), destinationChainId,
            destinationReceiver, reporters, threshold, minimumConfirmations));
    }

    function dispatch(bytes32 routeHash, bytes32 payloadHash) external returns (bytes32) {
        require(status == Status.None, "STATUS");
        routeDecisionHash = routeHash;
        messageId = IAttestedAdapterDispatch(adapter).dispatch(routeHash, payloadHash);
        status = Status.Dispatched;
        return messageId;
    }
    function confirmSource(bytes32 routeHash, bytes32 id, bytes32) external {
        _check(routeHash, id, Status.Dispatched); status = Status.SourceConfirmed;
    }
    function confirmDestinationExecution(bytes32 routeHash, bytes32 id, bytes32) external {
        _check(routeHash, id, Status.SourceConfirmed); status = Status.DestinationExecuted;
    }
    function confirmDestinationFinality(bytes32 routeHash, bytes32 id, bytes32) external {
        _check(routeHash, id, Status.DestinationExecuted); status = Status.DestinationFinalized;
    }
    function failRoute(bytes32 routeHash, bytes32 id, bytes32) external {
        require(status >= Status.Dispatched && status < Status.DestinationFinalized, "STATUS");
        require(msg.sender == adapter && routeHash == routeDecisionHash && id == messageId, "BINDING");
        status = Status.Failed;
    }
    function _check(bytes32 routeHash, bytes32 id, Status expected) private view {
        require(status == expected, "STATUS");
        require(msg.sender == adapter && routeHash == routeDecisionHash && id == messageId, "BINDING");
    }
}
