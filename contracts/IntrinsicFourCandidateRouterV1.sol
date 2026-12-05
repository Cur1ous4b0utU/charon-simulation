// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./IntrinsicFourTrustRegistryV1.sol";

interface IIntrinsicFourRelayAdapterV1 {
    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash) external returns (bytes32 messageId);
}

/// @title IntrinsicFourCandidateRouterV1
/// @notice Binds a finalized intrinsic-four policy decision to a complete candidate snapshot and adapter.
contract IntrinsicFourCandidateRouterV1 {
    enum RouteStatus { None, Selected, Dispatched, SourceConfirmed, DestinationExecuted, DestinationFinalized, Failed }
    int256 public constant SCALE = 1_000_000_000;
    int256 public constant TOTAL_WEIGHT = 100_000_000_000;
    bytes32 public constant VECTOR_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_VECTOR_V1");
    bytes32 public constant CANDIDATE_ROOT_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_CANDIDATE_ROOT_V1");
    bytes32 public constant ROUTE_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_ROUTE_V1");

    struct Candidate {
        bytes32 relayId;
        bytes32 adapterId;
        uint16 securityBps;
        uint32 latencyMs;
        uint32 costGwei;
        uint16 loadBps;
        uint16 reliabilityBps;
        uint64 metricEpoch;
        bool eligible;
    }

    struct Snapshot {
        bytes32 root;
        bytes32 substrateAdapterId;
        uint64 version;
        uint64 sourceChainId;
        uint64 destinationChainId;
        uint64 validFrom;
        uint64 validUntil;
        uint64 maximumStaleness;
        bool authorized;
    }

    struct RouteBinding {
        bytes32 proposalId;
        bytes32 snapshotId;
        bytes32 relayId;
        bytes32 adapterId;
        bytes32 acceptedWeightHash;
        address adapterAddress;
        bytes32 messageId;
        bytes32 payloadHash;
        bytes32 sourceReceiptHash;
        bytes32 destinationReceiptHash;
        bytes32 finalityReceiptHash;
        int256 selectedScore;
        address selectedBy;
        RouteStatus status;
    }

    error OnlyOwner();
    error InvalidSnapshot();
    error InvalidCandidateMaterial();
    error InvalidWeights();
    error NoEligibleCandidate();
    error InferenceNotFinalized();
    error PolicyBindingMismatch();
    error WrongRelayOrAdapter();
    error UnknownAdapter();
    error RouteAlreadySelected();
    error InvalidRouteStatus();
    error UnauthorizedLifecycleCaller();

    event SnapshotAuthorized(bytes32 indexed snapshotId, bytes32 indexed root, uint64 version);
    event AdapterAuthorized(bytes32 indexed adapterId, address indexed adapter);
    event RouteSelected(bytes32 indexed proposalId, bytes32 indexed snapshotId,
        bytes32 indexed routeDecisionHash, bytes32 relayId, bytes32 adapterId, int256 score);
    event MessageDispatched(bytes32 indexed routeDecisionHash, bytes32 indexed messageId, bytes32 payloadHash);
    event SourceConfirmed(bytes32 indexed routeDecisionHash, bytes32 indexed messageId, bytes32 receiptHash);
    event DestinationExecuted(bytes32 indexed routeDecisionHash, bytes32 indexed messageId, bytes32 receiptHash);
    event DestinationFinalized(bytes32 indexed routeDecisionHash, bytes32 indexed messageId, bytes32 receiptHash);
    event RouteFailed(bytes32 indexed routeDecisionHash, bytes32 indexed messageId, bytes32 failureHash);

    address public immutable owner;
    IntrinsicFourTrustRegistryV1 public immutable registry;
    mapping(bytes32 => Snapshot) public snapshots;
    mapping(bytes32 => address) public authorizedAdapters;
    mapping(bytes32 => RouteBinding) private _routes;

    constructor(address registryAddress) {
        if (registryAddress == address(0)) revert InferenceNotFinalized();
        owner = msg.sender; registry = IntrinsicFourTrustRegistryV1(registryAddress);
    }

    modifier onlyOwner() { if (msg.sender != owner) revert OnlyOwner(); _; }

    function vectorHash(int256[] calldata values) public pure returns (bytes32) {
        return sha256(abi.encode(VECTOR_DOMAIN, values));
    }

    function candidateRecordRoot(Candidate[] calldata candidates) public pure returns (bytes32) {
        if (candidates.length == 0) revert InvalidCandidateMaterial();
        return sha256(abi.encode(candidates));
    }

    function computeSnapshotRoot(bytes32 recordRoot, bytes32 substrateAdapterId, uint64 version,
        uint64 sourceChainId, uint64 destinationChainId, uint64 validFrom,
        uint64 validUntil, uint64 maximumStaleness) public pure returns (bytes32) {
        return sha256(abi.encode(CANDIDATE_ROOT_DOMAIN, recordRoot, substrateAdapterId,
            version, sourceChainId, destinationChainId, validFrom, validUntil, maximumStaleness));
    }

    function authorizeSnapshot(bytes32 snapshotId, Snapshot calldata snapshot) external onlyOwner {
        if (snapshotId == bytes32(0) || snapshot.root == bytes32(0)
            || snapshot.validFrom > snapshot.validUntil || snapshot.maximumStaleness == 0
            || !snapshot.authorized) revert InvalidSnapshot();
        snapshots[snapshotId] = snapshot;
        emit SnapshotAuthorized(snapshotId, snapshot.root, snapshot.version);
    }

    function authorizeAdapter(bytes32 adapterId, address adapter) external onlyOwner {
        if (adapterId == bytes32(0) || adapter == address(0)) revert UnknownAdapter();
        authorizedAdapters[adapterId] = adapter; emit AdapterAuthorized(adapterId, adapter);
    }

    function _utility(Candidate calldata candidate, uint256 index) private pure returns (int256) {
        if (index == 0) return int256(uint256(candidate.securityBps));
        if (index == 1) return int256(10_000 - uint256(candidate.latencyMs >= 2_000 ? 10_000 : candidate.latencyMs * 5));
        if (index == 2) return int256(10_000 - uint256(candidate.costGwei >= 200 ? 10_000 : candidate.costGwei * 50));
        if (index == 3) return int256(10_000 - uint256(candidate.loadBps));
        return int256(uint256(candidate.reliabilityBps));
    }

    function score(Candidate calldata candidate, int256[] calldata weights) public pure returns (int256 result) {
        if (weights.length != 5) revert InvalidWeights(); int256 total;
        for (uint256 index = 0; index < 5; index++) {
            if (weights[index] < 12 * SCALE || weights[index] > 38 * SCALE) revert InvalidWeights();
            total += weights[index]; result += weights[index] * _utility(candidate, index);
        }
        if (total != TOTAL_WEIGHT) revert InvalidWeights(); return result / 1_000_000;
    }

    function _verifySnapshot(bytes32 snapshotId, Candidate[] calldata candidates, uint64 routeEpoch)
        private view returns (Snapshot storage snapshot) {
        snapshot = snapshots[snapshotId];
        if (!snapshot.authorized || routeEpoch < snapshot.validFrom || routeEpoch > snapshot.validUntil) {
            revert InvalidSnapshot();
        }
        bytes32 root = computeSnapshotRoot(candidateRecordRoot(candidates), snapshot.substrateAdapterId,
            snapshot.version, snapshot.sourceChainId, snapshot.destinationChainId,
            snapshot.validFrom, snapshot.validUntil, snapshot.maximumStaleness);
        if (root != snapshot.root) revert InvalidCandidateMaterial();
    }

    function bestScore(bytes32 snapshotId, Candidate[] calldata candidates,
        int256[] calldata weights, uint64 routeEpoch) public view returns (int256 best, uint256 bestIndex) {
        Snapshot storage snapshot = _verifySnapshot(snapshotId, candidates, routeEpoch); bool found;
        for (uint256 index = 0; index < candidates.length; index++) {
            Candidate calldata candidate = candidates[index];
            if (!candidate.eligible || candidate.metricEpoch > routeEpoch
                || routeEpoch - candidate.metricEpoch > snapshot.maximumStaleness) continue;
            int256 value = score(candidate, weights);
            if (!found || value > best || (value == best && candidate.relayId < candidates[bestIndex].relayId)) {
                found = true; best = value; bestIndex = index;
            }
        }
        if (!found) revert NoEligibleCandidate();
    }

    function selectRoute(bytes32 proposalId, bytes32 snapshotId, Candidate[] calldata candidates,
        int256[] calldata currentWeights, int256[] calldata projectedWeights,
        bytes32 expectedRelayId, bytes32 expectedAdapterId)
        external returns (bytes32 routeDecisionHash) {
        IntrinsicFourTrustRegistryV1.DecisionBinding memory b = registry.getDecisionBinding(proposalId);
        if (b.status != IntrinsicFourTrustRegistryV1.Status.Finalized) revert InferenceNotFinalized();
        Snapshot storage snapshot = _verifySnapshot(snapshotId, candidates, b.routeEpoch);
        if (snapshot.root != b.candidateSnapshotRoot || vectorHash(currentWeights) != b.currentWeightHash
            || vectorHash(projectedWeights) != b.projectedWeightHash) revert PolicyBindingMismatch();
        (int256 holdScore,) = bestScore(snapshotId, candidates, currentWeights, b.routeEpoch);
        (int256 proposedScore,) = bestScore(snapshotId, candidates, projectedWeights, b.routeEpoch);
        if (holdScore != b.holdExpectedScore || proposedScore != b.proposedExpectedScore
            || b.accepted != (proposedScore >= holdScore - b.maximumDegradation)) revert PolicyBindingMismatch();
        int256[] calldata selectedWeights = b.accepted ? projectedWeights : currentWeights;
        if (vectorHash(selectedWeights) != b.acceptedWeightHash) revert PolicyBindingMismatch();
        (int256 selectedScore, uint256 selectedIndex) = bestScore(snapshotId, candidates,
            selectedWeights, b.routeEpoch);
        Candidate calldata selected = candidates[selectedIndex];
        if (selected.relayId != expectedRelayId || selected.adapterId != expectedAdapterId) {
            revert WrongRelayOrAdapter();
        }
        if (authorizedAdapters[selected.adapterId] == address(0)) revert UnknownAdapter();
        address selectedAdapter = authorizedAdapters[selected.adapterId];
        routeDecisionHash = sha256(abi.encode(ROUTE_DOMAIN, proposalId, snapshotId,
            b.acceptedWeightHash, selected.relayId, selected.adapterId, selectedAdapter,
            selectedScore, b.routeEpoch));
        if (_routes[routeDecisionHash].status != RouteStatus.None) revert RouteAlreadySelected();
        RouteBinding storage route = _routes[routeDecisionHash];
        route.proposalId = proposalId;
        route.snapshotId = snapshotId;
        route.relayId = selected.relayId;
        route.adapterId = selected.adapterId;
        route.acceptedWeightHash = b.acceptedWeightHash;
        route.adapterAddress = selectedAdapter;
        route.selectedScore = selectedScore;
        route.selectedBy = msg.sender;
        route.status = RouteStatus.Selected;
        emit RouteSelected(proposalId, snapshotId, routeDecisionHash,
            selected.relayId, selected.adapterId, selectedScore);
    }

    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash) external returns (bytes32 messageId) {
        RouteBinding storage route = _routes[routeDecisionHash];
        if (route.status != RouteStatus.Selected || payloadHash == bytes32(0)) revert InvalidRouteStatus();
        if (msg.sender != route.selectedBy) revert UnauthorizedLifecycleCaller();
        address adapter = route.adapterAddress;
        if (adapter == address(0)) revert UnknownAdapter();
        messageId = IIntrinsicFourRelayAdapterV1(adapter).dispatch(routeDecisionHash, payloadHash);
        if (messageId == bytes32(0)) revert InvalidRouteStatus();
        route.messageId = messageId;
        route.payloadHash = payloadHash;
        route.status = RouteStatus.Dispatched;
        emit MessageDispatched(routeDecisionHash, messageId, payloadHash);
    }

    function _adapterRoute(bytes32 routeDecisionHash, RouteStatus expected)
        private view returns (RouteBinding storage route) {
        route = _routes[routeDecisionHash];
        if (route.status != expected) revert InvalidRouteStatus();
        if (msg.sender != route.adapterAddress) revert UnauthorizedLifecycleCaller();
    }

    function confirmSource(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external {
        RouteBinding storage route = _adapterRoute(routeDecisionHash, RouteStatus.Dispatched);
        if (messageId != route.messageId || receiptHash == bytes32(0)) revert InvalidRouteStatus();
        route.sourceReceiptHash = receiptHash;
        route.status = RouteStatus.SourceConfirmed;
        emit SourceConfirmed(routeDecisionHash, messageId, receiptHash);
    }

    function confirmDestinationExecution(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external {
        RouteBinding storage route = _adapterRoute(routeDecisionHash, RouteStatus.SourceConfirmed);
        if (messageId != route.messageId || receiptHash == bytes32(0)) revert InvalidRouteStatus();
        route.destinationReceiptHash = receiptHash;
        route.status = RouteStatus.DestinationExecuted;
        emit DestinationExecuted(routeDecisionHash, messageId, receiptHash);
    }

    function confirmDestinationFinality(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external {
        RouteBinding storage route = _adapterRoute(routeDecisionHash, RouteStatus.DestinationExecuted);
        if (messageId != route.messageId || receiptHash == bytes32(0)) revert InvalidRouteStatus();
        route.finalityReceiptHash = receiptHash;
        route.status = RouteStatus.DestinationFinalized;
        emit DestinationFinalized(routeDecisionHash, messageId, receiptHash);
    }

    function failRoute(bytes32 routeDecisionHash, bytes32 messageId, bytes32 failureHash) external {
        RouteBinding storage route = _routes[routeDecisionHash];
        if (route.status < RouteStatus.Dispatched || route.status >= RouteStatus.DestinationFinalized) {
            revert InvalidRouteStatus();
        }
        if (msg.sender != route.adapterAddress
            || messageId != route.messageId || failureHash == bytes32(0)) revert UnauthorizedLifecycleCaller();
        route.finalityReceiptHash = failureHash;
        route.status = RouteStatus.Failed;
        emit RouteFailed(routeDecisionHash, messageId, failureHash);
    }

    function getRoute(bytes32 routeDecisionHash) external view returns (RouteBinding memory route) {
        route = _routes[routeDecisionHash]; if (route.status == RouteStatus.None) revert InvalidSnapshot();
    }
}

interface IIntrinsicFourLifecycleRouterMockV1 {
    function confirmSource(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function confirmDestinationExecution(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function confirmDestinationFinality(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
}

contract IntrinsicFourRelayAdapterMockV1 {
    uint256 public nonce;

    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash) external returns (bytes32 messageId) {
        messageId = keccak256(abi.encode("INTRINSIC_FOUR_MOCK_MESSAGE_V1", msg.sender,
            routeDecisionHash, payloadHash, nonce++));
    }

    function confirmAll(address router, bytes32 routeDecisionHash, bytes32 messageId) external {
        IIntrinsicFourLifecycleRouterMockV1 target = IIntrinsicFourLifecycleRouterMockV1(router);
        target.confirmSource(routeDecisionHash, messageId, keccak256("source"));
        target.confirmDestinationExecution(routeDecisionHash, messageId, keccak256("destination"));
        target.confirmDestinationFinality(routeDecisionHash, messageId, keccak256("finality"));
    }
}

contract IntrinsicFourAvailabilityAdapterMockV1 {
    bool public available;
    uint256 public nonce;

    error ProviderUnavailable();

    function setAvailable(bool value) external { available = value; }

    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash) external returns (bytes32 messageId) {
        if (!available) revert ProviderUnavailable();
        messageId = keccak256(abi.encode("INTRINSIC_FOUR_RECOVERED_PROVIDER_V1",
            msg.sender, routeDecisionHash, payloadHash, nonce++));
    }
}
