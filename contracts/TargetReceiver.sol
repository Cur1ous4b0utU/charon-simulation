// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./Verifier.sol";

/**
 * @title TargetReceiver
 * @notice Destination chain contract that receives batched cross-chain messages with ZKP.
 * @dev Verifies Groth16 proof of the Poseidon Merkle Tree then emits individual message events.
 */
contract TargetReceiver {
    address public immutable verifierAddress;

    event MessageReceived(address indexed from, bytes data, uint256 nonce, bytes32 messageHash);

    constructor(address _verifierAddress) {
        require(_verifierAddress != address(0), "TargetReceiver: Invalid verifier address");
        verifierAddress = _verifierAddress;
    }

    /**
     * @notice Receive a batch of relayed messages with ZKP verification
     * @param _pA          Groth16 proof component A
     * @param _pB          Groth16 proof component B
     * @param _pC          Groth16 proof component C
     * @param _pubSignals  [merkleRoot] of the batch
     * @param _froms       Array of original sender addresses
     * @param _datas       Array of message payloads
     * @param _nonces      Array of nonces
     */
    function receiveBatchRelayWithZKP(
        uint[2] calldata _pA,
        uint[2][2] calldata _pB,
        uint[2] calldata _pC,
        uint256[1] calldata _pubSignals,
        address[] calldata _froms,
        bytes[] calldata _datas,
        uint256[] calldata _nonces
    ) external {
        // 1. Verify batch ZK proof
        bool verified = Groth16Verifier(verifierAddress).verifyProof(_pA, _pB, _pC, _pubSignals);
        require(verified, "TargetReceiver: Invalid Batch ZK proof");

        // 2. Process individual messages
        for (uint i = 0; i < _froms.length; i++) {
            bytes32 messageHash = keccak256(
                abi.encodePacked(_froms[i], address(this), _datas[i], _nonces[i])
            );
            emit MessageReceived(_froms[i], _datas[i], _nonces[i], messageHash);
        }
    }
}
