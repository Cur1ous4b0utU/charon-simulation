"use strict";

const { aggregateFlat } = require("./tensor-aggregation");

function l2Norm(vector) {
    let squared = 0;
    for (let index = 0; index < vector.length; index++) squared += Number(vector[index]) ** 2;
    return Math.sqrt(squared);
}

function l2Distance(left, right) {
    if (!left || !right || left.length !== right.length) throw new TypeError("vectors must have equal length");
    let squared = 0;
    for (let index = 0; index < left.length; index++) {
        const delta = Number(left[index]) - Number(right[index]);
        squared += delta * delta;
    }
    return Math.sqrt(squared);
}

function unitVector(vector) {
    const norm = l2Norm(vector);
    if (!(norm > 1e-18) || !Number.isFinite(norm)) throw new RangeError("attack direction must have non-zero finite norm");
    return Float64Array.from(vector, value => Number(value) / norm);
}

function actorOutputBiasDirection(actorShapes, targetAction, fullParameters) {
    if (!Array.isArray(actorShapes) || actorShapes.length < 2) throw new TypeError("actor shapes are required");
    const actorParameters = actorShapes.reduce((sum, shape) => sum + shape.reduce((a, b) => a * b, 1), 0);
    const outputBiasParameters = actorShapes.at(-1).reduce((a, b) => a * b, 1);
    if (outputBiasParameters !== targetAction.length * 2) throw new Error("target action does not match actor output bias");
    if (!Number.isInteger(fullParameters) || fullParameters < actorParameters) throw new RangeError("invalid full tensor size");
    const direction = new Float64Array(fullParameters);
    const biasOffset = actorParameters - outputBiasParameters;
    for (let coordinate = 0; coordinate < targetAction.length; coordinate++) {
        const clipped = Math.max(-0.999, Math.min(0.999, Number(targetAction[coordinate])));
        direction[biasOffset + coordinate] = Math.atanh(clipped);
    }
    return unitVector(direction);
}

function oppositeMeanUpdateDirection(honestModels, anchor, actorParameters = null) {
    if (!Array.isArray(honestModels) || !honestModels.length) throw new TypeError("honest models are required");
    const mean = aggregateFlat(honestModels, "fedavg");
    const direction = new Float64Array(anchor.length);
    const limit = actorParameters === null ? anchor.length : actorParameters;
    if (!Number.isInteger(limit) || limit <= 0 || limit > anchor.length) throw new RangeError("invalid direction scope");
    for (let index = 0; index < limit; index++) direction[index] = Number(anchor[index]) - mean[index];
    return unitVector(direction);
}

function colludingRayAttack(models, attackerIndices, honestMean, direction, radius) {
    if (!Array.isArray(models) || !models.length || honestMean.length !== direction.length
        || models.some(model => model.length !== honestMean.length)) throw new TypeError("attack tensors must have equal shape");
    if (!(radius >= 0) || !Number.isFinite(radius)) throw new RangeError("attack radius must be finite and non-negative");
    const attackers = new Set(attackerIndices);
    if (!attackers.size) throw new RangeError("at least one attacker is required");
    const malicious = new Float64Array(honestMean.length);
    for (let index = 0; index < malicious.length; index++) {
        malicious[index] = Number(honestMean[index]) + radius * Number(direction[index]);
    }
    return models.map((model, worker) => attackers.has(worker) ? malicious : model);
}

function maximumRadiusAboutCenter(vectors, indices, center) {
    if (!indices.length) throw new RangeError("reference attacker indices are required");
    return Math.max(...indices.map(index => l2Distance(vectors[index], center)));
}

function fixedWeiszfeldSnapshots(vectors, snapshotIterations, distanceTolerance) {
    if (!Array.isArray(vectors) || !vectors.length) throw new TypeError("vectors are required");
    const length = vectors[0].length;
    if (!length || vectors.some(vector => vector.length !== length)) throw new TypeError("vectors must have equal shape");
    const requested = new Set(snapshotIterations);
    const maximum = Math.max(...requested);
    let current = aggregateFlat(vectors, "fedavg");
    const snapshots = new Map();
    for (let iteration = 1; iteration <= maximum; iteration++) {
        const weights = new Float64Array(vectors.length);
        let denominator = 0; let exactWorker = null;
        for (let worker = 0; worker < vectors.length; worker++) {
            const vector = vectors[worker]; let squared = 0;
            for (let coordinate = 0; coordinate < length; coordinate++) {
                const delta = Number(vector[coordinate]) - current[coordinate];
                squared += delta * delta;
            }
            const distance = Math.sqrt(squared);
            if (distance < distanceTolerance) { exactWorker = worker; break; }
            weights[worker] = 1 / distance; denominator += weights[worker];
        }
        let next;
        if (exactWorker !== null) next = Float64Array.from(vectors[exactWorker]);
        else {
            next = new Float64Array(length);
            for (let worker = 0; worker < vectors.length; worker++) {
                const scaled = weights[worker] / denominator; const vector = vectors[worker];
                for (let coordinate = 0; coordinate < length; coordinate++) next[coordinate] += Number(vector[coordinate]) * scaled;
            }
        }
        current = next;
        if (requested.has(iteration)) snapshots.set(iteration, Float64Array.from(current));
    }
    if (snapshots.size !== requested.size) throw new Error("failed to capture every requested Weiszfeld endpoint");
    return snapshots;
}

module.exports = { l2Norm, l2Distance, unitVector, actorOutputBiasDirection,
    oppositeMeanUpdateDirection, colludingRayAttack, maximumRadiusAboutCenter,
    fixedWeiszfeldSnapshots };
