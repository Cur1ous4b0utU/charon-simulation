"use strict";

const DISTANCE_FLOOR = 0.1;

function assertFlatVectors(vectors) {
    if (!Array.isArray(vectors) || vectors.length === 0) throw new TypeError("At least one flat tensor is required");
    const length = vectors[0].length;
    if (!Number.isInteger(length) || length === 0) throw new TypeError("Flat tensors must be non-empty");
    for (const vector of vectors) {
        if (!vector || vector.length !== length) throw new TypeError("Flat tensors must have equal length");
        for (let i = 0; i < length; i++) if (!Number.isFinite(Number(vector[i]))) throw new TypeError("Flat tensors must be finite");
    }
    return length;
}

function fedAvgFlat(vectors) {
    const length = assertFlatVectors(vectors);
    const result = new Float64Array(length);
    for (const vector of vectors) for (let i = 0; i < length; i++) result[i] += Number(vector[i]);
    for (let i = 0; i < length; i++) result[i] /= vectors.length;
    return result;
}

function coordinateMedianFlat(vectors) {
    const length = assertFlatVectors(vectors);
    const result = new Float64Array(length);
    const coordinate = new Array(vectors.length);
    const midpoint = Math.floor(vectors.length / 2);
    for (let i = 0; i < length; i++) {
        for (let worker = 0; worker < vectors.length; worker++) coordinate[worker] = Number(vectors[worker][i]);
        coordinate.sort((a, b) => a - b);
        result[i] = vectors.length % 2 ? coordinate[midpoint] : (coordinate[midpoint - 1] + coordinate[midpoint]) / 2;
    }
    return result;
}

function trimmedMeanFlat(vectors, trimRatio = 0.2) {
    const length = assertFlatVectors(vectors);
    if (!(trimRatio >= 0 && trimRatio < 0.5)) throw new RangeError("trimRatio must be in [0, 0.5)");
    const trim = Math.floor(vectors.length * trimRatio);
    if (vectors.length - 2 * trim <= 0) throw new RangeError("trimRatio removes every worker");
    const result = new Float64Array(length);
    const coordinate = new Array(vectors.length);
    for (let i = 0; i < length; i++) {
        for (let worker = 0; worker < vectors.length; worker++) coordinate[worker] = Number(vectors[worker][i]);
        coordinate.sort((a, b) => a - b);
        let sum = 0;
        for (let worker = trim; worker < vectors.length - trim; worker++) sum += coordinate[worker];
        result[i] = sum / (vectors.length - 2 * trim);
    }
    return result;
}

function pairwiseSquaredDistancesFlat(vectors) {
    const length = assertFlatVectors(vectors);
    const distances = Array.from({ length: vectors.length }, () => new Float64Array(vectors.length));
    for (let left = 0; left < vectors.length; left++) {
        for (let right = left + 1; right < vectors.length; right++) {
            let squared = 0;
            for (let coordinate = 0; coordinate < length; coordinate++) {
                const delta = Number(vectors[left][coordinate]) - Number(vectors[right][coordinate]);
                squared += delta * delta;
            }
            distances[left][right] = squared;
            distances[right][left] = squared;
        }
    }
    return distances;
}

function validateKrumParameters(workerCount, f, m = null) {
    if (!Number.isInteger(f) || f < 0) throw new RangeError("Krum f must be a non-negative integer");
    if (workerCount < 2 * f + 3) {
        throw new RangeError(`Krum requires n >= 2f + 3; received n=${workerCount}, f=${f}`);
    }
    const neighbors = workerCount - f - 2;
    if (m !== null && (!Number.isInteger(m) || m <= 0 || m > neighbors)) {
        throw new RangeError(`Multi-Krum m must be in [1, ${neighbors}]`);
    }
    return neighbors;
}

function krumScoresFlat(vectors, f, pairwiseDistances = null) {
    assertFlatVectors(vectors);
    const neighbors = validateKrumParameters(vectors.length, f);
    const distances = pairwiseDistances ?? pairwiseSquaredDistancesFlat(vectors);
    if (!Array.isArray(distances) || distances.length !== vectors.length
        || distances.some(row => !row || row.length !== vectors.length)) {
        throw new TypeError("Krum pairwise-distance matrix must be n by n");
    }
    const scores = new Float64Array(vectors.length);
    for (let worker = 0; worker < vectors.length; worker++) {
        const nearest = [];
        for (let other = 0; other < vectors.length; other++) {
            if (other !== worker) nearest.push(Number(distances[worker][other]));
        }
        nearest.sort((left, right) => left - right);
        let score = 0;
        for (let index = 0; index < neighbors; index++) score += nearest[index];
        scores[worker] = score;
    }
    return scores;
}

