"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    generateScenario1V2Workload,
    applyIndependentDisturbance,
    observationAt,
    actualChoiceFromObserved,
} = require("../script/lib/scenario1-v2-workload");

test("V2 workload and per-relay outcome draws are deterministic", () => {
    const first = generateScenario1V2Workload("trace", 20);
    const second = generateScenario1V2Workload("trace", 20);
    assert.deepEqual(first, second);
    assert.notDeepEqual(first, generateScenario1V2Workload("other", 20));
});

test("disturbance cells are immutable and cannot be chained", () => {
    const base = generateScenario1V2Workload("shift", 10);
    const serialized = JSON.stringify(base);
    const latency = applyIndependentDisturbance(base, {
        type: "latency", startStep: 5, targetRelays: ["RC1"], magnitude: 2,
    });
    const cost = applyIndependentDisturbance(base, {
        type: "cost", startStep: 5, targetRelays: ["RC1"], magnitude: 3,
    });
    assert.equal(JSON.stringify(base), serialized);
    assert.equal(latency.requests[4].relays[0].latencyMs, base.requests[4].relays[0].latencyMs * 2);
    assert.equal(latency.requests[4].relays[0].gasGwei, base.requests[4].relays[0].gasGwei);
    assert.equal(cost.requests[4].relays[0].latencyMs, base.requests[4].relays[0].latencyMs);
    assert.throws(() => applyIndependentDisturbance(latency, {
        type: "cost", startStep: 5, targetRelays: ["RC1"], magnitude: 3,
    }), /independently/);
});

test("causal observation uses current arrival but lagged relay telemetry", () => {
    const workload = generateScenario1V2Workload("lag", 10);
    const observed = observationAt(workload, 5, 2);
    assert.equal(observed.arrivalTimeMs, workload.requests[5].arrivalTimeMs);
    assert.equal(observed.observationSourceStep, workload.requests[3].step);
    assert.deepEqual(
        observed.relays.map(relay => relay.latencyMs),
        workload.requests[3].relays.map(relay => relay.latencyMs)
    );
});

test("observed route is rebound to actual relay conditions before execution", () => {
    const base = generateScenario1V2Workload("rebind", 2);
    const actual = applyIndependentDisturbance(base, {
        type: "latency", startStep: 2, targetRelays: ["RC1"], magnitude: 4,
    }).requests[1];
    const observedChoice = { relay: base.requests[0].relays[0], score: 1 };
    const rebound = actualChoiceFromObserved(actual, observedChoice);
    assert.equal(rebound.relay.name, "RC1");
    assert.equal(rebound.relay.latencyMs, actual.relays[0].latencyMs);
});
