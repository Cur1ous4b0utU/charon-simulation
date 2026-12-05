"use strict";

function assertVectors(vectors) {
    if (!Array.isArray(vectors) || vectors.length === 0) throw new TypeError("At least one vector is required");
    const length = vectors[0].length;
    if (!vectors.every(v => Array.isArray(v) && v.length === length && v.every(Number.isFinite))) {
        throw new TypeError("All updates must be finite vectors with equal length");
    }
    return length;
}

function mean(values) { return values.reduce((a, b) => a + b, 0) / values.length; }
function median(values) {
    const s = [...values].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function coordinateWise(vectors, reducer) {
    const length = assertVectors(vectors);
    return Array.from({ length }, (_, i) => reducer(vectors.map(v => v[i])));
}

function fedAvg(vectors) { return coordinateWise(vectors, mean); }
function coordinateMedian(vectors) { return coordinateWise(vectors, median); }
function trimmedMean(vectors, trimRatio = 0.2) {
    if (trimRatio < 0 || trimRatio >= 0.5) throw new RangeError("trimRatio must be in [0, 0.5)");
    return coordinateWise(vectors, values => {
        const s = [...values].sort((a, b) => a - b);
        const trim = Math.floor(s.length * trimRatio);
        return mean(s.slice(trim, s.length - trim || undefined));
    });
}

function geometricMedian(vectors, iterations = 100, tolerance = 1e-7) {
    assertVectors(vectors);
    let current = fedAvg(vectors);
    for (let step = 0; step < iterations; step++) {
        const distances = vectors.map(v => Math.sqrt(v.reduce((s, x, i) => s + (x - current[i]) ** 2, 0)));
        if (distances.some(d => d < tolerance)) return [...vectors[distances.findIndex(d => d < tolerance)]];
        const weights = distances.map(d => 1 / d);
        const denom = weights.reduce((a, b) => a + b, 0);
        const next = current.map((_, i) => vectors.reduce((s, v, j) => s + weights[j] * v[i], 0) / denom);
        const movement = Math.sqrt(next.reduce((s, x, i) => s + (x - current[i]) ** 2, 0));
        current = next;
        if (movement < tolerance) break;
    }
    return current;
}

function aggregate(vectors, strategy = "median", options = {}) {
    switch (strategy.toLowerCase()) {
        case "fedavg": return fedAvg(vectors);
        case "median": return coordinateMedian(vectors);
        case "trimmed_mean": return trimmedMean(vectors, options.trimRatio ?? 0.2);
        case "geometric_median": return geometricMedian(vectors, options.iterations, options.tolerance);
        default: throw new RangeError(`Unsupported aggregation strategy: ${strategy}`);
    }
}

module.exports = { mean, median, fedAvg, coordinateMedian, trimmedMean, geometricMedian, aggregate };
