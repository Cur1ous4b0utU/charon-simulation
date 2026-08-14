"use strict";

const { aggregateFlat, geometricMedianFlatWithDiagnostics,
    clippedFedAvgFlatWithDiagnostics, krumFlatWithDiagnostics,
    multiKrumFlatWithDiagnostics } = require("./tensor-aggregation");

const DISTANCE_OPERATORS = new Set(["weiszfeld_10", "krum", "multi_krum"]);

function median(values) {
    if (!values.length) throw new RangeError("Cannot take median of an empty set");
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function assertInputs(vectors, anchor, modules) {
    if (!Array.isArray(vectors) || vectors.length === 0) throw new TypeError("At least one worker vector is required");
    const length = vectors[0].length;
    if (!anchor || anchor.length !== length || vectors.some(vector => !vector || vector.length !== length)) {
        throw new TypeError("Phase-5 vectors and anchor must share one tensor length");
    }
    let cursor = 0;
    for (const module of modules) {
        if (module.start !== cursor || module.end <= module.start
            || module.parameters !== module.end - module.start) throw new RangeError("Phase-5 module layout is not contiguous");
        cursor = module.end;
    }
    if (cursor !== length) throw new RangeError("Phase-5 modules do not cover the full tensor");
}

function updateL2(vector, anchor, start = 0, end = vector.length) {
    let squared = 0;
    for (let coordinate = start; coordinate < end; coordinate++) {
        const delta = Number(vector[coordinate]) - Number(anchor[coordinate]);
        squared += delta * delta;
    }
    return Math.sqrt(squared);
}

function inverseDistanceInfluence(vectors, point, tolerance) {
    const distances = vectors.map(vector => {
        let squared = 0;
        for (let coordinate = 0; coordinate < point.length; coordinate++) {
            const delta = Number(vector[coordinate]) - Number(point[coordinate]);
            squared += delta * delta;
        }
        return Math.sqrt(squared);
    });
    const coincident = distances.map((distance, index) => ({ distance, index }))
        .filter(row => row.distance < tolerance).map(row => row.index);
    if (coincident.length) {
        const weights = new Array(vectors.length).fill(0);
        for (const index of coincident) weights[index] = 1 / coincident.length;
        return { distances, weights, coincident };
    }
    const inverse = distances.map(distance => 1 / distance);
    const denominator = inverse.reduce((sum, value) => sum + value, 0);
    return { distances, weights: inverse.map(value => value / denominator), coincident: [] };
}

function aggregateSlice(vectors, anchor, operatorId, f, operatorConfigById) {
    const operator = operatorConfigById.get(operatorId);
    if (!operator) throw new RangeError(`Unknown Phase-5 operator ${operatorId}`);
    if (operatorId === "fedavg") {
        const vector = aggregateFlat(vectors, "fedavg");
        return { vector, diagnostics: { influenceWeights: vectors.map(() => 1 / vectors.length) } };
    }
    if (operatorId === "weiszfeld_10") {
        const result = geometricMedianFlatWithDiagnostics(vectors, {
            maximumIterations: operator.iterations,
            tolerance: operator.tolerance,
            stopEarly: false,
            traceDiagnostics: false
        });
        const influence = inverseDistanceInfluence(vectors, result.vector, operator.tolerance);
        return { vector: result.vector, diagnostics: {
            iterations: result.iterations, converged: result.converged,
            objective: result.objective, finalMovement: result.finalMovement,
            finalStationarity: result.finalStationarity,
            influenceWeights: influence.weights, workerDistances: influence.distances,
            coincidentWorkers: influence.coincident
        } };
    }
    if (operatorId === "coordinate_median") {
        return { vector: aggregateFlat(vectors, "median"), diagnostics: {
            influenceSemantics: "coordinate-dependent median contributors"
        } };
    }
    if (operatorId === "trimmed_mean_20") {
        return { vector: aggregateFlat(vectors, "trimmed_mean", { trimRatio: operator.trimFraction }),
            diagnostics: { trimFractionPerTail: operator.trimFraction,
                trimCountPerTail: Math.floor(vectors.length * operator.trimFraction),
                influenceSemantics: "coordinate-dependent untrimmed contributors" } };
    }
    if (operatorId === "krum") {
        const result = krumFlatWithDiagnostics(vectors, f);
        return { vector: result.vector, diagnostics: { f, neighbors: result.neighbors,
            selectedIndices: result.selectedIndices, scores: result.scores } };
    }
    if (operatorId === "multi_krum") {
        const m = vectors.length - f - 2;
        const result = multiKrumFlatWithDiagnostics(vectors, f, m);
        return { vector: result.vector, diagnostics: { f, neighbors: result.neighbors, m,
            selectedIndices: result.selectedIndices, scores: result.scores,
            influenceWeights: vectors.map((_, index) => result.selectedIndices.includes(index) ? 1 / m : 0) } };
    }
    if (operatorId === "median_l2_clipped_fedavg") {
        const result = clippedFedAvgFlatWithDiagnostics(vectors, anchor, operator.clipMultiplier);
        return { vector: result.vector, diagnostics: { cap: result.cap,
            medianSubmittedUpdateL2: result.medianL2Norm,
            workerUpdateL2Norms: result.updateL2Norms,
            clippingScales: result.scales,
            influenceWeights: result.scales.map(scale => scale / vectors.length) } };
    }
    throw new RangeError(`Unsupported Phase-5 operator ${operatorId}`);
}

function krumDomain(workerCount, f) {
    return workerCount >= 2 * f + 3
        ? { applicable: true, f, neighbors: workerCount - f - 2, multiKrumM: workerCount - f - 2 }
        : { applicable: false, f, reason: `${workerCount} < 2*${f}+3` };
}

function scopeApplicable(scopeId, operatorId, workerCount, f) {
    if (scopeId === "module_normalized_joint" && !DISTANCE_OPERATORS.has(operatorId)) {
        return { applicable: false, reason: "operator is outside the predeclared module-normalized diagnostic" };
    }
    if ((operatorId === "krum" || operatorId === "multi_krum")) return krumDomain(workerCount, f);
    return { applicable: true };
}

function aggregatePhase5({ vectors, anchor, modules, scopeId, operatorId, f,
    operatorConfigById, scaleFloor = 1e-12 }) {
    assertInputs(vectors, anchor, modules);
    const domain = scopeApplicable(scopeId, operatorId, vectors.length, f);
    if (!domain.applicable) return { applicable: false, reason: domain.reason, vector: null, diagnostics: null };

    if (scopeId === "joint_actor_q1_q2") {
        const result = aggregateSlice(vectors, anchor, operatorId, f, operatorConfigById);
        return { applicable: true, vector: result.vector,
            diagnostics: { scope: scopeId, joint: result.diagnostics } };
    }

    if (scopeId === "actor_only") {
        const actor = modules[0];
        const slices = vectors.map(vector => Float64Array.from(vector.slice(actor.start, actor.end)));
        const actorAnchor = Float64Array.from(anchor.slice(actor.start, actor.end));
        const result = aggregateSlice(slices, actorAnchor, operatorId, f, operatorConfigById);
        const output = Float64Array.from(anchor);
        output.set(result.vector, actor.start);
        return { applicable: true, vector: output,
            diagnostics: { scope: scopeId, actor: result.diagnostics,
                nonActorPolicy: "Q1 and Q2 retained at common pre-round anchor" } };
    }

    if (scopeId === "module_wise") {
        const output = new Float64Array(anchor.length);
        const moduleDiagnostics = [];
        for (const module of modules) {
            const slices = vectors.map(vector => Float64Array.from(vector.slice(module.start, module.end)));
            const moduleAnchor = Float64Array.from(anchor.slice(module.start, module.end));
            const result = aggregateSlice(slices, moduleAnchor, operatorId, f, operatorConfigById);
            output.set(result.vector, module.start);
            moduleDiagnostics.push({ module: module.id, start: module.start, end: module.end,
                parameters: module.parameters, ...result.diagnostics });
        }
        return { applicable: true, vector: output,
            diagnostics: { scope: scopeId, modules: moduleDiagnostics } };
    }

    if (scopeId === "module_normalized_joint") {
        const scales = modules.map(module => Math.max(scaleFloor,
            median(vectors.map(vector => updateL2(vector, anchor, module.start, module.end)))));
        const normalized = vectors.map(vector => {
            const output = new Float64Array(anchor.length);
            for (let moduleIndex = 0; moduleIndex < modules.length; moduleIndex++) {
                const module = modules[moduleIndex]; const scale = scales[moduleIndex];
                for (let coordinate = module.start; coordinate < module.end; coordinate++) {
                    output[coordinate] = (Number(vector[coordinate]) - Number(anchor[coordinate])) / scale;
                }
            }
            return output;
        });
        const zero = new Float64Array(anchor.length);
        const result = aggregateSlice(normalized, zero, operatorId, f, operatorConfigById);
        const output = Float64Array.from(anchor);
        for (let moduleIndex = 0; moduleIndex < modules.length; moduleIndex++) {
            const module = modules[moduleIndex]; const scale = scales[moduleIndex];
            for (let coordinate = module.start; coordinate < module.end; coordinate++) {
                output[coordinate] += result.vector[coordinate] * scale;
            }
        }
        return { applicable: true, vector: output,
            diagnostics: { scope: scopeId, moduleScales: modules.map((module, index) => ({
                module: module.id, medianSubmittedUpdateL2: scales[index]
            })), normalizedJoint: result.diagnostics } };
    }

    throw new RangeError(`Unknown Phase-5 aggregation scope ${scopeId}`);
}

module.exports = { DISTANCE_OPERATORS, median, updateL2, krumDomain,
    scopeApplicable, aggregatePhase5 };
