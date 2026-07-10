/**
 * @module resourceBased
 * @description Resource-based relay selection with multi-factor scoring.
 */

const { computeWeight, calculateSuccessRate } = require('./adaptiveProperties');

const RESOURCE_WEIGHTS = {
    LOAD: 0.30,
    LATENCY: 0.25,
    GAS_PRICE: 0.20,
    SUCCESS_RATE: 0.15,
    CONGESTION: 0.10
};

function normalizeMetric(value, maxValue) {
    return Math.min(Math.max(value / maxValue, 0), 1);
}

function selectRelay_ResourceBased(relays) {
    const healthy = relays.filter(r => r.healthy);
    if (healthy.length === 0) throw new Error("❌ No healthy relay available.");

    const maxLoad = Math.max(...healthy.map(r => r.load), 1);
    const maxLatency = Math.max(...healthy.map(r => r.latency), 1);
    const maxGas = Math.max(...healthy.map(r => r.gasPrice), 1);
    const maxCongestion = Math.max(...healthy.map(r => r.networkCongestion || 0), 1);

    let bestRelay = null;
    let bestScore = -Infinity;

    for (const relay of healthy) {
        const nLoad = 1 - normalizeMetric(relay.load, maxLoad);
        const nLatency = 1 - normalizeMetric(relay.latency, maxLatency);
        const nGas = 1 - normalizeMetric(relay.gasPrice, maxGas);
        const nCongestion = 1 - normalizeMetric(relay.networkCongestion || 0, maxCongestion);
        const successRate = calculateSuccessRate(relay);

        const score =
            nLoad * RESOURCE_WEIGHTS.LOAD +
            nLatency * RESOURCE_WEIGHTS.LATENCY +
            nGas * RESOURCE_WEIGHTS.GAS_PRICE +
            successRate * RESOURCE_WEIGHTS.SUCCESS_RATE +
            nCongestion * RESOURCE_WEIGHTS.CONGESTION;

        console.log(`   - ${relay.name}: Score=${score.toFixed(3)} (Load=${nLoad.toFixed(2)}, Lat=${nLatency.toFixed(2)}, Gas=${nGas.toFixed(2)})`);

        if (score > bestScore) {
            bestScore = score;
            bestRelay = relay;
        }
    }

    return bestRelay;
}

module.exports = { selectRelay_ResourceBased, calculateSuccessRate };