function rankedKrumIndices(scores) {
    return Array.from(scores, (_, index) => index)
        .sort((left, right) => Number(scores[left]) - Number(scores[right]) || left - right);
}

function krumFlatWithDiagnostics(vectors, f, options = {}) {
    assertFlatVectors(vectors);
    const pairwiseDistances = options.pairwiseDistances ?? pairwiseSquaredDistancesFlat(vectors);
    const scores = krumScoresFlat(vectors, f, pairwiseDistances);
    const selectedIndex = rankedKrumIndices(scores)[0];
    return { vector: Float64Array.from(vectors[selectedIndex]), f,
        neighbors: vectors.length - f - 2, selectedIndices: [selectedIndex],
        scores: Array.from(scores), pairwiseDistances };
}

function multiKrumFlatWithDiagnostics(vectors, f, m = vectors.length - f - 2, options = {}) {
    assertFlatVectors(vectors);
    const neighbors = validateKrumParameters(vectors.length, f, m);
    const pairwiseDistances = options.pairwiseDistances ?? pairwiseSquaredDistancesFlat(vectors);
    const scores = krumScoresFlat(vectors, f, pairwiseDistances);
    const selectedIndices = rankedKrumIndices(scores).slice(0, m);
    const vector = fedAvgFlat(selectedIndices.map(index => vectors[index]));
    return { vector, f, neighbors, m, selectedIndices, scores: Array.from(scores), pairwiseDistances };
}

function geometricMedianFlat(vectors, iterations = 10, tolerance = 1e-6, distanceFloor = DISTANCE_FLOOR) {
    const length = assertFlatVectors(vectors);
    let current = fedAvgFlat(vectors);
    const distances = new Float64Array(vectors.length);
    const weights = new Float64Array(vectors.length);
    for (let iteration = 0; iteration < iterations; iteration++) {
        let exact = -1;
        let denominator = 0;
        for (let worker = 0; worker < vectors.length; worker++) {
            let squared = 0;
            const vector = vectors[worker];
            for (let i = 0; i < length; i++) {
                const delta = Number(vector[i]) - current[i];
                squared += delta * delta;
            }
            distances[worker] = Math.sqrt(squared);
            if (distanceFloor === 0 && distances[worker] < tolerance) { exact = worker; break; }
            weights[worker] = 1 / Math.max(distances[worker], distanceFloor);
            denominator += weights[worker];
        }
        if (exact >= 0) return Float64Array.from(vectors[exact]);
        const next = new Float64Array(length);
        for (let worker = 0; worker < vectors.length; worker++) {
            const scaled = weights[worker] / denominator;
            const vector = vectors[worker];
            for (let i = 0; i < length; i++) next[i] += Number(vector[i]) * scaled;
        }
        let movementSquared = 0;
        for (let i = 0; i < length; i++) {
            const delta = next[i] - current[i];
            movementSquared += delta * delta;
        }
        current = next;
        if (distanceFloor === 0 && Math.sqrt(movementSquared) < tolerance) break;
    }
    return current;
}

function geometricMedianObjective(vectors, point) {
    const length = assertFlatVectors(vectors);
    if (!point || point.length !== length) throw new TypeError("Point must match flat tensor length");
    let objective = 0;
    for (const vector of vectors) {
        let squared = 0;
        for (let i = 0; i < length; i++) squared += (Number(point[i]) - Number(vector[i])) ** 2;
        objective += Math.sqrt(squared);
    }
    return objective;
}

function geometricMedianStationarity(vectors, point, epsilon = 1e-12) {
    const length = assertFlatVectors(vectors);
    if (!point || point.length !== length) throw new TypeError("Point must match flat tensor length");
    const gradient = new Float64Array(length); let coincidentPoints = 0;
    for (const vector of vectors) {
        let squared = 0;
        for (let i = 0; i < length; i++) squared += (Number(point[i]) - Number(vector[i])) ** 2;
        const distance = Math.sqrt(squared);
        if (distance <= epsilon) { coincidentPoints++; continue; }
        for (let i = 0; i < length; i++) gradient[i] += (Number(point[i]) - Number(vector[i])) / distance;
    }
    let squared = 0;
    for (const value of gradient) squared += value * value;
    return Math.max(0, Math.sqrt(squared) - coincidentPoints) / vectors.length;
}

