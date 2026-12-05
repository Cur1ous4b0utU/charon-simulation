// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title CanonicalDestinationReceiver
/// @notice Replay-protected destination execution endpoint for the E2C attested profile.
contract CanonicalDestinationReceiver {
    bytes32 public constant EXECUTE_DOMAIN = keccak256("CHARON_E2C_RECEIVER_EXECUTE_V1");
    bytes32 public constant RECEIPT_DOMAIN = keccak256("CHARON_E2C_RECEIVER_RECEIPT_V1");

    error InvalidConfiguration();
    error InvalidAttestation();
    error AlreadyExecuted();
    error TargetExecutionFailed(bytes returnData);

    event CanonicalMessageExecuted(
        bytes32 indexed messageId,
        bytes32 indexed routeDecisionHash,
        address indexed target,
        bytes32 payloadHash,
        bytes32 sourceReceiptHash,
        bytes32 executionReceiptHash
    );

    address public immutable owner;
    uint256 public immutable sourceChainId;
    address public sourceAdapter;
    uint256 public immutable threshold;
    uint256 public immutable reporterCount;
    mapping(address => bool) public isReporter;
    mapping(bytes32 => bytes32) public executionReceipts;

    constructor(uint256 sourceChain, address[] memory reporters, uint256 reporterThreshold) {
        if (sourceChain == block.chainid || reporters.length == 0
            || reporterThreshold == 0 || reporterThreshold > reporters.length) revert InvalidConfiguration();
        owner = msg.sender;
        sourceChainId = sourceChain;
        threshold = reporterThreshold;
        reporterCount = reporters.length;
        for (uint256 index = 0; index < reporters.length; index++) {
            if (reporters[index] == address(0) || isReporter[reporters[index]]) revert InvalidConfiguration();
            isReporter[reporters[index]] = true;
        }
    }

    /// @notice One-time binding used because receiver and source adapter live on different chains.
    function bindSourceAdapter(address adapter) external {
        if (msg.sender != owner || adapter == address(0) || sourceAdapter != address(0)) {
            revert InvalidConfiguration();
        }
        sourceAdapter = adapter;
    }

    function executionDigest(
        bytes32 messageId, bytes32 routeDecisionHash, address target,
        bytes32 payloadHash, bytes32 sourceReceiptHash
    ) public view returns (bytes32) {
        return keccak256(abi.encode(EXECUTE_DOMAIN, block.chainid, address(this),
            sourceChainId, sourceAdapter, messageId, routeDecisionHash, target,
            payloadHash, sourceReceiptHash));
    }

    function execute(
        bytes32 messageId, bytes32 routeDecisionHash, address target, bytes calldata payload,
        bytes32 sourceReceiptHash, bytes[] calldata signatures
    ) external returns (bytes32 executionReceiptHash, bytes memory returnData) {
        if (sourceAdapter == address(0) || messageId == bytes32(0)
            || routeDecisionHash == bytes32(0) || target == address(0)
            || sourceReceiptHash == bytes32(0)) revert InvalidConfiguration();
        if (executionReceipts[messageId] != bytes32(0)) revert AlreadyExecuted();
        bytes32 payloadHash = keccak256(payload);
        _verifyQuorum(executionDigest(messageId, routeDecisionHash, target,
            payloadHash, sourceReceiptHash), signatures);
        // Mark before the external call. A target revert rolls this write back.
        executionReceipts[messageId] = bytes32(uint256(1));
        bool success;
        (success, returnData) = target.call(payload);
        if (!success) revert TargetExecutionFailed(returnData);
        executionReceiptHash = keccak256(abi.encode(RECEIPT_DOMAIN, block.chainid,
            address(this), messageId, routeDecisionHash, target, payloadHash,
            sourceReceiptHash, keccak256(returnData)));
        executionReceipts[messageId] = executionReceiptHash;
        emit CanonicalMessageExecuted(messageId, routeDecisionHash, target,
            payloadHash, sourceReceiptHash, executionReceiptHash);
    }

    function _verifyQuorum(bytes32 digest, bytes[] calldata signatures) private view {
        if (signatures.length < threshold || signatures.length > reporterCount) revert InvalidAttestation();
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
