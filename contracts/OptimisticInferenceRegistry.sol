// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./FixedPointInferenceVerifier.sol";

/// @title OptimisticInferenceRegistry
/// @notice Bonded challenge lifecycle for CHARON canonical fixed-point actor inference.
/// @dev Revision 1 verifies neuron arithmetic and final tanh only. DA and MAUT projection
///      verification are separate mandatory gates before a complete trust-closure claim.
contract OptimisticInferenceRegistry {
    enum Status { None, Pending, Rejected, Finalized }

    struct ProposalInput {
        bytes32 canonicalModelCommitment;
        bytes32 canonicalInferenceHash;
        bytes32 contextualInferenceHash;
        bytes32 observationVectorHash;
        bytes32[3] layerOutputHashes;
        bytes32 actionVectorHash;
        bytes32 dataAvailabilityArtifactHash;
    }

    struct Proposal {
        address proposer;
        Status status;
        uint64 proposedAtBlock;
        uint64 challengeDeadlineBlock;
        uint256 bond;
        bytes32 canonicalModelCommitment;
        bytes32 modelNeuronRoot;
        bytes32 canonicalInferenceHash;
        bytes32 contextualInferenceHash;
        bytes32 observationVectorHash;
        bytes32[3] layerOutputHashes;
        bytes32 actionVectorHash;
        bytes32 dataAvailabilityArtifactHash;
    }

    error OnlyOwner();
    error ZeroAddress();
    error InvalidBond();
    error UnknownModel();
    error StatementAlreadyUsed();
    error UnknownProposal();
    error InvalidStatus();
    error ChallengeWindowClosed();
    error ChallengeWindowOpen();
    error NothingToWithdraw();
    error WithdrawalFailed();

    event ModelAuthorized(bytes32 indexed canonicalModelCommitment, bytes32 indexed modelNeuronRoot);
    event InferenceProposed(bytes32 indexed proposalId, bytes32 indexed contextualInferenceHash,
        bytes32 indexed canonicalModelCommitment, address proposer, uint64 challengeDeadlineBlock);
    event InferenceChallenged(bytes32 indexed proposalId, address indexed challenger,
        uint8 challengeType, bool fraudulent);
    event InferenceFinalized(bytes32 indexed proposalId, bytes32 indexed contextualInferenceHash);
    event CreditWithdrawn(address indexed account, uint256 amount);

    address public immutable owner;
    FixedPointInferenceVerifier public immutable verifier;
    uint256 public immutable proposerBond;
    uint256 public immutable challengerBond;
    uint64 public immutable challengeWindowBlocks;
    uint256 public nextNonce;

    mapping(bytes32 => bytes32) public authorizedModelRoots;
    mapping(bytes32 => bool) public usedContextualInferenceHashes;
    mapping(bytes32 => Proposal) private _proposals;
    mapping(address => uint256) public credits;

    constructor(
        address verifierAddress,
        uint256 proposerBondWei,
        uint256 challengerBondWei,
        uint64 challengeBlocks
    ) {
        if (verifierAddress == address(0)) revert ZeroAddress();
        if (proposerBondWei == 0 || challengerBondWei == 0 || challengeBlocks == 0) revert InvalidBond();
        owner = msg.sender;
        verifier = FixedPointInferenceVerifier(verifierAddress);
        proposerBond = proposerBondWei;
        challengerBond = challengerBondWei;
        challengeWindowBlocks = challengeBlocks;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    function authorizeModel(bytes32 canonicalModelCommitment, bytes32 modelNeuronRoot) external onlyOwner {
        if (canonicalModelCommitment == bytes32(0) || modelNeuronRoot == bytes32(0)) revert UnknownModel();
        authorizedModelRoots[canonicalModelCommitment] = modelNeuronRoot;
        emit ModelAuthorized(canonicalModelCommitment, modelNeuronRoot);
    }

    function propose(ProposalInput calldata input) external payable returns (bytes32 proposalId) {
        if (msg.value != proposerBond) revert InvalidBond();
        bytes32 modelRoot = authorizedModelRoots[input.canonicalModelCommitment];
        if (modelRoot == bytes32(0)) revert UnknownModel();
        if (usedContextualInferenceHashes[input.contextualInferenceHash]) revert StatementAlreadyUsed();
        usedContextualInferenceHashes[input.contextualInferenceHash] = true;
        proposalId = keccak256(abi.encode(
            "CHARON_OPTIMISTIC_INFERENCE_PROPOSAL_V1",
            block.chainid,
            address(this),
            msg.sender,
            nextNonce++,
            input.contextualInferenceHash
        ));
        Proposal storage proposal = _proposals[proposalId];
        proposal.proposer = msg.sender;
        proposal.status = Status.Pending;
        proposal.proposedAtBlock = uint64(block.number);
        proposal.challengeDeadlineBlock = uint64(block.number) + challengeWindowBlocks;
        proposal.bond = msg.value;
        proposal.canonicalModelCommitment = input.canonicalModelCommitment;
        proposal.modelNeuronRoot = modelRoot;
        proposal.canonicalInferenceHash = input.canonicalInferenceHash;
        proposal.contextualInferenceHash = input.contextualInferenceHash;
        proposal.observationVectorHash = input.observationVectorHash;
        proposal.layerOutputHashes = input.layerOutputHashes;
        proposal.actionVectorHash = input.actionVectorHash;
        proposal.dataAvailabilityArtifactHash = input.dataAvailabilityArtifactHash;
        emit InferenceProposed(proposalId, input.contextualInferenceHash,
            input.canonicalModelCommitment, msg.sender, proposal.challengeDeadlineBlock);
    }

    function challengeNeuron(
        bytes32 proposalId,
        FixedPointInferenceVerifier.NeuronChallenge calldata challenge
    ) external payable returns (bool fraudulent) {
        Proposal storage proposal = _pendingChallenge(proposalId);
        if (challenge.layerIndex > 2) revert FixedPointInferenceVerifier.InvalidLayer();
        bytes32 inputHash = challenge.layerIndex == 0
            ? proposal.observationVectorHash : proposal.layerOutputHashes[challenge.layerIndex - 1];
        bytes32 outputHash = proposal.layerOutputHashes[challenge.layerIndex];
        fraudulent = verifier.adjudicateNeuron(proposal.modelNeuronRoot, inputHash, outputHash, challenge);
        _settleChallenge(proposalId, proposal, fraudulent, 1);
    }

    function challengeAction(
        bytes32 proposalId,
        int256[] calldata linearOutput,
        int256[] calldata action
    ) external payable returns (bool fraudulent) {
        Proposal storage proposal = _pendingChallenge(proposalId);
        fraudulent = verifier.adjudicateAction(proposal.layerOutputHashes[2],
            proposal.actionVectorHash, linearOutput, action);
        _settleChallenge(proposalId, proposal, fraudulent, 2);
    }

    function _pendingChallenge(bytes32 proposalId) private view returns (Proposal storage proposal) {
        proposal = _proposals[proposalId];
        if (proposal.status == Status.None) revert UnknownProposal();
        if (proposal.status != Status.Pending) revert InvalidStatus();
        if (block.number > proposal.challengeDeadlineBlock) revert ChallengeWindowClosed();
        if (msg.value != challengerBond) revert InvalidBond();
    }

    function _settleChallenge(
        bytes32 proposalId,
        Proposal storage proposal,
        bool fraudulent,
        uint8 challengeType
    ) private {
        if (fraudulent) {
            proposal.status = Status.Rejected;
            uint256 reward = proposal.bond + msg.value;
            proposal.bond = 0;
            credits[msg.sender] += reward;
        } else {
            credits[proposal.proposer] += msg.value;
        }
        emit InferenceChallenged(proposalId, msg.sender, challengeType, fraudulent);
    }

    function finalize(bytes32 proposalId) external {
        Proposal storage proposal = _proposals[proposalId];
        if (proposal.status == Status.None) revert UnknownProposal();
        if (proposal.status != Status.Pending) revert InvalidStatus();
        if (block.number <= proposal.challengeDeadlineBlock) revert ChallengeWindowOpen();
        proposal.status = Status.Finalized;
        uint256 refund = proposal.bond;
        proposal.bond = 0;
        credits[proposal.proposer] += refund;
        emit InferenceFinalized(proposalId, proposal.contextualInferenceHash);
    }

    function getProposal(bytes32 proposalId) external view returns (Proposal memory) {
        Proposal memory result = _proposals[proposalId];
        if (result.status == Status.None) revert UnknownProposal();
        return result;
    }

    function withdraw() external {
        uint256 amount = credits[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        credits[msg.sender] = 0;
        (bool success,) = payable(msg.sender).call{value: amount}("");
        if (!success) revert WithdrawalFailed();
        emit CreditWithdrawn(msg.sender, amount);
    }
}
