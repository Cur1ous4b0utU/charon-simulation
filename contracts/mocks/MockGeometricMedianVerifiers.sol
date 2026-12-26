// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract MockGeometricMedianVerifiers {
    bool public result = true;

    function setResult(bool value) external { result = value; }

    function verifyProof(uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[4] calldata)
        external view returns (bool) { return result; }
    function verifyProof(uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[5] calldata)
        external view returns (bool) { return result; }
    function verifyProof(uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[7] calldata)
        external view returns (bool) { return result; }
}

contract MockVerifier4 {
    function verifyProof(uint256[2] calldata a, uint256[2][2] calldata, uint256[2] calldata, uint256[4] calldata)
        external pure returns (bool) { return a[0] == 1; }
}

contract MockVerifier5 {
    function verifyProof(uint256[2] calldata a, uint256[2][2] calldata, uint256[2] calldata, uint256[5] calldata)
        external pure returns (bool) { return a[0] == 1; }
}

contract MockVerifier7 {
    function verifyProof(uint256[2] calldata a, uint256[2][2] calldata, uint256[2] calldata, uint256[7] calldata)
        external pure returns (bool) { return a[0] == 1; }
}
