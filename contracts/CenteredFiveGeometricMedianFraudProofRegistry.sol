// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IGeometricMedianInitialVerifier {
    function verifyProof(
        uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[4] calldata
    ) external view returns (bool);
}

interface IGeometricMedianDistanceVerifier {
    function verifyProof(
        uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[7] calldata
    ) external view returns (bool);
}

interface IGeometricMedianInverseVerifier {
    function verifyProof(
        uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[5] calldata
    ) external view returns (bool);
}

interface IGeometricMedianCoordinateVerifier {
    function verifyProof(
        uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[7] calldata
    ) external view returns (bool);
}

/**
 * @notice Optimistic verification of the fixed-point deployment profile for
 * Charon's 30-worker, 62,732-parameter centered-five geometric-median federation.
 *
 * The contract does not assert bit-for-bit equivalence with the JavaScript
 * float64 training implementation. A proposal publishes the fixed-point
 * transcript roots and a DA commitment. During the challenge window any one
 * initialization coordinate, distance block, inverse-distance calculation,
 * or Weiszfeld coordinate transition can be challenged. An unavailable or
 * invalid transition cancels the proposal.
 */
contract CenteredFiveGeometricMedianFraudProofRegistry {
    uint256 public constant MODEL_SIZE = 62_732;
    uint256 public constant NUM_WORKERS = 30;
    uint256 public constant NUM_BLOCKS = 3_921;
    uint256 public constant ITERATIONS = 10;
    uint256 public constant CHALLENGE_PERIOD = 1 days;
    uint256 public constant RESPONSE_PERIOD = 1 days;
    uint256 public constant BOND = 0.01 ether;
    uint256 public constant SNARK_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    enum Status { NONE, PENDING, CHALLENGED, FINALIZED, CANCELLED }
    enum ChallengeKind { INITIAL, DISTANCE, INVERSE, COORDINATE }

    struct Proposal {
        address proposer;
        uint64 proposedAt;
        Status status;
        uint256 proofDomain;
        uint256 workerModelRootsRoot;
        uint256[11] iterateRoots;
        uint256[10] distanceTraceRootsRoots;
        uint256[10] inverseWeightRoots;
        bytes32 dataAvailabilityCommitment;
    }

    struct Challenge {
        address challenger;
        uint64 challengedAt;
        ChallengeKind kind;
        uint8 iteration;
        uint8 worker;
        uint16 blockIndex;
        uint32 coordinate;
    }

    IGeometricMedianInitialVerifier public immutable initialVerifier;
    IGeometricMedianDistanceVerifier public immutable distanceVerifier;
    IGeometricMedianInverseVerifier public immutable inverseVerifier;
    IGeometricMedianCoordinateVerifier public immutable coordinateVerifier;
    uint256 public proposalCount;
    mapping(uint256 => Proposal) private _proposals;
    mapping(uint256 => Challenge) private _challenges;

    event TranscriptProposed(
        uint256 indexed proposalId,
        address indexed proposer,
        uint256 proofDomain,
        uint256 workerModelRootsRoot,
        uint256 finalIterateRoot,
        bytes32 dataAvailabilityCommitment
    );
    event TransitionChallenged(
        uint256 indexed proposalId,
        address indexed challenger,
        ChallengeKind kind,
        uint256 iteration,
        uint256 worker,
        uint256 blockIndex,
        uint256 coordinate
    );
    event ChallengeResolved(uint256 indexed proposalId, bool proposerWon);
    event TranscriptFinalized(uint256 indexed proposalId, uint256 finalIterateRoot);

    error InvalidBond();
    error InvalidCommitment();
    error InvalidIndex();
    error InvalidStatus();
    error NotProposer();
    error TransferFailed();

    constructor(address initial, address distance, address inverse, address coordinate) {
        if (initial == address(0) || distance == address(0) || inverse == address(0) || coordinate == address(0)) {
            revert InvalidCommitment();
        }
        initialVerifier = IGeometricMedianInitialVerifier(initial);
        distanceVerifier = IGeometricMedianDistanceVerifier(distance);
        inverseVerifier = IGeometricMedianInverseVerifier(inverse);
        coordinateVerifier = IGeometricMedianCoordinateVerifier(coordinate);
    }

    function proofDomainFor(address proposer, uint256 proposalId) public view returns (uint256) {
        return uint256(keccak256(abi.encode(
            "CHARON_CENTERED_FIVE_GEOMETRIC_MEDIAN_FIXED_POINT_V1", block.chainid, address(this), proposer, proposalId
        ))) % SNARK_FIELD;
    }

    function proposeTranscript(
        uint256[11] calldata iterateRoots,
        uint256[10] calldata distanceTraceRootsRoots,
        uint256[10] calldata inverseWeightRoots,
        uint256 workerModelRootsRoot,
        bytes32 dataAvailabilityCommitment
    ) external payable returns (uint256 proposalId) {
        if (msg.value != BOND) revert InvalidBond();
        if (workerModelRootsRoot == 0 || workerModelRootsRoot >= SNARK_FIELD || dataAvailabilityCommitment == bytes32(0)) {
            revert InvalidCommitment();
        }
        for (uint256 i = 0; i <= ITERATIONS; i++) {
            if (iterateRoots[i] == 0 || iterateRoots[i] >= SNARK_FIELD) revert InvalidCommitment();
        }
        for (uint256 i = 0; i < ITERATIONS; i++) {
            if (
                distanceTraceRootsRoots[i] == 0 || distanceTraceRootsRoots[i] >= SNARK_FIELD ||
                inverseWeightRoots[i] == 0 || inverseWeightRoots[i] >= SNARK_FIELD
            ) revert InvalidCommitment();
        }
        proposalId = proposalCount++;
        Proposal storage proposal = _proposals[proposalId];
        proposal.proposer = msg.sender;
        proposal.proposedAt = uint64(block.timestamp);
        proposal.status = Status.PENDING;
        proposal.proofDomain = proofDomainFor(msg.sender, proposalId);
        proposal.workerModelRootsRoot = workerModelRootsRoot;
        proposal.iterateRoots = iterateRoots;
        proposal.distanceTraceRootsRoots = distanceTraceRootsRoots;
        proposal.inverseWeightRoots = inverseWeightRoots;
        proposal.dataAvailabilityCommitment = dataAvailabilityCommitment;
        emit TranscriptProposed(
            proposalId, msg.sender, proposal.proofDomain, workerModelRootsRoot,
            iterateRoots[ITERATIONS], dataAvailabilityCommitment
        );
    }

    function challenge(
        uint256 proposalId,
        ChallengeKind kind,
        uint8 iteration,
        uint8 worker,
        uint16 blockIndex,
        uint32 coordinate
    ) external payable {
        if (msg.value != BOND) revert InvalidBond();
        Proposal storage proposal = _proposals[proposalId];
        if (proposal.status != Status.PENDING || block.timestamp > proposal.proposedAt + CHALLENGE_PERIOD) {
            revert InvalidStatus();
        }
        if (coordinate >= MODEL_SIZE) revert InvalidIndex();
        if (kind != ChallengeKind.INITIAL && iteration >= ITERATIONS) revert InvalidIndex();
        if ((kind == ChallengeKind.DISTANCE || kind == ChallengeKind.INVERSE) && worker >= NUM_WORKERS) {
            revert InvalidIndex();
        }
        if (kind == ChallengeKind.DISTANCE && blockIndex >= NUM_BLOCKS) revert InvalidIndex();
        proposal.status = Status.CHALLENGED;
        _challenges[proposalId] = Challenge({
            challenger: msg.sender,
            challengedAt: uint64(block.timestamp),
            kind: kind,
            iteration: iteration,
            worker: worker,
            blockIndex: blockIndex,
            coordinate: coordinate
        });
        emit TransitionChallenged(proposalId, msg.sender, kind, iteration, worker, blockIndex, coordinate);
    }

    function resolve(
        uint256 proposalId,
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC
    ) external {
        Proposal storage proposal = _proposals[proposalId];
        Challenge storage challenged = _challenges[proposalId];
        if (proposal.status != Status.CHALLENGED || block.timestamp > challenged.challengedAt + RESPONSE_PERIOD) {
            revert InvalidStatus();
        }
        if (msg.sender != proposal.proposer) revert NotProposer();
        bool valid = _verify(proposal, challenged, pA, pB, pC);
        if (valid) {
            // A valid response defeats only this challenge. It must not
            // finalize the whole transcript because another transition may
            // still be invalid and challengeable during the original window.
            proposal.status = Status.PENDING;
            delete _challenges[proposalId];
            _pay(proposal.proposer, BOND);
        } else {
            proposal.status = Status.CANCELLED;
            _pay(challenged.challenger, BOND * 2);
        }
        emit ChallengeResolved(proposalId, valid);
    }

    function finalize(uint256 proposalId) external {
        Proposal storage proposal = _proposals[proposalId];
        if (proposal.status != Status.PENDING || block.timestamp <= proposal.proposedAt + CHALLENGE_PERIOD) {
            revert InvalidStatus();
        }
        proposal.status = Status.FINALIZED;
        _pay(proposal.proposer, BOND);
        emit TranscriptFinalized(proposalId, proposal.iterateRoots[ITERATIONS]);
    }

    function claimResponseTimeout(uint256 proposalId) external {
        Proposal storage proposal = _proposals[proposalId];
        Challenge storage challenged = _challenges[proposalId];
        if (
            proposal.status != Status.CHALLENGED ||
            block.timestamp <= challenged.challengedAt + RESPONSE_PERIOD
        ) revert InvalidStatus();
        proposal.status = Status.CANCELLED;
        _pay(challenged.challenger, BOND * 2);
        emit ChallengeResolved(proposalId, false);
    }

    function proposalSummary(uint256 proposalId) external view returns (
        address proposer,
        uint256 proposedAt,
        Status status,
        uint256 proofDomain,
        uint256 workerModelRootsRoot,
        uint256 finalIterateRoot,
        bytes32 dataAvailabilityCommitment
    ) {
        Proposal storage proposal = _proposals[proposalId];
        return (
            proposal.proposer, proposal.proposedAt, proposal.status, proposal.proofDomain,
            proposal.workerModelRootsRoot, proposal.iterateRoots[ITERATIONS], proposal.dataAvailabilityCommitment
        );
    }

    function transcriptRoots(uint256 proposalId) external view returns (
        uint256[11] memory iterateRoots,
        uint256[10] memory distanceTraceRootsRoots,
        uint256[10] memory inverseWeightRoots
    ) {
        Proposal storage proposal = _proposals[proposalId];
        return (proposal.iterateRoots, proposal.distanceTraceRootsRoots, proposal.inverseWeightRoots);
    }

    function _verify(
        Proposal storage proposal,
        Challenge storage challenged,
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC
    ) private view returns (bool) {
        if (challenged.kind == ChallengeKind.INITIAL) {
            uint256[4] memory initialSignals = [
                proposal.proofDomain, proposal.workerModelRootsRoot,
                proposal.iterateRoots[0], uint256(challenged.coordinate)
            ];
            try initialVerifier.verifyProof(pA, pB, pC, initialSignals) returns (bool ok) { return ok; }
            catch { return false; }
        }
        uint256 iteration = challenged.iteration;
        if (challenged.kind == ChallengeKind.DISTANCE) {
            uint256[7] memory distanceSignals = [
                proposal.proofDomain, proposal.workerModelRootsRoot, proposal.iterateRoots[iteration],
                proposal.distanceTraceRootsRoots[iteration], iteration, uint256(challenged.worker),
                uint256(challenged.blockIndex)
            ];
            try distanceVerifier.verifyProof(pA, pB, pC, distanceSignals) returns (bool ok) { return ok; }
            catch { return false; }
        }
        if (challenged.kind == ChallengeKind.INVERSE) {
            uint256[5] memory inverseSignals = [
                proposal.proofDomain, proposal.distanceTraceRootsRoots[iteration],
                proposal.inverseWeightRoots[iteration], iteration, uint256(challenged.worker)
            ];
            try inverseVerifier.verifyProof(pA, pB, pC, inverseSignals) returns (bool ok) { return ok; }
            catch { return false; }
        }
        uint256[7] memory coordinateSignals = [
            proposal.proofDomain, proposal.workerModelRootsRoot, proposal.iterateRoots[iteration],
            proposal.iterateRoots[iteration + 1], proposal.inverseWeightRoots[iteration],
            iteration, uint256(challenged.coordinate)
        ];
        try coordinateVerifier.verifyProof(pA, pB, pC, coordinateSignals) returns (bool ok) { return ok; }
        catch { return false; }
    }

    function _pay(address recipient, uint256 amount) private {
        (bool sent,) = payable(recipient).call{value: amount}("");
        if (!sent) revert TransferFailed();
    }
}


