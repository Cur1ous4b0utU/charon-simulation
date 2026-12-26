// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./Verifier.sol";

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
        require(verifier.verifyProof(pA, pB, pC, publicSignals), "ZK: Invalid Batch Proof");

        for (uint i = 0; i < sourceAddresses.length; i++) {
            bytes32 messageHash = keccak256(
                abi.encodePacked(sourceAddresses[i], address(this), datas[i], nonces[i])
            );
            emit RelayedFromSource(sourceAddresses[i], targetReceiver, datas[i], nonces[i], messageHash);
        }
    }
}