function geometricMedianFlatWithDiagnostics(vectors, options = {}) {
    const length = assertFlatVectors(vectors);
    const maximumIterations = options.maximumIterations ?? options.iterations ?? 10;
    const tolerance = options.tolerance ?? 1e-6;
    const distanceFloor = options.distanceFloor ?? DISTANCE_FLOOR;
    const stopEarly = options.stopEarly !== false;
    const traceDiagnostics = options.traceDiagnostics !== false;
    if (!Number.isInteger(maximumIterations) || maximumIterations <= 0) {
        throw new RangeError("maximumIterations must be a positive integer");
    }
    let current = fedAvgFlat(vectors);
    const initialObjective = geometricMedianObjective(vectors, current);
    const trace = [];
    let converged = false;
    let exactWorker = null;
    for (let iteration = 1; iteration <= maximumIterations; iteration++) {
        const distances = new Float64Array(vectors.length);
        const weights = new Float64Array(vectors.length);
        let denominator = 0;
        exactWorker = null;
        for (let worker = 0; worker < vectors.length; worker++) {
            let squared = 0;
            for (let i = 0; i < length; i++) squared += (Number(vectors[worker][i]) - current[i]) ** 2;
            distances[worker] = Math.sqrt(squared);
            if (distanceFloor === 0 && distances[worker] < tolerance) { exactWorker = worker; break; }
            weights[worker] = 1 / Math.max(distances[worker], distanceFloor);
            denominator += weights[worker];
        }
        let next;
        if (exactWorker !== null) {
            next = Float64Array.from(vectors[exactWorker]);
            converged = true;
        } else {
            next = new Float64Array(length);
            for (let worker = 0; worker < vectors.length; worker++) {
                const scaled = weights[worker] / denominator;
                for (let i = 0; i < length; i++) next[i] += Number(vectors[worker][i]) * scaled;
            }
        }
        let movementSquared = 0;
        for (let i = 0; i < length; i++) movementSquared += (next[i] - current[i]) ** 2;
        const movement = Math.sqrt(movementSquared);
        current = next;
        trace.push({ iteration,
            objective: traceDiagnostics ? geometricMedianObjective(vectors, current) : null,
            movement,
            stationarity: traceDiagnostics ? geometricMedianStationarity(vectors, current) : null });
        if (converged || movement < tolerance) {
            converged = true;
            if (stopEarly) break;
        }
    }
    const last = trace.at(-1);
    if (!traceDiagnostics) {
        last.objective = geometricMedianObjective(vectors, current);
        last.stationarity = geometricMedianStationarity(vectors, current);
    }
    return { vector: current, iterations: trace.length, converged, exactWorker,
        initialObjective, objective: last.objective,
        relativeObjectiveReduction: initialObjective > 0
            ? (initialObjective - last.objective) / initialObjective : 0,
        finalMovement: last.movement, finalStationarity: last.stationarity, trace };
}

function aggregateModulesFlat(vectors, modules, strategy = "geometric_median", options = {}) {
    const length = assertFlatVectors(vectors);
    if (!Array.isArray(modules) || !modules.length) throw new TypeError("At least one module is required");
    const covered = new Uint8Array(length); const output = new Float64Array(length); const diagnostics = [];
    for (const module of modules) {
        const start = Number(module.start); const end = Number(module.end);
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > length) {
            throw new RangeError(`Invalid module range ${module.name ?? "unnamed"}`);
        }
        for (let i = start; i < end; i++) {
            if (covered[i]) throw new Error("Module ranges overlap");
            covered[i] = 1;
        }
        const slices = vectors.map(vector => Float64Array.from(vector.slice(start, end)));
        if (strategy === "geometric_median_diagnostic") {
            const result = geometricMedianFlatWithDiagnostics(slices, options);
            output.set(result.vector, start);
            diagnostics.push({ module: module.name ?? `${start}:${end}`, start, end,
                parameters: end - start, iterations: result.iterations, converged: result.converged,
                initialObjective: result.initialObjective, objective: result.objective,
                relativeObjectiveReduction: result.relativeObjectiveReduction,
                finalMovement: result.finalMovement, finalStationarity: result.finalStationarity,
                trace: result.trace });
        } else {
            output.set(aggregateFlat(slices, strategy, options), start);
        }
    }
    if (covered.some(value => value !== 1)) throw new Error("Module ranges must cover the full tensor exactly");
    return strategy === "geometric_median_diagnostic" ? { vector: output, diagnostics } : output;
}

