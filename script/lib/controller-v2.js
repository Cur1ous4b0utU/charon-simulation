"use strict";

const { scoreMetrics } = require("./maut");

const STATE_SCHEMA_VERSION = "charon-controller-state-v2";
const STATE_DIMENSION = 15;
const ACTION_DIMENSION = 5;
const MODEL_PARAMETER_COUNT = 5509;
const MODEL_TREE_DEPTH = 13;
const MAUT_OBJECTIVES = Object.freeze([
    "security",
    "latency",
    "cost",
    "load",
    "reliability",
]);
const STATE_FEATURES = Object.freeze([
    "mean_security",
    "mean_latency",
    "latency_dispersion",
    "mean_load",
    "overloaded_relay_ratio",
    "mean_cost",
    "mean_reliability",
    "lagged_service_capacity",
    "eligible_relay_ratio",
    "best_vs_second_best_utility_gap",
    "w_security",
    "w_latency",
    "w_cost",
    "w_load",
    "w_reliability",
]);

function clamp(value, min = 0, max = 1) {
    return Math.max(min, Math.min(max, value));
}

function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function populationStandardDeviation(values) {
    if (!values.length) return 0;
    const average = mean(values);
    return Math.sqrt(mean(values.map(value => (value - average) ** 2)));
}

function assertPositive(value, name) {
    if (!Number.isFinite(value) || value <= 0) {
        throw new RangeError(`${name} must be a positive finite number`);
    }
}

function validateNormalization(normalization) {
    if (!normalization || typeof normalization !== "object") {
        throw new TypeError("normalization must be an explicitly frozen configuration object");
    }
    for (const key of [
        "latencyScaleMs",
        "latencyDispersionScaleMs",
        "costScaleGwei",
        "nominalCapacity",
        "utilityGapScale",
    ]) {
        assertPositive(normalization[key], `normalization.${key}`);
    }
    if (!Number.isFinite(normalization.overloadThreshold)
        || normalization.overloadThreshold < 0
        || normalization.overloadThreshold > 1) {
        throw new RangeError("normalization.overloadThreshold must be in [0, 1]");
    }
}

function validateWeights(weights) {
    if (!Array.isArray(weights) || weights.length !== ACTION_DIMENSION || !weights.every(Number.isFinite)) {
        throw new RangeError("weights must contain five finite MAUT coordinates");
    }
    const total = weights.reduce((sum, value) => sum + value, 0);
    if (Math.abs(total - 100) > 1e-6) {
        throw new RangeError(`MAUT weights must sum to 100; received ${total}`);
    }
}

function relayIsActive(relay) {
    return relay.registered !== false
        && relay.heartbeatValid !== false
        && relay.administrativelyEnabled !== false;
}

function relayHasObservableTelemetry(relay, observationTimeMs, telemetryStalenessMs) {
    if (relay.telemetryAvailable === false || relay.telemetryStale === true) return false;
    const required = ["security", "latencyMs", "load", "gasGwei", "reliability", "capacity"];
    if (!required.every(key => Number.isFinite(relay[key]))) return false;
    if (relay.telemetryTimestampMs !== undefined) {
        if (!Number.isFinite(observationTimeMs) || !Number.isFinite(telemetryStalenessMs)) {
            throw new TypeError("timestamped telemetry requires observationTimeMs and telemetryStalenessMs");
        }
        if (observationTimeMs - relay.telemetryTimestampMs > telemetryStalenessMs) return false;
    }
    return true;
}

function relayIsEligible(relay, request, eligibilityPredicate) {
    if (typeof eligibilityPredicate === "function") return Boolean(eligibilityPredicate(relay, request));
    if (relay.eligible === false) return false;
    if (!Number.isFinite(relay.capacity) || relay.capacity <= 0) return false;
    return relay.security >= request.securityRequirement;
}

