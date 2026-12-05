"use strict";

// Deterministic deployment representation of the Phase-11 intrinsic-four
// controller.  Training uses the real-valued normalized Helmert basis.  This
// module commits a Q1e9 version of that basis for fixed-point and on-chain
// use.  The first four lifted coordinates are rounded ties-away-from-zero;
// the fifth is defined as their additive inverse, which preserves the exact
// zero-sum MAUT invariant after quantization.

const crypto = require("crypto");
const {
    SCALE, roundDiv, quantize, dequantize, tanhFixed,
    convertFrozenActor, inferFixed, projectWeightsFixed,
} = require("./canonical-fixed-actor");

const BASIS_ID = "helmert_zero_sum_5x4_q1e9_v1";
const MODEL_DOMAIN = "CHARON_INTRINSIC_FOUR_FIXED_ACTOR_V1";
const ACTION_DOMAIN = "CHARON_INTRINSIC_FOUR_ACTION_V1";

// Q1e9 rounded Helmert coefficients.  Each column has an exact zero sum.
// The final row is derived after rounding in liftIntrinsic(), rather than
// independently rounded, so every emitted five-dimensional delta sums to 0.
const BASIS_Q1E9 = Object.freeze([
    Object.freeze([ 707106781n,  408248290n,  288675135n,  223606798n]),
    Object.freeze([-707106781n,  408248290n,  288675135n,  223606798n]),
    Object.freeze([         0n, -816496580n,  288675135n,  223606798n]),
    Object.freeze([         0n,          0n, -866025405n,  223606798n]),
    Object.freeze([         0n,          0n,          0n, -894427192n]),
]);

function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function int64(value) {
    const v = BigInt(value);
    const out = Buffer.alloc(8); out.writeBigInt64BE(v); return out;
}
function hashParts(domain, values) {
    return sha256(Buffer.concat([
        Buffer.from(domain, "utf8"), Buffer.from([0]),
        ...values.map(int64),
    ]));
}

const BASIS_HASH = sha256(Buffer.concat(BASIS_Q1E9.flat().map(int64)));

function assertIntrinsic(values, label = "intrinsic action") {
    if (!Array.isArray(values) || values.length !== 4) {
        throw new RangeError(`${label} must contain four Q1e9 coordinates`);
    }
    values.forEach(value => {
        const v = BigInt(value);
        if (v < -SCALE || v > SCALE) throw new RangeError(`${label} is outside [-1,1]`);
    });
}

function liftIntrinsic(values) {
    assertIntrinsic(values);
    const z = values.map(BigInt);
    const delta = BASIS_Q1E9.slice(0, 4).map(row => roundDiv(
        row.reduce((sum, coefficient, index) => sum + coefficient * z[index], 0n), SCALE,
    ));
    delta.push(-delta.reduce((sum, value) => sum + value, 0n));
    if (delta.reduce((sum, value) => sum + value, 0n) !== 0n) throw new Error("Intrinsic lift lost zero sum");
    return delta;
}

function intrinsicActionHash(values) { return hashParts(ACTION_DOMAIN, values); }
function mappedActionHash(values) { return hashParts(`${ACTION_DOMAIN}:MAPPED5`, values); }

function normalizeFrozenActor(source) {
    if (!source || source.algorithmSeed !== 7031 || source.actorParameterCount !== 21_000
        || JSON.stringify(source.actorArchitecture) !== JSON.stringify([26, 128, 128, 8])
        || source.actionSemantics?.mappingId !== "intrinsic_four") {
        throw new Error("Expected frozen Phase-11 intrinsic-four actor seed 7031");
    }
    // inferFixed already supplies the exact 26-128-128-8 fixed arithmetic,
    // but calls that historical shape dependent_fifth.  Its network inference
    // is identical; lifting is deliberately replaced by this module.
    const inferenceModel = convertFrozenActor(source, {
        actionMapping: "dependent_fifth",
        sourceArtifactSha256: source.actorSha256,
    });
    const canonicalModelCommitment = sha256(Buffer.from([
        MODEL_DOMAIN, source.actorSha256, inferenceModel.modelCommitmentSha256, BASIS_ID, BASIS_HASH,
    ].join("|"), "utf8"));
    return {
        ...inferenceModel,
        modelFormat: MODEL_DOMAIN,
        actionSemantics: {
            mappingId: "intrinsic_four",
            basisId: BASIS_ID,
            outputCoordinates: "first-four-mu-coordinates",
            deterministic: true,
            stochasticLogStdCoordinatesExcluded: true,
            zeroSumLift: "fixed-q1e9-helmert-5x4; fifth=-sum(first-four)",
        },
        sourceActorSha256: source.actorSha256,
        sourceAlgorithmSeed: source.algorithmSeed,
        modelCommitmentSha256: canonicalModelCommitment,
        inferenceModel,
    };
}

