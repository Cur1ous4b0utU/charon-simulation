// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ICanonicalHyperlaneLifecycleRouter {
    function confirmSource(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function confirmDestinationExecution(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
    function confirmDestinationFinality(bytes32 routeDecisionHash, bytes32 messageId, bytes32 receiptHash) external;
}

interface ICanonicalHyperlaneMailbox {
    function localDomain() external view returns (uint32);
    function dispatch(uint32 destinationDomain, bytes32 recipientAddress, bytes calldata messageBody)
        external payable returns (bytes32 messageId);
    function quoteDispatch(uint32 destinationDomain, bytes32 recipientAddress, bytes calldata messageBody)
        external view returns (uint256 fee);
    function dispatch(uint32 destinationDomain, bytes32 recipientAddress, bytes calldata messageBody,
        bytes calldata defaultHookMetadata) external payable returns (bytes32 messageId);
    function quoteDispatch(uint32 destinationDomain, bytes32 recipientAddress, bytes calldata messageBody,
        bytes calldata defaultHookMetadata) external view returns (uint256 fee);
}

/// @title CanonicalHyperlaneAdapter
/// @notice Canonical CHARON router adapter backed by a public Hyperlane Mailbox.
/// @dev A forward Hyperlane message carries the route binding to the destination.
///      An authenticated return message advances destination execution and finality
///      on the source router without relying on CHARON's reporter quorum.
contract CanonicalHyperlaneAdapter {
    enum MessageStatus { None, Dispatched, SourceConfirmed, DestinationFinalized }

    struct Message {
        bytes32 routeDecisionHash;
        bytes32 payloadHash;
        bytes32 providerMessageId;
        bytes32 destinationReceiptHash;
        MessageStatus status;
    }

    bytes32 public constant MESSAGE_DOMAIN = keccak256("CHARON_HYPERLANE_MESSAGE_V1");
    bytes32 public constant SOURCE_RECEIPT_DOMAIN = keccak256("CHARON_HYPERLANE_SOURCE_RECEIPT_V1");
    bytes32 public constant FINALITY_RECEIPT_DOMAIN = keccak256("CHARON_HYPERLANE_FINALITY_RECEIPT_V1");
    uint256 public constant FORWARD_GAS_LIMIT = 400_000;

    error OnlyRouter();
    error OnlyMailbox();
    error OnlyFundingManager();
    error InvalidConfiguration();
    error InvalidMessage();
    error InvalidStatus();
    error InvalidRemote();
    error InsufficientProviderFee(uint256 required, uint256 available);

    event HyperlaneMessageDispatched(
        bytes32 indexed routeDecisionHash,
        bytes32 indexed messageId,
        bytes32 indexed providerMessageId,
        uint256 providerFee
    );
    event HyperlaneSourceConfirmed(bytes32 indexed messageId, bytes32 receiptHash);
    event HyperlaneAcknowledged(
        bytes32 indexed messageId,
        bytes32 destinationReceiptHash,
        bytes32 finalityReceiptHash
    );
    event Funded(address indexed funder, uint256 amount);

    address public immutable router;
    address public immutable fundingManager;
    ICanonicalHyperlaneMailbox public immutable mailbox;
    uint32 public immutable sourceDomain;
    uint32 public immutable destinationDomain;
    bytes32 public immutable destinationReceiver;
    uint256 public nonce;

    mapping(bytes32 => Message) private _messages;
    mapping(bytes32 => bytes32) public routeMessages;
    mapping(bytes32 => bytes32) public providerMessages;

    constructor(address routerAddress, address mailboxAddress,
        uint32 destination, bytes32 receiver) {
        if (routerAddress == address(0) || mailboxAddress == address(0)
            || destination == 0 || receiver == bytes32(0)) revert InvalidConfiguration();
        router = routerAddress;
        fundingManager = msg.sender;
        mailbox = ICanonicalHyperlaneMailbox(mailboxAddress);
        sourceDomain = ICanonicalHyperlaneMailbox(mailboxAddress).localDomain();
        if (sourceDomain == 0 || sourceDomain == destination) revert InvalidConfiguration();
        destinationDomain = destination;
        destinationReceiver = receiver;
    }

    receive() external payable { emit Funded(msg.sender, msg.value); }

    function withdraw(address payable recipient, uint256 amount) external {
        if (msg.sender != fundingManager) revert OnlyFundingManager();
        if (recipient == address(0) || amount > address(this).balance) revert InvalidConfiguration();
        (bool sent,) = recipient.call{value: amount}("");
        if (!sent) revert InvalidConfiguration();
    }

    function dispatch(bytes32 routeDecisionHash, bytes32 payloadHash)
        external returns (bytes32 messageId) {
        if (msg.sender != router) revert OnlyRouter();
        if (routeDecisionHash == bytes32(0) || payloadHash == bytes32(0)
            || routeMessages[routeDecisionHash] != bytes32(0)) revert InvalidMessage();
        messageId = keccak256(abi.encode(MESSAGE_DOMAIN, sourceDomain, destinationDomain,
            address(this), routeDecisionHash, payloadHash, nonce++));
        bytes memory body = abi.encode(messageId, routeDecisionHash, payloadHash);
        bytes memory metadata = _hookMetadata(FORWARD_GAS_LIMIT);
        uint256 fee = mailbox.quoteDispatch(destinationDomain, destinationReceiver, body, metadata);
        if (address(this).balance < fee) revert InsufficientProviderFee(fee, address(this).balance);
        bytes32 providerMessageId = mailbox.dispatch{value: fee}(
            destinationDomain, destinationReceiver, body, metadata);
        if (providerMessageId == bytes32(0)) revert InvalidMessage();
        _messages[messageId] = Message(routeDecisionHash, payloadHash,
            providerMessageId, bytes32(0), MessageStatus.Dispatched);
        routeMessages[routeDecisionHash] = messageId;
        providerMessages[providerMessageId] = messageId;
        emit HyperlaneMessageDispatched(routeDecisionHash, messageId, providerMessageId, fee);
    }

    /// @notice Permissionless post-dispatch synchronization after the router has
    ///         stored the message ID returned by this adapter.
    function confirmProviderDispatch(bytes32 messageId) external {
        Message storage message = _message(messageId);
        if (message.status != MessageStatus.Dispatched) revert InvalidStatus();
        _confirmSource(messageId, message);
    }

    /// @notice Hyperlane recipient entry point for destination acknowledgements.
    function handle(uint32 origin, bytes32 sender, bytes calldata body) external {
        if (msg.sender != address(mailbox)) revert OnlyMailbox();
        if (origin != destinationDomain || sender != destinationReceiver) revert InvalidRemote();
        (bytes32 messageId, bytes32 routeDecisionHash, bytes32 payloadHash,
            bytes32 destinationReceiptHash) = abi.decode(body,
                (bytes32, bytes32, bytes32, bytes32));
        Message storage message = _message(messageId);
        // A public relayer can return the authenticated acknowledgement before
        // an off-chain collector calls confirmProviderDispatch. Because only the
        // configured Mailbox/remote receiver can reach this point, advance the
        // source receipt atomically instead of rejecting a valid fast delivery.
        if (message.status == MessageStatus.Dispatched) {
            _confirmSource(messageId, message);
        } else if (message.status != MessageStatus.SourceConfirmed) {
            revert InvalidStatus();
        }
        if (message.routeDecisionHash != routeDecisionHash || message.payloadHash != payloadHash
            || destinationReceiptHash == bytes32(0)) revert InvalidMessage();
        message.destinationReceiptHash = destinationReceiptHash;
        message.status = MessageStatus.DestinationFinalized;
        ICanonicalHyperlaneLifecycleRouter(router).confirmDestinationExecution(
            routeDecisionHash, messageId, destinationReceiptHash);
        bytes32 finalityReceiptHash = keccak256(abi.encode(FINALITY_RECEIPT_DOMAIN,
            origin, sender, messageId, destinationReceiptHash));
        ICanonicalHyperlaneLifecycleRouter(router).confirmDestinationFinality(
            routeDecisionHash, messageId, finalityReceiptHash);
        emit HyperlaneAcknowledged(messageId, destinationReceiptHash, finalityReceiptHash);
    }

    function quote(bytes32 routeDecisionHash, bytes32 payloadHash) external view returns (uint256) {
        bytes32 messageId = keccak256(abi.encode(MESSAGE_DOMAIN, sourceDomain, destinationDomain,
            address(this), routeDecisionHash, payloadHash, nonce));
        return mailbox.quoteDispatch(destinationDomain, destinationReceiver,
            abi.encode(messageId, routeDecisionHash, payloadHash),
            _hookMetadata(FORWARD_GAS_LIMIT));
    }

    function getMessage(bytes32 messageId) external view returns (Message memory) {
        Message memory message = _messages[messageId];
        if (message.status == MessageStatus.None) revert InvalidMessage();
        return message;
    }

    function _message(bytes32 messageId) private view returns (Message storage message) {
        message = _messages[messageId];
        if (message.status == MessageStatus.None) revert InvalidMessage();
    }

    function _confirmSource(bytes32 messageId, Message storage message) private {
        bytes32 receiptHash = keccak256(abi.encode(SOURCE_RECEIPT_DOMAIN,
            sourceDomain, destinationDomain, message.providerMessageId));
        message.status = MessageStatus.SourceConfirmed;
        ICanonicalHyperlaneLifecycleRouter(router).confirmSource(
            message.routeDecisionHash, messageId, receiptHash);
        emit HyperlaneSourceConfirmed(messageId, receiptHash);
    }

    /// @dev Hyperlane StandardHookMetadata packed layout:
    ///      uint16 variant, uint256 msgValue, uint256 gasLimit, address refund.
    function _hookMetadata(uint256 gasLimit) private view returns (bytes memory) {
        return abi.encodePacked(uint16(1), uint256(0), gasLimit, address(this));
    }
}
