// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./RelayRegistry.sol";
import "./MetricsVerifier.sol";

interface IPoseidon {
    function poseidon(uint256[4] memory input) external pure returns (uint256);
}

interface IVDFVerifier {
    function verify(uint256 seed, uint256 iterations, uint256 output, bytes calldata proof) external view returns (bool);
}

interface IWesolowskiVDFVerifierV2 {
    function verify(bytes32 seed, uint256 delay, bytes calldata output, bytes calldata proof) external view returns (bool);
}

library Reclaim {
    struct ClaimInfo {
        string provider;
        string parameters;
        string context;
    }

    struct CompleteClaimData {
        bytes32 identifier;
        address owner;
        uint32 timestampS;
        uint32 epoch;
    }

    struct SignedClaim {
        CompleteClaimData claim;
        bytes[] signatures;
    }

    struct Proof {
        ClaimInfo claimInfo;
        SignedClaim signedClaim;
    }
}

interface IReclaimVerifier {
    function verifyProof(Reclaim.Proof calldata proof) external view;
}

interface IMetricsAggregateVerifier {
    function verifyProof(
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC,
        uint256[8] calldata publicSignals
    ) external view returns (bool);
}

contract NewRelayRegistry is RelayRegistry {

    event RelayRegistered(bytes32 indexed id, address operator, uint256 totalStake);
    event RelayStatusChanged(bytes32 indexed id, bool active);
    event WatchtowerStatusChanged(address indexed watchtower, bool isRegistered);
    event MautWeightsUpdated(MautWeights newWeights);
    event RelayMetricsUpdated(bytes32 indexed id, RelayMetrics metrics);
    event DAOAddressUpdated(address indexed newDAO);
    event ChallengeRequested(address indexed watchtower, bytes32 indexed relayId, uint256 nonce, uint256 timestamp);
    event MetricsVerified(bytes32 indexed relayId, address indexed watchtower, uint256 latency);
    event EndpointPayloadRecorded(bytes32 indexed relayId, address indexed watchtower, bytes32 payloadHash);
    event VDFVerifierV2Updated(address indexed verifier);
    event IntegratedVerifiersUpdated(address indexed reclaimVerifier, address indexed metricsVerifier);
    event IntegratedMetricsVerified(
        bytes32 indexed relayId,
        address indexed watchtower,
        uint256 indexed epoch,
        bytes32 statementHash,
        bytes32 reclaimIdentifier
    );

    error OnlyDAO();
    error OnlyWatchtower();
    error RelayNotFound();
    error RelayAlreadyExists();
    error ZeroAddress();
    error InvalidWeights();
    error InvalidMetrics();
    error InvalidVDFProof();
    error InvalidZKProof();
    error ChallengeExpiredOrInvalid();
    error ChallengeNotExists();
    error InvalidTelemetryProof();
    error TelemetryReplay();
    error StatementBindingMissing();
    error WatchtowerBindingMissing();

    struct RelayMetrics {
        uint256 lastUpdated;
        uint256 latency;
        uint256 load;
        uint256 transactionCost;
        uint256 successRate;
    }

    struct Relay {
        bytes32 id;
        address payable operator;
        string endpoint;
        uint256 totalStake;
        bool active;
        RelayMetrics metrics;
    }

    struct MautWeights {
        uint256 securityWeight;
        uint256 latencyWeight;
        uint256 costWeight;
        uint256 loadWeight;
        uint256 reliabilityWeight;
    }

    struct ActiveChallenge {
        bytes32 targetRelayId;
        uint256 nonce;
        uint256 timestamp;
        uint256 epoch;
        bool exists;
    }

    address public acheronDAO;
    address public optimisticRegistry;
    mapping(address => bool) public isWatchtower;
    mapping(bytes32 => Relay) public relays;
    bytes32[] public activeRelayIds;
    MautWeights public mautWeights;

    IVDFVerifier public vdfVerifier;
    IWesolowskiVDFVerifierV2 public vdfVerifierV2;
    MetricsVerifier public zkVerifier;
    IPoseidon public poseidonHasher;
    IReclaimVerifier public reclaimVerifier;
    IMetricsAggregateVerifier public integratedMetricsVerifier;
    mapping(address => ActiveChallenge) public pendingChallenges;
    mapping(bytes32 => bool) public usedTelemetryClaims;
    mapping(bytes32 => uint256) public relayEpoch;

    uint256 private constant NORMALIZATION_FACTOR = 1_000_000;
    uint256 private constant MAX_PERCENTAGE = 10000;
    uint256 public constant MAX_CHALLENGE_WINDOW = 120 seconds;
    uint256 public constant VDF_ITERATIONS = 1048577;
    uint256 public constant VDF_V2_DELAY = 65536;
    uint256 public constant SNARK_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;
    bytes32 public constant FAST_LOOP_DOMAIN = keccak256("CHARON_INTEGRATED_FAST_LOOP_V1");
    uint256 public constant TELEMETRY_CLOCK_SKEW = 30 seconds;

    uint256 public constant MAX_STAKE_CAP = 1000 ether;
    uint256 public constant MAX_LATENCY_CAP = 1000;
    uint256 public constant MAX_COST_CAP = 100 gwei;
    uint256 public constant BASIS_POINT = 10000;

    modifier onlyDAO() {
        if (msg.sender != acheronDAO) revert OnlyDAO();
        _;
    }

    modifier onlyWatchtower() {
        if (!isWatchtower[msg.sender]) revert OnlyWatchtower();
        _;
    }

    constructor(
        address _verifierAddress,
        address _initialDAOAddress,
        address _vdfVerifier,
        address _zkVerifier,
        address _poseidonHasher
    ) RelayRegistry(_verifierAddress) {
        if (_initialDAOAddress == address(0)) revert ZeroAddress();
        acheronDAO = _initialDAOAddress;

        mautWeights = MautWeights({
            securityWeight: 20,
            latencyWeight: 20,
            costWeight: 20,
            loadWeight: 20,
            reliabilityWeight: 20
        });

        vdfVerifier = IVDFVerifier(_vdfVerifier);
        zkVerifier = MetricsVerifier(_zkVerifier);
        poseidonHasher = IPoseidon(_poseidonHasher);

        emit DAOAddressUpdated(_initialDAOAddress);
        emit MautWeightsUpdated(mautWeights);
    }

    function updateDAO(address _newDAOAddress) external onlyDAO {
        if (_newDAOAddress == address(0)) revert ZeroAddress();
        acheronDAO = _newDAOAddress;
        emit DAOAddressUpdated(_newDAOAddress);
    }

    function setOptimisticRegistry(address _addr) external onlyDAO {
        optimisticRegistry = _addr;
    }

    function setWatchtowerStatus(address _watchtower, bool _isRegistered) external onlyDAO {
        isWatchtower[_watchtower] = _isRegistered;
        emit WatchtowerStatusChanged(_watchtower, _isRegistered);
    }

    function setVerifiers(address _vdf, address _zk, address _poseidon) external onlyDAO {
        vdfVerifier = IVDFVerifier(_vdf);
        zkVerifier = MetricsVerifier(_zk);
        poseidonHasher = IPoseidon(_poseidon);
    }

    function setVdfVerifierV2(address _vdfV2) external onlyDAO {
        if (_vdfV2 == address(0)) revert ZeroAddress();
        vdfVerifierV2 = IWesolowskiVDFVerifierV2(_vdfV2);
        emit VDFVerifierV2Updated(_vdfV2);
    }

    function setIntegratedVerifiers(address _reclaim, address _metrics) external onlyDAO {
        if (_reclaim == address(0) || _metrics == address(0)) revert ZeroAddress();
        reclaimVerifier = IReclaimVerifier(_reclaim);
        integratedMetricsVerifier = IMetricsAggregateVerifier(_metrics);
        emit IntegratedVerifiersUpdated(_reclaim, _metrics);
    }

    function updateMautWeights(MautWeights calldata _newWeights) external {
        if (msg.sender != acheronDAO && msg.sender != optimisticRegistry) {
            revert OnlyDAO();
        }
        uint256 total = _newWeights.securityWeight +
            _newWeights.latencyWeight +
            _newWeights.costWeight +
            _newWeights.loadWeight +
            _newWeights.reliabilityWeight;
        if (total != 100) revert InvalidWeights();

        mautWeights = _newWeights;
        emit MautWeightsUpdated(_newWeights);
    }

    function updateMautWeights(
        uint256 s, uint256 l, uint256 c, uint256 ld, uint256 r
    ) external {
        require(msg.sender == optimisticRegistry, "Only OptimisticRegistry");
        uint256 total = s + l + c + ld + r;
        if (total != 100) revert InvalidWeights();
        mautWeights = MautWeights({
            securityWeight: s,
            latencyWeight: l,
            costWeight: c,
            loadWeight: ld,
            reliabilityWeight: r
        });
        emit MautWeightsUpdated(mautWeights);
    }

    function registerRelay(
        bytes32 _id,
        address payable _operator,
        string calldata _endpoint,
        uint256 _totalStake
    ) external onlyDAO {
        if (relays[_id].operator != address(0)) revert RelayAlreadyExists();
        relays[_id] = Relay({
            id: _id,
            operator: _operator,
            endpoint: _endpoint,
            totalStake: _totalStake,
            active: false,
            metrics: RelayMetrics(0, 0, 0, 0, MAX_PERCENTAGE)
        });
        emit RelayRegistered(_id, _operator, _totalStake);
    }

    function activateRelay(bytes32 _id) external onlyDAO {
        Relay storage r = relays[_id];
        if (r.operator == address(0)) revert RelayNotFound();
        if (r.active) return;

        r.active = true;
        bool found = false;
        for (uint i = 0; i < activeRelayIds.length; i++) {
            if (activeRelayIds[i] == _id) { found = true; break; }
        }
        if (!found) activeRelayIds.push(_id);
        emit RelayStatusChanged(_id, true);
    }

    function deactivateRelay(bytes32 _id) external onlyDAO {
        Relay storage r = relays[_id];
        if (!r.active) return;
        r.active = false;
        for (uint i = 0; i < activeRelayIds.length; i++) {
            if (activeRelayIds[i] == _id) {
                activeRelayIds[i] = activeRelayIds[activeRelayIds.length - 1];
                activeRelayIds.pop();
                break;
            }
        }
        emit RelayStatusChanged(_id, false);
    }

    function updateRelayMetrics(
        bytes32 _id, uint256 _latency, uint256 _load,
        uint256 _cost, uint256 _successRate
    ) external onlyWatchtower {
        Relay storage r = relays[_id];
        if (r.operator == address(0)) revert RelayNotFound();
        if (_load > MAX_PERCENTAGE || _successRate > MAX_PERCENTAGE) revert InvalidMetrics();

        r.metrics.lastUpdated = block.timestamp;
        r.metrics.latency = _latency;
        r.metrics.load = _load;
        r.metrics.transactionCost = _cost;
        r.metrics.successRate = _successRate;
        emit RelayMetricsUpdated(_id, r.metrics);
    }

    function requestMetricUpdate(bytes32 _relayId) external onlyWatchtower {
        if (relays[_relayId].operator == address(0)) revert RelayNotFound();
        uint256 nonce = uint256(keccak256(abi.encodePacked(block.timestamp, msg.sender, _relayId)));
        pendingChallenges[msg.sender] = ActiveChallenge({
            targetRelayId: _relayId,
            nonce: nonce,
            timestamp: block.timestamp,
            epoch: ++relayEpoch[_relayId],
            exists: true
        });
        emit ChallengeRequested(msg.sender, _relayId, nonce, block.timestamp);
    }

    function submitVerifiedMetrics(
        uint256 _load, uint256 _cost, uint256 _successRate, uint256 _salt,
        uint256 _vdfOutput,
        uint256[2] calldata _pA, uint256[2][2] calldata _pB, uint256[2] calldata _pC
    ) external onlyWatchtower {
        ActiveChallenge memory challenge = pendingChallenges[msg.sender];
        if (!challenge.exists) revert ChallengeNotExists();
        if (block.timestamp > challenge.timestamp + MAX_CHALLENGE_WINDOW) {
            delete pendingChallenges[msg.sender];
            revert ChallengeExpiredOrInvalid();
        }

        bool vdfValid = vdfVerifier.verify(challenge.nonce, VDF_ITERATIONS, _vdfOutput, "");
        if (!vdfValid) revert InvalidVDFProof();
        uint256 challengeElapsedMs = (block.timestamp - challenge.timestamp) * 1000;

        uint256[4] memory poseidonInputs = [_load, _cost, _successRate, _salt];
        uint256 computedHash = poseidonHasher.poseidon(poseidonInputs);
        uint256[1] memory zkInputs = [computedHash];
        bool zkValid = zkVerifier.verifyProof(_pA, _pB, _pC, zkInputs);
        if (!zkValid) revert InvalidZKProof();

        Relay storage r = relays[challenge.targetRelayId];
        r.metrics = RelayMetrics({
            lastUpdated: block.timestamp,
            latency: challengeElapsedMs,
            load: _load,
            transactionCost: _cost,
            successRate: _successRate
        });
        delete pendingChallenges[msg.sender];
        emit MetricsVerified(challenge.targetRelayId, msg.sender, challengeElapsedMs);
        emit RelayMetricsUpdated(challenge.targetRelayId, r.metrics);
    }

    function submitVerifiedMetricsV2(
        uint256 _load, uint256 _cost, uint256 _successRate, uint256 _salt,
        bytes calldata _vdfOutput, bytes calldata _vdfProof,
        uint256[2] calldata _pA, uint256[2][2] calldata _pB, uint256[2] calldata _pC
    ) external onlyWatchtower {
        ActiveChallenge memory challenge = pendingChallenges[msg.sender];
        if (!challenge.exists) revert ChallengeNotExists();
        if (block.timestamp > challenge.timestamp + MAX_CHALLENGE_WINDOW) {
            delete pendingChallenges[msg.sender];
            revert ChallengeExpiredOrInvalid();
        }
        if (address(vdfVerifierV2) == address(0)) revert InvalidVDFProof();

        bool vdfValid = vdfVerifierV2.verify(bytes32(challenge.nonce), VDF_V2_DELAY, _vdfOutput, _vdfProof);
        if (!vdfValid) revert InvalidVDFProof();
        uint256 challengeElapsedMs = (block.timestamp - challenge.timestamp) * 1000;

        uint256[4] memory poseidonInputs = [_load, _cost, _successRate, _salt];
        uint256 computedHash = poseidonHasher.poseidon(poseidonInputs);
        uint256[1] memory zkInputs = [computedHash];
        if (!zkVerifier.verifyProof(_pA, _pB, _pC, zkInputs)) revert InvalidZKProof();

        Relay storage r = relays[challenge.targetRelayId];
        r.metrics = RelayMetrics({
            lastUpdated: block.timestamp,
            latency: challengeElapsedMs,
            load: _load,
            transactionCost: _cost,
            successRate: _successRate
        });
        delete pendingChallenges[msg.sender];
        emit MetricsVerified(challenge.targetRelayId, msg.sender, challengeElapsedMs);
        emit RelayMetricsUpdated(challenge.targetRelayId, r.metrics);
    }

    function submitIntegratedMetrics(
        uint256 latency,
        uint256 load,
        uint256 cost,
        uint256 successRate,
        uint256 sampleCommitment,
        bytes calldata vdfOutput,
        bytes calldata vdfProof,
        Reclaim.Proof calldata telemetryProof,
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC
    ) external onlyWatchtower {
        ActiveChallenge memory challenge = pendingChallenges[msg.sender];
        if (!challenge.exists) revert ChallengeNotExists();
        if (block.timestamp > challenge.timestamp + MAX_CHALLENGE_WINDOW) {
            delete pendingChallenges[msg.sender];
            revert ChallengeExpiredOrInvalid();
        }
        if (
            address(vdfVerifierV2) == address(0) ||
            address(reclaimVerifier) == address(0) ||
            address(integratedMetricsVerifier) == address(0)
        ) revert ZeroAddress();
        if (
            latency > type(uint32).max ||
            load > MAX_PERCENTAGE ||
            cost > type(uint32).max ||
            successRate > MAX_PERCENTAGE ||
            sampleCommitment == 0 ||
            sampleCommitment >= SNARK_FIELD
        ) revert InvalidMetrics();

        bytes32 challengeBinding = computeChallengeBinding(msg.sender, challenge);
        bytes32 statementHash = computeIntegratedStatementHash(
            challengeBinding,
            latency,
            load,
            cost,
            successRate,
            sampleCommitment
        );

        Reclaim.CompleteClaimData calldata claim = telemetryProof.signedClaim.claim;
        if (
            uint256(claim.timestampS) + TELEMETRY_CLOCK_SKEW < challenge.timestamp ||
            uint256(claim.timestampS) > block.timestamp + TELEMETRY_CLOCK_SKEW
        ) revert InvalidTelemetryProof();
        if (usedTelemetryClaims[claim.identifier]) revert TelemetryReplay();
        bytes memory needle = _hex32(statementHash);
        if (
            !_contains(bytes(telemetryProof.claimInfo.parameters), needle) ||
            !_contains(bytes(telemetryProof.claimInfo.context), needle)
        ) revert StatementBindingMissing();
        if (!_contains(bytes(telemetryProof.claimInfo.context), _hexAddress(msg.sender))) {
            revert WatchtowerBindingMissing();
        }

        try reclaimVerifier.verifyProof(telemetryProof) {
        } catch {
            revert InvalidTelemetryProof();
        }

        if (!vdfVerifierV2.verify(statementHash, VDF_V2_DELAY, vdfOutput, vdfProof)) {
            revert InvalidVDFProof();
        }

        uint256[8] memory publicSignals = [
            uint256(challengeBinding) % SNARK_FIELD,
            uint256(challenge.targetRelayId) % SNARK_FIELD,
            challenge.epoch,
            load,
            cost,
            latency,
            successRate,
            sampleCommitment
        ];
        if (!integratedMetricsVerifier.verifyProof(pA, pB, pC, publicSignals)) {
            revert InvalidZKProof();
        }

        usedTelemetryClaims[claim.identifier] = true;
        Relay storage relay = relays[challenge.targetRelayId];
        relay.metrics = RelayMetrics({
            lastUpdated: block.timestamp,
            latency: latency,
            load: load,
            transactionCost: cost,
            successRate: successRate
        });
        delete pendingChallenges[msg.sender];
        emit IntegratedMetricsVerified(
            challenge.targetRelayId,
            msg.sender,
            challenge.epoch,
            statementHash,
            claim.identifier
        );
        emit MetricsVerified(challenge.targetRelayId, msg.sender, latency);
        emit RelayMetricsUpdated(challenge.targetRelayId, relay.metrics);
    }

    function computeChallengeBinding(
        address watchtower,
        ActiveChallenge memory challenge
    ) public view returns (bytes32) {
        return keccak256(abi.encodePacked(
            FAST_LOOP_DOMAIN,
            block.chainid,
            address(this),
            watchtower,
            challenge.targetRelayId,
            challenge.nonce,
            challenge.epoch
        ));
    }

    function computeIntegratedStatementHash(
        bytes32 challengeBinding,
        uint256 latency,
        uint256 load,
        uint256 cost,
        uint256 successRate,
        uint256 sampleCommitment
    ) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(
            challengeBinding,
            latency,
            load,
            cost,
            successRate,
            sampleCommitment
        ));
    }

    function _contains(bytes memory haystack, bytes memory needle) internal pure returns (bool) {
        if (needle.length == 0 || haystack.length < needle.length) return false;
        for (uint256 i = 0; i <= haystack.length - needle.length; i++) {
            bool matched = true;
            for (uint256 j = 0; j < needle.length; j++) {
                if (haystack[i + j] != needle[j]) {
                    matched = false;
                    break;
                }
            }
            if (matched) return true;
        }
        return false;
    }

    function _hex32(bytes32 value) internal pure returns (bytes memory output) {
        bytes16 symbols = "0123456789abcdef";
        output = new bytes(64);
        for (uint256 i = 0; i < 32; i++) {
            uint8 current = uint8(value[i]);
            output[i * 2] = symbols[current >> 4];
            output[i * 2 + 1] = symbols[current & 0x0f];
        }
    }

    function _hexAddress(address value) internal pure returns (bytes memory output) {
        bytes16 symbols = "0123456789abcdef";
        bytes20 raw = bytes20(value);
        output = new bytes(40);
        for (uint256 i = 0; i < 20; i++) {
            uint8 current = uint8(raw[i]);
            output[i * 2] = symbols[current >> 4];
            output[i * 2 + 1] = symbols[current & 0x0f];
        }
    }

    function submitMetricsWithZKTLS(
        uint256 _load, uint256 _cost, uint256 _latency, uint256 _successRate,
        uint256 _challengeNonce, uint256 _vdfOutput,
        bytes memory _serializedProof
    ) external {
        require(_serializedProof.length > 0, "ZK-TLS: Proof is empty");
        bytes32 relayId = pendingChallenges[msg.sender].targetRelayId;
        require(pendingChallenges[msg.sender].exists, "Challenge not found");
        require(pendingChallenges[msg.sender].nonce == _challengeNonce, "Invalid nonce");

        bool workValid;
        try vdfVerifier.verify(_challengeNonce, VDF_ITERATIONS, _vdfOutput, "") returns (bool valid) {
            workValid = valid;
        } catch {
            revert InvalidVDFProof();
        }
        if (!workValid) revert InvalidVDFProof();

        bytes32 proofHash = keccak256(_serializedProof);
        emit EndpointPayloadRecorded(relayId, msg.sender, proofHash);

        relays[relayId].metrics = RelayMetrics({
            lastUpdated: block.timestamp,
            latency: _latency,
            load: _load,
            transactionCost: _cost,
            successRate: _successRate
        });

        delete pendingChallenges[msg.sender];
        emit RelayMetricsUpdated(relayId, relays[relayId].metrics);
    }

    function calculateUtilityScore(bytes32 _id) public view returns (uint256) {
        Relay storage r = relays[_id];
        if (!r.active || r.operator == address(0)) return 0;

        MautWeights memory w = mautWeights;
        RelayMetrics memory m = r.metrics;

        uint256 stakeCapped = r.totalStake > MAX_STAKE_CAP ? MAX_STAKE_CAP : r.totalStake;
        uint256 securityScore = (stakeCapped * w.securityWeight * 100) / MAX_STAKE_CAP;

        uint256 latencyScore = 0;
        if (m.latency < MAX_LATENCY_CAP) {
            latencyScore = ((MAX_LATENCY_CAP - m.latency) * w.latencyWeight * 100) / MAX_LATENCY_CAP;
        }

        uint256 costScore = 0;
        uint256 maxCostVal = MAX_COST_CAP / 1 gwei;
        if (m.transactionCost < maxCostVal) {
            costScore = ((maxCostVal - m.transactionCost) * w.costWeight * 100) / maxCostVal;
        }

        uint256 loadScore = 0;
        if (m.load < 10000) {
            loadScore = ((10000 - m.load) * w.loadWeight) / 100;
        }

        uint256 reliabilityScore = (m.successRate * w.reliabilityWeight) / 100;

        return securityScore + latencyScore + costScore + loadScore + reliabilityScore;
    }

    function getOptimalRelay() external view returns (bytes32 bestRelayId, uint256 bestScore) {
        bestScore = 0;
        bool foundActive = false;

        for (uint i = 0; i < activeRelayIds.length; i++) {
            bytes32 currentId = activeRelayIds[i];
            if (relays[currentId].operator != address(0)) {
                uint256 currentScore = calculateUtilityScore(currentId);
                foundActive = true;
                if (currentScore > bestScore) {
                    bestScore = currentScore;
                    bestRelayId = currentId;
                }
            }
        }

        if (!foundActive || bestScore == 0) {
            if (activeRelayIds.length > 0 && relays[activeRelayIds[0]].operator != address(0)) {
                return (activeRelayIds[0], 0);
            }
            return (bytes32(0), 0);
        }
    }

    function getRelay(bytes32 _id) external view returns (Relay memory) {
        if (relays[_id].operator == address(0)) revert RelayNotFound();
        return relays[_id];
    }

    function getActiveRelayCount() external view returns (uint256) {
        return activeRelayIds.length;
    }

    function getActiveRelayIds() external view returns (bytes32[] memory) {
        return activeRelayIds;
    }
}
