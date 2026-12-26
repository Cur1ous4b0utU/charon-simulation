const ALPHA = 0.3;
const GAMMA = 0.5;

const relayHistory = {};

function getOrCreateHistory(relayName) {
    if (!relayHistory[relayName]) {
        relayHistory[relayName] = {
            latencyHistory: [],
            loadHistory: [],
            gasPriceHistory: [],
            successHistory: [],
            emaLatency: null,
            emaLoad: null,
            emaGas: null
        };
    }
    return relayHistory[relayName];
}

function updateEMA(prevEma, newValue) {
    if (prevEma === null) return newValue;
    return ALPHA * newValue + (1 - ALPHA) * prevEma;
}

function recordMetrics(relayName, metrics) {
    const h = getOrCreateHistory(relayName);
    const { latency, load, gasPrice, success } = metrics;

    h.latencyHistory.push(latency);
    h.loadHistory.push(load);
    h.gasPriceHistory.push(gasPrice);
    h.successHistory.push(success ? 1 : 0);

    if (h.latencyHistory.length > 100) h.latencyHistory.shift();
    if (h.loadHistory.length > 100) h.loadHistory.shift();
    if (h.gasPriceHistory.length > 100) h.gasPriceHistory.shift();
    if (h.successHistory.length > 100) h.successHistory.shift();

    h.emaLatency = updateEMA(h.emaLatency, latency);
    h.emaLoad = updateEMA(h.emaLoad, load);
    h.emaGas = updateEMA(h.emaGas, gasPrice);
}

function getReliabilityScore(relayName) {
    const h = getOrCreateHistory(relayName);
    if (h.successHistory.length === 0) return 1.0;
    const recentSuccess = h.successHistory.slice(-20);
    return recentSuccess.reduce((a, b) => a + b, 0) / recentSuccess.length;
}

function computeWeight(relay) {
    if (!relay.healthy) return 0;

    const loadFactor = Math.max(0.1, 1.0 - relay.load);
    const latencyFactor = Math.max(0.1, 1.0 - Math.min(relay.latency / 1000, 1.0));
    const gasFactor = Math.max(0.1, 1.0 - Math.min(relay.gasPrice / 100, 1.0));

    const reliability = relay.performance?.reliabilityScore || getReliabilityScore(relay.name);

    const weight = (
        loadFactor * 0.3 +
        latencyFactor * 0.25 +
        gasFactor * 0.2 +
        reliability * 0.25
    );

    return Math.max(1, Math.round(weight * 10));
}

function calculateSuccessRate(relay) {
    if (relay.successRate !== undefined) return relay.successRate;
    if (relay.totalRequests === 0) return 1.0;
    return (relay.successCount || relay.totalRequests) / relay.totalRequests;
}

function getLatencyTrend(relayName) {
    const h = getOrCreateHistory(relayName);
    if (h.latencyHistory.length < 5) return 'stable';

    const recent = h.latencyHistory.slice(-5);
    const older = h.latencyHistory.slice(-10, -5);
    if (older.length === 0) return 'stable';

    const recentAvg = recent.reduce((a, b) => a + b, 0) / recent.length;
    const olderAvg = older.reduce((a, b) => a + b, 0) / older.length;

    const changePct = (recentAvg - olderAvg) / olderAvg;
    if (changePct > 0.15) return 'increasing';
    if (changePct < -0.15) return 'decreasing';
    return 'stable';
}

module.exports = {
    computeWeight,
    calculateSuccessRate,
    recordMetrics,
    getReliabilityScore,
    getLatencyTrend,
    getOrCreateHistory
};
