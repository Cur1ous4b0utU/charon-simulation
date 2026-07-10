/**
 * @module hybridAdaptive
 * @description Charon's primary routing algorithm: Hybrid Adaptive MAUT with AI-driven weights.
 *
 * Architecture:
 *   1. Topic-based pre-filtering (security, speed, cost, token support)
 *   2. Dynamic normalization against peer relay metrics
 *   3. Three-component weighted scoring: Security × w_s + Performance × w_p + Cost × w_c
 *   4. Priority multiplier for transaction urgency
 *
 * Weights (w_s, w_p, w_c) are dynamically adjusted by the DQN Agent via FRL.
 */

const { ethers } = require("ethers");

// Capability ranking maps
const SECURITY_LEVELS = { High: 3, Medium: 2, Low: 1 };
const PROCESSING_SPEEDS = { Fast: 3, Normal: 2, Slow: 1 };
const COST_TIERS = { Premium: 3, Standard: 2, Economy: 1 };

/**
 * Pre-filter relays by transaction topic requirements
 */
function filterRelaysByTopic(transactionType, requirements, relays) {
    const req = requirements[transactionType];
    if (!req) throw new Error(`❌ Unknown transaction type: ${transactionType}`);

    const eligible = relays.filter(relay => {
        if (!relay.healthy) return false;
        const cap = relay.capabilities;
        if (!cap) return true; // Skip filtering if no capabilities defined

        const securityOK = SECURITY_LEVELS[cap.securityLevel] >= SECURITY_LEVELS[req.minSecurityLevel];
        const speedOK = PROCESSING_SPEEDS[cap.processingSpeed] >= PROCESSING_SPEEDS[req.minProcessingSpeed];
        const costOK = COST_TIERS[cap.costTier] <= COST_TIERS[req.maxCostTier];
        const tokenOK = req.requiredTokens.some(t => (cap.supportedTokens || []).includes(t));
        const typeOK = req.requiredTypes.some(t => (cap.transactionTypes || []).includes(t));
        const gasOK = (cap.maxGasLimit || Infinity) >= req.minGasLimit;

        return securityOK && speedOK && costOK && tokenOK && typeOK && gasOK;
    });

    console.log(`🔍 Topic filter [${transactionType}]: ${eligible.length}/${relays.length} eligible`);
    return eligible;
}

/**
 * Compute MAUT score with dynamic normalization and AI-driven weights
 */
function computeAdvancedResourceScore(relay, allRelays, transactionType, requirements, calculateSuccessRate, weights) {
    const req = requirements[transactionType];
    const w = weights || { security: 0.4, performance: 0.4, cost: 0.2 };

    // Dynamic normalization against peer set
    const maxLoad = Math.max(...allRelays.map(r => r.load), 1);
    const maxLatency = Math.max(...allRelays.map(r => r.latency), 1);
    const maxGas = Math.max(...allRelays.map(r => r.gasPrice), 1);
    const maxCongestion = Math.max(...allRelays.map(r => r.networkCongestion || 0), 1);

    const normalizedLoad = relay.load / maxLoad;
    const normalizedLatency = relay.latency / maxLatency;
    const normalizedGasPrice = relay.gasPrice / maxGas;
    const normalizedCongestion = (relay.networkCongestion || 0) / maxCongestion;
    const successRate = calculateSuccessRate(relay);
    const reliability = relay.performance?.reliabilityScore || 1.0;

    // Three-component MAUT scoring
    const securityComponent = (successRate * 0.7) + (reliability * 0.3);
    const performanceComponent = ((1 - normalizedLoad) * 0.4) +
                                 ((1 - normalizedLatency) * 0.4) +
                                 ((1 - normalizedCongestion) * 0.2);
    const costComponent = (1 - normalizedGasPrice);

    // Weighted aggregation with AI-driven weights
    const score = (securityComponent * w.security) +
                  (performanceComponent * w.performance) +
                  (costComponent * w.cost);

    // Priority multiplier
    const priorityMultiplier = {
        High: 1.5, Medium: 1.2, Low: 1.0
    }[req?.priority] || 1.0;

    return score * priorityMultiplier;
}

/**
 * Main relay selection function
 */
function selectRelay_HybridAdaptive(relays, transactionType, requirements, calculateSuccessRate, weights) {
    console.log(`\n🎯 Hybrid Adaptive Selection for ${transactionType}`);
    console.log(`   MAUT Weights: S=${weights.security}, P=${weights.performance}, C=${weights.cost}`);

    const eligible = filterRelaysByTopic(transactionType, requirements, relays);
    if (eligible.length === 0) return null;

    let bestRelay = null;
    let bestScore = -Infinity;

    console.log(`⚖️  Scoring ${eligible.length} eligible relays:`);
    for (const relay of eligible) {
        const score = computeAdvancedResourceScore(
            relay, eligible, transactionType, requirements, calculateSuccessRate, weights
        );
        const successRate = calculateSuccessRate(relay);

        console.log(`   - ${relay.name}:`);
        console.log(`     Load=${(relay.load * 100).toFixed(1)}%, Latency=${relay.latency}ms, Success=${(successRate * 100).toFixed(1)}%`);
        console.log(`     Gas=${relay.gasPrice} gwei, Score=${score.toFixed(3)}`);

        if (score > bestScore) {
            bestScore = score;
            bestRelay = relay;
        }
    }

    if (bestRelay) {
        console.log(`🏆 Selected: ${bestRelay.name} (score=${bestScore.toFixed(3)})`);
    }
    return bestRelay;
}

/**
 * Update performance metrics for all relays
 */
async function updatePerformanceMetrics(relays, calculateSuccessRate) {
    for (const r of relays) {
        if (!r.healthy) continue;
        try {
            if (r.historicalLatency?.length > 0) {
                r.performance.avgProcessingTime = r.historicalLatency.reduce((a, b) => a + b, 0) / r.historicalLatency.length;
            }
            r.performance.reliabilityScore = calculateSuccessRate(r);
            const normalizedGas = Math.min(r.gasPrice / 50000000000, 1.0);
            r.performance.costEfficiency = 1 - normalizedGas;
        } catch (e) {
            console.error(`⚠️ Error updating performance for ${r.name}: ${e.message}`);
        }
    }
}

module.exports = {
    selectRelay_HybridAdaptive,
    filterRelaysByTopic,
    computeAdvancedResourceScore,
    updatePerformanceMetrics
};
