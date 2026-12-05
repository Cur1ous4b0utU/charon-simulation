// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ICanonicalAttestedLifecycleRouter {
    function confirmSource(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function confirmDestinationExecution(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function confirmDestinationFinality(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function failRoute(bytes32 routeDecisionHash, bytes32 messageId, bytes32 failureHash) external;
}

/// @title CanonicalAttestedSourceAdapter
/// @notice Source-chain adapter for the canonical CHARON route lifecycle.
/// @dev Destination facts are accepted only after a fixed reporter quorum signs
///      chain-, contract-, message-, and stage-specific attestations. This is an
///      explicit threshold-attested trust profile, not a destination light client.
contract CanonicalAttestedSourceAdapter {
    bytes32 public constant MESSAGE_DOMAIN = keccak256("CHARON_E2C_MESSAGE_V1");
    bytes32 public constant SOURCE_DOMAIN = keccak256("CHARON_E2C_SOURCE_RECEIPT_V1");
    bytes32 public constant EXECUTION_DOMAIN = keccak256("CHARON_E2C_DESTINATION_EXECUTION_V1");
    bytes32 public constant FINALITY_DOMAIN = keccak256("CHARON_E2C_DESTINATION_FINALITY_V1");
    bytes32 public constant FAILURE_DOMAIN = keccak256("CHARON_E2C_FAILURE_V1");

    enum MessageStatus { None, Dispatched, SourceConfirmed, DestinationExecuted, DestinationFinalized, Failed }

    struct MessageRecord {
        bytes32 routeDecisionHash;
        bytes32 payloadHash;
        bytes32 sourceReceiptHash;
        bytes32 destinationReceiptHash;
        bytes32 finalityReceiptHash;
        uint64 sourceBlockNumber;
        uint64 destinationBlockNumber;
        MessageStatus status;
    }

    error OnlyRouter();
    error InvalidConfiguration();
    error InvalidStatus();
    error InvalidAttestation();
    error InsufficientFinality();

    event CanonicalMessageDispatched(
        bytes32 indexed messageId,
        bytes32 indexed routeDecisionHash,
        bytes32 indexed payloadHash,
        uint256 destinationChainId,
        address destinationReceiver,
        uint256 nonce
    );
    event AttestedLifecycleTransition(bytes32 indexed messageId, MessageStatus indexed status,
        bytes32 receiptHash, bytes32 attestationDigest);

    address public immutable router;
    uint256 public immutable destinationChainId;
    address public immutable destinationReceiver;
    uint64 public immutable minimumDestinationConfirmations;
    bytes32 public immutable finalityPolicyHash;
    uint256 public immutable threshold;
    uint256 public immutable reporterCount;
    uint256 public nonce;

    mapping(address => bool) public isReporter;
    mapping(bytes32 => MessageRecord) private _messages;

    constructor(
        address routerAddress,
        uint256 destinationChain,
        address receiver,
        address[] memory reporters,
        uint256 reporterThreshold,
        uint64 minimumConfirmations
    ) {
        if (routerAddress == address(0) || receiver == address(0) || destinationChain == block.chainid
            || reporters.length == 0 || reporterThreshold == 0 || reporterThreshold > reporters.length
            || minimumConfirmations == 0) revert InvalidConfiguration();
        router = routerAddress;
        destinationChainId = destinationChain;
        destinationReceiver = receiver;
        threshold = reporterThreshold;
        reporterCount = reporters.length;
        minimumDestinationConfirmations = minimumConfirmations;
        finalityPolicyHash = keccak256(abi.encode(
            "CHARON_CONFIRMATION_POLICY_V1", destinationChain, receiver, minimumConfirmations
        ));
        for (uint256 index = 0; index < reporters.length; index++) {
            if (reporters[index] == address(0) || isReporter[reporters[index]]) revert InvalidConfiguration();
            isReporter[reporters[index]] = true;
        }
    }

    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash) external returns (bytes32 messageId) {
        if (msg.sender != router) revert OnlyRouter();
        if (routeDecisionHash == bytes32(0) || payloadHash == bytes32(0)) revert InvalidConfiguration();
        uint256 currentNonce = nonce++;
        messageId = keccak256(abi.encode(MESSAGE_DOMAIN, block.chainid, address(this),
            destinationChainId, destinationReceiver, routeDecisionHash, payloadHash, currentNonce));
        MessageRecord storage record = _messages[messageId];
        if (record.status != MessageStatus.None) revert InvalidStatus();
        record.routeDecisionHash = routeDecisionHash;
        record.payloadHash = payloadHash;
        record.status = MessageStatus.Dispatched;
        emit CanonicalMessageDispatched(messageId, routeDecisionHash, payloadHash,
            destinationChainId, destinationReceiver, currentNonce);
    }

    function sourceAttestationDigest(bytes32 messageId, bytes32 receiptHash, uint64 sourceBlockNumber)
        public view returns (bytes32) {
        return keccak256(abi.encode(SOURCE_DOMAIN, block.chainid, address(this), messageId,
            receiptHash, sourceBlockNumber));
    }

    function destinationExecutionDigest(bytes32 messageId, bytes32 receiptHash, uint64 destinationBlockNumber)
        public view returns (bytes32) {
        return keccak256(abi.encode(EXECUTION_DOMAIN, block.chainid, address(this),
            destinationChainId, destinationReceiver, messageId, receiptHash, destinationBlockNumber));
    }

    function destinationFinalityDigest(
        bytes32 messageId, bytes32 receiptHash, uint64 destinationBlockNumber, uint64 confirmations
    ) public view returns (bytes32) {
        return keccak256(abi.encode(FINALITY_DOMAIN, block.chainid, address(this),
            destinationChainId, destinationReceiver, finalityPolicyHash, messageId,
            receiptHash, destinationBlockNumber, confirmations));
    }

    function failureDigest(bytes32 messageId, bytes32 failureHash) public view returns (bytes32) {
        return keccak256(abi.encode(FAILURE_DOMAIN, block.chainid, address(this), messageId, failureHash));
    }

    function confirmSource(
        bytes32 messageId, bytes32 receiptHash, uint64 sourceBlockNumber, bytes[] calldata signatures
    ) external {
        MessageRecord storage record = _requireStatus(messageId, MessageStatus.Dispatched);
        bytes32 digest = sourceAttestationDigest(messageId, receiptHash, sourceBlockNumber);
        _verifyQuorum(digest, signatures);
        record.sourceReceiptHash = receiptHash;
        record.sourceBlockNumber = sourceBlockNumber;
        record.status = MessageStatus.SourceConfirmed;
        ICanonicalAttestedLifecycleRouter(router).confirmSource(
            record.routeDecisionHash, messageId, receiptHash
        );
        emit AttestedLifecycleTransition(messageId, MessageStatus.SourceConfirmed, receiptHash, digest);
    }

    function confirmDestinationExecution(
        bytes32 messageId, bytes32 receiptHash, uint64 destinationBlockNumber, bytes[] calldata signatures
    ) external {
        MessageRecord storage record = _requireStatus(messageId, MessageStatus.SourceConfirmed);
        bytes32 digest = destinationExecutionDigest(messageId, receiptHash, destinationBlockNumber);
        _verifyQuorum(digest, signatures);
        record.destinationReceiptHash = receiptHash;
        record.destinationBlockNumber = destinationBlockNumber;
        record.status = MessageStatus.DestinationExecuted;
        ICanonicalAttestedLifecycleRouter(router).confirmDestinationExecution(
            record.routeDecisionHash, messageId, receiptHash
        );
        emit AttestedLifecycleTransition(messageId, MessageStatus.DestinationExecuted, receiptHash, digest);
    }

    function confirmDestinationFinality(
        bytes32 messageId, bytes32 receiptHash, uint64 destinationBlockNumber,
        uint64 confirmations, bytes[] calldata signatures
    ) external {
        MessageRecord storage record = _requireStatus(messageId, MessageStatus.DestinationExecuted);
        if (destinationBlockNumber != record.destinationBlockNumber
            || confirmations < minimumDestinationConfirmations) revert InsufficientFinality();
        bytes32 digest = destinationFinalityDigest(messageId, receiptHash, destinationBlockNumber, confirmations);
        _verifyQuorum(digest, signatures);
        record.finalityReceiptHash = receiptHash;
        record.status = MessageStatus.DestinationFinalized;
        ICanonicalAttestedLifecycleRouter(router).confirmDestinationFinality(
            record.routeDecisionHash, messageId, receiptHash
        );
        emit AttestedLifecycleTransition(messageId, MessageStatus.DestinationFinalized, receiptHash, digest);
    }

    function fail(bytes32 messageId, bytes32 failureHash, bytes[] calldata signatures) external {
        MessageRecord storage record = _messages[messageId];
        if (record.status < MessageStatus.Dispatched || record.status >= MessageStatus.DestinationFinalized) {
            revert InvalidStatus();
        }
        bytes32 digest = failureDigest(messageId, failureHash);
        _verifyQuorum(digest, signatures);
        record.finalityReceiptHash = failureHash;
        record.status = MessageStatus.Failed;
        ICanonicalAttestedLifecycleRouter(router).failRoute(record.routeDecisionHash, messageId, failureHash);
        emit AttestedLifecycleTransition(messageId, MessageStatus.Failed, failureHash, digest);
    }

    function getMessage(bytes32 messageId) external view returns (MessageRecord memory) {
        MessageRecord memory record = _messages[messageId];
        if (record.status == MessageStatus.None) revert InvalidStatus();
        return record;
    }

    function _requireStatus(bytes32 messageId, MessageStatus expected)
        private view returns (MessageRecord storage record) {
        record = _messages[messageId];
        if (record.status != expected) revert InvalidStatus();
    }

    function _verifyQuorum(bytes32 digest, bytes[] calldata signatures) private view {
        if (digest == bytes32(0) || signatures.length < threshold || signatures.length > reporterCount) {
            revert InvalidAttestation();
        }
        bytes32 signedDigest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        address previous;
        for (uint256 index = 0; index < signatures.length; index++) {
            address signer = _recover(signedDigest, signatures[index]);
            if (!isReporter[signer] || signer <= previous) revert InvalidAttestation();
            previous = signer;
        }
    }

    function _recover(bytes32 digest, bytes calldata signature) private pure returns (address signer) {
        if (signature.length != 65) revert InvalidAttestation();
        bytes32 r; bytes32 s; uint8 v;
        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        if (v < 27) v += 27;
        if (v != 27 && v != 28
            || uint256(s) > 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0) {
            revert InvalidAttestation();
        }
        signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert InvalidAttestation();
    }
}
