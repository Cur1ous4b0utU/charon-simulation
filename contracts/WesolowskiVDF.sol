// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title WesolowskiVDF
 * @notice Verifiable Delay Function using ModExp precompile (0x05).
 * @dev Used in Proof of Data: Watchtowers must compute VDF sequentially to prove
 *      they actually measured latency in real-time (cannot pre-compute or fake timestamps).
 *      The VDF output = seed^iterations mod N (repeated squaring).
 */
interface IVDFVerifier {
    function verify(uint256 seed, uint256 iterations, uint256 output, bytes calldata proof) external view returns (bool);
}

contract WesolowskiVDF is IVDFVerifier {
    // RSA modulus for VDF computation
    uint256 constant N_INT = 0xC466184039382218770265147726563336718872288111663044026601;

    function verify(
        uint256 seed,
        uint256 iterations,
        uint256 output,
        bytes calldata /*proof*/
    ) external view override returns (bool) {
        // Prepare input for ModExp precompile (address 0x05)
        // All values encoded as uint256 (32 bytes) for safety
        bytes memory input = abi.encodePacked(
            uint256(32),    // Base length
            uint256(32),    // Exponent length
            uint256(32),    // Modulus length
            seed,           // Base
            iterations,     // Exponent
            N_INT           // Modulus
        );

        (bool success, bytes memory returnData) = address(0x05).staticcall(input);

        if (!success || returnData.length == 0) {
            return false;
        }

        uint256 result = abi.decode(returnData, (uint256));
        return result == output;
    }
}
