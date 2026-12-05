"use strict";

const seedrandom = require("seedrandom");

const BALANCED_WEIGHTS = Object.freeze([20, 20, 20, 20, 20]);
const BASE_FAULT_WEIGHTS = Object.freeze([40, 10, 30, 10, 10]);

const ARMS = Object.freeze({
    "local-no-controller": Object.freeze({ federation: false, controller: false }),
    "local-controller": Object.freeze({ federation: false, controller: true }),
    "swarm-no-controller": Object.freeze({ federation: true, controller: false }),
    "swarm-controller": Object.freeze({ federation: true, controller: true }),
});

function armConfig(name) {
    const config = ARMS[String(name)];
    if (!config) throw new RangeError(`Unknown Scenario 6 ablation arm: ${name}`);
    return config;
}

function assertWeightVector(weights) {
    if (!Array.isArray(weights) || weights.length !== BALANCED_WEIGHTS.length || !weights.every(Number.isFinite)) {
        throw new TypeError("Scenario 6 weights must be a finite five-dimensional vector");
    }
}

function rotate(values, offset) {
    const shift = ((offset % values.length) + values.length) % values.length;
    return values.map((_, index) => values[(index - shift + values.length) % values.length]);
}

/**
 * Deterministic, equally severe fault profiles. Rotating the same vector avoids
 * making every faulty client push the same MAUT coordinate in a fault-scale run.
 */
function faultProfile(rank) {
    if (!Number.isInteger(rank) || rank < 0) throw new RangeError("Fault rank must be a non-negative integer");
    return rotate(BASE_FAULT_WEIGHTS, rank);
}

/**
 * Produce one seed-specific nested ordering. Fault counts 1, 5, 9 and 15 use
 * prefixes of the same ordering, making paired fault-scale comparisons valid.
 */
function faultyWorkerIds(workerCount, faultCount, seed) {
    if (!Number.isInteger(workerCount) || workerCount < 1) throw new RangeError("workerCount must be a positive integer");
    if (!Number.isInteger(faultCount) || faultCount < 1 || faultCount > workerCount) {
        throw new RangeError("faultCount must be between 1 and workerCount");
    }
    const ids = Array.from({ length: workerCount }, (_, index) => index + 1);
    const rng = seedrandom(`${seed}:scenario6:fault-order:v1`);
    for (let index = ids.length - 1; index > 0; index--) {
        const selected = Math.floor(rng() * (index + 1));
        [ids[index], ids[selected]] = [ids[selected], ids[index]];
    }
    return ids.slice(0, faultCount);
}

function imbalanceScore(weights, target = BALANCED_WEIGHTS) {
    assertWeightVector(weights);
    assertWeightVector(target);
    return Math.sqrt(weights.reduce((sum, value, index) => sum + (value - target[index]) ** 2, 0));
}

function convexBlend(local, target, alpha) {
    assertWeightVector(local);
    assertWeightVector(target);
    if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) throw new RangeError("Blend alpha must be in [0, 1]");
    return local.map((value, index) => value * (1 - alpha) + target[index] * alpha);
}

function mean(values) {
    if (!Array.isArray(values) || values.length === 0 || !values.every(Number.isFinite)) {
        throw new TypeError("A non-empty finite numeric array is required");
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(values, probability) {
    if (!(probability >= 0 && probability <= 1)) throw new RangeError("probability must be in [0, 1]");
    const sorted = [...values].sort((a, b) => a - b);
    if (!sorted.length) return null;
    const position = (sorted.length - 1) * probability;
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

module.exports = {
    ARMS,
    BALANCED_WEIGHTS,
    BASE_FAULT_WEIGHTS,
    armConfig,
    faultProfile,
    faultyWorkerIds,
    imbalanceScore,
    convexBlend,
    mean,
    percentile,
};
