// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title OptimisticModelRegistry
 * @notice Optimistic, commitment-bound fraud proofs for Charon's robust FRL aggregation.
 *
 * Each proposal commits to all 30 worker DQN models, the aggregated global
 * model, and all worker MAUT vectors. A challenger selects one DQN coordinate.
 * The Groth16 circuit proves that the committed global coordinate is the exact
 * coordinate-wise median and, in the same proof, verifies all five normalized
 * MAUT weights from the 30 committed worker vectors.
 *
 * Correctness is cryptographically bound to the proposal roots. As in any
 * optimistic fraud-proof protocol, detection still assumes that committed
 * model/update data are available to at least one honest challenger.
 */

interface IRelayRegistry {
    function updateMautWeights(uint256 s, uint256 l, uint256 c, uint256 ld, uint256 r) external;
}

interface IRobustAggregationVerifier {
    // Public signals:
    // [proofDomain, workerModelRootsRoot, globalModelRoot, workerMautCommitment,
    //  challengedCoordinate, security, latency, cost, load, reliability]
    function verifyProof(
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC,
        uint256[10] calldata publicSignals
    ) external view returns (bool);
}

contract OptimisticModelRegistry {
    uint256 public constant CHALLENGE_PERIOD = 2 minutes;
    uint256 public constant RESOLVE_PERIOD = 5 minutes;
    uint256 public constant BOND = 0.1 ether;
    uint256 public constant MODEL_SIZE = 5509;
    uint256 public constant NUM_WORKERS = 30;
    uint256 public constant SNARK_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    enum Status { PENDING, CHALLENGED, FINALIZED, CANCELLED }

    struct Proposal {
        uint256 id;
        address proposer;
        uint256 timestamp;
        uint256[5] weights;
        uint256 proofDomain;
        uint256 workerModelRootsRoot;
        uint256 globalModelRoot;
        uint256 workerMautCommitment;
        bytes32 dataCommitment;
        Status status;
        address challenger;
        uint256 challengedCoordinate;
        uint256 challengeTimestamp;
    }

    IRelayRegistry public immutable relayRegistry;
    IRobustAggregationVerifier public immutable aggregationVerifier;
    Proposal[] public proposals;

    event ModelProposed(
        uint256 indexed id,
        address indexed proposer,
        uint256[5] weights,
        uint256 proofDomain,
        uint256 workerModelRootsRoot,
        uint256 globalModelRoot,
        uint256 workerMautCommitment,
        bytes32 dataCommitment
    );
    event ModelFinalized(uint256 indexed id, uint256 globalModelRoot);
    event ModelChallenged(uint256 indexed id, address indexed challenger, uint256 coordinate);
    event ChallengeResolved(uint256 indexed id, bool aggregatorWon, uint256 coordinate);

    error InvalidCommitment();
    error InvalidCoordinate();
    error InvalidProposalId();
    error InvalidWeights();
    error NotProposer();

    constructor(address relayRegistryAddress, address verifierAddress) {
        if (relayRegistryAddress == address(0) || verifierAddress == address(0)) revert InvalidCommitment();
        relayRegistry = IRelayRegistry(relayRegistryAddress);
        aggregationVerifier = IRobustAggregationVerifier(verifierAddress);
    }

    function proposalCount() external view returns (uint256) {
        return proposals.length;
    }

    function proofDomainFor(address proposer, uint256 proposalId) public view returns (uint256) {
        return uint256(keccak256(abi.encode(
            "CHARON_ROBUST_AGGREGATION_V2",
            block.chainid,
            address(this),
            proposer,
            proposalId
        ))) % SNARK_FIELD;
    }

    function proposeModel(
        uint256 expectedId,
        uint256[5] calldata weights,
        uint256 workerModelRootsRoot,
        uint256 globalModelRoot,
        uint256 workerMautCommitment,
        bytes32 dataCommitment
    ) external payable {
        if (msg.value != BOND) revert InvalidCommitment();
        if (expectedId != proposals.length) revert InvalidProposalId();
        if (
            workerModelRootsRoot == 0 || workerModelRootsRoot >= SNARK_FIELD ||
            globalModelRoot == 0 || globalModelRoot >= SNARK_FIELD ||
            workerMautCommitment == 0 || workerMautCommitment >= SNARK_FIELD ||
            dataCommitment == bytes32(0)
        ) revert InvalidCommitment();
        uint256 total;
        for (uint256 i = 0; i < 5; i++) {
            if (weights[i] > 100) revert InvalidWeights();
            total += weights[i];
        }
        if (total != 100) revert InvalidWeights();

        uint256 proofDomain = proofDomainFor(msg.sender, expectedId);
        proposals.push(Proposal({
            id: expectedId,
            proposer: msg.sender,
            timestamp: block.timestamp,
            weights: weights,
            proofDomain: proofDomain,
            workerModelRootsRoot: workerModelRootsRoot,
            globalModelRoot: globalModelRoot,
            workerMautCommitment: workerMautCommitment,
            dataCommitment: dataCommitment,
            status: Status.PENDING,
            challenger: address(0),
            challengedCoordinate: 0,
            challengeTimestamp: 0
        }));
        emit ModelProposed(
            expectedId,
            msg.sender,
            weights,
            proofDomain,
            workerModelRootsRoot,
            globalModelRoot,
            workerMautCommitment,
            dataCommitment
        );
    }

    function finalizeModel(uint256 id) external {
        Proposal storage proposal = proposals[id];
        require(proposal.status == Status.PENDING, "Not pending");
        require(block.timestamp > proposal.timestamp + CHALLENGE_PERIOD, "Challenge period active");
        _finalize(proposal);
        payable(proposal.proposer).transfer(BOND);
    }

    function challengeModel(uint256 id, uint256 coordinate) external payable {
        if (msg.value != BOND) revert InvalidCommitment();
        if (coordinate >= MODEL_SIZE) revert InvalidCoordinate();
        Proposal storage proposal = proposals[id];
        require(proposal.status == Status.PENDING, "Not pending");
        require(block.timestamp <= proposal.timestamp + CHALLENGE_PERIOD, "Challenge period ended");

        proposal.status = Status.CHALLENGED;
        proposal.challenger = msg.sender;
        proposal.challengedCoordinate = coordinate;
        proposal.challengeTimestamp = block.timestamp;
        emit ModelChallenged(id, msg.sender, coordinate);
    }

    function resolveChallenge(
        uint256 id,
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC
    ) external {
        Proposal storage proposal = proposals[id];
        require(proposal.status == Status.CHALLENGED, "Not challenged");
        require(block.timestamp <= proposal.challengeTimestamp + RESOLVE_PERIOD, "Resolve period ended");
        if (msg.sender != proposal.proposer) revert NotProposer();

        uint256[10] memory publicSignals = [
            proposal.proofDomain,
            proposal.workerModelRootsRoot,
            proposal.globalModelRoot,
            proposal.workerMautCommitment,
            proposal.challengedCoordinate,
            proposal.weights[0],
            proposal.weights[1],
            proposal.weights[2],
            proposal.weights[3],
            proposal.weights[4]
        ];

        bool valid;
        try aggregationVerifier.verifyProof(pA, pB, pC, publicSignals) returns (bool result) {
            valid = result;
        } catch {
            valid = false;
        }

        if (valid) {
            _finalize(proposal);
            payable(proposal.proposer).transfer(BOND * 2);
            emit ChallengeResolved(id, true, proposal.challengedCoordinate);
        } else {
            proposal.status = Status.CANCELLED;
            payable(proposal.challenger).transfer(BOND * 2);
            emit ChallengeResolved(id, false, proposal.challengedCoordinate);
        }
    }

    function claimTimeout(uint256 id) external {
        Proposal storage proposal = proposals[id];
        require(proposal.status == Status.CHALLENGED, "Not challenged");
        require(block.timestamp > proposal.challengeTimestamp + RESOLVE_PERIOD, "Resolve period still active");
        proposal.status = Status.CANCELLED;
        payable(proposal.challenger).transfer(BOND * 2);
        emit ChallengeResolved(id, false, proposal.challengedCoordinate);
    }

    function _finalize(Proposal storage proposal) internal {
        proposal.status = Status.FINALIZED;
        relayRegistry.updateMautWeights(
            proposal.weights[0],
            proposal.weights[1],
            proposal.weights[2],
            proposal.weights[3],
            proposal.weights[4]
        );
        emit ModelFinalized(proposal.id, proposal.globalModelRoot);
    }
}
