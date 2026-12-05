// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ICanonicalDestinationHyperlaneMailbox {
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

/// @title CanonicalHyperlaneDestination
/// @notice Destination-side state and acknowledgement endpoint for CHARON's
///         Hyperlane-backed provider adapter.
contract CanonicalHyperlaneDestination {
    bytes32 public constant DESTINATION_RECEIPT_DOMAIN =
        keccak256("CHARON_HYPERLANE_DESTINATION_RECEIPT_V1");
    uint256 public constant ACKNOWLEDGEMENT_GAS_LIMIT = 400_000;

    error OnlyOwner();
    error OnlyMailbox();
    error InvalidConfiguration();
    error InvalidRemote();
    error AlreadyBound();
    error AlreadyProcessed();
    error InsufficientProviderFee(uint256 required, uint256 available);

    event SourceAdapterBound(bytes32 indexed sourceAdapter);
    event DestinationApplied(
        bytes32 indexed messageId,
        bytes32 indexed routeDecisionHash,
        bytes32 payloadHash,
        bytes32 destinationReceiptHash,
        bytes32 acknowledgementProviderMessageId,
        uint256 acknowledgementFee
    );
    event Funded(address indexed funder, uint256 amount);

    address public immutable owner;
    ICanonicalDestinationHyperlaneMailbox public immutable mailbox;
    uint32 public immutable sourceDomain;
    uint32 public immutable destinationDomain;
    bytes32 public sourceAdapter;
    uint256 public appliedCount;

    mapping(bytes32 => bytes32) public appliedPayloads;
    mapping(bytes32 => bytes32) public destinationReceipts;
    mapping(bytes32 => bytes32) public acknowledgementProviderMessages;

    constructor(address mailboxAddress, uint32 source) {
        if (mailboxAddress == address(0) || source == 0) revert InvalidConfiguration();
        owner = msg.sender;
        mailbox = ICanonicalDestinationHyperlaneMailbox(mailboxAddress);
        destinationDomain = ICanonicalDestinationHyperlaneMailbox(mailboxAddress).localDomain();
        if (destinationDomain == 0 || destinationDomain == source) revert InvalidConfiguration();
        sourceDomain = source;
    }

    receive() external payable { emit Funded(msg.sender, msg.value); }

    function withdraw(address payable recipient, uint256 amount) external {
        if (msg.sender != owner) revert OnlyOwner();
        if (recipient == address(0) || amount > address(this).balance) revert InvalidConfiguration();
        (bool sent,) = recipient.call{value: amount}("");
        if (!sent) revert InvalidConfiguration();
    }

    function bindSourceAdapter(bytes32 adapter) external {
        if (msg.sender != owner) revert OnlyOwner();
        if (adapter == bytes32(0)) revert InvalidConfiguration();
        if (sourceAdapter != bytes32(0)) revert AlreadyBound();
        sourceAdapter = adapter;
        emit SourceAdapterBound(adapter);
    }

    function handle(uint32 origin, bytes32 sender, bytes calldata body) external {
        if (msg.sender != address(mailbox)) revert OnlyMailbox();
        if (sourceAdapter == bytes32(0) || origin != sourceDomain || sender != sourceAdapter) {
            revert InvalidRemote();
        }
        (bytes32 messageId, bytes32 routeDecisionHash, bytes32 payloadHash) =
            abi.decode(body, (bytes32, bytes32, bytes32));
        if (messageId == bytes32(0) || routeDecisionHash == bytes32(0)
            || payloadHash == bytes32(0)) revert InvalidRemote();
        if (destinationReceipts[messageId] != bytes32(0)) revert AlreadyProcessed();
        bytes32 destinationReceiptHash = keccak256(abi.encode(DESTINATION_RECEIPT_DOMAIN,
            destinationDomain, messageId, routeDecisionHash, payloadHash));
        bytes memory acknowledgement = abi.encode(messageId, routeDecisionHash,
            payloadHash, destinationReceiptHash);
        bytes memory metadata = _hookMetadata(ACKNOWLEDGEMENT_GAS_LIMIT);
        uint256 fee = mailbox.quoteDispatch(sourceDomain, sourceAdapter,
            acknowledgement, metadata);
        if (address(this).balance < fee) revert InsufficientProviderFee(fee, address(this).balance);
        appliedPayloads[messageId] = payloadHash;
        destinationReceipts[messageId] = destinationReceiptHash;
        appliedCount += 1;
        bytes32 providerMessageId = mailbox.dispatch{value: fee}(
            sourceDomain, sourceAdapter, acknowledgement, metadata);
        acknowledgementProviderMessages[messageId] = providerMessageId;
        emit DestinationApplied(messageId, routeDecisionHash, payloadHash,
            destinationReceiptHash, providerMessageId, fee);
    }

    /// @dev Hyperlane StandardHookMetadata packed layout:
    ///      uint16 variant, uint256 msgValue, uint256 gasLimit, address refund.
    function _hookMetadata(uint256 gasLimit) private view returns (bytes memory) {
        return abi.encodePacked(uint16(1), uint256(0), gasLimit, address(this));
    }
}