function inferIntrinsic(model, observation) {
    if (!model?.inferenceModel || model.actionSemantics?.mappingId !== "intrinsic_four") {
        throw new TypeError("Expected normalized intrinsic-four fixed model");
    }
    const inferred = inferFixed(model.inferenceModel, observation);
    const intrinsicAction = inferred.quantizedResidualAction;
    assertIntrinsic(intrinsicAction);
    const mappedAction = liftIntrinsic(intrinsicAction);
    return {
        ...inferred,
        intrinsicAction,
        mappedAction,
        intrinsicActionHash: intrinsicActionHash(intrinsicAction),
        mappedActionHash: mappedActionHash(mappedAction),
    };
}

function projectMappedWeights(currentWeights, mappedAction, options = {}) {
    if (!Array.isArray(mappedAction) || mappedAction.length !== 5) {
        throw new RangeError("Mapped intrinsic-four action must contain five Q1e9 coordinates");
    }
    const mapped = mappedAction.map(BigInt);
    if (mapped.reduce((sum, value) => sum + value, 0n) !== 0n) {
        throw new RangeError("Mapped intrinsic-four action must sum exactly to zero");
    }
    // The historical fixed helper normalizes dependent-fifth directions.  For
    // intrinsic-four, the active environment applies Bz directly before the
    // bounded-simplex/rate-box projection, so reproduce that semantics here.
    const current = currentWeights.map(quantize);
    if (current.length !== 5 || current.reduce((sum, value) => sum + value, 0n) !== 100n * SCALE) {
        throw new RangeError("Current MAUT weights must be five values summing to 100");
    }
    const minimum = quantize(options.minimumWeight ?? 12);
    const maximum = quantize(options.maximumWeight ?? 38);
    const total = quantize(options.totalWeight ?? 100);
    const rate = quantize(options.maximumCoordinateDelta ?? 4);
    const lower = current.map(value => value - rate < minimum ? minimum : value - rate);
    const upper = current.map(value => value + rate > maximum ? maximum : value + rate);
    const desired = current.map((value, index) => value + roundDiv(rate * mapped[index], SCALE));
    let low = desired.reduce((value, currentValue, index) => {
        const candidate = currentValue - upper[index]; return candidate < value ? candidate : value;
    }, desired[0] - upper[0]);
    let high = desired.reduce((value, currentValue, index) => {
        const candidate = currentValue - lower[index]; return candidate > value ? candidate : value;
    }, desired[0] - lower[0]);
    const at = lambda => desired.map((value, index) => {
        const bounded = value - lambda;
        return bounded < lower[index] ? lower[index] : bounded > upper[index] ? upper[index] : bounded;
    });
    while (low <= high) {
        const middle = (low + high) >> 1n;
        const sum = at(middle).reduce((totalValue, value) => totalValue + value, 0n);
        if (sum > total) low = middle + 1n; else high = middle - 1n;
    }
    const projected = at(low);
    let residual = total - projected.reduce((sum, value) => sum + value, 0n);
    for (let index = 0; residual > 0n && index < projected.length; index++) {
        if (projected[index] < upper[index]) { projected[index] += 1n; residual -= 1n; }
    }
    if (residual !== 0n) throw new Error("Intrinsic-four projection cannot satisfy simplex");
    const maxCoordinateDelta = projected.reduce((largest, value, index) => {
        const delta = value >= current[index] ? value - current[index] : current[index] - value;
        return delta > largest ? delta : largest;
    }, 0n);
    if (maxCoordinateDelta > rate) throw new Error("Intrinsic-four projection exceeds rate limit");
    return {
        mappedAction: mapped,
        quantizedWeights: projected, weights: projected.map(dequantize),
        maximumCoordinateDelta: maxCoordinateDelta,
    };
}

function projectIntrinsicWeights(currentWeights, intrinsicAction, options = {}) {
    const intrinsic = intrinsicAction.map(BigInt);
    const projected = projectMappedWeights(currentWeights, liftIntrinsic(intrinsic), options);
    return { intrinsicAction: intrinsic, ...projected };
}

module.exports = {
    BASIS_ID, BASIS_Q1E9, BASIS_HASH, MODEL_DOMAIN,
    liftIntrinsic, intrinsicActionHash, mappedActionHash,
    normalizeFrozenActor, inferIntrinsic, projectMappedWeights, projectIntrinsicWeights,
};
