"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { generateCommonWorkload } = require("../script/lib/scenario1-common");
const {
    STATE_DIMENSION,
    STATE_FEATURES,
    MODEL_PARAMETER_COUNT,
    classifyRelaySets,
    encodeControllerStateV2,
} = require("../script/lib/controller-v2");

const NORMALIZATION = Object.freeze({
    latencyScaleMs: 1000,
    latencyDispersionScaleMs: 500,
    costScaleGwei: 75,
    nominalCapacity: 10,
    utilityGapScale: 1,
    overloadThreshold: 0.75,
});

test("Protocol V2 schema is internally consistent", () => {
    assert.equal(STATE_DIMENSION, 15);
    assert.equal(STATE_FEATURES.length, STATE_DIMENSION);
    assert.equal(MODEL_PARAMETER_COUNT, 5509);
});

test("V2 encoder returns the ordered 15D observation with current weights", () => {
    const request = generateCommonWorkload("v2-state", 1).requests[0];
    const weights = [12, 18, 20, 22, 28];
    const encoded = encodeControllerStateV2({
        request,
        weights,
        nextAvailableAt: {},
        laggedServiceCapacity: 5,
        normalization: NORMALIZATION,
    });
    assert.equal(encoded.state.length, 15);
    assert.deepEqual(encoded.state.slice(10), weights.map(value => value / 100));
    assert.ok(encoded.state.every(value => value >= 0 && value <= 1));
    assert.equal(encoded.counts.active, 10);
    assert.equal(encoded.counts.observable, 10);
    assert.equal(encoded.canRoute, encoded.counts.eligible > 0);
});

test("missing telemetry stays in A_t, leaves O_t, and reduces |E_t|/|A_t|", () => {
    const request = structuredClone(generateCommonWorkload("v2-sets", 1).requests[0]);
    request.securityRequirement = 0;
    request.relays[0].telemetryAvailable = false;
    const sets = classifyRelaySets(request);
    assert.equal(sets.active.length, 10);
    assert.equal(sets.observable.length, 9);
    assert.equal(sets.eligible.length, 9);

    const encoded = encodeControllerStateV2({
        request,
        weights: [20, 20, 20, 20, 20],
        laggedServiceCapacity: 5,
        normalization: NORMALIZATION,
    });
    assert.equal(encoded.state[8], 0.9);
});

test("no observable or eligible relay produces a no-route observation", () => {
    const request = structuredClone(generateCommonWorkload("v2-no-route", 1).requests[0]);
    request.relays.forEach(relay => { relay.telemetryAvailable = false; });
    const encoded = encodeControllerStateV2({
        request,
        weights: [20, 20, 20, 20, 20],
        laggedServiceCapacity: 0,
        normalization: NORMALIZATION,
    });
    assert.equal(encoded.canRoute, false);
    assert.deepEqual(encoded.counts, { active: 10, observable: 0, eligible: 0 });
    assert.equal(encoded.state[0], 0);
    assert.equal(encoded.state[8], 0);
});

test("utility gap uses the policy's own queue state and current weights", () => {
    const request = {
        txId: "controlled-gap",
        arrivalTimeMs: 1000,
        securityRequirement: 0.9,
        relays: [
            { name: "A", security: 1, latencyMs: 10, load: 0.1, gasGwei: 1, reliability: 1, capacity: 1 },
            { name: "B", security: 1, latencyMs: 100, load: 0.1, gasGwei: 1, reliability: 1, capacity: 1 },
        ],
    };
    const base = encodeControllerStateV2({
        request,
        weights: [20, 20, 20, 20, 20],
        nextAvailableAt: {},
        laggedServiceCapacity: 5,
        normalization: NORMALIZATION,
    });
    const queued = encodeControllerStateV2({
        request,
        weights: [20, 20, 20, 20, 20],
        nextAvailableAt: { A: request.arrivalTimeMs + 10000 },
        laggedServiceCapacity: 5,
        normalization: NORMALIZATION,
    });
    assert.ok(queued.state[1] > base.state[1]);
    assert.notEqual(base.state[9], queued.state[9]);
});
