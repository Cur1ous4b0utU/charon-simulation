"use strict";

const STATE_DIMENSION = 15;
const MAUT_DIMENSION = 5;
const LATENT_ACTION_DIMENSION = MAUT_DIMENSION - 1;
const ACTOR_PARAMETER_COUNT = 5704;
const CRITIC_PARAMETER_COUNT = 5569;
const FEDERATED_MODEL_PARAMETER_COUNT = ACTOR_PARAMETER_COUNT + 2 * CRITIC_PARAMETER_COUNT;
const MODEL_TREE_DEPTH = 15;
const DEFAULT_BOUNDS = Object.freeze({ min: 12, max: 38, total: 100 });

function sigmoid(value) { return 1 / (1 + Math.exp(-value)); }

function assertWeights(weights, bounds = DEFAULT_BOUNDS, label = "weights") {
    if (!Array.isArray(weights) || weights.length !== MAUT_DIMENSION || !weights.every(Number.isFinite)) {
        throw new RangeError(`${label} must contain five finite coordinates`);
    }
    if (Math.abs(weights.reduce((sum, value) => sum + value, 0) - bounds.total) > 1e-4) {
        throw new RangeError(`${label} must sum to ${bounds.total}`);
    }
    if (weights.some(value => value < bounds.min - 1e-5 || value > bounds.max + 1e-5)) {
        throw new RangeError(`${label} must stay inside [${bounds.min}, ${bounds.max}]`);
    }
}

/**
 * Bijection from R^4 to the interior of the five-dimensional bounded simplex.
 * Sequential feasible intervals make every prefix completable while retaining
 * an exact triangular Jacobian for SAC's transformed log probability.
 */
function boundedStickBreaking(latents, bounds = DEFAULT_BOUNDS) {
    if (!Array.isArray(latents) || latents.length !== LATENT_ACTION_DIMENSION || !latents.every(Number.isFinite)) {
        throw new RangeError("latents must contain four finite coordinates");
    }
    const residualTotal = bounds.total - MAUT_DIMENSION * bounds.min;
    const residualCap = bounds.max - bounds.min;
    if (!(residualTotal > 0) || residualTotal > MAUT_DIMENSION * residualCap) {
        throw new RangeError("Infeasible bounded-simplex configuration");
    }
    let remaining = residualTotal; let logAbsDetJacobian = 0;
    const residuals = [];
    for (let index = 0; index < LATENT_ACTION_DIMENSION; index++) {
        const remainingDimensions = MAUT_DIMENSION - index - 1;
        const lower = Math.max(0, remaining - residualCap * remainingDimensions);
        const upper = Math.min(residualCap, remaining);
        const width = upper - lower;
        // Centre each conditional interval on an equal share of the residual
        // mass. Thus z=[0,0,0,0] maps to [20,20,20,20,20] instead of
        // privileging objectives that occur early in the stick order. The
        // offset depends only on prior coordinates, preserving triangularity.
        const equalShare = remaining / (remainingDimensions + 1);
        const centreUnit = Math.min(1 - 1e-7, Math.max(1e-7, (equalShare - lower) / width));
        const centreLogit = Math.log(centreUnit / (1 - centreUnit));
        const unit = sigmoid(latents[index] + centreLogit);
        const value = lower + width * unit;
        residuals.push(value); remaining -= value;
        logAbsDetJacobian += Math.log(Math.max(Number.EPSILON, width))
            + Math.log(Math.max(Number.EPSILON, unit))
            + Math.log(Math.max(Number.EPSILON, 1 - unit));
    }
    residuals.push(remaining);
    const weights = residuals.map(value => bounds.min + value);
    // Make the sum exact up to one floating-point correction on the dependent coordinate.
    weights[MAUT_DIMENSION - 1] += bounds.total - weights.reduce((sum, value) => sum + value, 0);
    assertWeights(weights, bounds, "actor weights");
    return { weights, logAbsDetJacobian };
}

function smoothTargetWeights(current, target, options = {}) {
    const bounds = options.bounds ?? DEFAULT_BOUNDS;
    const beta = options.beta ?? 0.35;
    const maxDelta = options.maxDelta ?? 4;
    assertWeights(current, bounds, "current weights");
    assertWeights(target, bounds, "target weights");
    if (!(beta > 0 && beta <= 1) || !(maxDelta > 0)) throw new RangeError("beta must be in (0,1] and maxDelta must be positive");
    const difference = target.map((value, index) => value - current[index]);
    const largest = Math.max(...difference.map(Math.abs));
    const scale = Math.min(beta, largest > 0 ? maxDelta / largest : beta);
    const applied = current.map((value, index) => value + scale * difference[index]);
    applied[MAUT_DIMENSION - 1] += bounds.total - applied.reduce((sum, value) => sum + value, 0);
    assertWeights(applied, bounds, "smoothed weights");
    return { weights: applied, scale, maxAbsoluteChange: Math.max(...applied.map((value, index) => Math.abs(value - current[index]))) };
}

function activationStep(decisionStep, activationDelayRequests) {
    if (!Number.isInteger(decisionStep) || decisionStep < 1) throw new RangeError("decisionStep must be positive");
    if (!Number.isInteger(activationDelayRequests) || activationDelayRequests < 0) throw new RangeError("activation delay must be non-negative");
    return decisionStep + activationDelayRequests;
}

module.exports = {
    STATE_DIMENSION,
    MAUT_DIMENSION,
    LATENT_ACTION_DIMENSION,
    ACTOR_PARAMETER_COUNT,
    CRITIC_PARAMETER_COUNT,
    FEDERATED_MODEL_PARAMETER_COUNT,
    MODEL_TREE_DEPTH,
    DEFAULT_BOUNDS,
    assertWeights,
    boundedStickBreaking,
    smoothTargetWeights,
    activationStep,
};
