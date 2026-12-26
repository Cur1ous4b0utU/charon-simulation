const seedrandom = require('seedrandom');

const DEFAULT_SEED = 'Charon2026';

let currentSeed = null;
let rng = null;

function init(explicitSeed) {
    if (explicitSeed !== undefined) {
        currentSeed = String(explicitSeed);
    } else {
        const args = process.argv;
        const seedIdx = args.indexOf('--seed');
        currentSeed = seedIdx >= 0 && args[seedIdx + 1]
            ? args[seedIdx + 1]
            : (process.env.EXPERIMENT_SEED || DEFAULT_SEED);
    }

    rng = seedrandom(currentSeed);
    Math.random = rng;

    console.log(`🎲 RNG initialized with seed: "${currentSeed}" (reproducible mode)`);
    return { seed: currentSeed, rng };
}

function getSeed() {
    return currentSeed || DEFAULT_SEED;
}

function reset() {
    if (currentSeed) {
        rng = seedrandom(currentSeed);
        Math.random = rng;
    }
}

module.exports = { init, getSeed, reset, DEFAULT_SEED };
