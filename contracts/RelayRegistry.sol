// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./Verifier.sol";

/**
 * @title RelayRegistry (Base)
 * @notice Base contract for relay chain message verification via ZKP batch processing.
 * @dev Each local relay node deploys this. Prover SC→RC sends batch ZKP here.
 */
contract RelayRegistry {
    address public owner;
    Groth16Verifier public verifier;

    event RelayedFromSource(
        address indexed sourceAddress,
        address indexed targetReceiver,
        bytes data,
        uint256 nonce,
        bytes32 messageHash
    );

    constructor(address _verifierAddress) {
        owner = msg.sender;
        verifier = Groth16Verifier(_verifierAddress);
    }

    /**
     * @notice Verify a batch of transactions from Source Chain using ZKP
     * @param pA         Groth16 proof component A
     * @param pB         Groth16 proof component B
     * @param pC         Groth16 proof component C
     * @param publicSignals  [merkleRoot] - Poseidon Merkle root of the batch
     * @param sourceAddresses  Array of source addresses
     * @param targetReceiver   Common target receiver address
     * @param datas      Array of payload data
     * @param nonces     Array of nonces
     */
    function relayBatchFromSourceWithZKP(
        uint[2] memory pA,
        uint[2][2] memory pB,
        uint[2] memory pC,
        uint256[1] memory publicSignals,
        address[] calldata sourceAddresses,
        address targetReceiver,
        bytes[] calldata datas,
        uint256[] calldata nonces
    ) external {
        // 1. Verify batch ZK proof
        require(verifier.verifyProof(pA, pB, pC, publicSignals), "ZK: Invalid Batch Proof");

        // 2. Emit individual relay events for Prover RC→DC to pick up
        for (uint i = 0; i < sourceAddresses.length; i++) {
            bytes32 messageHash = keccak256(
                abi.encodePacked(sourceAddresses[i], address(this), datas[i], nonces[i])
            );
            emit RelayedFromSource(sourceAddresses[i], targetReceiver, datas[i], nonces[i], messageHash);
        }
    }
}
