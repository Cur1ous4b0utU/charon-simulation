"use strict";

const { keccak256, solidityPackedKeccak256, toBeHex, toUtf8Bytes, zeroPadValue } = require("ethers");

// RSA-2048 from the retired RSA Factoring Challenge. Its factorization is not
// known; using it avoids introducing an author-held trapdoor in this prototype.
const RSA_2048_MODULUS = BigInt(
    "0xc7970ceedcc3b0754490201a7aa613cd73911081c790f5f1a8726f463550bb5b" +
    "7ff0db8e1ea1189ec72f93d1650011bd721aeeacc2acde32a04107f0648c2813" +
    "a31f5b0b7765ff8b44b4b6ffc93384b646eb09c7cf5e8592d40ea33c80039f" +
    "35b4f14a04b51f7bfd781be4d1673164ba8eb991c2c4d730bbbe35f592bdef" +
    "524af7e8daefd26c66fc02c479af89d64d373f442709439de66ceb955f3ea3" +
    "7d5159f6135809f85334b5cb1813addc80cd05609f10ac6a95ad65872c9095" +
    "25bdad32bc729592642920f24c61dc5b3c3b7923e56b16a4d9d373d8721f2" +
    "4a3fc0f1b3131f55615172866bccc30f95054c824e733a5eb6817f7bc16399" +
    "d48c6361cc7e5"
);

const MODULUS_BYTES = 256;
const INPUT_DOMAIN = keccak256(toUtf8Bytes("CHARON_WESOLOWSKI_INPUT_V2"));
const CHALLENGE_DOMAIN = keccak256(toUtf8Bytes("CHARON_WESOLOWSKI_CHALLENGE_V2"));
const SMALL_PRIMES = [3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n, 43n, 47n];
const MILLER_RABIN_BASES = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n, 43n, 47n, 53n];
const MAX_HASH_TO_PRIME_STEPS = 1024;

function modPow(base, exponent, modulus) {
    if (modulus <= 0n || exponent < 0n) throw new Error("Invalid modular exponentiation operands");
    let result = 1n;
    let value = ((BigInt(base) % modulus) + modulus) % modulus;
    let power = BigInt(exponent);
    while (power > 0n) {
        if (power & 1n) result = (result * value) % modulus;
        value = (value * value) % modulus;
        power >>= 1n;
    }
    return result;
}

function normalizeSeed(seed) {
    if (typeof seed === "string" && /^0x[0-9a-fA-F]{64}$/.test(seed)) return seed.toLowerCase();
    return keccak256(toUtf8Bytes(String(seed)));
}

function fixedWidthHex(value, bytes = MODULUS_BYTES) {
    const integer = BigInt(value);
    if (integer < 0n || integer >= (1n << BigInt(bytes * 8))) throw new Error(`Value does not fit in ${bytes} bytes`);
    return zeroPadValue(toBeHex(integer), bytes);
}

function deriveInput(seed) {
    const seedBytes32 = normalizeSeed(seed);
    const digest = solidityPackedKeccak256(["bytes32", "bytes32"], [INPUT_DOMAIN, seedBytes32]);
    const x = modPow(BigInt(digest), 2n, RSA_2048_MODULUS);
    if (x <= 1n) throw new Error("Degenerate hash-to-group result");
    return { seedBytes32, x };
}

function isProbablePrime(value) {
    const n = BigInt(value);
    if (n < 2n) return false;
    if (n === 2n) return true;
    if ((n & 1n) === 0n) return false;
    for (const prime of SMALL_PRIMES) {
        if (n === prime) return true;
        if (n % prime === 0n) return false;
    }
    let d = n - 1n;
    let s = 0;
    while ((d & 1n) === 0n) { d >>= 1n; s += 1; }
    for (const base of MILLER_RABIN_BASES) {
        if (base >= n) continue;
        let witness = modPow(base, d, n);
        if (witness === 1n || witness === n - 1n) continue;
        let passed = false;
        for (let round = 1; round < s; round += 1) {
            witness = (witness * witness) % n;
            if (witness === n - 1n) { passed = true; break; }
        }
        if (!passed) return false;
    }
    return true;
}

