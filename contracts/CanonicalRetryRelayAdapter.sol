// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ICanonicalRetryLifecycleRouter {
    function confirmSource(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function confirmDestinationExecution(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function confirmDestinationFinality(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function failRoute(bytes32 routeDecisionHash, bytes32 messageId, bytes32 failureHash) external;
}

/// @title CanonicalRetryRelayAdapter
/// @notice A bounded-retry provider adapter for the canonical CHARON lifecycle.
/// @dev The router sees one stable message ID. Provider attempts remain internal to
///      this adapter until source confirmation or terminal failure.
contract CanonicalRetryRelayAdapter {
    enum MessageStatus {
        None,
        AttemptActive,
        SourceConfirmed,
        DestinationExecuted,
        DestinationFinalized,
        Failed
    }

    struct Message {
        bytes32 routeDecisionHash;
        bytes32 payloadHash;
        bytes32 lastFailureHash;
        uint64 attempt;
        uint64 deadlineBlock;
        MessageStatus status;
    }

    bytes32 public constant MESSAGE_DOMAIN = keccak256("CHARON_RETRY_MESSAGE_V1");
    bytes32 public constant TIMEOUT_DOMAIN = keccak256("CHARON_RETRY_TIMEOUT_V1");

    error OnlyRouter();
    error OnlyExecutor();
    error InvalidConfiguration();
    error InvalidMessage();
    error InvalidStatus();
    error InvalidReceipt();
    error AttemptExpired();
    error AttemptNotExpired();

    event MessageDispatched(
        bytes32 indexed routeDecisionHash,
        bytes32 indexed messageId,
        bytes32 payloadHash
    );
    event AttemptStarted(bytes32 indexed messageId, uint64 indexed attempt, uint64 deadlineBlock);
    event AttemptFailed(bytes32 indexed messageId, uint64 indexed attempt, bytes32 failureHash, bool terminal);
    event SourceConfirmed(bytes32 indexed messageId, bytes32 receiptHash);
    event DestinationExecuted(bytes32 indexed messageId, bytes32 receiptHash);
    event DestinationFinalized(bytes32 indexed messageId, bytes32 receiptHash);
    event TerminalFailure(bytes32 indexed messageId, bytes32 failureHash);

    address public immutable router;
    address public immutable executor;
    uint64 public immutable maximumAttempts;
    uint64 public immutable attemptTimeoutBlocks;
    uint256 public nonce;

    mapping(bytes32 => Message) private _messages;
    mapping(bytes32 => bytes32) public routeMessages;

    constructor(address routerAddress, address executorAddress, uint64 maxAttempts, uint64 timeoutBlocks) {
        if (routerAddress == address(0) || executorAddress == address(0)
            || maxAttempts == 0 || timeoutBlocks == 0) revert InvalidConfiguration();
        router = routerAddress;
        executor = executorAddress;
        maximumAttempts = maxAttempts;
        attemptTimeoutBlocks = timeoutBlocks;
    }

    modifier onlyRouter() {
        if (msg.sender != router) revert OnlyRouter();
        _;
    }

    modifier onlyExecutor() {
        if (msg.sender != executor) revert OnlyExecutor();
        _;
    }

    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash)
        external onlyRouter returns (bytes32 messageId) {
        if (routeDecisionHash == bytes32(0) || payloadHash == bytes32(0)
            || routeMessages[routeDecisionHash] != bytes32(0)) revert InvalidMessage();
        messageId = keccak256(abi.encode(MESSAGE_DOMAIN, block.chainid, address(this),
            routeDecisionHash, payloadHash, nonce++));
        uint64 deadline = _deadline();
        _messages[messageId] = Message(routeDecisionHash, payloadHash, bytes32(0),
            1, deadline, MessageStatus.AttemptActive);
        routeMessages[routeDecisionHash] = messageId;
        emit MessageDispatched(routeDecisionHash, messageId, payloadHash);
        emit AttemptStarted(messageId, 1, deadline);
    }

    function reportAttemptFailure(bytes32 messageId, bytes32 failureHash) external onlyExecutor {
        if (failureHash == bytes32(0)) revert InvalidReceipt();
        Message storage message = _active(messageId);
        _retryOrFail(messageId, message, failureHash);
    }

    /// @notice Anyone may advance an expired attempt, preventing executor-induced deadlock.
    function expireAttempt(bytes32 messageId) external {
        Message storage message = _active(messageId);
        if (block.number <= message.deadlineBlock) revert AttemptNotExpired();
        bytes32 failureHash = keccak256(abi.encode(TIMEOUT_DOMAIN, messageId,
            message.attempt, message.deadlineBlock));
        _retryOrFail(messageId, message, failureHash);
    }

    function confirmSource(bytes32 messageId, bytes32 receiptHash) external onlyExecutor {
        if (receiptHash == bytes32(0)) revert InvalidReceipt();
        Message storage message = _active(messageId);
        if (block.number > message.deadlineBlock) revert AttemptExpired();
        message.status = MessageStatus.SourceConfirmed;
        ICanonicalRetryLifecycleRouter(router).confirmSource(
            message.routeDecisionHash, messageId, receiptHash);
        emit SourceConfirmed(messageId, receiptHash);
    }

    function confirmDestinationExecution(bytes32 messageId, bytes32 receiptHash) external onlyExecutor {
        if (receiptHash == bytes32(0)) revert InvalidReceipt();
        Message storage message = _message(messageId);
        if (message.status != MessageStatus.SourceConfirmed) revert InvalidStatus();
        message.status = MessageStatus.DestinationExecuted;
        ICanonicalRetryLifecycleRouter(router).confirmDestinationExecution(
            message.routeDecisionHash, messageId, receiptHash);
        emit DestinationExecuted(messageId, receiptHash);
    }

    function confirmDestinationFinality(bytes32 messageId, bytes32 receiptHash) external onlyExecutor {
        if (receiptHash == bytes32(0)) revert InvalidReceipt();
        Message storage message = _message(messageId);
        if (message.status != MessageStatus.DestinationExecuted) revert InvalidStatus();
        message.status = MessageStatus.DestinationFinalized;
        ICanonicalRetryLifecycleRouter(router).confirmDestinationFinality(
            message.routeDecisionHash, messageId, receiptHash);
        emit DestinationFinalized(messageId, receiptHash);
    }

    function reportTerminalFailure(bytes32 messageId, bytes32 failureHash) external onlyExecutor {
        if (failureHash == bytes32(0)) revert InvalidReceipt();
        Message storage message = _message(messageId);
        if (message.status < MessageStatus.AttemptActive
            || message.status >= MessageStatus.DestinationFinalized) revert InvalidStatus();
        message.lastFailureHash = failureHash;
        message.status = MessageStatus.Failed;
        ICanonicalRetryLifecycleRouter(router).failRoute(
            message.routeDecisionHash, messageId, failureHash);
        emit TerminalFailure(messageId, failureHash);
    }

    function getMessage(bytes32 messageId) external view returns (Message memory) {
        Message memory message = _messages[messageId];
        if (message.status == MessageStatus.None) revert InvalidMessage();
        return message;
    }

    function _retryOrFail(bytes32 messageId, Message storage message, bytes32 failureHash) private {
        uint64 failedAttempt = message.attempt;
        message.lastFailureHash = failureHash;
        if (failedAttempt >= maximumAttempts) {
            message.status = MessageStatus.Failed;
            ICanonicalRetryLifecycleRouter(router).failRoute(
                message.routeDecisionHash, messageId, failureHash);
            emit AttemptFailed(messageId, failedAttempt, failureHash, true);
            emit TerminalFailure(messageId, failureHash);
            return;
        }
        message.attempt = failedAttempt + 1;
        message.deadlineBlock = _deadline();
        emit AttemptFailed(messageId, failedAttempt, failureHash, false);
        emit AttemptStarted(messageId, message.attempt, message.deadlineBlock);
    }

    function _message(bytes32 messageId) private view returns (Message storage message) {
        message = _messages[messageId];
        if (message.status == MessageStatus.None) revert InvalidMessage();
    }

    function _active(bytes32 messageId) private view returns (Message storage message) {
        message = _message(messageId);
        if (message.status != MessageStatus.AttemptActive) revert InvalidStatus();
    }

    function _deadline() private view returns (uint64) {
        uint256 deadline = block.number + attemptTimeoutBlocks;
        if (deadline > type(uint64).max) revert InvalidConfiguration();
        return uint64(deadline);
    }
}
