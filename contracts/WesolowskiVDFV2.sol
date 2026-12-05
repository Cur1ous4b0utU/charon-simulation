// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title WesolowskiVDFV2
 * @notice Verifies y = x^(2^T) in the RSA-2048 group with a Wesolowski proof.
 * @dev x is deterministically mapped from a bytes32 seed into the quadratic
 *      residues. The Fiat-Shamir challenge binds seed, T, and y. Primality is
 *      checked as a 16-base strong probable prime test. This establishes a
 *      sequential-work claim under the unknown-order-group assumption; it does
 *      not measure wall-clock, geographic, or network latency.
 */
contract WesolowskiVDFV2 {
    uint256 public constant MODULUS_BYTES = 256;
    uint256 public constant MAX_DELAY = 10_000_000;
    uint256 public constant MAX_HASH_TO_PRIME_STEPS = 1024;
    bytes32 public constant INPUT_DOMAIN = 0x310a69bc36bdba4bf5484ded204addf0e121d08c816bbeddf8c9d6fb43c772a9;
    bytes32 public constant CHALLENGE_DOMAIN = 0x4692973292ca14e46aa59964dda96a2ceb829da3c1bdf0a9c75a6643ad419b43;

    uint256 private constant LIMBS = 32;
    uint256 private constant LIMB_BITS = 64;
    uint256 private constant LIMB_MASK = type(uint64).max;

    function modulus() public pure returns (bytes memory) {
        return hex"c7970ceedcc3b0754490201a7aa613cd73911081c790f5f1a8726f463550bb5b7ff0db8e1ea1189ec72f93d1650011bd721aeeacc2acde32a04107f0648c2813a31f5b0b7765ff8b44b4b6ffc93384b646eb09c7cf5e8592d40ea33c80039f35b4f14a04b51f7bfd781be4d1673164ba8eb991c2c4d730bbbe35f592bdef524af7e8daefd26c66fc02c479af89d64d373f442709439de66ceb955f3ea37d5159f6135809f85334b5cb1813addc80cd05609f10ac6a95ad65872c909525bdad32bc729592642920f24c61dc5b3c3b7923e56b16a4d9d373d8721f24a3fc0f1b3131f55615172866bccc30f95054c824e733a5eb6817f7bc16399d48c6361cc7e5";
    }

    function deriveInput(bytes32 seed) public view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked(INPUT_DOMAIN, seed));
        return _modExp(abi.encodePacked(digest), 2, modulus());
    }

    function deriveChallengePrime(bytes32 seed, uint256 delay, bytes calldata output)
        public view returns (uint256 prime, uint256 attempts)
    {
        if (delay == 0 || delay > MAX_DELAY || output.length != MODULUS_BYTES) return (0, 0);
        uint256 candidate = (uint256(keccak256(abi.encodePacked(CHALLENGE_DOMAIN, seed, delay, output))) >> 1)
            | (uint256(1) << 254) | 1;
        for (uint256 i = 0; i < MAX_HASH_TO_PRIME_STEPS; i++) {
            if (_isProbablePrime(candidate)) return (candidate, i + 1);
            candidate += 2;
        }
        return (0, 0);
    }

    function verify(bytes32 seed, uint256 delay, bytes calldata output, bytes calldata proof)
        external view returns (bool)
    {
        if (delay == 0 || delay > MAX_DELAY || output.length != MODULUS_BYTES || proof.length != MODULUS_BYTES) return false;
        uint256[32] memory n = _toLimbs(modulus());
        uint256[32] memory y = _toLimbs(output);
        uint256[32] memory pi = _toLimbs(proof);
        if (_isZero(y) || _isZero(pi) || !_lessThan(y, n) || !_lessThan(pi, n)) return false;

        (uint256 challenge,) = this.deriveChallengePrime(seed, delay, output);
        if (challenge == 0) return false;
        uint256 remainder = _modExpUint(2, delay, challenge);
        bytes memory x = deriveInput(seed);
        bytes memory piToChallenge = _modExp(proof, challenge, modulus());
        bytes memory xToRemainder = _modExp(x, remainder, modulus());
        uint256[32] memory lhs = _modMultiply(_toLimbs(piToChallenge), _toLimbs(xToRemainder), n);
        return _equal(lhs, y);
    }

    /** Exposed for cross-language arithmetic tests. */
    function modMultiply(bytes calldata left, bytes calldata right) external view returns (bytes memory) {
        require(left.length == MODULUS_BYTES && right.length == MODULUS_BYTES, "invalid length");
        uint256[32] memory n = _toLimbs(modulus());
        uint256[32] memory a = _toLimbs(left);
        uint256[32] memory b = _toLimbs(right);
        require(_lessThan(a, n) && _lessThan(b, n), "non-canonical operand");
        return _fromLimbs(_modMultiply(a, b, n));
    }

    function _modExp(bytes memory base, uint256 exponent, bytes memory modulusBytes) internal view returns (bytes memory result) {
        bytes memory input = abi.encodePacked(uint256(base.length), uint256(32), uint256(modulusBytes.length), base, exponent, modulusBytes);
        result = new bytes(modulusBytes.length);
        bool success;
        assembly { success := staticcall(gas(), 5, add(input, 32), mload(input), add(result, 32), mload(modulusBytes)) }
        require(success, "modexp failed");
    }

    function _modExpUint(uint256 base, uint256 exponent, uint256 mod) internal view returns (uint256 result) {
        bytes memory input = abi.encodePacked(uint256(32), uint256(32), uint256(32), base, exponent, mod);
        bool success;
        assembly { success := staticcall(gas(), 5, add(input, 32), mload(input), 0, 32) result := mload(0) }
        require(success, "uint modexp failed");
    }

    function _isProbablePrime(uint256 n) internal view returns (bool) {
        if (n < 2) return false;
        if (n == 2) return true;
        if ((n & 1) == 0) return false;
        uint256[14] memory small = [uint256(3),5,7,11,13,17,19,23,29,31,37,41,43,47];
        for (uint256 i = 0; i < small.length; i++) {
            if (n == small[i]) return true;
            if (n % small[i] == 0) return false;
        }
        uint256 d = n - 1;
        uint256 s;
        while ((d & 1) == 0) { d >>= 1; s++; }
        uint256[16] memory bases = [uint256(2),3,5,7,11,13,17,19,23,29,31,37,41,43,47,53];
        for (uint256 i = 0; i < bases.length; i++) {
            if (bases[i] >= n) continue;
            uint256 witness = _modExpUint(bases[i], d, n);
            if (witness == 1 || witness == n - 1) continue;
            bool passed;
            for (uint256 round = 1; round < s; round++) {
                witness = mulmod(witness, witness, n);
                if (witness == n - 1) { passed = true; break; }
            }
            if (!passed) return false;
        }
        return true;
    }

    function _modMultiply(uint256[32] memory a, uint256[32] memory b, uint256[32] memory n)
        internal view returns (uint256[32] memory)
    {
        // For odd N: ab = ((a+b)^2 - a^2 - b^2) / 2 (mod N).
        // Three exponent-2 ModExp calls plus limb addition/subtraction are much
        // cheaper on the EVM than a 2,048-bit schoolbook/Montgomery multiply.
        bytes memory nBytes = modulus();
        uint256[32] memory sum = _addMod(a, b, n);
        uint256[32] memory sumSquared = _toLimbs(_modExp(_fromLimbs(sum), 2, nBytes));
        uint256[32] memory aSquared = _toLimbs(_modExp(_fromLimbs(a), 2, nBytes));
        uint256[32] memory bSquared = _toLimbs(_modExp(_fromLimbs(b), 2, nBytes));
        uint256[32] memory doubledProduct = _subMod(_subMod(sumSquared, aSquared, n), bSquared, n);
        return _halfMod(doubledProduct, n);
    }

    function _addMod(uint256[32] memory a, uint256[32] memory b, uint256[32] memory n)
        internal pure returns (uint256[32] memory out)
    {
        uint256 carry;
        for (uint256 i = 0; i < LIMBS; i++) {
            uint256 value = a[i] + b[i] + carry;
            out[i] = value & LIMB_MASK;
            carry = value >> LIMB_BITS;
        }
        if (carry > 0 || !_lessThan(out, n)) out = _subtractWithHigh(out, n, carry);
    }

    function _subMod(uint256[32] memory a, uint256[32] memory b, uint256[32] memory n)
        internal pure returns (uint256[32] memory)
    {
        if (!_lessThan(a, b)) return _subtractWithHigh(a, b, 0);
        uint256[32] memory distance = _subtractWithHigh(b, a, 0);
        return _subtractWithHigh(n, distance, 0);
    }

    function _subtractWithHigh(uint256[32] memory a, uint256[32] memory b, uint256 high)
        internal pure returns (uint256[32] memory out)
    {
        uint256 borrow;
        for (uint256 i = 0; i < LIMBS; i++) {
            uint256 subtrahend = b[i] + borrow;
            if (a[i] >= subtrahend) { out[i] = a[i] - subtrahend; borrow = 0; }
            else { out[i] = (uint256(1) << LIMB_BITS) + a[i] - subtrahend; borrow = 1; }
        }
        require(high >= borrow, "bigint underflow");
    }

    function _halfMod(uint256[32] memory value, uint256[32] memory n)
        internal pure returns (uint256[32] memory out)
    {
        uint256 high;
        if ((value[0] & 1) == 1) {
            uint256 carry;
            for (uint256 i = 0; i < LIMBS; i++) {
                uint256 sum = value[i] + n[i] + carry;
                value[i] = sum & LIMB_MASK;
                carry = sum >> LIMB_BITS;
            }
            high = carry;
        }
        uint256 incoming = high;
        for (uint256 i = LIMBS; i > 0; i--) {
            uint256 limb = value[i - 1];
            out[i - 1] = (limb >> 1) | (incoming << (LIMB_BITS - 1));
            incoming = limb & 1;
        }
    }

    function _toLimbs(bytes memory value) internal pure returns (uint256[32] memory limbs) {
        require(value.length == MODULUS_BYTES, "invalid bigint length");
        for (uint256 limb = 0; limb < LIMBS; limb++) {
            uint256 start = MODULUS_BYTES - ((limb + 1) * 8);
            uint256 word;
            for (uint256 j = 0; j < 8; j++) word = (word << 8) | uint8(value[start + j]);
            limbs[limb] = word;
        }
    }

    function _fromLimbs(uint256[32] memory limbs) internal pure returns (bytes memory value) {
        value = new bytes(MODULUS_BYTES);
        for (uint256 limb = 0; limb < LIMBS; limb++) {
            uint256 start = MODULUS_BYTES - ((limb + 1) * 8);
            uint256 word = limbs[limb];
            for (uint256 j = 0; j < 8; j++) value[start + 7 - j] = bytes1(uint8(word >> (j * 8)));
        }
    }

    function _lessThan(uint256[32] memory a, uint256[32] memory b) internal pure returns (bool) {
        for (uint256 i = LIMBS; i > 0; i--) {
            if (a[i - 1] < b[i - 1]) return true;
            if (a[i - 1] > b[i - 1]) return false;
        }
        return false;
    }

    function _equal(uint256[32] memory a, uint256[32] memory b) internal pure returns (bool) {
        for (uint256 i = 0; i < LIMBS; i++) if (a[i] != b[i]) return false;
        return true;
    }

    function _isZero(uint256[32] memory a) internal pure returns (bool) {
        for (uint256 i = 0; i < LIMBS; i++) if (a[i] != 0) return false;
        return true;
    }
}
