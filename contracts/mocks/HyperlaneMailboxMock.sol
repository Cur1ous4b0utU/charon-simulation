// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IHyperlaneMessageRecipientMock {
    function handle(uint32 origin, bytes32 sender, bytes calldata body) external;
}

interface IHyperlaneMailboxDeliveryMock {
    function deliver(uint32 origin, bytes32 sender, bytes32 recipient,
        bytes calldata body, bytes32 messageId) external;
}

contract HyperlaneMailboxMock {
    struct OutboundMessage {
        uint32 destination;
        bytes32 sender;
        bytes32 recipient;
        bytes body;
        bytes metadata;
        bool relayed;
    }

    error InvalidRemote();
    error InvalidFee();
    error InvalidMessage();
    error AlreadyRelayed();

    uint32 public immutable localDomain;
    uint256 public immutable dispatchFee;
    uint256 public nonce;
    mapping(uint32 => address) public remoteMailboxes;
    mapping(bytes32 => OutboundMessage) private _messages;

    constructor(uint32 domain, uint256 fee) {
        localDomain = domain;
        dispatchFee = fee;
    }

    function setRemoteMailbox(uint32 domain, address remote) external {
        remoteMailboxes[domain] = remote;
    }

    function quoteDispatch(uint32, bytes32, bytes calldata) external view returns (uint256) {
        return dispatchFee;
    }

    function quoteDispatch(uint32, bytes32, bytes calldata, bytes calldata)
        external view returns (uint256) {
        return dispatchFee;
    }

    function dispatch(uint32 destination, bytes32 recipient, bytes calldata body)
        external payable returns (bytes32 messageId) {
        return _dispatch(destination, recipient, body, "");
    }

    function dispatch(uint32 destination, bytes32 recipient, bytes calldata body,
        bytes calldata metadata) external payable returns (bytes32 messageId) {
        return _dispatch(destination, recipient, body, metadata);
    }

    function _dispatch(uint32 destination, bytes32 recipient, bytes memory body,
        bytes memory metadata) private returns (bytes32 messageId) {
        if (msg.value < dispatchFee) revert InvalidFee();
        if (remoteMailboxes[destination] == address(0) || recipient == bytes32(0)) revert InvalidRemote();
        bytes32 sender = bytes32(uint256(uint160(msg.sender)));
        messageId = keccak256(abi.encode("HYPERLANE_MOCK_MESSAGE_V1", localDomain,
            destination, sender, recipient, body, nonce++));
        _messages[messageId] = OutboundMessage(destination, sender, recipient, body,
            metadata, false);
    }

    function relay(bytes32 messageId) external {
        OutboundMessage storage message = _messages[messageId];
        if (message.recipient == bytes32(0)) revert InvalidMessage();
        if (message.relayed) revert AlreadyRelayed();
        address remote = remoteMailboxes[message.destination];
        if (remote == address(0)) revert InvalidRemote();
        message.relayed = true;
        IHyperlaneMailboxDeliveryMock(remote).deliver(localDomain, message.sender,
            message.recipient, message.body, messageId);
    }

    function deliver(uint32 origin, bytes32 sender, bytes32 recipient,
        bytes calldata body, bytes32) external {
        if (remoteMailboxes[origin] != msg.sender) revert InvalidRemote();
        address target = address(uint160(uint256(recipient)));
        if (target == address(0)) revert InvalidMessage();
        IHyperlaneMessageRecipientMock(target).handle(origin, sender, body);
    }

    function getMessage(bytes32 messageId) external view returns (OutboundMessage memory) {
        OutboundMessage memory message = _messages[messageId];
        if (message.recipient == bytes32(0)) revert InvalidMessage();
        return message;
    }
}
