"use strict";

const DEFAULT_BOUNDS = Object.freeze({ min: 12, max: 38, total: 100 });

function assertFiniteVector(values, expectedLength = 5) {
    if (!Array.isArray(values) || values.length !== expectedLength) {
        throw new TypeError(`Expected ${expectedLength} numeric values`);
    }
    if (!values.every(Number.isFinite)) throw new TypeError("All values must be finite numbers");
}

function normalizeBenefit(value, min, max) {
    if (![value, min, max].every(Number.isFinite) || max <= min) return 0;
    return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

function normalizeCost(value, min, max) {
    return 1 - normalizeBenefit(value, min, max);
}

/**
 * Project a five-dimensional MAUT vector onto the bounded simplex.
 * The iterative redistribution is deterministic and preserves total weight.
 */
function projectWeights(values, bounds = DEFAULT_BOUNDS) {
    assertFiniteVector(values);
    const { min, max, total } = bounds;
    if (min * values.length > total || max * values.length < total) {
        throw new RangeError("Weight bounds do not contain the requested simplex");
    }

    const projected = values.map(v => Math.max(min, Math.min(max, v)));
    for (let pass = 0; pass < 20; pass++) {
        const delta = total - projected.reduce((a, b) => a + b, 0);
        if (Math.abs(delta) < 1e-9) break;
        const eligible = projected
            .map((v, i) => ({ v, i }))
            .filter(x => delta > 0 ? x.v < max - 1e-9 : x.v > min + 1e-9);
        if (!eligible.length) throw new RangeError("Cannot project weights with these bounds");
        const share = delta / eligible.length;
        for (const { i } of eligible) projected[i] = Math.max(min, Math.min(max, projected[i] + share));
    }

    const rounded = projected.map(v => Math.round(v * 10) / 10);
    let residual = Math.round((total - rounded.reduce((a, b) => a + b, 0)) * 10) / 10;
    while (Math.abs(residual) >= 0.1) {
        const direction = Math.sign(residual);
        const idx = rounded.findIndex(v => direction > 0 ? v <= max - 0.1 : v >= min + 0.1);
        if (idx < 0) throw new RangeError("Cannot resolve projection rounding residual");
        rounded[idx] = Math.round((rounded[idx] + direction * 0.1) * 10) / 10;
        residual = Math.round((total - rounded.reduce((a, b) => a + b, 0)) * 10) / 10;
    }
    return rounded;
}

/** Five-action policy: action i increases MAUT dimension i by delta. */
function applyIncreaseAction(weights, action, delta = 2, bounds = DEFAULT_BOUNDS) {
    assertFiniteVector(weights);
    if (!Number.isInteger(action) || action < 0 || action >= weights.length) {
        throw new RangeError("Action must be an integer from 0 to 4");
    }
    const candidate = [...weights];
    candidate[action] += delta;
    const decrement = delta / (weights.length - 1);
    for (let i = 0; i < candidate.length; i++) if (i !== action) candidate[i] -= decrement;
    return projectWeights(candidate, bounds);
}

/**
 * Protocol V2.2 action space. Actions 0--4 increase the corresponding MAUT
 * coordinate, actions 5--9 decrease it, and action 10 holds the current
 * bounded-simplex point. Keeping the original increase actions at 0--4 makes
 * older diagnostic mappings unambiguous while adding the missing inverse and
 * no-op controls.
 */
function applySignedAction(weights, action, delta = 2, bounds = DEFAULT_BOUNDS) {
    assertFiniteVector(weights);
    if (!Number.isInteger(action) || action < 0 || action > 10) {
        throw new RangeError("Signed action must be an integer from 0 to 10");
    }
    if (action === 10) return [...weights];
    if (action < 5) return applyIncreaseAction(weights, action, delta, bounds);

    const coordinate = action - 5;
    const candidate = [...weights];
    candidate[coordinate] -= delta;
    const increment = delta / (weights.length - 1);
    for (let i = 0; i < candidate.length; i++) if (i !== coordinate) candidate[i] += increment;
    return projectWeights(candidate, bounds);
}

function feasibleSignedActions(weights, delta = 2, bounds = DEFAULT_BOUNDS, tolerance = 1e-9) {
    assertFiniteVector(weights);
    const feasible = [];
    for (let action = 0; action < 10; action++) {
        const proposed = applySignedAction(weights, action, delta, bounds);
        const changed = proposed.some((value, index) => Math.abs(value - weights[index]) > tolerance);
        if (changed) feasible.push(action);
    }
    feasible.push(10); // Hold is always feasible.
    return feasible;
}

function scoreMetrics(weights, metrics, caps = {}) {
    assertFiniteVector(weights);
    const limits = { latencyMs: 500, gasGwei: 75, load: 10000, throughput: 500, ...caps };
    const sec = normalizeBenefit(metrics.security ?? metrics.reliability, 0, 1);
    const lat = normalizeCost(metrics.latencyMs, 0, limits.latencyMs);
    const gas = normalizeCost(metrics.gasGwei, 0, limits.gasGwei);
    const load = normalizeCost(metrics.load, 0, limits.load);
    const rel = normalizeBenefit(metrics.reliability, 0, 1);
    return weights[0] * sec + weights[1] * lat + weights[2] * gas + weights[3] * load + weights[4] * rel;
}

module.exports = {
    DEFAULT_BOUNDS,
    normalizeBenefit,
    normalizeCost,
    projectWeights,
    applyIncreaseAction,
    applySignedAction,
    feasibleSignedActions,
    scoreMetrics,
};
