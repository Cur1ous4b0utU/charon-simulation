// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./FixedPointInferenceVerifier.sol";
import "./FixedPointPolicyVerifier.sol";

/// @title OptimisticInferenceRegistryV2
/// @notice Optimistic fixed inference with canonical policy transition and reveal-or-slash DA.
contract OptimisticInferenceRegistryV2 {
    enum Status { None, Pending, Rejected, Finalized }
    enum AvailabilityStatus { None, Pending, Responded, Expired }

    uint32 public constant DATA_CHUNK_SIZE = 1024;
    uint8 public constant DATA_OBSERVATION = 0;
    uint8 public constant DATA_LAYER_0 = 1;
    uint8 public constant DATA_LAYER_1 = 2;
    uint8 public constant DATA_LAYER_2 = 3;
    uint8 public constant DATA_ACTION = 4;
    uint8 public constant DATA_MODEL_NEURON = 5;
    uint8 public constant DATA_GENERIC_CHUNK = 6;
    uint8 public constant DATA_CURRENT_WEIGHTS = 7;
    uint8 public constant DATA_PROJECTED_WEIGHTS = 8;
    uint8 public constant DATA_ACCEPTED_WEIGHTS = 9;
    bytes32 public constant DA_CHUNK_DOMAIN = keccak256("CHARON_INFERENCE_DA_CHUNK_V1");
    bytes32 public constant DA_NODE_DOMAIN = keccak256("CHARON_INFERENCE_DA_NODE_V1");

    struct ProposalInput {
        bytes32 canonicalModelCommitment;
        bytes32 canonicalInferenceHash;
        bytes32 contextualInferenceHash;
        bytes32 observationVectorHash;
        bytes32[3] layerOutputHashes;
        bytes32 actionVectorHash;
        bytes32 currentWeightHash;
        bytes32 projectedWeightHash;
        bytes32 acceptedWeightHash;
        int256 holdExpectedScore;
        int256 proposedExpectedScore;
        int256 maximumDegradation;
        bool accepted;
        bytes32 dataArtifactHash;
        bytes32 dataChunkRoot;
        uint32 dataChunkCount;
        uint32 dataByteLength;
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
        bytes32 currentWeightHash;
        bytes32 projectedWeightHash;
        bytes32 acceptedWeightHash;
        int256 holdExpectedScore;
        int256 proposedExpectedScore;
        int256 maximumDegradation;
        bool accepted;
        bytes32 dataArtifactHash;
        bytes32 dataChunkRoot;
        uint32 dataChunkCount;
        uint32 dataByteLength;
        bytes32 activeAvailabilityChallenge;
    }

    struct AvailabilityChallenge {
        address challenger;
        AvailabilityStatus status;
        uint64 responseDeadlineBlock;
        uint32 chunkIndex;
        uint8 dataKind;
        uint8 layerIndex;
        uint16 neuronIndex;
        uint256 modelLeafIndex;
        uint256 bond;
    }

    error OnlyOwner();
    error OnlyProposer();
    error ZeroAddress();
    error InvalidBond();
    error UnknownModel();
    error StatementAlreadyUsed();
    error UnknownProposal();
    error InvalidStatus();
    error ChallengeWindowClosed();
    error ChallengeWindowOpen();
    error InvalidDataAvailability();
    error AvailabilityPending();
    error UnknownAvailabilityChallenge();
    error ResponseWindowOpen();
    error ResponseWindowClosed();
    error InvalidChunkProof();
    error NothingToWithdraw();
    error WithdrawalFailed();

    event ModelAuthorized(bytes32 indexed canonicalModelCommitment, bytes32 indexed modelNeuronRoot);
    event InferenceProposed(bytes32 indexed proposalId, bytes32 indexed contextualInferenceHash,
        bytes32 indexed canonicalModelCommitment, address proposer, uint64 challengeDeadlineBlock);
    event InferenceChallenged(bytes32 indexed proposalId, address indexed challenger,
        uint8 challengeType, bool fraudulent);
    event AvailabilityRequested(bytes32 indexed proposalId, bytes32 indexed challengeId,
        address indexed challenger, uint32 chunkIndex, uint64 responseDeadlineBlock);
    event AvailabilityResponded(bytes32 indexed proposalId, bytes32 indexed challengeId, uint32 chunkIndex);
    event AvailabilityExpired(bytes32 indexed proposalId, bytes32 indexed challengeId, uint32 chunkIndex);
    event SemanticAvailabilityRequested(bytes32 indexed proposalId, bytes32 indexed challengeId,
        uint8 dataKind, uint8 layerIndex, uint16 neuronIndex, uint256 modelLeafIndex);
    event InferenceFinalized(bytes32 indexed proposalId, bytes32 indexed contextualInferenceHash);
    event CreditWithdrawn(address indexed account, uint256 amount);

    address public immutable owner;
    FixedPointInferenceVerifier public immutable inferenceVerifier;
    FixedPointPolicyVerifier public immutable policyVerifier;
    uint256 public immutable proposerBond;
    uint256 public immutable challengerBond;
    uint64 public immutable challengeWindowBlocks;
    uint64 public immutable availabilityResponseBlocks;
    uint256 public nextNonce;

    mapping(bytes32 => bytes32) public authorizedModelRoots;
    mapping(bytes32 => bool) public usedContextualInferenceHashes;
    mapping(bytes32 => Proposal) private _proposals;
    mapping(bytes32 => AvailabilityChallenge) private _availabilityChallenges;
    mapping(address => uint256) public credits;

    constructor(
        address inferenceVerifierAddress,
        address policyVerifierAddress,
        uint256 proposerBondWei,
        uint256 challengerBondWei,
        uint64 challengeBlocks,
        uint64 responseBlocks
    ) {
        if (inferenceVerifierAddress == address(0) || policyVerifierAddress == address(0)) revert ZeroAddress();
        if (proposerBondWei == 0 || challengerBondWei == 0 || challengeBlocks == 0
            || responseBlocks == 0 || responseBlocks >= challengeBlocks) revert InvalidBond();
        owner = msg.sender;
        inferenceVerifier = FixedPointInferenceVerifier(inferenceVerifierAddress);
        policyVerifier = FixedPointPolicyVerifier(policyVerifierAddress);
        proposerBond = proposerBondWei;
        challengerBond = challengerBondWei;
        challengeWindowBlocks = challengeBlocks;
        availabilityResponseBlocks = responseBlocks;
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
        if (input.dataArtifactHash == bytes32(0) || input.dataChunkRoot == bytes32(0)
            || input.dataChunkCount == 0 || input.dataByteLength == 0
            || uint256(input.dataChunkCount) != (uint256(input.dataByteLength) + DATA_CHUNK_SIZE - 1) / DATA_CHUNK_SIZE
            || input.maximumDegradation < 0) revert InvalidDataAvailability();
        usedContextualInferenceHashes[input.contextualInferenceHash] = true;
        proposalId = keccak256(abi.encode(
            "CHARON_OPTIMISTIC_INFERENCE_PROPOSAL_V2", block.chainid, address(this),
            msg.sender, nextNonce++, input.contextualInferenceHash
        ));
        Proposal storage record = _proposals[proposalId];
        record.proposer = msg.sender;
        record.status = Status.Pending;
        record.proposedAtBlock = uint64(block.number);
        record.challengeDeadlineBlock = uint64(block.number) + challengeWindowBlocks;
        record.bond = msg.value;
        record.canonicalModelCommitment = input.canonicalModelCommitment;
        record.modelNeuronRoot = modelRoot;
        record.canonicalInferenceHash = input.canonicalInferenceHash;
        record.contextualInferenceHash = input.contextualInferenceHash;
        record.observationVectorHash = input.observationVectorHash;
        record.layerOutputHashes = input.layerOutputHashes;
        record.actionVectorHash = input.actionVectorHash;
        record.currentWeightHash = input.currentWeightHash;
        record.projectedWeightHash = input.projectedWeightHash;
        record.acceptedWeightHash = input.acceptedWeightHash;
        record.holdExpectedScore = input.holdExpectedScore;
        record.proposedExpectedScore = input.proposedExpectedScore;
        record.maximumDegradation = input.maximumDegradation;
        record.accepted = input.accepted;
        record.dataArtifactHash = input.dataArtifactHash;
        record.dataChunkRoot = input.dataChunkRoot;
        record.dataChunkCount = input.dataChunkCount;
        record.dataByteLength = input.dataByteLength;
        emit InferenceProposed(proposalId, input.contextualInferenceHash,
            input.canonicalModelCommitment, msg.sender, record.challengeDeadlineBlock);
    }

    function _pending(bytes32 proposalId) private view returns (Proposal storage record) {
        record = _proposals[proposalId];
        if (record.status == Status.None) revert UnknownProposal();
        if (record.status != Status.Pending) revert InvalidStatus();
        if (block.number > record.challengeDeadlineBlock) revert ChallengeWindowClosed();
    }

    function _pendingArithmetic(bytes32 proposalId) private view returns (Proposal storage record) {
        record = _pending(proposalId);
        if (record.activeAvailabilityChallenge != bytes32(0)) revert AvailabilityPending();
        if (msg.value != challengerBond) revert InvalidBond();
    }

    function challengeNeuron(bytes32 proposalId, FixedPointInferenceVerifier.NeuronChallenge calldata challenge)
        external payable returns (bool fraudulent) {
        Proposal storage record = _pendingArithmetic(proposalId);
        if (challenge.layerIndex > 2) revert FixedPointInferenceVerifier.InvalidLayer();
        bytes32 inputHash = challenge.layerIndex == 0
            ? record.observationVectorHash : record.layerOutputHashes[challenge.layerIndex - 1];
        fraudulent = inferenceVerifier.adjudicateNeuron(record.modelNeuronRoot, inputHash,
            record.layerOutputHashes[challenge.layerIndex], challenge);
        _settleArithmetic(proposalId, record, fraudulent, 1);
    }

    function challengeAction(bytes32 proposalId, int256[] calldata linearOutput, int256[] calldata action)
        external payable returns (bool fraudulent) {
        Proposal storage record = _pendingArithmetic(proposalId);
        fraudulent = inferenceVerifier.adjudicateAction(record.layerOutputHashes[2],
            record.actionVectorHash, linearOutput, action);
        _settleArithmetic(proposalId, record, fraudulent, 2);
    }

    function challengePolicy(bytes32 proposalId, FixedPointPolicyVerifier.PolicyChallenge calldata challenge)
        external payable returns (bool fraudulent) {
        Proposal storage record = _pendingArithmetic(proposalId);
        fraudulent = policyVerifier.adjudicatePolicy(record.currentWeightHash, record.actionVectorHash,
            record.projectedWeightHash, record.acceptedWeightHash, record.holdExpectedScore,
            record.proposedExpectedScore, record.maximumDegradation, record.accepted, challenge);
        _settleArithmetic(proposalId, record, fraudulent, 3);
    }

    function _settleArithmetic(bytes32 proposalId, Proposal storage record, bool fraudulent, uint8 challengeType) private {
        if (fraudulent) {
            record.status = Status.Rejected;
            uint256 reward = record.bond + msg.value;
            record.bond = 0;
            credits[msg.sender] += reward;
        } else credits[record.proposer] += msg.value;
        emit InferenceChallenged(proposalId, msg.sender, challengeType, fraudulent);
    }

    function requestAvailability(bytes32 proposalId, uint32 chunkIndex) external payable returns (bytes32 challengeId) {
        Proposal storage record = _pending(proposalId);
        if (msg.value != challengerBond) revert InvalidBond();
        if (record.activeAvailabilityChallenge != bytes32(0)) revert AvailabilityPending();
        if (chunkIndex >= record.dataChunkCount
            || block.number + availabilityResponseBlocks > record.challengeDeadlineBlock) revert ChallengeWindowClosed();
        challengeId = keccak256(abi.encode("CHARON_DA_CHALLENGE_V1", proposalId, msg.sender, chunkIndex));
        AvailabilityChallenge storage challenge = _availabilityChallenges[challengeId];
        if (challenge.status != AvailabilityStatus.None) revert InvalidStatus();
        challenge.challenger = msg.sender;
        challenge.status = AvailabilityStatus.Pending;
        challenge.responseDeadlineBlock = uint64(block.number) + availabilityResponseBlocks;
        challenge.chunkIndex = chunkIndex;
        challenge.dataKind = DATA_GENERIC_CHUNK;
        challenge.bond = msg.value;
        record.activeAvailabilityChallenge = challengeId;
        emit AvailabilityRequested(proposalId, challengeId, msg.sender, chunkIndex, challenge.responseDeadlineBlock);
    }

    function requestSemanticAvailability(
        bytes32 proposalId,
        uint8 dataKind,
        uint8 layerIndex,
        uint16 neuronIndex,
        uint256 modelLeafIndex
    ) external payable returns (bytes32 challengeId) {
        Proposal storage record = _pending(proposalId);
        if (msg.value != challengerBond) revert InvalidBond();
        if (record.activeAvailabilityChallenge != bytes32(0)) revert AvailabilityPending();
        if (dataKind > DATA_ACCEPTED_WEIGHTS || dataKind == DATA_GENERIC_CHUNK
            || (dataKind == DATA_MODEL_NEURON && (layerIndex > 2 || neuronIndex >= (layerIndex < 2 ? 128 : 8)))
            || (dataKind != DATA_MODEL_NEURON && (layerIndex != 0 || neuronIndex != 0 || modelLeafIndex != 0))
            || block.number + availabilityResponseBlocks > record.challengeDeadlineBlock) {
            revert InvalidDataAvailability();
        }
        challengeId = keccak256(abi.encode("CHARON_SEMANTIC_DA_CHALLENGE_V1", proposalId,
            msg.sender, dataKind, layerIndex, neuronIndex, modelLeafIndex));
        AvailabilityChallenge storage challenge = _availabilityChallenges[challengeId];
        if (challenge.status != AvailabilityStatus.None) revert InvalidStatus();
        challenge.challenger = msg.sender;
        challenge.status = AvailabilityStatus.Pending;
        challenge.responseDeadlineBlock = uint64(block.number) + availabilityResponseBlocks;
        challenge.dataKind = dataKind;
        challenge.layerIndex = layerIndex;
        challenge.neuronIndex = neuronIndex;
        challenge.modelLeafIndex = modelLeafIndex;
        challenge.bond = msg.value;
        record.activeAvailabilityChallenge = challengeId;
        emit SemanticAvailabilityRequested(proposalId, challengeId, dataKind,
            layerIndex, neuronIndex, modelLeafIndex);
    }

    function _chunkLeaf(uint32 chunkIndex, bytes calldata chunk) private pure returns (bytes32) {
        return sha256(abi.encode(DA_CHUNK_DOMAIN, chunkIndex, chunk));
    }

    function _verifyChunk(bytes32 leaf, bytes32[] calldata proof, uint32 chunkIndex, bytes32 root)
        private pure returns (bool) {
        bytes32 computed = leaf; uint256 cursor = chunkIndex;
        for (uint256 index = 0; index < proof.length; index++) {
            computed = (cursor & 1) == 0
                ? sha256(abi.encodePacked(DA_NODE_DOMAIN, computed, proof[index]))
                : sha256(abi.encodePacked(DA_NODE_DOMAIN, proof[index], computed));
            cursor >>= 1;
        }
        return computed == root;
    }

    function respondAvailability(bytes32 proposalId, bytes calldata chunk, bytes32[] calldata proof) external {
        Proposal storage record = _pending(proposalId);
        bytes32 challengeId = record.activeAvailabilityChallenge;
        if (challengeId == bytes32(0)) revert UnknownAvailabilityChallenge();
        AvailabilityChallenge storage challenge = _availabilityChallenges[challengeId];
        if (challenge.status != AvailabilityStatus.Pending) revert InvalidStatus();
        if (challenge.dataKind != DATA_GENERIC_CHUNK) revert InvalidDataAvailability();
        if (msg.sender != record.proposer) revert OnlyProposer();
        if (block.number > challenge.responseDeadlineBlock) revert ResponseWindowClosed();
        uint256 expectedLength = challenge.chunkIndex + 1 < record.dataChunkCount
            ? DATA_CHUNK_SIZE
            : uint256(record.dataByteLength) - uint256(record.dataChunkCount - 1) * DATA_CHUNK_SIZE;
        if (chunk.length != expectedLength
            || !_verifyChunk(_chunkLeaf(challenge.chunkIndex, chunk), proof,
                challenge.chunkIndex, record.dataChunkRoot)) revert InvalidChunkProof();
        _resolveAvailability(record, challenge);
        emit AvailabilityResponded(proposalId, challengeId, challenge.chunkIndex);
    }

    function _resolveAvailability(Proposal storage record, AvailabilityChallenge storage challenge) private {
        challenge.status = AvailabilityStatus.Responded;
        record.activeAvailabilityChallenge = bytes32(0);
        uint256 forfeitedBond = challenge.bond; challenge.bond = 0;
        credits[record.proposer] += forfeitedBond;
    }

    function respondVectorAvailability(bytes32 proposalId, int256[] calldata values) external {
        Proposal storage record = _pending(proposalId);
        bytes32 challengeId = record.activeAvailabilityChallenge;
        if (challengeId == bytes32(0)) revert UnknownAvailabilityChallenge();
        AvailabilityChallenge storage challenge = _availabilityChallenges[challengeId];
        if (challenge.status != AvailabilityStatus.Pending
            || challenge.dataKind == DATA_MODEL_NEURON || challenge.dataKind == DATA_GENERIC_CHUNK) {
            revert InvalidDataAvailability();
        }
        if (msg.sender != record.proposer) revert OnlyProposer();
        if (block.number > challenge.responseDeadlineBlock) revert ResponseWindowClosed();
        bytes32 expectedHash;
        uint256 expectedWidth;
        if (challenge.dataKind == DATA_OBSERVATION) {
            expectedHash = record.observationVectorHash; expectedWidth = 26;
        } else if (challenge.dataKind == DATA_LAYER_0) {
            expectedHash = record.layerOutputHashes[0]; expectedWidth = 128;
        } else if (challenge.dataKind == DATA_LAYER_1) {
            expectedHash = record.layerOutputHashes[1]; expectedWidth = 128;
        } else if (challenge.dataKind == DATA_LAYER_2) {
            expectedHash = record.layerOutputHashes[2]; expectedWidth = 8;
        } else if (challenge.dataKind == DATA_ACTION) {
            expectedHash = record.actionVectorHash; expectedWidth = 4;
        } else if (challenge.dataKind == DATA_CURRENT_WEIGHTS) {
            expectedHash = record.currentWeightHash; expectedWidth = 5;
        } else if (challenge.dataKind == DATA_PROJECTED_WEIGHTS) {
            expectedHash = record.projectedWeightHash; expectedWidth = 5;
        } else {
            expectedHash = record.acceptedWeightHash; expectedWidth = 5;
        }
        if (values.length != expectedWidth || inferenceVerifier.vectorHash(values) != expectedHash) {
            revert InvalidChunkProof();
        }
        _resolveAvailability(record, challenge);
        emit AvailabilityResponded(proposalId, challengeId, 0);
    }

    function respondNeuronAvailability(
        bytes32 proposalId,
        uint8 layerIndex,
        uint16 neuronIndex,
        bool relu,
        int256 bias,
        int256[] calldata weights,
        uint256 modelLeafIndex,
        bytes32[] calldata modelProof
    ) external {
        Proposal storage record = _pending(proposalId);
        bytes32 challengeId = record.activeAvailabilityChallenge;
        if (challengeId == bytes32(0)) revert UnknownAvailabilityChallenge();
        AvailabilityChallenge storage challenge = _availabilityChallenges[challengeId];
        if (challenge.status != AvailabilityStatus.Pending || challenge.dataKind != DATA_MODEL_NEURON) {
            revert InvalidDataAvailability();
        }
        if (msg.sender != record.proposer) revert OnlyProposer();
        if (block.number > challenge.responseDeadlineBlock) revert ResponseWindowClosed();
        uint256 expectedWidth = layerIndex == 0 ? 26 : 128;
        if (layerIndex != challenge.layerIndex || neuronIndex != challenge.neuronIndex
            || modelLeafIndex != challenge.modelLeafIndex || layerIndex > 2
            || relu != (layerIndex < 2) || weights.length != expectedWidth) revert InvalidChunkProof();
        bytes32 leaf = inferenceVerifier.neuronLeaf(layerIndex, neuronIndex, relu, bias, weights);
        if (!inferenceVerifier.verifyModelProof(leaf, modelProof, modelLeafIndex, record.modelNeuronRoot)) {
            revert InvalidChunkProof();
        }
        _resolveAvailability(record, challenge);
        emit AvailabilityResponded(proposalId, challengeId, 0);
    }

    function expireAvailability(bytes32 proposalId) external {
        Proposal storage record = _proposals[proposalId];
        if (record.status != Status.Pending) revert InvalidStatus();
        bytes32 challengeId = record.activeAvailabilityChallenge;
        if (challengeId == bytes32(0)) revert UnknownAvailabilityChallenge();
        AvailabilityChallenge storage challenge = _availabilityChallenges[challengeId];
        if (challenge.status != AvailabilityStatus.Pending) revert InvalidStatus();
        if (block.number <= challenge.responseDeadlineBlock) revert ResponseWindowOpen();
        challenge.status = AvailabilityStatus.Expired;
        record.activeAvailabilityChallenge = bytes32(0);
        record.status = Status.Rejected;
        uint256 reward = record.bond + challenge.bond;
        record.bond = 0; challenge.bond = 0;
        credits[challenge.challenger] += reward;
        emit AvailabilityExpired(proposalId, challengeId, challenge.chunkIndex);
    }

    function finalize(bytes32 proposalId) external {
        Proposal storage record = _proposals[proposalId];
        if (record.status == Status.None) revert UnknownProposal();
        if (record.status != Status.Pending) revert InvalidStatus();
        if (record.activeAvailabilityChallenge != bytes32(0)) revert AvailabilityPending();
        if (block.number <= record.challengeDeadlineBlock) revert ChallengeWindowOpen();
        record.status = Status.Finalized;
        uint256 refund = record.bond; record.bond = 0;
        credits[record.proposer] += refund;
        emit InferenceFinalized(proposalId, record.contextualInferenceHash);
    }

    function getProposal(bytes32 proposalId) external view returns (Proposal memory) {
        Proposal memory result = _proposals[proposalId];
        if (result.status == Status.None) revert UnknownProposal();
        return result;
    }

    function getAvailabilityChallenge(bytes32 challengeId) external view returns (AvailabilityChallenge memory) {
        AvailabilityChallenge memory result = _availabilityChallenges[challengeId];
        if (result.status == AvailabilityStatus.None) revert UnknownAvailabilityChallenge();
        return result;
    }

    function getDecisionBinding(bytes32 proposalId) external view returns (
        Status status,
        bytes32 currentWeightHash,
        bytes32 projectedWeightHash,
        bytes32 acceptedWeightHash,
        int256 holdExpectedScore,
        int256 proposedExpectedScore,
        int256 maximumDegradation,
        bool accepted
    ) {
        Proposal storage record = _proposals[proposalId];
        if (record.status == Status.None) revert UnknownProposal();
        return (record.status, record.currentWeightHash, record.projectedWeightHash,
            record.acceptedWeightHash, record.holdExpectedScore, record.proposedExpectedScore,
            record.maximumDegradation, record.accepted);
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
