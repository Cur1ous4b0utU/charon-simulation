"use strict";

const seedrandom = require("seedrandom");

function assertInputs(models, anchor, attackerIndices) {
    if (!Array.isArray(models) || models.length < 2) throw new TypeError("models must contain at least two tensors");
    const length = models[0]?.length;
    if (!length || !anchor || anchor.length !== length) throw new TypeError("anchor must match the model tensors");
    for (const model of models) if (!model || model.length !== length) throw new TypeError("all models must have equal length");
    const attackers = new Set(attackerIndices);
    if (!attackers.size || [...attackers].some(index => !Number.isInteger(index) || index < 0 || index >= models.length)) {
        throw new RangeError("attacker indices must be a non-empty in-range set");
    }
    return { length, attackers };
}

function deterministicWorkerOrder(workerCount, seed) {
    const rng = seedrandom(String(seed));
    const order = Array.from({ length: workerCount }, (_, index) => index);
    for (let index = order.length - 1; index > 0; index--) {
        const swap = Math.floor(rng() * (index + 1));
        [order[index], order[swap]] = [order[swap], order[index]];
    }
    return order;
}

function replaceAttackers(models, attackers, malicious) {
    return models.map((model, index) => attackers.has(index)
        ? (typeof malicious === "function" ? malicious(model, index) : malicious) : model);
}

function signFlip(models, anchor, attackerIndices, scale = 5) {
    const { length, attackers } = assertInputs(models, anchor, attackerIndices);
    if (!(scale > 0) || !Number.isFinite(scale)) throw new RangeError("sign-flip scale must be positive and finite");
    return replaceAttackers(models, attackers, model => {
        const attacked = new Float64Array(length);
        for (let i = 0; i < length; i++) attacked[i] = Number(anchor[i]) - scale * (Number(model[i]) - Number(anchor[i]));
        return attacked;
    });
}

function modelReplacement(models, anchor, cleanAggregate, attackerIndices, scale = 10) {
    const { length, attackers } = assertInputs(models, anchor, attackerIndices);
    if (!cleanAggregate || cleanAggregate.length !== length) throw new TypeError("clean aggregate must match the model tensors");
    if (!(scale > 0) || !Number.isFinite(scale)) throw new RangeError("replacement scale must be positive and finite");
    const malicious = new Float64Array(length);
    for (let i = 0; i < length; i++) {
        malicious[i] = Number(anchor[i]) - scale * (Number(cleanAggregate[i]) - Number(anchor[i]));
    }
    return replaceAttackers(models, attackers, malicious);
}

function alie(models, anchor, attackerIndices, z = 1.5) {
    const { length, attackers } = assertInputs(models, anchor, attackerIndices);
    if (!(z > 0) || !Number.isFinite(z)) throw new RangeError("ALIE z must be positive and finite");
    const honest = models.filter((_, index) => !attackers.has(index));
    if (!honest.length) throw new RangeError("ALIE requires at least one honest worker");
    const mean = new Float64Array(length); const variance = new Float64Array(length);
    for (const model of honest) for (let i = 0; i < length; i++) mean[i] += Number(model[i]) / honest.length;
    for (const model of honest) for (let i = 0; i < length; i++) {
        const centered = Number(model[i]) - mean[i]; variance[i] += centered * centered / honest.length;
    }
    const malicious = new Float64Array(length);
    for (let i = 0; i < length; i++) {
        const direction = Math.sign(Number(anchor[i]) - mean[i]) || 1;
        malicious[i] = mean[i] + direction * z * Math.sqrt(variance[i]);
    }
    return replaceAttackers(models, attackers, malicious);
}

function vectorNorm(vector) {
    let squared = 0;
    for (let i = 0; i < vector.length; i++) squared += Number(vector[i]) ** 2;
    return Math.sqrt(squared);
}

