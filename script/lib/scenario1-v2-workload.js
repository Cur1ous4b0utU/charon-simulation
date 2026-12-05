"use strict";

const seedrandom = require("seedrandom");
const { generateCommonWorkload, generateOfferedLoadWorkload } = require("./scenario1-common");

const DISTURBANCE_TYPES = Object.freeze([
    "latency",
    "capacity",
    "reliability",
    "cost",
    "eligibility",
    "security",
]);

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function deepCopy(value) {
    return JSON.parse(JSON.stringify(value));
}

function generateScenario1V2Workload(seed, transactions, offeredLoadTps = null) {
    const workload = offeredLoadTps === null
        ? generateCommonWorkload(seed, transactions)
        : generateOfferedLoadWorkload(seed, transactions, offeredLoadTps);
    const rng = seedrandom(`${seed}:scenario1-v2-outcomes:v1`);
    const requests = workload.requests.map(request => ({
        ...request,
        relays: request.relays.map(relay => ({
            ...relay,
            registered: true,
            heartbeatValid: true,
            administrativelyEnabled: true,
            telemetryAvailable: true,
            telemetryTimestampMs: request.arrivalTimeMs,
        })),
        successDrawByRelay: Object.fromEntries(request.relays.map(relay => [relay.name, rng()])),
    }));
    return {
        ...workload,
        schemaVersion: 3,
        provenance: "SYNTHETIC_COMMON_WORKLOAD_V2",
        outcomeRandomness: "COMMON_PER_REQUEST_PER_RELAY",
        disturbance: null,
        requests,
    };
}

function validateDisturbance(spec, relayNames) {
    if (!spec || !DISTURBANCE_TYPES.includes(spec.type)) {
        throw new RangeError(`disturbance.type must be one of ${DISTURBANCE_TYPES.join(", ")}`);
    }
    if (!Number.isInteger(spec.startStep) || spec.startStep < 1) {
        throw new RangeError("disturbance.startStep must be a positive integer");
    }
    if (spec.endStep !== undefined && (!Number.isInteger(spec.endStep) || spec.endStep < spec.startStep)) {
        throw new RangeError("disturbance.endStep must be at or after startStep");
    }
    if (!Array.isArray(spec.targetRelays) || !spec.targetRelays.length) {
        throw new RangeError("disturbance.targetRelays must be a non-empty explicit list");
    }
    for (const name of spec.targetRelays) {
        if (!relayNames.has(name)) throw new RangeError(`Unknown disturbance relay ${name}`);
    }
    if (spec.type !== "eligibility" && !Number.isFinite(spec.magnitude)) {
        throw new RangeError("disturbance.magnitude must be finite");
    }
}

function disturbRelay(relay, spec) {
    switch (spec.type) {
    case "latency":
        return { ...relay, latencyMs: Math.max(1, relay.latencyMs * spec.magnitude) };
    case "capacity":
        return { ...relay, capacity: Math.max(Number.EPSILON, relay.capacity * spec.magnitude) };
    case "reliability":
        return { ...relay, reliability: clamp(relay.reliability + spec.magnitude, 0, 1) };
    case "cost":
        return { ...relay, gasGwei: Math.max(0, relay.gasGwei * spec.magnitude) };
    case "eligibility":
        return { ...relay, eligible: false };
    case "security":
        return { ...relay, security: clamp(relay.security + spec.magnitude, 0, 1) };
    default:
        throw new RangeError(`Unsupported disturbance ${spec.type}`);
    }
}

/**
 * Apply exactly one disturbance to a pristine base workload. Callers must not
 * feed an already disturbed workload into this function.
 */
function applyIndependentDisturbance(baseWorkload, spec) {
    if (baseWorkload.disturbance !== null) {
        throw new Error("Disturbances must be applied independently to a pristine base workload");
    }
    const relayNames = new Set(baseWorkload.requests[0]?.relays.map(relay => relay.name) || []);
    validateDisturbance(spec, relayNames);
    const targets = new Set(spec.targetRelays);
    const endStep = spec.endStep ?? Number.POSITIVE_INFINITY;
    const requests = baseWorkload.requests.map(request => {
        if (request.step < spec.startStep || request.step > endStep) return deepCopy(request);
        return {
            ...deepCopy(request),
            relays: request.relays.map(relay => targets.has(relay.name) ? disturbRelay(relay, spec) : deepCopy(relay)),
        };
    });
    return {
        ...deepCopy(baseWorkload),
        provenance: "SYNTHETIC_COMMON_WORKLOAD_V2_INDEPENDENT_DISTURBANCE",
        disturbance: deepCopy(spec),
        requests,
    };
}

/**
 * Construct the causal observation for one request. Arrival and request-level
 * requirements are current, while relay telemetry comes from a fixed earlier
 * snapshot. The actual request remains separate for realized execution.
 */
function observationAt(workload, requestIndex, telemetryLagSteps) {
    if (!Number.isInteger(requestIndex) || requestIndex < 0 || requestIndex >= workload.requests.length) {
        throw new RangeError("requestIndex is outside the workload");
    }
    if (!Number.isInteger(telemetryLagSteps) || telemetryLagSteps < 0) {
        throw new RangeError("telemetryLagSteps must be a non-negative integer");
    }
    const current = workload.requests[requestIndex];
    const observedIndex = Math.max(0, requestIndex - telemetryLagSteps);
    const source = workload.requests[observedIndex];
    return {
        ...deepCopy(current),
        relays: source.relays.map(relay => ({
            ...deepCopy(relay),
            telemetryTimestampMs: source.arrivalTimeMs,
        })),
        observationSourceStep: source.step,
        observationLagSteps: requestIndex - observedIndex,
    };
}

function actualChoiceFromObserved(actualRequest, observedChoice) {
    if (!observedChoice?.relay) return { ...observedChoice, relay: null };
    const relay = actualRequest.relays.find(candidate => candidate.name === observedChoice.relay.name);
    if (!relay) throw new Error(`Observed relay ${observedChoice.relay.name} is absent from the actual request`);
    return { ...observedChoice, relay };
}

module.exports = {
    DISTURBANCE_TYPES,
    generateScenario1V2Workload,
    applyIndependentDisturbance,
    observationAt,
    actualChoiceFromObserved,
};
