// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./Verifier.sol";

contract TargetReceiver {
    address public immutable verifierAddress;

    event MessageReceived(address indexed from, bytes data, uint256 nonce, bytes32 messageHash);

    constructor(address _verifierAddress) {
        require(_verifierAddress != address(0), "TargetReceiver: Invalid verifier address");
        verifierAddress = _verifierAddress;
    }

    function receiveBatchRelayWithZKP(
        uint[2] calldata _pA,
        uint[2][2] calldata _pB,
        uint[2] calldata _pC,
        uint256[1] calldata _pubSignals,
        address[] calldata _froms,
        bytes[] calldata _datas,
        uint256[] calldata _nonces
    ) external {
        bool verified = Groth16Verifier(verifierAddress).verifyProof(_pA, _pB, _pC, _pubSignals);
        require(verified, "TargetReceiver: Invalid Batch ZK proof");

        for (uint i = 0; i < _froms.length; i++) {
            bytes32 messageHash = keccak256(
                abi.encodePacked(_froms[i], address(this), _datas[i], _nonces[i])
            );
            emit MessageReceived(_froms[i], _datas[i], _nonces[i], messageHash);
        }
    }
}