function median(values) {
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function normalizedDirection(models, anchor, attackers) {
    const honest = models.filter((_, index) => !attackers.has(index));
    if (!honest.length) throw new RangeError("Normalized attacks require at least one honest worker");
    const direction = new Float64Array(anchor.length);
    for (const model of honest) for (let i = 0; i < direction.length; i++) {
        direction[i] += (Number(model[i]) - Number(anchor[i])) / honest.length;
    }
    let norm = vectorNorm(direction);
    if (norm <= 1e-18) { direction[0] = 1; norm = 1; }
    for (let i = 0; i < direction.length; i++) direction[i] /= norm;
    const honestNorms = honest.map(model => {
        const update = new Float64Array(anchor.length);
        for (let i = 0; i < update.length; i++) update[i] = Number(model[i]) - Number(anchor[i]);
        return vectorNorm(update);
    });
    return { direction, honestMedianNorm: median(honestNorms) };
}

// Honest-scale directional poisoning: not a distant coordinate outlier.
function normalizedAttack(models, anchor, attackerIndices, scale = 1) {
    const { length, attackers } = assertInputs(models, anchor, attackerIndices);
    if (!(scale > 0) || !Number.isFinite(scale)) throw new RangeError("normalized attack scale must be positive and finite");
    const { direction, honestMedianNorm } = normalizedDirection(models, anchor, attackers);
    const malicious = new Float64Array(length);
    for (let i = 0; i < length; i++) malicious[i] = Number(anchor[i]) - scale * honestMedianNorm * direction[i];
    return replaceAttackers(models, attackers, malicious);
}

// Colluding updates remain below the median honest update norm.
function lowNormCollusion(models, anchor, attackerIndices, scale = 0.5) {
    const { length, attackers } = assertInputs(models, anchor, attackerIndices);
    if (!(scale > 0 && scale < 1) || !Number.isFinite(scale)) {
        throw new RangeError("low-norm collusion scale must be finite and in (0,1)");
    }
    const { direction, honestMedianNorm } = normalizedDirection(models, anchor, attackers);
    const malicious = new Float64Array(length);
    for (let i = 0; i < length; i++) malicious[i] = Number(anchor[i]) - scale * honestMedianNorm * direction[i];
    return replaceAttackers(models, attackers, malicious);
}

function honestGeometry(models, anchor, attackers) {
    const honest = models.filter((_, index) => !attackers.has(index));
    if (honest.length < 2) throw new RangeError("Adaptive attacks require at least two honest workers");
    const length = anchor.length;
    const updates = honest.map(model => {
        const update = new Float64Array(length);
        for (let i = 0; i < length; i++) update[i] = Number(model[i]) - Number(anchor[i]);
        return update;
    });
    const meanUpdate = new Float64Array(length);
    const sumUpdate = new Float64Array(length);
    const squaredNorms = new Float64Array(honest.length);
    let sumSquaredNorms = 0;
    for (let worker = 0; worker < updates.length; worker++) {
        const update = updates[worker];
        let squaredNorm = 0;
        for (let i = 0; i < length; i++) {
            const value = update[i];
            sumUpdate[i] += value;
            squaredNorm += value * value;
        }
        squaredNorms[worker] = squaredNorm;
        sumSquaredNorms += squaredNorm;
    }
    for (let i = 0; i < length; i++) meanUpdate[i] = sumUpdate[i] / honest.length;
    let meanNorm = vectorNorm(meanUpdate);
    if (meanNorm <= 1e-18) { meanUpdate[0] = 1; meanNorm = 1; }
    const attackDirection = new Float64Array(length);
    for (let i = 0; i < length; i++) attackDirection[i] = meanUpdate[i] / meanNorm;

    let maximumPairwiseSquaredDistance = 0;
    for (let left = 0; left < updates.length; left++) {
        for (let right = left + 1; right < updates.length; right++) {
            let squaredDistance = 0;
            const leftUpdate = updates[left]; const rightUpdate = updates[right];
            for (let i = 0; i < length; i++) {
                const delta = leftUpdate[i] - rightUpdate[i];
                squaredDistance += delta * delta;
            }
            maximumPairwiseSquaredDistance = Math.max(maximumPairwiseSquaredDistance, squaredDistance);
        }
    }
    let maximumHonestDistanceSum = 0;
    for (let worker = 0; worker < updates.length; worker++) {
        let dotWithSum = 0;
        const update = updates[worker];
        for (let i = 0; i < length; i++) dotWithSum += update[i] * sumUpdate[i];
        const distanceSum = honest.length * squaredNorms[worker] - 2 * dotWithSum + sumSquaredNorms;
        maximumHonestDistanceSum = Math.max(maximumHonestDistanceSum, distanceSum);
    }
    return { honest, updates, meanUpdate, attackDirection, squaredNorms, sumUpdate,
        sumSquaredNorms, maximumPairwiseSquaredDistance, maximumHonestDistanceSum };
}

function adaptiveConstrainedAttack(models, anchor, attackerIndices, objective, boundaryFraction = 0.99) {
    const { length, attackers } = assertInputs(models, anchor, attackerIndices);
    if (!(boundaryFraction > 0 && boundaryFraction <= 1) || !Number.isFinite(boundaryFraction)) {
        throw new RangeError("adaptive attack boundary fraction must be finite and in (0,1]");
    }
    const geometry = honestGeometry(models, anchor, attackers);
    const n = geometry.honest.length;
    const centeredDot = new Float64Array(n);
    const centeredNorm = new Float64Array(n);
    let centeredNormSum = 0; let centeredDotSum = 0;
    for (let worker = 0; worker < n; worker++) {
        const update = geometry.updates[worker];
        let norm = 0; let dot = 0;
        for (let i = 0; i < length; i++) {
            const centered = geometry.meanUpdate[i] - update[i];
            norm += centered * centered;
            dot += geometry.attackDirection[i] * centered;
        }
        centeredNorm[worker] = norm; centeredDot[worker] = dot;
        centeredNormSum += norm; centeredDotSum += dot;
    }
    const feasible = gamma => {
        if (objective === "min_max") {
            let maximum = 0;
            for (let worker = 0; worker < n; worker++) {
                maximum = Math.max(maximum, centeredNorm[worker]
                    - 2 * gamma * centeredDot[worker] + gamma * gamma);
            }
            return maximum <= geometry.maximumPairwiseSquaredDistance * (1 + 1e-12);
        }
        const distanceSum = centeredNormSum - 2 * gamma * centeredDotSum + n * gamma * gamma;
        return distanceSum <= geometry.maximumHonestDistanceSum * (1 + 1e-12);
    };
    let lower = 0; let upper = Math.max(1e-12, vectorNorm(geometry.meanUpdate));
    while (feasible(upper) && upper < 1e12) upper *= 2;
    for (let iteration = 0; iteration < 60; iteration++) {
        const middle = (lower + upper) / 2;
        if (feasible(middle)) lower = middle; else upper = middle;
    }
    const gamma = lower * boundaryFraction;
    const malicious = new Float64Array(length);
    for (let i = 0; i < length; i++) {
        malicious[i] = Number(anchor[i]) + geometry.meanUpdate[i]
            - gamma * geometry.attackDirection[i];
    }
    return replaceAttackers(models, attackers, malicious);
}

function minMaxAttack(models, anchor, attackerIndices, boundaryFraction = 0.99) {
    return adaptiveConstrainedAttack(models, anchor, attackerIndices, "min_max", boundaryFraction);
}

function minSumAttack(models, anchor, attackerIndices, boundaryFraction = 0.99) {
    return adaptiveConstrainedAttack(models, anchor, attackerIndices, "min_sum", boundaryFraction);
}

function applyByzantineAttack({ name, models, anchor, cleanAggregate, attackerIndices,
    signFlipScale = 5, replacementScale = 10, alieZ = 1.5,
    normalizedScale = 1, lowNormScale = 0.5, adaptiveBoundaryFraction = 0.99 }) {
    switch (String(name)) {
        case "sign_flip": return signFlip(models, anchor, attackerIndices, signFlipScale);
        case "model_replacement": return modelReplacement(models, anchor, cleanAggregate, attackerIndices, replacementScale);
        case "alie": return alie(models, anchor, attackerIndices, alieZ);
        case "normalized": return normalizedAttack(models, anchor, attackerIndices, normalizedScale);
        case "low_norm_collusion": return lowNormCollusion(models, anchor, attackerIndices, lowNormScale);
        case "min_max": return minMaxAttack(models, anchor, attackerIndices, adaptiveBoundaryFraction);
        case "min_sum": return minSumAttack(models, anchor, attackerIndices, adaptiveBoundaryFraction);
        default: throw new RangeError(`Unsupported Byzantine attack: ${name}`);
    }
}

module.exports = { deterministicWorkerOrder, signFlip, modelReplacement, alie,
    normalizedAttack, lowNormCollusion, minMaxAttack, minSumAttack, applyByzantineAttack };
