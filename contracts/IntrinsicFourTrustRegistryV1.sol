// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./IntrinsicFourTrustVerifierV1.sol";

/// @title IntrinsicFourTrustRegistryV1
/// @notice Optimistic intrinsic-four statement registry with replay protection and reveal-or-slash DA.
contract IntrinsicFourTrustRegistryV1 {
    enum Status { None, Pending, Rejected, Finalized }
    enum AvailabilityStatus { None, Pending, Responded, Expired }

    uint32 public constant DATA_CHUNK_SIZE = 1024;
    bytes32 public constant INFERENCE_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_INFERENCE_V1");
    bytes32 public constant CONTEXT_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_CONTEXT_V1");
    bytes32 public constant DA_CHUNK_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_DA_CHUNK_V1");
    bytes32 public constant DA_NODE_DOMAIN = keccak256("CHARON_INTRINSIC_FOUR_DA_NODE_V1");

    struct ProposalInput {
        bytes32 canonicalModelCommitment;
        bytes32 modelBindingHash;
        bytes32 canonicalInferenceHash;
        bytes32 contextualInferenceHash;
        bytes32 contextNonce;
        bytes32 observationHash;
        bytes32[3] layerOutputHashes;
        bytes32 rawActionHash;
        bytes32 centeredActionHash;
        bytes32 currentWeightHash;
        bytes32 projectedWeightHash;
        bytes32 acceptedWeightHash;
        int256 holdExpectedScore;
        int256 proposedExpectedScore;
        int256 maximumDegradation;
        bool accepted;
        bytes32 candidateSnapshotRoot;
        uint64 routeEpoch;
        bytes32 dataArtifactHash;
        bytes32 dataChunkRoot;
        uint32 dataChunkCount;
        uint32 dataByteLength;
    }

    struct Proposal {
        address proposer;
        Status status;
        uint64 challengeDeadlineBlock;
        uint256 bond;
        bytes32 canonicalModelCommitment;
        bytes32 modelNeuronRoot;
        bytes32 modelBindingHash;
        bytes32 canonicalInferenceHash;
        bytes32 contextualInferenceHash;
        bytes32 observationHash;
        bytes32[3] layerOutputHashes;
        bytes32 rawActionHash;
        bytes32 centeredActionHash;
        bytes32 currentWeightHash;
        bytes32 projectedWeightHash;
        bytes32 acceptedWeightHash;
        int256 holdExpectedScore;
        int256 proposedExpectedScore;
        int256 maximumDegradation;
        bool accepted;
        bytes32 candidateSnapshotRoot;
        uint64 routeEpoch;
        bytes32 dataArtifactHash;
        bytes32 dataChunkRoot;
        uint32 dataChunkCount;
        uint32 dataByteLength;
        bytes32 activeAvailabilityChallenge;
    }

    struct DecisionBinding {
        Status status;
        bytes32 modelBindingHash;
        bytes32 currentWeightHash;
        bytes32 projectedWeightHash;
        bytes32 acceptedWeightHash;
        int256 holdExpectedScore;
        int256 proposedExpectedScore;
        int256 maximumDegradation;
        bool accepted;
        bytes32 candidateSnapshotRoot;
        uint64 routeEpoch;
    }

    struct AvailabilityChallenge {
        address challenger;
        AvailabilityStatus status;
        uint64 responseDeadlineBlock;
        uint32 chunkIndex;
        uint256 bond;
    }

    error OnlyOwner();
    error OnlyProposer();
    error UnknownModel();
    error InvalidModelBinding();
    error InvalidStatement();
    error StatementAlreadyUsed();
    error InvalidBond();
    error UnknownProposal();
    error InvalidStatus();
    error ChallengeWindowClosed();
    error ChallengeWindowOpen();
    error AvailabilityPending();
    error InvalidAvailability();
    error ResponseWindowOpen();
    error ResponseWindowClosed();
    error InvalidChunkProof();
    error NothingToWithdraw();
    error WithdrawalFailed();

    event ModelAuthorized(bytes32 indexed canonicalModelCommitment, bytes32 indexed modelBindingHash,
        bytes32 indexed modelNeuronRoot);
    event StatementProposed(bytes32 indexed proposalId, bytes32 indexed canonicalInferenceHash,
        bytes32 indexed contextualInferenceHash, address proposer);
    event StatementChallenged(bytes32 indexed proposalId, uint8 indexed challengeType,
        address indexed challenger, bool fraudulent);
    event AvailabilityRequested(bytes32 indexed proposalId, bytes32 indexed challengeId,
        address indexed challenger, uint32 chunkIndex, uint64 responseDeadlineBlock);
    event AvailabilityRevealed(bytes32 indexed proposalId, bytes32 indexed challengeId, uint32 chunkIndex);
    event AvailabilitySlashed(bytes32 indexed proposalId, bytes32 indexed challengeId, uint32 chunkIndex);
    event StatementFinalized(bytes32 indexed proposalId, bytes32 indexed contextualInferenceHash);

    address public immutable owner;
    IntrinsicFourTrustVerifierV1 public immutable verifier;
    uint256 public immutable proposerBond;
    uint256 public immutable challengerBond;
    uint64 public immutable challengeWindowBlocks;
    uint64 public immutable availabilityResponseBlocks;
    uint256 public nextProposalNonce;

    mapping(bytes32 => bytes32) public authorizedModelRoots;
    mapping(bytes32 => bytes32) public authorizedModelBindings;
    mapping(bytes32 => bool) public usedContextualInferenceHashes;
    mapping(bytes32 => Proposal) private _proposals;
    mapping(bytes32 => AvailabilityChallenge) private _availabilityChallenges;
    mapping(address => uint256) public credits;

    constructor(address verifierAddress, uint256 proposerBondWei, uint256 challengerBondWei,
        uint64 challengeBlocks, uint64 responseBlocks) {
        if (verifierAddress == address(0) || proposerBondWei == 0 || challengerBondWei == 0
            || challengeBlocks == 0 || responseBlocks == 0 || responseBlocks >= challengeBlocks) revert InvalidBond();
        owner = msg.sender; verifier = IntrinsicFourTrustVerifierV1(verifierAddress);
        proposerBond = proposerBondWei; challengerBond = challengerBondWei;
        challengeWindowBlocks = challengeBlocks; availabilityResponseBlocks = responseBlocks;
    }

    modifier onlyOwner() { if (msg.sender != owner) revert OnlyOwner(); _; }

    function authorizeModel(bytes32 canonicalModelCommitment, bytes32 modelNeuronRoot,
        bytes32 modelBindingHash) external onlyOwner {
        if (canonicalModelCommitment == bytes32(0) || modelNeuronRoot == bytes32(0)) revert UnknownModel();
        if (verifier.modelBindingHash(canonicalModelCommitment, modelNeuronRoot) != modelBindingHash) {
            revert InvalidModelBinding();
        }
        authorizedModelRoots[canonicalModelCommitment] = modelNeuronRoot;
        authorizedModelBindings[canonicalModelCommitment] = modelBindingHash;
        emit ModelAuthorized(canonicalModelCommitment, modelBindingHash, modelNeuronRoot);
    }

    function computeCanonicalInferenceHash(ProposalInput calldata input) public pure returns (bytes32) {
        return sha256(abi.encode(INFERENCE_DOMAIN, input.canonicalModelCommitment,
            input.modelBindingHash, input.observationHash, input.layerOutputHashes,
            input.rawActionHash, input.centeredActionHash, input.currentWeightHash,
            input.projectedWeightHash, input.acceptedWeightHash, input.holdExpectedScore,
            input.proposedExpectedScore, input.maximumDegradation, input.accepted,
            input.candidateSnapshotRoot, input.routeEpoch));
    }

    function computeContextualInferenceHash(bytes32 canonicalHash, bytes32 contextNonce)
        public view returns (bytes32) {
        return sha256(abi.encode(CONTEXT_DOMAIN, block.chainid, address(this), canonicalHash, contextNonce));
    }

    function propose(ProposalInput calldata input) external payable returns (bytes32 proposalId) {
        if (msg.value != proposerBond) revert InvalidBond();
        bytes32 root = authorizedModelRoots[input.canonicalModelCommitment];
        if (root == bytes32(0)) revert UnknownModel();
        if (authorizedModelBindings[input.canonicalModelCommitment] != input.modelBindingHash) {
            revert InvalidModelBinding();
        }
        if (input.canonicalInferenceHash != computeCanonicalInferenceHash(input)
            || input.contextualInferenceHash != computeContextualInferenceHash(
                input.canonicalInferenceHash, input.contextNonce)
            || input.candidateSnapshotRoot == bytes32(0) || input.routeEpoch == 0) revert InvalidStatement();
        if (usedContextualInferenceHashes[input.contextualInferenceHash]) revert StatementAlreadyUsed();
        if (input.maximumDegradation < 0 || input.dataArtifactHash == bytes32(0)
            || input.dataChunkRoot == bytes32(0) || input.dataChunkCount == 0
            || input.dataByteLength == 0 || uint256(input.dataChunkCount)
                != (uint256(input.dataByteLength) + DATA_CHUNK_SIZE - 1) / DATA_CHUNK_SIZE) {
            revert InvalidAvailability();
        }
        usedContextualInferenceHashes[input.contextualInferenceHash] = true;
        proposalId = keccak256(abi.encode("CHARON_INTRINSIC_FOUR_PROPOSAL_V1",
            block.chainid, address(this), msg.sender, nextProposalNonce++, input.contextualInferenceHash));
        Proposal storage p = _proposals[proposalId];
        p.proposer = msg.sender; p.status = Status.Pending;
        p.challengeDeadlineBlock = uint64(block.number) + challengeWindowBlocks; p.bond = msg.value;
        p.canonicalModelCommitment = input.canonicalModelCommitment; p.modelNeuronRoot = root;
        p.modelBindingHash = input.modelBindingHash; p.canonicalInferenceHash = input.canonicalInferenceHash;
        p.contextualInferenceHash = input.contextualInferenceHash; p.observationHash = input.observationHash;
        p.layerOutputHashes = input.layerOutputHashes; p.rawActionHash = input.rawActionHash;
        p.centeredActionHash = input.centeredActionHash; p.currentWeightHash = input.currentWeightHash;
        p.projectedWeightHash = input.projectedWeightHash; p.acceptedWeightHash = input.acceptedWeightHash;
        p.holdExpectedScore = input.holdExpectedScore; p.proposedExpectedScore = input.proposedExpectedScore;
        p.maximumDegradation = input.maximumDegradation; p.accepted = input.accepted;
        p.candidateSnapshotRoot = input.candidateSnapshotRoot; p.routeEpoch = input.routeEpoch;
        p.dataArtifactHash = input.dataArtifactHash; p.dataChunkRoot = input.dataChunkRoot;
        p.dataChunkCount = input.dataChunkCount; p.dataByteLength = input.dataByteLength;
        emit StatementProposed(proposalId, input.canonicalInferenceHash,
            input.contextualInferenceHash, msg.sender);
    }

    function _pending(bytes32 proposalId) private view returns (Proposal storage p) {
        p = _proposals[proposalId];
        if (p.status == Status.None) revert UnknownProposal();
        if (p.status != Status.Pending) revert InvalidStatus();
        if (block.number > p.challengeDeadlineBlock) revert ChallengeWindowClosed();
    }

    function _resolveChallenge(bytes32 proposalId, Proposal storage p,
        uint8 challengeType, bool fraudulent) private {
        if (fraudulent) {
            p.status = Status.Rejected; uint256 payout = p.bond + msg.value; p.bond = 0;
            credits[msg.sender] += payout;
        } else credits[p.proposer] += msg.value;
        emit StatementChallenged(proposalId, challengeType, msg.sender, fraudulent);
    }

    function challengeNeuron(bytes32 proposalId, IntrinsicFourTrustVerifierV1.NeuronChallenge calldata c)
        external payable returns (bool fraudulent) {
        if (msg.value != challengerBond) revert InvalidBond(); Proposal storage p = _pending(proposalId);
        fraudulent = verifier.adjudicateNeuron(p.modelNeuronRoot,
            c.layerIndex == 0 ? p.observationHash : p.layerOutputHashes[c.layerIndex - 1],
            p.layerOutputHashes[c.layerIndex], c);
        _resolveChallenge(proposalId, p, 1, fraudulent);
    }

    function challengeAction(bytes32 proposalId, IntrinsicFourTrustVerifierV1.ActionChallenge calldata c)
        external payable returns (bool fraudulent) {
        if (msg.value != challengerBond) revert InvalidBond(); Proposal storage p = _pending(proposalId);
        fraudulent = verifier.adjudicateAction(p.layerOutputHashes[2], p.rawActionHash,
            p.centeredActionHash, c); _resolveChallenge(proposalId, p, 2, fraudulent);
    }

    function challengePolicy(bytes32 proposalId, IntrinsicFourTrustVerifierV1.PolicyChallenge calldata c)
        external payable returns (bool fraudulent) {
        if (msg.value != challengerBond) revert InvalidBond(); Proposal storage p = _pending(proposalId);
        fraudulent = verifier.adjudicatePolicy(p.currentWeightHash, p.rawActionHash,
            p.centeredActionHash, p.projectedWeightHash, p.acceptedWeightHash,
            p.holdExpectedScore, p.proposedExpectedScore, p.maximumDegradation, p.accepted, c);
        _resolveChallenge(proposalId, p, 3, fraudulent);
    }

    function requestAvailability(bytes32 proposalId, uint32 chunkIndex)
        external payable returns (bytes32 challengeId) {
        if (msg.value != challengerBond) revert InvalidBond(); Proposal storage p = _pending(proposalId);
        if (p.activeAvailabilityChallenge != bytes32(0) || chunkIndex >= p.dataChunkCount) {
            revert InvalidAvailability();
        }
        challengeId = keccak256(abi.encode("CHARON_INTRINSIC_FOUR_DA_REQUEST_V1",
            proposalId, msg.sender, chunkIndex, p.contextualInferenceHash));
        AvailabilityChallenge storage c = _availabilityChallenges[challengeId];
        c.challenger = msg.sender; c.status = AvailabilityStatus.Pending;
        c.responseDeadlineBlock = uint64(block.number) + availabilityResponseBlocks;
        c.chunkIndex = chunkIndex; c.bond = msg.value; p.activeAvailabilityChallenge = challengeId;
        emit AvailabilityRequested(proposalId, challengeId, msg.sender, chunkIndex, c.responseDeadlineBlock);
    }

    function _daNode(bytes32 left, bytes32 right) private pure returns (bytes32) {
        return sha256(abi.encodePacked(DA_NODE_DOMAIN, left, right));
    }

    function respondAvailability(bytes32 proposalId, bytes32 challengeId,
        bytes calldata chunk, bytes32[] calldata proof) external {
        Proposal storage p = _proposals[proposalId]; AvailabilityChallenge storage c = _availabilityChallenges[challengeId];
        if (p.status != Status.Pending || p.activeAvailabilityChallenge != challengeId
            || c.status != AvailabilityStatus.Pending) revert InvalidStatus();
        if (msg.sender != p.proposer) revert OnlyProposer();
        if (block.number > c.responseDeadlineBlock) revert ResponseWindowClosed();
        uint256 expectedLength = c.chunkIndex + 1 == p.dataChunkCount
            ? uint256(p.dataByteLength) - uint256(c.chunkIndex) * DATA_CHUNK_SIZE : DATA_CHUNK_SIZE;
        if (chunk.length != expectedLength) revert InvalidChunkProof();
        bytes32 computed = sha256(abi.encode(DA_CHUNK_DOMAIN, c.chunkIndex, chunk)); uint256 cursor = c.chunkIndex;
        for (uint256 index = 0; index < proof.length; index++) {
            computed = (cursor & 1) == 0 ? _daNode(computed, proof[index]) : _daNode(proof[index], computed);
            cursor >>= 1;
        }
        if (computed != p.dataChunkRoot) revert InvalidChunkProof();
        c.status = AvailabilityStatus.Responded; p.activeAvailabilityChallenge = bytes32(0);
        credits[c.challenger] += c.bond; c.bond = 0;
        emit AvailabilityRevealed(proposalId, challengeId, c.chunkIndex);
    }

    function expireAvailability(bytes32 proposalId, bytes32 challengeId) external {
        Proposal storage p = _proposals[proposalId]; AvailabilityChallenge storage c = _availabilityChallenges[challengeId];
        if (p.status != Status.Pending || p.activeAvailabilityChallenge != challengeId
            || c.status != AvailabilityStatus.Pending) revert InvalidStatus();
        if (block.number <= c.responseDeadlineBlock) revert ResponseWindowOpen();
        c.status = AvailabilityStatus.Expired; p.activeAvailabilityChallenge = bytes32(0); p.status = Status.Rejected;
        uint256 payout = p.bond + c.bond; p.bond = 0; c.bond = 0; credits[c.challenger] += payout;
        emit AvailabilitySlashed(proposalId, challengeId, c.chunkIndex);
    }

    function finalize(bytes32 proposalId) external {
        Proposal storage p = _proposals[proposalId];
        if (p.status == Status.None) revert UnknownProposal();
        if (p.status != Status.Pending) revert InvalidStatus();
        if (block.number <= p.challengeDeadlineBlock) revert ChallengeWindowOpen();
        if (p.activeAvailabilityChallenge != bytes32(0)) revert AvailabilityPending();
        p.status = Status.Finalized; credits[p.proposer] += p.bond; p.bond = 0;
        emit StatementFinalized(proposalId, p.contextualInferenceHash);
    }

    function getProposal(bytes32 proposalId) external view returns (Proposal memory) {
        Proposal memory p = _proposals[proposalId]; if (p.status == Status.None) revert UnknownProposal(); return p;
    }

    function getDecisionBinding(bytes32 proposalId) external view returns (DecisionBinding memory b) {
        Proposal storage p = _proposals[proposalId]; if (p.status == Status.None) revert UnknownProposal();
        b = DecisionBinding(p.status, p.modelBindingHash, p.currentWeightHash,
            p.projectedWeightHash, p.acceptedWeightHash, p.holdExpectedScore,
            p.proposedExpectedScore, p.maximumDegradation, p.accepted,
            p.candidateSnapshotRoot, p.routeEpoch);
    }

    function withdraw() external {
        uint256 amount = credits[msg.sender]; if (amount == 0) revert NothingToWithdraw();
        credits[msg.sender] = 0; (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert WithdrawalFailed();
    }
}
