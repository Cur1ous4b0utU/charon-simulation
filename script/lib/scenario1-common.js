"use strict";

const seedrandom = require("seedrandom");
const { scoreMetrics } = require("./maut");

const RELAY_PROFILES = Object.freeze([
    { name: "RC1", latencyMs: 28, gasGwei: 42, load: 0.18, reliability: 0.999, security: 0.999, capacity: 1.15 },
    { name: "RC2", latencyMs: 34, gasGwei: 38, load: 0.22, reliability: 0.998, security: 0.998, capacity: 1.10 },
    { name: "RC3", latencyMs: 92, gasGwei: 8,  load: 0.31, reliability: 0.994, security: 0.994, capacity: 0.90 },
    { name: "RC4", latencyMs: 118, gasGwei: 5, load: 0.28, reliability: 0.992, security: 0.992, capacity: 0.85 },
    { name: "RC5", latencyMs: 66, gasGwei: 29, load: 0.36, reliability: 0.997, security: 0.997, capacity: 1.00 },
    { name: "RC6", latencyMs: 78, gasGwei: 25, load: 0.40, reliability: 0.996, security: 0.996, capacity: 0.95 },
    { name: "RC7", latencyMs: 48, gasGwei: 17, load: 0.46, reliability: 0.995, security: 0.995, capacity: 1.05 },
    { name: "RC8", latencyMs: 55, gasGwei: 19, load: 0.50, reliability: 0.993, security: 0.993, capacity: 1.00 },
    { name: "RC9", latencyMs: 84, gasGwei: 13, load: 0.43, reliability: 0.991, security: 0.991, capacity: 0.88 },
    { name: "RC10", latencyMs: 101, gasGwei: 10, load: 0.38, reliability: 0.990, security: 0.990, capacity: 0.82 },
]);

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function generateCommonWorkload(seed, transactions) {
    if (!Number.isInteger(transactions) || transactions <= 0) {
        throw new RangeError("transactions must be a positive integer");
    }
    const rng = seedrandom(`${seed}:scenario1-workload:v1`);
    const phases = RELAY_PROFILES.map(() => rng() * Math.PI * 2);
    let arrivalTimeMs = 0;
    const requests = [];

    for (let step = 0; step < transactions; step++) {
        const withinBurst = step % 100;
        const burst = withinBurst >= 35 && withinBurst < 65;
        arrivalTimeMs += burst ? 45 : 260;
        const payloadKb = 2 + Math.floor(rng() * 63);
        const securityRequirement = 0.985 + rng() * 0.012;
        const relays = RELAY_PROFILES.map((profile, index) => {
            const wave = (Math.sin(step / 11 + phases[index]) + 1) / 2;
            const jitter = (rng() - 0.5) * 0.08;
            const load = clamp(profile.load + wave * 0.24 + (burst ? 0.22 : 0) + jitter, 0.02, 0.98);
            const latencyMs = Math.round(profile.latencyMs * (1 + load * 1.35) + rng() * 18);
            const gasGwei = Number((profile.gasGwei * (1 + load * 0.55) + rng() * 2).toFixed(3));
            const overload = Math.max(0, load - 0.75);
            const reliability = clamp(profile.reliability - overload * 0.16, 0.90, 1);
            return {
                name: profile.name, latencyMs, gasGwei,
                load: Number(load.toFixed(6)),
                reliability: Number(reliability.toFixed(6)),
                security: profile.security,
                capacity: profile.capacity,
            };
        });
        requests.push({
            txId: `tx_${step + 1}`,
            step: step + 1,
            arrivalTimeMs,
            burst,
            payloadKb,
            securityRequirement: Number(securityRequirement.toFixed(6)),
            relays,
        });
    }
    return { schemaVersion: 1, seed: String(seed), provenance: "SYNTHETIC_COMMON_WORKLOAD", requests };
}

/**
 * Generate the same relay process at a declared offered load. Only request
 * inter-arrival times are scaled; relay snapshots and payloads stay identical
 * for a given seed and step.
 */