function clippedFedAvgFlatWithDiagnostics(vectors, anchor, clipMultiplier = 2) {
    const length = assertFlatVectors(vectors);
    if (!anchor || anchor.length !== length) throw new TypeError("Anchor must match flat tensor length");
    for (let i = 0; i < length; i++) {
        if (!Number.isFinite(Number(anchor[i]))) throw new TypeError("Anchor must be finite");
    }
    if (!(clipMultiplier > 0) || !Number.isFinite(clipMultiplier)) {
        throw new RangeError("clipMultiplier must be finite and positive");
    }
    const updateL2Norms = vectors.map(vector => {
        let squared = 0;
        for (let i = 0; i < length; i++) {
            const delta = Number(vector[i]) - Number(anchor[i]);
            squared += delta * delta;
        }
        return Math.sqrt(squared);
    });
    const sorted = [...updateL2Norms].sort((left, right) => left - right);
    const midpoint = Math.floor(sorted.length / 2);
    const medianL2Norm = sorted.length % 2 ? sorted[midpoint]
        : (sorted[midpoint - 1] + sorted[midpoint]) / 2;
    const cap = clipMultiplier * medianL2Norm;
    const result = Float64Array.from(anchor, Number);
    const scales = new Float64Array(vectors.length);
    if (cap === 0) {
        for (let worker = 0; worker < vectors.length; worker++) {
            scales[worker] = updateL2Norms[worker] === 0 ? 1 : 0;
        }
        return { vector: result, cap, medianL2Norm,
            updateL2Norms, scales: Array.from(scales) };
    }
    for (let worker = 0; worker < vectors.length; worker++) {
        const scale = updateL2Norms[worker] > cap ? cap / updateL2Norms[worker] : 1;
        scales[worker] = scale;
        const vector = vectors[worker];
        for (let i = 0; i < length; i++) {
            result[i] += scale * (Number(vector[i]) - Number(anchor[i])) / vectors.length;
        }
    }
    return { vector: result, cap, medianL2Norm, updateL2Norms,
        scales: Array.from(scales) };
}

function clippedFedAvgFlat(vectors, anchor, clipMultiplier = 2) {
    return clippedFedAvgFlatWithDiagnostics(vectors, anchor, clipMultiplier).vector;
}

function aggregateFlat(vectors, strategy, options = {}) {
    switch (String(strategy).toLowerCase()) {
        case "fedavg": return fedAvgFlat(vectors);
        case "median": return coordinateMedianFlat(vectors);
        case "trimmed_mean": return trimmedMeanFlat(vectors, options.trimRatio ?? 0.2);
        case "geometric_median": return geometricMedianFlat(vectors, options.iterations ?? 10, options.tolerance ?? 1e-6,
            options.distanceFloor ?? DISTANCE_FLOOR);
        case "clipped_fedavg": return clippedFedAvgFlat(vectors, options.anchor, options.clipMultiplier ?? 2);
        case "krum": return krumFlatWithDiagnostics(vectors, options.f).vector;
        case "multi_krum": return multiKrumFlatWithDiagnostics(vectors, options.f, options.m).vector;
        default: throw new RangeError(`Unsupported flat-tensor aggregation strategy: ${strategy}`);
    }
}

module.exports = { DISTANCE_FLOOR, fedAvgFlat, coordinateMedianFlat, trimmedMeanFlat, geometricMedianFlat,
    geometricMedianObjective, geometricMedianStationarity, geometricMedianFlatWithDiagnostics,
    aggregateModulesFlat, clippedFedAvgFlat, clippedFedAvgFlatWithDiagnostics,
    pairwiseSquaredDistancesFlat, validateKrumParameters, krumScoresFlat,
    krumFlatWithDiagnostics, multiKrumFlatWithDiagnostics, aggregateFlat };
