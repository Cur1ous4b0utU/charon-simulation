"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    generateCommonWorkload, generateOfferedLoadWorkload, chooseRelay, executeRoute,
} = require("../script/lib/scenario1-common");
const {
    createRandomPolicy, oracleChoice, configuredStaticChoice, createOperatorReconfiguredPolicy,
} = require("../script/lib/scenario1-baselines");

test("Scenario 1 workload is deterministic for a seed", () => {
    assert.deepEqual(generateCommonWorkload("42", 20), generateCommonWorkload("42", 20));
    assert.notDeepEqual(generateCommonWorkload("42", 20), generateCommonWorkload("43", 20));
});

test("offered-load generator changes only inter-arrival timestamps", () => {
    const base = generateCommonWorkload("load", 100);
    const scaled = generateOfferedLoadWorkload("load", 100, 20);
    assert.equal(scaled.offeredLoadTps, 20);
    assert.equal(scaled.requests.at(-1).arrivalTimeMs, 5000);
    for (let i = 0; i < base.requests.length; i++) {
        const { arrivalTimeMs: ignoredBase, ...baseSnapshot } = base.requests[i];
        const { arrivalTimeMs: ignoredScaled, ...scaledSnapshot } = scaled.requests[i];
        assert.deepEqual(scaledSnapshot, baseSnapshot);
    }
});

test("both policies can consume the exact same immutable request snapshot", () => {
    const workload = generateCommonWorkload("fair", 1);
    const requestBefore = JSON.stringify(workload.requests[0]);
    const a = {};
    const b = {};
    executeRoute(workload.requests[0], chooseRelay(workload.requests[0], [20,20,20,20,20], a), a);
    executeRoute(workload.requests[0], chooseRelay(workload.requests[0], [20,20,20,20,20], b), b);
    assert.equal(JSON.stringify(workload.requests[0]), requestBefore);
    assert.deepEqual(a, b);
});

test("Scenario 1 random baseline is deterministic and static abstraction stays configured", () => {
    const workload = generateCommonWorkload("baseline", 5);
    const a = createRandomPolicy("baseline");
    const b = createRandomPolicy("baseline");
    const seqA = workload.requests.map(request => a(request, {}).relay.name);
    const seqB = workload.requests.map(request => b(request, {}).relay.name);
    assert.deepEqual(seqA, seqB);
    assert.equal(configuredStaticChoice(workload.requests[0], {}).relay.name, "RC1");
});

test("Scenario 1 oracle minimizes current queue plus service time", () => {
    const request = generateCommonWorkload("oracle", 1).requests[0];
    const availability = Object.fromEntries(request.relays.map(relay => [relay.name, request.arrivalTimeMs + 5000]));
    availability.RC2 = request.arrivalTimeMs;
    assert.equal(oracleChoice(request, availability).relay.name, "RC2");
});

test("LayerZero operator abstraction changes configuration only at a window boundary", () => {
    const workload = generateCommonWorkload("operator", 101);
    const policy = createOperatorReconfiguredPolicy(100);
    const first = policy(workload.requests[0], {}).configuredPath;
    for (let i = 1; i < 100; i++) assert.equal(policy(workload.requests[i], {}).configuredPath, first);
    const afterWindow = policy(workload.requests[100], {}).configuredPath;
    assert.equal(typeof afterWindow, "string");
});