function generateOfferedLoadWorkload(seed, transactions, offeredLoadTps) {
    if (!Number.isFinite(offeredLoadTps) || offeredLoadTps <= 0) {
        throw new RangeError("offeredLoadTps must be positive");
    }
    const workload = generateCommonWorkload(seed, transactions);
    // One v1 period: 70*260 + 30*45 = 19,550 ms for 100 requests.
    const baseMeanInterArrivalMs = 195.5;
    const scale = (1000 / offeredLoadTps) / baseMeanInterArrivalMs;
    let arrivalTimeMs = 0;
    const requests = workload.requests.map(request => {
        arrivalTimeMs += (request.burst ? 45 : 260) * scale;
        return { ...request, arrivalTimeMs: Number(arrivalTimeMs.toFixed(6)) };
    });
    return {
        ...workload,
        schemaVersion: 2,
        provenance: "SYNTHETIC_COMMON_WORKLOAD_OFFERED_LOAD",
        offeredLoadTps,
        arrivalProfile: {
            pattern: "70 normal + 30 burst requests per 100-request period",
            baseMeanInterArrivalMs,
            scale,
        },
        requests,
    };
}

function stateFromRequest(request) {
    const n = request.relays.length;
    const mean = key => request.relays.reduce((sum, relay) => sum + relay[key], 0) / n;
    return [
        clamp(mean("latencyMs") / 300, 0, 1),
        clamp(mean("load"), 0, 1),
        clamp(mean("gasGwei") / 75, 0, 1),
        clamp(mean("reliability"), 0, 1),
        clamp(1 - mean("load"), 0, 1),
    ];
}

function chooseRelay(request, weights, nextAvailableAt) {
    let best = null;
    for (const relay of request.relays) {
        if (relay.security < request.securityRequirement) continue;
        const predictedQueueMs = Math.max(0, (nextAvailableAt[relay.name] || 0) - request.arrivalTimeMs);
        const effectiveLatency = relay.latencyMs + predictedQueueMs;
        const score = scoreMetrics(weights, {
            security: relay.security,
            latencyMs: effectiveLatency,
            gasGwei: relay.gasGwei,
            load: relay.load * 10000,
            reliability: relay.reliability,
        }, { latencyMs: 1000, gasGwei: 75, load: 10000 });
        if (!best || score > best.score || (score === best.score && relay.name < best.relay.name)) {
            best = { relay, score, predictedQueueMs };
        }
    }
    if (!best) throw new Error(`No eligible relay for ${request.txId}`);
    return best;
}

function executeRoute(request, choice, nextAvailableAt) {
    const { relay } = choice;
    const queueWaitMs = Math.max(0, (nextAvailableAt[relay.name] || 0) - request.arrivalTimeMs);
    const serviceMs = Math.round((relay.latencyMs + request.payloadKb * 0.35) / relay.capacity);
    const completionTimeMs = request.arrivalTimeMs + queueWaitMs + serviceMs;
    nextAvailableAt[relay.name] = completionTimeMs;
    const success = relay.reliability >= 0.95 ? 1 : 0;
    return {
        queueWaitMs, serviceMs, completionTimeMs,
        e2eLatencyMs: queueWaitMs + serviceMs,
        success,
        costGwei: Number((relay.gasGwei * (1 + request.payloadKb / 256)).toFixed(3)),
    };
}

function rewardForOutcome(request, choice, outcome) {
    const utility = scoreMetrics([20, 20, 20, 20, 20], {
        security: choice.relay.security,
        latencyMs: outcome.e2eLatencyMs,
        gasGwei: outcome.costGwei,
        load: choice.relay.load * 10000,
        reliability: choice.relay.reliability,
    }, { latencyMs: 1000, gasGwei: 75, load: 10000 }) / 100;
    return utility - outcome.queueWaitMs / 1000 - (outcome.success ? 0 : 2);
}

module.exports = {
    RELAY_PROFILES,
    generateCommonWorkload,
    generateOfferedLoadWorkload,
    stateFromRequest,
    chooseRelay,
    executeRoute,
    rewardForOutcome,
};
