// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Controlled local lifecycle registry used by the Phase-9 audit.
/// @dev The authorized root is an immutable commitment to the Phase-8 graph.
///      This contract checks lifecycle transitions and ordered Merkle openings;
///      it does not independently reconstruct the authorized computation.
contract Phase9IndependentChallengeRegistry {
    enum Status { NONE, PENDING, CHALLENGED, FINALIZED, CANCELLED }
    enum Kind { INITIALIZATION, DISTANCE, INVERSE_WEIGHT, COORDINATE_UPDATE, FINAL_ACTOR, PADDING, AVAILABILITY }

    struct Proposal {
        address proposer;
        bytes32 graphRoot;
        bytes32 dataRoot;
        uint64 proposedAt;
        Status status;
        uint256 challengeId;
    }

    struct Challenge {
        address challenger;
        Kind kind;
        uint32 leafIndex;
        uint32 blockIndex;
        uint32 coordinate;
        uint32 chunkIndex;
        bytes32 proposedLeaf;
        bytes32 canonicalLeaf;
        uint64 openedAt;
        bool active;
    }

    bytes32 public immutable authorizedGraphRoot;
    uint256 public immutable challengePeriod;
    uint256 public immutable responsePeriod;
    uint256 public immutable proposalBond;
    uint256 public immutable challengeBond;
    uint32 public immutable blockCount;
    uint32 public immutable liveParameters;
    uint32 public immutable allocatedSlots;

    uint256 public nextProposalId;
    uint256 public nextChallengeId;
    mapping(uint256 => Proposal) public proposals;
    mapping(uint256 => Challenge) public challenges;

    error WrongBond();
    error InvalidStatus();
    error ChallengeWindowClosed();
    error ChallengeWindowOpen();
    error ResponseWindowOpen();
    error ResponseWindowClosed();
    error InvalidLeafForKind();
    error InvalidBlockIndex();
    error InvalidCoordinate();
    error InvalidChunkIndex();
    error IdenticalLeaves();
    error InvalidProposedProof();
    error InvalidCanonicalProof();
    error InvalidDataReveal();
    error TransferFailed();

    event Proposed(uint256 indexed proposalId, address indexed proposer, bytes32 graphRoot, bytes32 dataRoot);
    event ChallengeOpened(uint256 indexed proposalId, uint256 indexed challengeId, address indexed challenger, Kind kind);
    event ProposalCancelled(uint256 indexed proposalId, uint256 indexed challengeId, address indexed challenger);
    event ProposalFinalized(uint256 indexed proposalId);
    event DataRevealed(uint256 indexed proposalId, uint256 indexed challengeId);

    constructor(
        bytes32 authorizedGraphRoot_,
        uint256 challengePeriod_,
        uint256 responsePeriod_,
        uint256 proposalBond_,
        uint256 challengeBond_,
        uint32 blockCount_,
        uint32 liveParameters_,
        uint32 allocatedSlots_
    ) {
        authorizedGraphRoot = authorizedGraphRoot_;
        challengePeriod = challengePeriod_;
        responsePeriod = responsePeriod_;
        proposalBond = proposalBond_;
        challengeBond = challengeBond_;
        blockCount = blockCount_;
        liveParameters = liveParameters_;
        allocatedSlots = allocatedSlots_;
    }

    function propose(bytes32 graphRoot, bytes32 dataRoot) external payable returns (uint256 proposalId) {
        if (msg.value != proposalBond) revert WrongBond();
        proposalId = nextProposalId++;
        proposals[proposalId] = Proposal({
            proposer: msg.sender,
            graphRoot: graphRoot,
            dataRoot: dataRoot,
            proposedAt: uint64(block.timestamp),
            status: Status.PENDING,
            challengeId: type(uint256).max
        });
        emit Proposed(proposalId, msg.sender, graphRoot, dataRoot);
    }

    function openEvidenceChallenge(
        uint256 proposalId,
        Kind kind,
        uint32 leafIndex,
        uint32 blockIndex,
        uint32 coordinate,
        bytes32 proposedLeaf,
        bytes32 canonicalLeaf
    ) external payable returns (uint256 challengeId) {
        Proposal storage p = proposals[proposalId];
        _requireOpenProposal(p);
        if (msg.value != challengeBond) revert WrongBond();
        if (kind == Kind.AVAILABILITY || leafIndex != _leafForKind(kind)) revert InvalidLeafForKind();
        if (kind == Kind.DISTANCE && blockIndex >= blockCount) revert InvalidBlockIndex();
        if (kind == Kind.COORDINATE_UPDATE && coordinate >= liveParameters) revert InvalidCoordinate();
        if (kind == Kind.PADDING && (coordinate < liveParameters || coordinate >= allocatedSlots)) revert InvalidCoordinate();
        if (proposedLeaf == canonicalLeaf) revert IdenticalLeaves();

        challengeId = nextChallengeId++;
        challenges[challengeId] = Challenge({
            challenger: msg.sender,
            kind: kind,
            leafIndex: leafIndex,
            blockIndex: blockIndex,
            coordinate: coordinate,
            chunkIndex: 0,
            proposedLeaf: proposedLeaf,
            canonicalLeaf: canonicalLeaf,
            openedAt: uint64(block.timestamp),
            active: true
        });
        p.status = Status.CHALLENGED;
        p.challengeId = challengeId;
        emit ChallengeOpened(proposalId, challengeId, msg.sender, kind);
    }

    function resolveEvidenceChallenge(
        uint256 proposalId,
        bytes32[] calldata proposedProof,
        bytes32[] calldata canonicalProof
    ) external {
        Proposal storage p = proposals[proposalId];
        if (p.status != Status.CHALLENGED) revert InvalidStatus();
        Challenge storage c = challenges[p.challengeId];
        if (!c.active || c.kind == Kind.AVAILABILITY) revert InvalidStatus();
        if (!_verifyOrdered(c.proposedLeaf, c.leafIndex, proposedProof, p.graphRoot)) revert InvalidProposedProof();
        if (!_verifyOrdered(c.canonicalLeaf, c.leafIndex, canonicalProof, authorizedGraphRoot)) revert InvalidCanonicalProof();
        _cancelAndPay(proposalId, p, c);
    }

    function openAvailabilityChallenge(uint256 proposalId, uint32 chunkIndex) external payable returns (uint256 challengeId) {
        Proposal storage p = proposals[proposalId];
        _requireOpenProposal(p);
        if (msg.value != challengeBond) revert WrongBond();
        if (chunkIndex != 0) revert InvalidChunkIndex();
        challengeId = nextChallengeId++;
        challenges[challengeId] = Challenge({
            challenger: msg.sender,
            kind: Kind.AVAILABILITY,
            leafIndex: 6,
            blockIndex: 0,
            coordinate: 0,
            chunkIndex: chunkIndex,
            proposedLeaf: bytes32(0),
            canonicalLeaf: bytes32(0),
            openedAt: uint64(block.timestamp),
            active: true
        });
        p.status = Status.CHALLENGED;
        p.challengeId = challengeId;
        emit ChallengeOpened(proposalId, challengeId, msg.sender, Kind.AVAILABILITY);
    }

    function revealAvailability(uint256 proposalId, bytes calldata chunk) external {
        Proposal storage p = proposals[proposalId];
        if (p.status != Status.CHALLENGED || msg.sender != p.proposer) revert InvalidStatus();
        Challenge storage c = challenges[p.challengeId];
        if (!c.active || c.kind != Kind.AVAILABILITY) revert InvalidStatus();
        if (block.timestamp > uint256(c.openedAt) + responsePeriod) revert ResponseWindowClosed();
        if (keccak256(chunk) != p.dataRoot) revert InvalidDataReveal();
        c.active = false;
        p.status = Status.PENDING;
        _pay(p.proposer, challengeBond);
        emit DataRevealed(proposalId, p.challengeId);
    }

    function resolveAvailabilityTimeout(uint256 proposalId) external {
        Proposal storage p = proposals[proposalId];
        if (p.status != Status.CHALLENGED) revert InvalidStatus();
        Challenge storage c = challenges[p.challengeId];
        if (!c.active || c.kind != Kind.AVAILABILITY) revert InvalidStatus();
        if (block.timestamp <= uint256(c.openedAt) + responsePeriod) revert ResponseWindowOpen();
        _cancelAndPay(proposalId, p, c);
    }

    function finalize(uint256 proposalId) external {
        Proposal storage p = proposals[proposalId];
        if (p.status != Status.PENDING) revert InvalidStatus();
        if (block.timestamp <= uint256(p.proposedAt) + challengePeriod) revert ChallengeWindowOpen();
        p.status = Status.FINALIZED;
        _pay(p.proposer, proposalBond);
        emit ProposalFinalized(proposalId);
    }

    function _requireOpenProposal(Proposal storage p) internal view {
        if (p.status != Status.PENDING) revert InvalidStatus();
        if (block.timestamp > uint256(p.proposedAt) + challengePeriod) revert ChallengeWindowClosed();
    }

    function _leafForKind(Kind kind) internal pure returns (uint32) {
        if (kind == Kind.INITIALIZATION) return 0;
        if (kind == Kind.DISTANCE) return 1;
        if (kind == Kind.INVERSE_WEIGHT) return 2;
        if (kind == Kind.COORDINATE_UPDATE) return 3;
        if (kind == Kind.FINAL_ACTOR) return 4;
        if (kind == Kind.PADDING) return 5;
        revert InvalidLeafForKind();
    }

    function _verifyOrdered(bytes32 leaf, uint256 index, bytes32[] calldata proof, bytes32 root) internal pure returns (bool) {
        bytes32 h = leaf;
        for (uint256 i = 0; i < proof.length; ++i) {
            h = index & 1 == 0
                ? keccak256(abi.encodePacked(h, proof[i]))
                : keccak256(abi.encodePacked(proof[i], h));
            index >>= 1;
        }
        return h == root;
    }

    function _cancelAndPay(uint256 proposalId, Proposal storage p, Challenge storage c) internal {
        c.active = false;
        p.status = Status.CANCELLED;
        address challenger = c.challenger;
        uint256 challengeId = p.challengeId;
        _pay(challenger, proposalBond + challengeBond);
        emit ProposalCancelled(proposalId, challengeId, challenger);
    }

    function _pay(address recipient, uint256 amount) internal {
        (bool ok,) = payable(recipient).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
