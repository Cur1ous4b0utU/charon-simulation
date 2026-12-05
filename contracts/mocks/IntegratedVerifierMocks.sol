// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../NewRelayRegistry.sol";

contract MockWesolowskiVerifier {
    bool public result = true;

    function setResult(bool value) external {
        result = value;
    }

    function verify(
        bytes32 seed,
        uint256,
        bytes calldata,
        bytes calldata
    ) external view returns (bool) {
        seed;
        return result;
    }
}

contract MockMetricsAggregateVerifier {
    bool public result = true;

    function setResult(bool value) external {
        result = value;
    }

    function verifyProof(
        uint256[2] calldata,
        uint256[2][2] calldata,
        uint256[2] calldata,
        uint256[8] calldata
    ) external view returns (bool) {
        return result;
    }
}

contract MockReclaimVerifier {
    bool public shouldRevert;

    function setShouldRevert(bool value) external {
        shouldRevert = value;
    }

    function verifyProof(Reclaim.Proof calldata) external view {
        require(!shouldRevert, "invalid reclaim proof");
    }
}

contract MockRobustAggregationVerifier {
    bool public result = true;

    function setResult(bool value) external {
        result = value;
    }

    function verifyProof(
        uint256[2] calldata,
        uint256[2][2] calldata,
        uint256[2] calldata,
        uint256[10] calldata
    ) external view returns (bool) {
        return result;
    }
}

contract MockRelayWeightTarget {
    uint256[5] public latestWeights;

    function updateMautWeights(
        uint256 security,
        uint256 latency,
        uint256 cost,
        uint256 load,
        uint256 reliability
    ) external {
        latestWeights = [security, latency, cost, load, reliability];
    }
}
