"use strict";

function assertVectors(vectors) {
    if (!Array.isArray(vectors) || !vectors.length) throw new TypeError("At least one vector is required");
    const length = vectors[0]?.length;
    if (!Number.isInteger(length) || length <= 0) throw new TypeError("Vectors must be non-empty");
    for (const vector of vectors) {
        if (!vector || vector.length !== length) throw new TypeError("Vectors must have equal length");
        for (let index = 0; index < length; index++) {
            if (!Number.isFinite(Number(vector[index]))) throw new TypeError("Vectors must contain finite values");
        }
    }
    return length;
}

function meanVector(vectors) {
    const length = assertVectors(vectors); const output = new Float64Array(length);
    for (const vector of vectors) for (let index = 0; index < length; index++) output[index] += Number(vector[index]);
    for (let index = 0; index < length; index++) output[index] /= vectors.length;
    return output;
}

function subtractVectors(vector, anchor) {
    assertVectors([vector, anchor]);
    return Float64Array.from(vector, (value, index) => Number(value) - Number(anchor[index]));
}

function addVectors(anchor, update) {
    assertVectors([anchor, update]);
    return Float64Array.from(anchor, (value, index) => Number(value) + Number(update[index]));
}

function l2Norm(vector) {
    let squared = 0;
    for (const value of vector) squared += Number(value) ** 2;
    return Math.sqrt(squared);
}

// Faithful JavaScript translation of rfa_aggregate in the authors' public
// AAMAS'24 repository, evaluated on actor updates rather than PAGE-PG gradients.
function rfaAggregateUpdates(updates, options = {}) {
    const length = assertVectors(updates);
    const iterations = options.iterations ?? 8; const nu = options.nu ?? 0.1;
    if (!Number.isInteger(iterations) || iterations <= 0 || !(nu >= 0) || !Number.isFinite(nu)) {
        throw new RangeError("Invalid RFA options");
    }
    let center = new Float64Array(length); const trace = [];
    for (let iteration = 1; iteration <= iterations; iteration++) {
        const betas = new Float64Array(updates.length); let denominator = 0;
        for (let worker = 0; worker < updates.length; worker++) {
            let squared = 0;
            for (let index = 0; index < length; index++) {
                const delta = center[index] - Number(updates[worker][index]); squared += delta * delta;
            }
            betas[worker] = (1 / updates.length) / Math.max(Math.sqrt(squared), nu);
            denominator += betas[worker];
        }
        const next = new Float64Array(length);
        for (let worker = 0; worker < updates.length; worker++) {
            const scale = betas[worker] / denominator;
            for (let index = 0; index < length; index++) next[index] += Number(updates[worker][index]) * scale;
        }
        let movementSquared = 0;
        for (let index = 0; index < length; index++) movementSquared += (next[index] - center[index]) ** 2;
        center = next; trace.push({ iteration, movement: Math.sqrt(movementSquared) });
    }
    return { vector: center, trace, iterations, nu };
}

function attackUpdates(updates, attackerIndices, condition, options = {}) {
    const length = assertVectors(updates); const attackers = new Set(attackerIndices);
    if (![...attackers].every(index => Number.isInteger(index) && index >= 0 && index < updates.length)) {
        throw new RangeError("Invalid attacker index");
    }
    if (condition === "clean" || attackers.size === 0) return updates.map(vector => Float64Array.from(vector));
    const honest = updates.filter((_, index) => !attackers.has(index)); const honestMean = meanVector(honest);
    if (condition === "avg_zero") {
        const malicious = Float64Array.from(honestMean, value => -value * honest.length / attackers.size);
        return updates.map((vector, index) => attackers.has(index) ? Float64Array.from(malicious) : Float64Array.from(vector));
    }
    if (condition === "large_noise") {
        const multiplier = options.largeNoiseMultiplier ?? 20;
        const scale = Math.max(1e-12, l2Norm(honestMean) / Math.sqrt(length)) * multiplier;
        return updates.map((vector, worker) => {
            if (!attackers.has(worker)) return Float64Array.from(vector);
            return Float64Array.from({ length }, (_, index) => {
                const sign = ((worker + 1) * 1103515245 + (index + 1) * 12345) % 2 ? 1 : -1;
                return sign * scale;
            });
        });
    }
    throw new RangeError(`Unsupported ByzPG-inspired training condition: ${condition}`);
}

module.exports = { addVectors, assertVectors, attackUpdates, l2Norm, meanVector,
    rfaAggregateUpdates, subtractVectors };
