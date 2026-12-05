"use strict";

const seedrandom = require("seedrandom");

const POLICY_SPECS = Object.freeze({
    random: { label: "RANDOM_ELIGIBLE", provenance: "SYNTHETIC_COMMON_WORKLOAD" },
    oracle: { label: "ORACLE_SHORTEST_PATH", provenance: "SYNTHETIC_COMMON_WORKLOAD" },
    layerzero_static: { label: "LAYERZERO_CONFIGURED_STATIC_ABSTRACTION", provenance: "SYNTHETIC_PROTOCOL_ABSTRACTION" },
    layerzero_reconfigured: { label: "LAYERZERO_OPERATOR_RECONFIGURED_ABSTRACTION", provenance: "SYNTHETIC_PROTOCOL_ABSTRACTION" },
    zkbridge: { label: "ZKBRIDGE_FIXED_PATH_ROUTING_ABSTRACTION", provenance: "SYNTHETIC_PROTOCOL_ABSTRACTION" },
    contextual_bandit: { label: "CONTEXTUAL_LINEAR_BANDIT", provenance: "SYNTHETIC_COMMON_WORKLOAD" },
});

function eligible(request) {
    return request.relays.filter(relay => relay.security >= request.securityRequirement);
}

function serviceTime(request, relay) {
    return Math.round((relay.latencyMs + request.payloadKb * 0.35) / relay.capacity);
}

function makeChoice(relay, request, nextAvailableAt, policyMetadata = {}) {
    return {
        relay,
        score: 0,
        predictedQueueMs: Math.max(0, (nextAvailableAt[relay.name] || 0) - request.arrivalTimeMs),
        ...policyMetadata,
    };
}

function createRandomPolicy(seed) {
    const rng = seedrandom(`${seed}:scenario1-random:v1`);
    return (request, nextAvailableAt) => {
        const candidates = eligible(request);
        return makeChoice(candidates[Math.floor(rng() * candidates.length)], request, nextAvailableAt);
    };
}

function oracleChoice(request, nextAvailableAt) {
    const candidates = eligible(request);
    const ranked = candidates.map(relay => ({
        relay,
        latency: Math.max(0, (nextAvailableAt[relay.name] || 0) - request.arrivalTimeMs) + serviceTime(request, relay),
    })).sort((a, b) => a.latency - b.latency || a.relay.name.localeCompare(b.relay.name));
    return makeChoice(ranked[0].relay, request, nextAvailableAt);
}

function configuredStaticChoice(request, nextAvailableAt) {
    const candidates = eligible(request);
    const configured = candidates.find(relay => relay.name === "RC1") || candidates[0];
    return makeChoice(configured, request, nextAvailableAt, { configuredPath: configured.name });
}

function createOperatorReconfiguredPolicy(windowSize = 100) {
    let configuredPath = "RC1";
    let history = [];
    return (request, nextAvailableAt) => {
        if ((request.step - 1) % windowSize === 0 && history.length) {
            const sums = new Map();
            for (const prior of history) {
                for (const relay of prior.relays) {
                    const row = sums.get(relay.name) || { total: 0, count: 0 };
                    row.total += relay.latencyMs + relay.gasGwei * 2 + relay.load * 100;
                    row.count++;
                    sums.set(relay.name, row);
                }
            }
            configuredPath = [...sums.entries()]
                .map(([name, row]) => ({ name, score: row.total / row.count }))
                .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))[0].name;
            history = [];
        }
        history.push(request);
        const candidates = eligible(request);
        const relay = candidates.find(item => item.name === configuredPath) || candidates[0];
        return makeChoice(relay, request, nextAvailableAt, { configuredPath, reconfigurationWindow: windowSize });
    };
}

function invert(matrix) {
    const n = matrix.length;
    const a = matrix.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => i === j ? 1 : 0)]);
    for (let i = 0; i < n; i++) {
        let pivot = i;
        for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[pivot][i])) pivot = r;
        [a[i], a[pivot]] = [a[pivot], a[i]];
        const divisor = a[i][i];
        if (Math.abs(divisor) < 1e-12) throw new Error("Singular bandit matrix");
        for (let c = 0; c < 2 * n; c++) a[i][c] /= divisor;
        for (let r = 0; r < n; r++) if (r !== i) {
            const factor = a[r][i];
            for (let c = 0; c < 2 * n; c++) a[r][c] -= factor * a[i][c];
        }
    }
    return a.map(row => row.slice(n));
}

function matVec(matrix, vector) {
    return matrix.map(row => row.reduce((sum, value, i) => sum + value * vector[i], 0));
}

function dot(a, b) { return a.reduce((sum, value, i) => sum + value * b[i], 0); }

function features(relay, request, nextAvailableAt) {
    const queue = Math.max(0, (nextAvailableAt[relay.name] || 0) - request.arrivalTimeMs);
    return [1, relay.security, 1 - Math.min(1, (relay.latencyMs + queue) / 1000),
        1 - Math.min(1, relay.gasGwei / 75), 1 - relay.load, relay.reliability];
}

function createContextualBandit(alpha = 0.8) {
    const dimension = 6;
    const state = new Map();
    const get = name => {
        if (!state.has(name)) state.set(name, {
            A: Array.from({ length: dimension }, (_, i) => Array.from({ length: dimension }, (_, j) => i === j ? 1 : 0)),
            b: Array(dimension).fill(0),
        });
        return state.get(name);
    };
    return {
        choose(request, nextAvailableAt) {
            const ranked = eligible(request).map(relay => {
                const arm = get(relay.name); const inv = invert(arm.A); const x = features(relay, request, nextAvailableAt);
                const theta = matVec(inv, arm.b); const variance = Math.max(0, dot(x, matVec(inv, x)));
                return { relay, score: dot(theta, x) + alpha * Math.sqrt(variance), x };
            }).sort((a, b) => b.score - a.score || a.relay.name.localeCompare(b.relay.name));
            return makeChoice(ranked[0].relay, request, nextAvailableAt, { banditFeatures: ranked[0].x });
        },
        update(choice, reward) {
            const arm = get(choice.relay.name); const x = choice.banditFeatures;
            for (let i = 0; i < dimension; i++) {
                arm.b[i] += reward * x[i];
                for (let j = 0; j < dimension; j++) arm.A[i][j] += x[i] * x[j];
            }
        },
    };
}

function protocolOverheadMs(policy) {
    // Shared-workload Scenario 1 compares route/path selection only. Substrate
    // proof, confirmation and finality delays are excluded for every policy.
    return 0;
}

module.exports = { POLICY_SPECS, createRandomPolicy, oracleChoice, configuredStaticChoice,
    createOperatorReconfiguredPolicy, createContextualBandit, protocolOverheadMs };
