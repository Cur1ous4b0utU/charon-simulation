// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IOptimisticInferenceDecisionV2 {
    function getDecisionBinding(bytes32 proposalId) external view returns (
        uint8 status, bytes32 currentWeightHash, bytes32 projectedWeightHash,
        bytes32 acceptedWeightHash, int256 holdExpectedScore,
        int256 proposedExpectedScore, int256 maximumDegradation, bool accepted
    );
}

interface ICanonicalRelayAdapter {
    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash) external returns (bytes32 messageId);
}

/// @title CanonicalCandidateRouter
/// @notice E2A candidate authorization, causal gate-score recomputation, and deterministic MAUT routing.
contract CanonicalCandidateRouter {
    enum RouteStatus { None, Selected, Dispatched, SourceConfirmed, DestinationExecuted, DestinationFinalized, Failed }
    int256 public constant SCALE = 1_000_000_000;
    int256 public constant TOTAL_WEIGHT = 100_000_000_000;
    bytes32 public constant VECTOR_DOMAIN = keccak256("CHARON_INFERENCE_VECTOR_V1");
    bytes32 public constant CANDIDATE_LEAF_DOMAIN = keccak256("CHARON_E2_CANDIDATE_LEAF_V1");
    bytes32 public constant CANDIDATE_NODE_DOMAIN = keccak256("CHARON_E2_CANDIDATE_NODE_V1");
    bytes32 public constant SNAPSHOT_DOMAIN = keccak256("CHARON_E2_CANDIDATE_SNAPSHOT_V1");
    bytes32 public constant ROUTE_DOMAIN = keccak256("CHARON_E2_ROUTE_V1");

    struct Candidate {
        bytes32 relayId;
        bytes32 adapterId;
        uint32 securityBps;
        uint32 latencyMs;
        uint32 costGwei;
        uint32 loadBps;
        uint32 reliabilityBps;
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
        bytes32 messageId;
        bytes32 payloadHash;
        bytes32 sourceReceiptHash;
        bytes32 destinationReceiptHash;
        bytes32 finalityReceiptHash;
        address selectedBy;
        RouteStatus status;
    }

    error OnlyOwner();
    error InvalidSnapshot();
    error InvalidCandidateMaterial();
    error InvalidWeights();
    error InferenceNotFinalized();
    error PolicyBindingMismatch();
    error NoEligibleCandidate();
    error UnknownAdapter();
    error InvalidRouteStatus();
    error UnauthorizedLifecycleCaller();

    event SnapshotAuthorized(bytes32 indexed snapshotId, bytes32 indexed root, uint64 version);
    event RouteSelected(bytes32 indexed proposalId, bytes32 indexed snapshotId,
        bytes32 indexed relayId, bytes32 adapterId, int256 score, bytes32 routeDecisionHash);
    event AdapterAuthorized(bytes32 indexed adapterId, address indexed adapter);
    event MessageDispatched(bytes32 indexed routeDecisionHash, bytes32 indexed messageId, bytes32 payloadHash);
    event SourceConfirmed(bytes32 indexed routeDecisionHash, bytes32 indexed messageId, bytes32 receiptHash);
    event DestinationExecuted(bytes32 indexed routeDecisionHash, bytes32 indexed messageId, bytes32 receiptHash);
    event DestinationFinalized(bytes32 indexed routeDecisionHash, bytes32 indexed messageId, bytes32 receiptHash);
    event RouteFailed(bytes32 indexed routeDecisionHash, bytes32 indexed messageId, bytes32 failureHash);

    address public immutable owner;
    IOptimisticInferenceDecisionV2 public immutable inferenceRegistry;
    mapping(bytes32 => Snapshot) public snapshots;
    mapping(bytes32 => address) public authorizedAdapters;
    mapping(bytes32 => RouteBinding) private _routes;

    constructor(address registry) {
        if (registry == address(0)) revert InvalidSnapshot();
        owner = msg.sender;
        inferenceRegistry = IOptimisticInferenceDecisionV2(registry);
    }

    modifier onlyOwner() { if (msg.sender != owner) revert OnlyOwner(); _; }

    function vectorHash(int256[] calldata values) public pure returns (bytes32) {
        return sha256(abi.encode(VECTOR_DOMAIN, values));
    }

    function candidateLeaf(Candidate calldata candidate) public pure returns (bytes32) {
        if (candidate.relayId == bytes32(0) || candidate.adapterId == bytes32(0)
            || candidate.securityBps > 10_000 || candidate.loadBps > 10_000
            || candidate.reliabilityBps > 10_000) revert InvalidCandidateMaterial();
        return sha256(abi.encode(CANDIDATE_LEAF_DOMAIN, candidate));
    }

    function candidateRecordRoot(Candidate[] calldata candidates) public pure returns (bytes32) {
        if (candidates.length == 0 || candidates.length > 32) revert InvalidCandidateMaterial();
        bytes32[] memory level = new bytes32[](candidates.length);
        for (uint256 index = 0; index < candidates.length; index++) {
            if (index > 0 && candidates[index - 1].relayId >= candidates[index].relayId) {
                revert InvalidCandidateMaterial();
            }
            level[index] = candidateLeaf(candidates[index]);
        }
        uint256 length = level.length;
        while (length > 1) {
            uint256 nextLength = (length + 1) / 2;
            for (uint256 index = 0; index < nextLength; index++) {
                bytes32 left = level[index * 2];
                bytes32 right = index * 2 + 1 < length ? level[index * 2 + 1] : left;
                level[index] = sha256(abi.encodePacked(CANDIDATE_NODE_DOMAIN, left, right));
            }
            length = nextLength;
        }
        return level[0];
    }

    function computeSnapshotRoot(
        bytes32 recordRoot, bytes32 substrateAdapterId, uint64 version,
        uint64 sourceChainId, uint64 destinationChainId,
        uint64 validFrom, uint64 validUntil, uint64 maximumStaleness
    ) public pure returns (bytes32) {
        return sha256(abi.encode(SNAPSHOT_DOMAIN, recordRoot, substrateAdapterId, version,
            sourceChainId, destinationChainId, validFrom, validUntil, maximumStaleness));
    }

    function authorizeSnapshot(bytes32 snapshotId, Snapshot calldata snapshot) external onlyOwner {
        if (snapshotId == bytes32(0) || snapshot.root == bytes32(0) || snapshot.version == 0
            || snapshot.sourceChainId == snapshot.destinationChainId || snapshot.validFrom > snapshot.validUntil
            || snapshot.maximumStaleness == 0) revert InvalidSnapshot();
        snapshots[snapshotId] = Snapshot(snapshot.root, snapshot.substrateAdapterId, snapshot.version,
            snapshot.sourceChainId, snapshot.destinationChainId, snapshot.validFrom,
            snapshot.validUntil, snapshot.maximumStaleness, true);
        emit SnapshotAuthorized(snapshotId, snapshot.root, snapshot.version);
    }

    function authorizeAdapter(bytes32 adapterId, address adapter) external onlyOwner {
        if (adapterId == bytes32(0) || adapter == address(0)) revert UnknownAdapter();
        authorizedAdapters[adapterId] = adapter;
        emit AdapterAuthorized(adapterId, adapter);
    }

    function _utility(Candidate calldata candidate, uint256 index) private pure returns (int256) {
        if (index == 0) return int256(uint256(candidate.securityBps));
        if (index == 1) return int256(10_000 - uint256(candidate.latencyMs >= 2_000 ? 10_000 : candidate.latencyMs * 5));
        if (index == 2) return int256(10_000 - uint256(candidate.costGwei >= 200 ? 10_000 : candidate.costGwei * 50));
        if (index == 3) return int256(10_000 - uint256(candidate.loadBps));
        return int256(uint256(candidate.reliabilityBps));
    }

    function score(Candidate calldata candidate, int256[] calldata weights) public pure returns (int256 result) {
        if (weights.length != 5) revert InvalidWeights();
        int256 total;
        for (uint256 index = 0; index < 5; index++) {
            if (weights[index] < 12 * SCALE || weights[index] > 38 * SCALE) revert InvalidWeights();
            total += weights[index];
            result += weights[index] * _utility(candidate, index);
        }
        if (total != TOTAL_WEIGHT) revert InvalidWeights();
        return result / 1_000_000;
    }

    function _verifySnapshot(bytes32 snapshotId, Candidate[] calldata candidates, uint64 routeEpoch)
        private view returns (Snapshot storage snapshot) {
        snapshot = snapshots[snapshotId];
        if (!snapshot.authorized || routeEpoch < snapshot.validFrom || routeEpoch > snapshot.validUntil) {
            revert InvalidSnapshot();
        }
        bytes32 recordRoot = candidateRecordRoot(candidates);
        if (computeSnapshotRoot(recordRoot, snapshot.substrateAdapterId, snapshot.version,
            snapshot.sourceChainId, snapshot.destinationChainId, snapshot.validFrom,
            snapshot.validUntil, snapshot.maximumStaleness) != snapshot.root) revert InvalidCandidateMaterial();
    }

    function bestScore(bytes32 snapshotId, Candidate[] calldata candidates,
        int256[] calldata weights, uint64 routeEpoch) public view returns (int256 best, uint256 bestIndex) {
        Snapshot storage snapshot = _verifySnapshot(snapshotId, candidates, routeEpoch);
        bool found;
        for (uint256 index = 0; index < candidates.length; index++) {
            Candidate calldata candidate = candidates[index];
            if (!candidate.eligible || candidate.metricEpoch > routeEpoch
                || routeEpoch - candidate.metricEpoch > snapshot.maximumStaleness) continue;
            int256 candidateScore = score(candidate, weights);
            if (!found || candidateScore > best
                || (candidateScore == best && candidate.relayId < candidates[bestIndex].relayId)) {
                found = true; best = candidateScore; bestIndex = index;
            }
        }
        if (!found) revert NoEligibleCandidate();
    }

    function selectRoute(
        bytes32 proposalId, bytes32 snapshotId, Candidate[] calldata candidates,
        int256[] calldata currentWeights, int256[] calldata projectedWeights, uint64 routeEpoch
    ) external returns (bytes32 relayId, bytes32 adapterId, int256 selectedScore, bytes32 routeDecisionHash) {
        (uint8 status, bytes32 currentHash, bytes32 projectedHash, bytes32 acceptedHash,
            int256 holdScore, int256 proposedScore, int256 degradation, bool accepted) =
            inferenceRegistry.getDecisionBinding(proposalId);
        if (status != 3) revert InferenceNotFinalized();
        if (vectorHash(currentWeights) != currentHash || vectorHash(projectedWeights) != projectedHash) {
            revert PolicyBindingMismatch();
        }
        (int256 recomputedHold,) = bestScore(snapshotId, candidates, currentWeights, routeEpoch);
        (int256 recomputedProposed,) = bestScore(snapshotId, candidates, projectedWeights, routeEpoch);
        if (recomputedHold != holdScore || recomputedProposed != proposedScore
            || accepted != (proposedScore >= holdScore - degradation)) revert PolicyBindingMismatch();
        int256[] calldata routedWeights = accepted ? projectedWeights : currentWeights;
        if (vectorHash(routedWeights) != acceptedHash) revert PolicyBindingMismatch();
        uint256 selectedIndex;
        (selectedScore, selectedIndex) = bestScore(snapshotId, candidates, routedWeights, routeEpoch);
        relayId = candidates[selectedIndex].relayId; adapterId = candidates[selectedIndex].adapterId;
        routeDecisionHash = sha256(abi.encode(ROUTE_DOMAIN, proposalId, snapshotId,
            acceptedHash, relayId, adapterId, selectedScore, routeEpoch));
        RouteBinding storage binding = _routes[routeDecisionHash];
        if (binding.status != RouteStatus.None) revert InvalidRouteStatus();
        binding.proposalId = proposalId; binding.snapshotId = snapshotId;
        binding.relayId = relayId; binding.adapterId = adapterId;
        binding.selectedBy = msg.sender; binding.status = RouteStatus.Selected;
        emit RouteSelected(proposalId, snapshotId, relayId, adapterId, selectedScore, routeDecisionHash);
    }

    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash) external returns (bytes32 messageId) {
        RouteBinding storage binding = _routes[routeDecisionHash];
        if (binding.status != RouteStatus.Selected) revert InvalidRouteStatus();
        if (msg.sender != binding.selectedBy) revert UnauthorizedLifecycleCaller();
        address adapter = authorizedAdapters[binding.adapterId];
        if (adapter == address(0)) revert UnknownAdapter();
        messageId = ICanonicalRelayAdapter(adapter).dispatch(routeDecisionHash, payloadHash);
        if (messageId == bytes32(0)) revert InvalidRouteStatus();
        binding.messageId = messageId; binding.payloadHash = payloadHash;
        binding.status = RouteStatus.Dispatched;
        emit MessageDispatched(routeDecisionHash, messageId, payloadHash);
    }

    function _adapterRoute(bytes32 routeDecisionHash, RouteStatus expected)
        private view returns (RouteBinding storage binding) {
        binding = _routes[routeDecisionHash];
        if (binding.status != expected) revert InvalidRouteStatus();
        if (msg.sender != authorizedAdapters[binding.adapterId]) revert UnauthorizedLifecycleCaller();
    }

    function confirmSource(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external {
        RouteBinding storage binding = _adapterRoute(routeDecisionHash, RouteStatus.Dispatched);
        if (messageId != binding.messageId || receiptHash == bytes32(0)) revert InvalidRouteStatus();
        binding.sourceReceiptHash = receiptHash; binding.status = RouteStatus.SourceConfirmed;
        emit SourceConfirmed(routeDecisionHash, messageId, receiptHash);
    }

    function confirmDestinationExecution(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external {
        RouteBinding storage binding = _adapterRoute(routeDecisionHash, RouteStatus.SourceConfirmed);
        if (messageId != binding.messageId || receiptHash == bytes32(0)) revert InvalidRouteStatus();
        binding.destinationReceiptHash = receiptHash; binding.status = RouteStatus.DestinationExecuted;
        emit DestinationExecuted(routeDecisionHash, messageId, receiptHash);
    }

    function confirmDestinationFinality(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external {
        RouteBinding storage binding = _adapterRoute(routeDecisionHash, RouteStatus.DestinationExecuted);
        if (messageId != binding.messageId || receiptHash == bytes32(0)) revert InvalidRouteStatus();
        binding.finalityReceiptHash = receiptHash; binding.status = RouteStatus.DestinationFinalized;
        emit DestinationFinalized(routeDecisionHash, messageId, receiptHash);
    }

    function failRoute(bytes32 routeDecisionHash, bytes32 messageId, bytes32 failureHash) external {
        RouteBinding storage binding = _routes[routeDecisionHash];
        if (binding.status < RouteStatus.Dispatched || binding.status >= RouteStatus.DestinationFinalized) {
            revert InvalidRouteStatus();
        }
        if (msg.sender != authorizedAdapters[binding.adapterId]
            || messageId != binding.messageId || failureHash == bytes32(0)) revert UnauthorizedLifecycleCaller();
        binding.finalityReceiptHash = failureHash; binding.status = RouteStatus.Failed;
        emit RouteFailed(routeDecisionHash, messageId, failureHash);
    }

    function getRoute(bytes32 routeDecisionHash) external view returns (RouteBinding memory) {
        RouteBinding memory binding = _routes[routeDecisionHash];
        if (binding.status == RouteStatus.None) revert InvalidRouteStatus();
        return binding;
    }
}