function classifyRelaySets(request, options = {}) {
    if (!request || !Array.isArray(request.relays)) {
        throw new TypeError("request.relays must be an array");
    }
    const observationTimeMs = options.observationTimeMs ?? request.arrivalTimeMs;
    const telemetryStalenessMs = options.telemetryStalenessMs;
    const active = request.relays.filter(relayIsActive);
    const observable = active.filter(relay => relayHasObservableTelemetry(
        relay,
        observationTimeMs,
        telemetryStalenessMs
    ));
    const eligible = observable.filter(relay => relayIsEligible(relay, request, options.eligibilityPredicate));
    return { active, observable, eligible };
}

function queueAwareUtility(relay, request, weights, nextAvailableAt, normalization) {
    const predictedQueueMs = Math.max(
        0,
        (nextAvailableAt[relay.name] || 0) - request.arrivalTimeMs
    );
    return scoreMetrics(weights, {
        security: relay.security,
        latencyMs: relay.latencyMs + predictedQueueMs,
        gasGwei: relay.gasGwei,
        load: relay.load,
        reliability: relay.reliability,
    }, {
        latencyMs: normalization.latencyScaleMs,
        gasGwei: normalization.costScaleGwei,
        load: 1,
    }) / 100;
}

/**
 * Encode the Protocol V2 observation. Numerical normalization must be supplied
 * explicitly so final-test code cannot silently infer scales from test data.
 */
function encodeControllerStateV2({
    request,
    weights,
    nextAvailableAt = {},
    laggedServiceCapacity,
    normalization,
    observationTimeMs,
    telemetryStalenessMs,
    eligibilityPredicate,
}) {
    validateWeights(weights);
    validateNormalization(normalization);
    if (!Number.isFinite(laggedServiceCapacity) || laggedServiceCapacity < 0) {
        throw new RangeError("laggedServiceCapacity must be a non-negative finite prior measurement");
    }

    const sets = classifyRelaySets(request, {
        observationTimeMs,
        telemetryStalenessMs,
        eligibilityPredicate,
    });
    const { active, observable, eligible } = sets;

    const securityValues = observable.map(relay => relay.security);
    // Queue is endogenous to each policy. Its current predicted wait is known
    // before routing, so effective latency is causal and policy-specific.
    const latencyValues = observable.map(relay => relay.latencyMs + Math.max(
        0,
        (nextAvailableAt[relay.name] || 0) - request.arrivalTimeMs
    ));
    const loadValues = observable.map(relay => relay.load);
    const costValues = observable.map(relay => relay.gasGwei);
    const reliabilityValues = observable.map(relay => relay.reliability);

    const rankedUtilities = eligible
        .map(relay => queueAwareUtility(relay, request, weights, nextAvailableAt, normalization))
        .sort((left, right) => right - left);
    const utilityGap = rankedUtilities.length >= 2 ? rankedUtilities[0] - rankedUtilities[1] : 0;

    const state = [
        clamp(mean(securityValues)),
        clamp(mean(latencyValues) / normalization.latencyScaleMs),
        clamp(populationStandardDeviation(latencyValues) / normalization.latencyDispersionScaleMs),
        clamp(mean(loadValues)),
        observable.length
            ? observable.filter(relay => relay.load >= normalization.overloadThreshold).length / observable.length
            : 0,
        clamp(mean(costValues) / normalization.costScaleGwei),
        clamp(mean(reliabilityValues)),
        clamp(laggedServiceCapacity / normalization.nominalCapacity),
        active.length ? eligible.length / active.length : 0,
        clamp(utilityGap / normalization.utilityGapScale),
        ...weights.map(weight => clamp(weight / 100)),
    ];

    if (state.length !== STATE_DIMENSION || !state.every(Number.isFinite)) {
        throw new Error("Protocol V2 encoder produced an invalid observation");
    }

    return {
        schemaVersion: STATE_SCHEMA_VERSION,
        state,
        canRoute: observable.length > 0 && eligible.length > 0,
        counts: {
            active: active.length,
            observable: observable.length,
            eligible: eligible.length,
        },
    };
}

module.exports = {
    STATE_SCHEMA_VERSION,
    STATE_DIMENSION,
    ACTION_DIMENSION,
    MODEL_PARAMETER_COUNT,
    MODEL_TREE_DEPTH,
    MAUT_OBJECTIVES,
    STATE_FEATURES,
    classifyRelaySets,
    encodeControllerStateV2,
};
