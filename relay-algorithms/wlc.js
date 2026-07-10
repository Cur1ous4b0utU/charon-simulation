/**
 * @module wlc
 * @description Weighted Least Connections relay selection (baseline algorithm).
 */

const { computeWeight } = require('./adaptiveProperties');

const BETA = 0.01; // Latency influence factor

function selectRelay_WLC(relays) {
    const healthy = relays.filter(r => r.healthy);
    if (healthy.length === 0) throw new Error("❌ No healthy relay available.");

    let bestRelay = null;
    let bestScore = Infinity;

    for (const relay of healthy) {
        const weight = computeWeight(relay) || 1;
        const score = (relay.load / weight) + BETA * relay.latency;

        if (score < bestScore) {
            bestScore = score;
            bestRelay = relay;
        }
        console.log(`   - ${relay.name}: Load=${relay.load}, Weight=${weight}, Latency=${relay.latency}ms, Score=${score.toFixed(3)}`);
    }

    if (!bestRelay) throw new Error("❌ No suitable relay selected by WLC.");
    return bestRelay;
}

async function updateLatencies(relays) {
    for (const chain of relays) {
        const start = Date.now();
        try {
            await chain.provider.getBlockNumber();
            chain.latency = Date.now() - start;
            chain.healthy = true;
        } catch {
            chain.latency = Infinity;
            chain.healthy = false;
        }
    }
}

module.exports = { selectRelay_WLC, updateLatencies };
