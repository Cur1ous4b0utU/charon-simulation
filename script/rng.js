/**
 * @module rng
 * @description Reproducible Random Number Generator for Charon simulations.
 *
 * PROBLEM (Reviewer Feedback):
 *   Math.random() is not seedable — every simulation run produces different
 *   results, making experiments non-reproducible.
 *
 * SOLUTION:
 *   This module replaces Math.random globally with a seeded PRNG (seedrandom).
 *   All scripts import this module FIRST, ensuring every Math.random() call
 *   throughout the entire Node.js process uses the seeded generator.
 *
 * USAGE:
 *   // At the TOP of every simulation script (before any other imports):
 *   require('./rng').init();
 *
 *   // CLI:
 *   node script/watchtower.js --seed 42
 *   node script/watchtower.js --seed Charon2026
 *
 * REPRODUCIBILITY BOUNDARY:
 *   Running the same script with the same --seed value reproduces calls that
 *   consume Math.random(), including DQN exploration. It does not control
 *   Date.now(), RPC latency, OS scheduling, or other host-level jitter.
 *
 * MULTI-SEED EXPERIMENTS:
 *   To run N independent experiments for statistical analysis:
 *     for i in 1 2 3 4 5; do node script/watchtower.js --seed $i; done
 *   Then compute mean ± std across the N output CSV files.
 */
const seedrandom = require('seedrandom');

// Default seed (used when --seed is not specified)
const DEFAULT_SEED = 'Charon2026';

let currentSeed = null;
let rng = null;

/**
 * Initialize the seeded PRNG and OVERRIDE Math.random globally.
 * 
 * @param {string|number} [explicitSeed] - If provided, use this seed.
 *   Otherwise, check CLI --seed argument. If neither, use DEFAULT_SEED.
 * @returns {{ seed: string, rng: Function }} The active seed and rng function.
 */
function init(explicitSeed) {
    // Priority: explicit argument > CLI --seed > EXPERIMENT_SEED > DEFAULT_SEED
    if (explicitSeed !== undefined) {
        currentSeed = String(explicitSeed);
    } else {
        const args = process.argv;
        const seedIdx = args.indexOf('--seed');
        currentSeed = seedIdx >= 0 && args[seedIdx + 1]
            ? args[seedIdx + 1]
            : (process.env.EXPERIMENT_SEED || DEFAULT_SEED);
    }

    // Create seeded PRNG and override Math.random
    rng = seedrandom(currentSeed);
    Math.random = rng;

    console.log(`🎲 RNG initialized with seed: "${currentSeed}" (reproducible mode)`);
    return { seed: currentSeed, rng };
}

/**
 * Get the current seed value (for logging into CSV headers).
 */
function getSeed() {
    return currentSeed || DEFAULT_SEED;
}

/**
 * Reset PRNG to initial state (same seed → same sequence from start).
 * Useful for running multiple independent experiments within one process.
 */
function reset() {
    if (currentSeed) {
        rng = seedrandom(currentSeed);
        Math.random = rng;
    }
}

module.exports = { init, getSeed, reset, DEFAULT_SEED };
