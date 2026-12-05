// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal transaction lifecycle used only by the interactive CHARON demo.
/// It is deliberately separate from the canonical protocol contracts and evidence.
contract CharonDemoLifecycle {
    enum Status { None, Proposed, Finalized, Acknowledged }

    struct Route {
        address requester;
        bytes32 sourceChain;
        bytes32 destinationChain;
        bytes32 provider;
        bytes32 payloadHash;
        bytes32 receiptHash;
        uint16[5] weightsBps;
        uint64 submittedAt;
        Status status;
    }

    mapping(bytes32 => Route) private routes;

    event RouteSubmitted(bytes32 indexed routeId, address indexed requester, bytes32 indexed provider,
        bytes32 sourceChain, bytes32 destinationChain, bytes32 payloadHash);
    event RouteFinalized(bytes32 indexed routeId, bytes32 indexed provider);
    event RouteAcknowledged(bytes32 indexed routeId, bytes32 indexed receiptHash);

    function submitRoute(bytes32 routeId, bytes32 sourceChain, bytes32 destinationChain,
        bytes32 provider, bytes32 payloadHash, uint16[5] calldata weightsBps) external {
        require(routes[routeId].status == Status.None, "route already exists");
        require(sourceChain != destinationChain, "source equals destination");
        require(provider != bytes32(0), "provider required");
        uint256 total;
        for (uint256 index = 0; index < 5; index++) {
            uint16 weight = weightsBps[index];
            require(weight >= 1_200 && weight <= 3_800, "weight outside box");
            total += weight;
        }
        require(total == 10_000, "weights must sum to 10000 bps");

        Route storage route = routes[routeId];
        route.requester = msg.sender;
        route.sourceChain = sourceChain;
        route.destinationChain = destinationChain;
        route.provider = provider;
        route.payloadHash = payloadHash;
        route.weightsBps = weightsBps;
        route.submittedAt = uint64(block.timestamp);
        route.status = Status.Proposed;
        emit RouteSubmitted(routeId, msg.sender, provider, sourceChain, destinationChain, payloadHash);
    }

    function finalizeRoute(bytes32 routeId) external {
        Route storage route = routes[routeId];
        require(route.requester == msg.sender, "only requester");
        require(route.status == Status.Proposed, "route not proposed");
        route.status = Status.Finalized;
        emit RouteFinalized(routeId, route.provider);
    }

    function acknowledgeRoute(bytes32 routeId, bytes32 receiptHash) external {
        Route storage route = routes[routeId];
        require(route.requester == msg.sender, "only requester");
        require(route.status == Status.Finalized, "route not finalized");
        require(receiptHash != bytes32(0), "receipt required");
        route.receiptHash = receiptHash;
        route.status = Status.Acknowledged;
        emit RouteAcknowledged(routeId, receiptHash);
    }

    function getRoute(bytes32 routeId) external view returns (Route memory) { return routes[routeId]; }
}
