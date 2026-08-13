"use strict";

const seedrandom = require("seedrandom");

const ENDPOINT_METRICS = [
    "constrainedUtility", "meanBaseUtility",
    "meanSecurityScore", "meanLatencyScore", "meanCostScore", "meanLoadScore", "meanReliabilityScore",
    "aggregateOperationalViolation", "costBudgetOvershoot", "riskBudgetExcess",
    "meanLatencyViolation", "meanCostViolation", "meanLoadViolation",
    "meanReliabilityShortfall", "meanSecurityShortfall",
    "latencyViolationRate", "costViolationRate", "loadViolationRate",
    "reliabilityShortfallRate", "securityShortfallRate",
    "successRate", "failureRate", "failureCount", "unservedRate", "unservedCount",
    "meanCostGwei", "meanE2eMs", "p50E2eMs", "p95E2eMs", "p99E2eMs", "maxE2eMs",
];

function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function weightKey(weights) {
    return weights.map(value => Number(value).toFixed(9)).join("|");
}

function assertFeasible(weights, space, tolerance = 1e-9) {
    if (!Array.isArray(weights) || weights.length !== space.dimensions) {
        throw new RangeError(`Expected ${space.dimensions} weights`);
    }
    if (weights.some(value => !Number.isFinite(value)
        || value < space.min - tolerance || value > space.max + tolerance)) {
        throw new RangeError(`Weights violate [${space.min},${space.max}]`);
    }
    const total = weights.reduce((sum, value) => sum + value, 0);
    if (Math.abs(total - space.total) > tolerance) throw new RangeError(`Weight sum ${total} != ${space.total}`);
    return true;
}

function aggregateEndpoints(endpoints) {
    if (!endpoints.length) throw new RangeError("Cannot aggregate zero endpoints");
    return Object.fromEntries(ENDPOINT_METRICS.map(metric => [metric,
        mean(endpoints.map(endpoint => Number(endpoint[metric] ?? 0)))]));
}

function compareCandidateRows(left, right) {
    const delta = right.meanConstrainedUtility - left.meanConstrainedUtility;
    if (Math.abs(delta) > 1e-12) return delta;
    return weightKey(left.weights).localeCompare(weightKey(right.weights));
}

function pairwiseTransferNeighbors(weights, step, space) {
    assertFeasible(weights, space);
    const unique = new Map();
    for (let from = 0; from < weights.length; from++) for (let to = 0; to < weights.length; to++) {
        if (from === to || weights[from] - step < space.min - 1e-9
            || weights[to] + step > space.max + 1e-9) continue;
        const candidate = [...weights];
        candidate[from] = Number((candidate[from] - step).toFixed(9));
        candidate[to] = Number((candidate[to] + step).toFixed(9));
        assertFeasible(candidate, space);
        unique.set(weightKey(candidate), candidate);
    }
    return [...unique.values()];
}

function continuousPairwiseSearch({ starts, evaluate, space, config }) {
    const cache = new Map(); const trace = []; let uniqueEvaluations = 0; let budgetExhausted = false;
    const evaluateCached = weights => {
        assertFeasible(weights, space, config.feasibilityTolerance);
        const key = weightKey(weights);
        if (cache.has(key)) return cache.get(key);
        if (uniqueEvaluations >= config.maximumUniqueObjectiveEvaluations) {
            budgetExhausted = true; return null;
        }
        const row = evaluate(weights); uniqueEvaluations++;
        const normalized = { ...row, weights: [...weights], evaluationId: uniqueEvaluations };
        cache.set(key, normalized); return normalized;
    };
    const results = [];
    for (let startIndex = 0; startIndex < starts.length && !budgetExhausted; startIndex++) {
        let current = evaluateCached(starts[startIndex].weights);
        if (!current) break;
        trace.push({ start: starts[startIndex].label, step: null, accepted: true, ...current });
        for (const step of config.stepSchedule) {
            let improved = true;
            while (improved && !budgetExhausted) {
                improved = false; let best = current;
                for (const neighbor of pairwiseTransferNeighbors(current.weights, step, space)) {
                    const candidate = evaluateCached(neighbor);
                    if (!candidate) break;
                    if (candidate.meanConstrainedUtility > best.meanConstrainedUtility + config.improvementTolerance
                        || (Math.abs(candidate.meanConstrainedUtility - best.meanConstrainedUtility)
                            <= config.improvementTolerance && weightKey(candidate.weights) < weightKey(best.weights))) {
                        best = candidate;
                    }
                }
                if (best !== current && best.meanConstrainedUtility
                    > current.meanConstrainedUtility + config.improvementTolerance) {
                    current = best; improved = true;
                    trace.push({ start: starts[startIndex].label, step, accepted: true, ...current });
                }
            }
        }
        results.push({ start: starts[startIndex].label, ...current });
    }
    if (!results.length) throw new Error("Continuous search did not evaluate any start");
    results.sort(compareCandidateRows);
    return {
        winner: results[0], starts: results, trace, uniqueEvaluations,
        maximumUniqueObjectiveEvaluations: config.maximumUniqueObjectiveEvaluations,
        budgetExhausted, method: config.method, stepSchedule: config.stepSchedule,
        formalOptimalityClaim: false,
    };
}

function pairedBootstrap(values, iterations, label) {
    if (!values.length) throw new RangeError("Cannot bootstrap zero paired values");
    const rng = seedrandom(`review-phase2:${label}:paired-bootstrap:v1`); const samples = [];
    for (let iteration = 0; iteration < iterations; iteration++) {
        let total = 0;
        for (let index = 0; index < values.length; index++) total += values[Math.floor(rng() * values.length)];
        samples.push(total / values.length);
    }
    samples.sort((left, right) => left - right);
    const quantile = probability => samples[Math.min(samples.length - 1,
        Math.max(0, Math.floor(probability * samples.length)))];
    return { mean: mean(values), low: quantile(0.025), high: quantile(0.975), n: values.length,
        iterations };
}

function validateSeedFirewall(config) {
    const roles = config.seedGovernance;
    const groups = [roles.staticTuningSeeds, roles.frozenDevelopmentAssessmentSeeds,
        [roles.smokeTuningSeed, roles.smokeAssessmentSeed], roles.protectedValidationSeeds, roles.protectedFinalSeeds];
    const all = groups.flat();
    if (new Set(all).size !== all.length) throw new Error("Phase-2 seed roles must be disjoint");
    return true;
}

module.exports = {
    ENDPOINT_METRICS,
    mean,
    weightKey,
    assertFeasible,
    aggregateEndpoints,
    compareCandidateRows,
    pairwiseTransferNeighbors,
    continuousPairwiseSearch,
    pairedBootstrap,
    validateSeedFirewall,
};
