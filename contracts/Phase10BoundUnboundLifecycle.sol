// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice CHARON route-integrity arm for the Phase-10 mechanism ablation.
contract Phase10BoundLifecycle {
    bytes32 public constant BINDING_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_ROUTE_BINDING_PHASE10");

    struct RouteStatement {
        bytes32 modelHash;
        bytes32 actionHash;
        bytes32 acceptedWeightHash;
        bytes32 candidateRoot;
        bytes32 providerHash;
        bytes32 contextHash;
        bytes32 claimedBinding;
    }

    bytes32 public immutable authorizedModelHash;
    bytes32 public immutable authorizedActionHash;
    bytes32 public immutable authorizedAcceptedWeightHash;
    bytes32 public immutable authorizedCandidateRoot;
    bytes32 public immutable authorizedProviderHash;
    mapping(bytes32 => bool) public usedContexts;
    uint256 public acceptedStatements;

    error ModelSubstitution();
    error ActionSubstitution();
    error AcceptedWeightSubstitution();
    error CandidateMutationOrOmission();
    error ProviderSubstitution();
    error InvalidBinding();
    error ContextReplay();

    event RouteAccepted(bytes32 indexed contextHash, bytes32 indexed binding, address indexed caller);

    constructor(bytes32 modelHash, bytes32 actionHash, bytes32 acceptedWeightHash,
        bytes32 candidateRoot, bytes32 providerHash) {
        if (modelHash == bytes32(0) || actionHash == bytes32(0)
            || acceptedWeightHash == bytes32(0) || candidateRoot == bytes32(0)
            || providerHash == bytes32(0)) revert InvalidBinding();
        authorizedModelHash = modelHash;
        authorizedActionHash = actionHash;
        authorizedAcceptedWeightHash = acceptedWeightHash;
        authorizedCandidateRoot = candidateRoot;
        authorizedProviderHash = providerHash;
    }

    function computeBinding(RouteStatement calldata statement) public pure returns (bytes32) {
        return keccak256(abi.encode(BINDING_DOMAIN, statement.modelHash,
            statement.actionHash, statement.acceptedWeightHash,
            statement.candidateRoot, statement.providerHash, statement.contextHash));
    }

    function execute(RouteStatement calldata statement) external returns (bytes32 binding) {
        if (statement.modelHash != authorizedModelHash) revert ModelSubstitution();
        if (statement.actionHash != authorizedActionHash) revert ActionSubstitution();
        if (statement.acceptedWeightHash != authorizedAcceptedWeightHash) revert AcceptedWeightSubstitution();
        if (statement.candidateRoot != authorizedCandidateRoot) revert CandidateMutationOrOmission();
        if (statement.providerHash != authorizedProviderHash) revert ProviderSubstitution();
        binding = computeBinding(statement);
        if (statement.claimedBinding != binding) revert InvalidBinding();
        if (usedContexts[statement.contextHash]) revert ContextReplay();
        usedContexts[statement.contextHash] = true;
        acceptedStatements += 1;
        emit RouteAccepted(statement.contextHash, binding, msg.sender);
    }
}

/// @notice Property-ablation arm that intentionally omits all route bindings.
/// @dev This is not a reproduction of any external system's claimed security.
contract Phase10UnboundLifecycle {
    struct RouteStatement {
        bytes32 modelHash;
        bytes32 actionHash;
        bytes32 acceptedWeightHash;
        bytes32 candidateRoot;
        bytes32 providerHash;
        bytes32 contextHash;
        bytes32 claimedBinding;
    }

    uint256 public acceptedStatements;
    event RouteAccepted(bytes32 indexed contextHash, bytes32 indexed callerSuppliedBinding, address indexed caller);

    function execute(RouteStatement calldata statement) external returns (bytes32 callerSuppliedBinding) {
        acceptedStatements += 1;
        callerSuppliedBinding = statement.claimedBinding;
        emit RouteAccepted(statement.contextHash, callerSuppliedBinding, msg.sender);
    }
}