function deriveChallengePrime(seed, delay, output) {
    const seedBytes32 = normalizeSeed(seed);
    const delayNumber = Number(delay);
    if (!Number.isSafeInteger(delayNumber) || delayNumber < 1) throw new Error("Delay must be a positive safe integer");
    const outputHex = typeof output === "string" ? output : fixedWidthHex(output);
    const digest = solidityPackedKeccak256(
        ["bytes32", "bytes32", "uint256", "bytes"],
        [CHALLENGE_DOMAIN, seedBytes32, delayNumber, outputHex]
    );
    // A 255-bit challenge leaves headroom for the deterministic next-prime scan.
    let candidate = (BigInt(digest) >> 1n) | (1n << 254n) | 1n;
    for (let attempts = 0; attempts < MAX_HASH_TO_PRIME_STEPS; attempts += 1) {
        if (isProbablePrime(candidate)) return { prime: candidate, attempts: attempts + 1 };
        candidate += 2n;
    }
    throw new Error(`Hash-to-prime exceeded ${MAX_HASH_TO_PRIME_STEPS} candidates`);
}

function evaluate(seed, delay, options = {}) {
    const delayNumber = Number(delay);
    if (!Number.isSafeInteger(delayNumber) || delayNumber < 1) throw new Error("Delay must be a positive safe integer");
    const modulus = options.modulus || RSA_2048_MODULUS;
    if (modulus !== RSA_2048_MODULUS) throw new Error("Custom moduli are not supported by the on-chain v2 profile");
    const { seedBytes32, x } = deriveInput(seed);

    const evaluationStart = process.hrtime.bigint();
    let y = x;
    for (let i = 0; i < delayNumber; i += 1) y = (y * y) % modulus;
    const evaluationTimeMs = Number(process.hrtime.bigint() - evaluationStart) / 1e6;

    const proofStart = process.hrtime.bigint();
    const challenge = deriveChallengePrime(seedBytes32, delayNumber, fixedWidthHex(y));
    const quotient = (1n << BigInt(delayNumber)) / challenge.prime;
    const pi = modPow(x, quotient, modulus);
    const proofGenerationTimeMs = Number(process.hrtime.bigint() - proofStart) / 1e6;

    return {
        seedBytes32,
        delay: delayNumber,
        input: x,
        output: y,
        proof: pi,
        challengePrime: challenge.prime,
        hashToPrimeAttempts: challenge.attempts,
        evaluationTimeMs,
        proofGenerationTimeMs,
        outputHex: fixedWidthHex(y),
        proofHex: fixedWidthHex(pi),
    };
}

function verify(seed, delay, output, proof) {
    const delayNumber = Number(delay);
    if (!Number.isSafeInteger(delayNumber) || delayNumber < 1) return false;
    const y = BigInt(output);
    const pi = BigInt(proof);
    if (y <= 0n || y >= RSA_2048_MODULUS || pi <= 0n || pi >= RSA_2048_MODULUS) return false;
    const { seedBytes32, x } = deriveInput(seed);
    const { prime } = deriveChallengePrime(seedBytes32, delayNumber, fixedWidthHex(y));
    const remainder = modPow(2n, BigInt(delayNumber), prime);
    return (modPow(pi, prime, RSA_2048_MODULUS) * modPow(x, remainder, RSA_2048_MODULUS)) % RSA_2048_MODULUS === y;
}

module.exports = {
    CHALLENGE_DOMAIN,
    INPUT_DOMAIN,
    MAX_HASH_TO_PRIME_STEPS,
    MILLER_RABIN_BASES,
    MODULUS_BYTES,
    RSA_2048_MODULUS,
    deriveChallengePrime,
    deriveInput,
    evaluate,
    fixedWidthHex,
    isProbablePrime,
    modPow,
    normalizeSeed,
    verify,
};
