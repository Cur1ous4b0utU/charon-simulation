"use strict";

const MODULUS = BigInt("0xC466184039382218770265147726563336718872288111663044026601");

/** Matches the current ModExp-precompile verifier relation exactly. */
function modularExponentiation(seed, exponent, modulus = MODULUS) {
    let base = BigInt(seed) % modulus;
    let exp = BigInt(exponent);
    let result = 1n;
    while (exp > 0n) {
        if (exp & 1n) result = (result * base) % modulus;
        base = (base * base) % modulus;
        exp >>= 1n;
    }
    return result;
}

/** Legacy simulation workload; not accepted by the current Solidity verifier. */
function repeatedSquaringWorkload(seed, iterations, modulus = MODULUS) {
    let result = BigInt(seed) % modulus;
    for (let i = 0; i < iterations; i++) result = (result * result) % modulus;
    return result;
}

module.exports = { MODULUS, modularExponentiation, repeatedSquaringWorkload };
