"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { generateCommonWorkload } = require("../script/lib/scenario1-common");
const {
    chooseRelayV2,
    executeRouteV2,
    executeObservedChoiceV2,
    realizedRewardV2,
    constrainedMyopicOracleAction,
} = require("../script/lib/scenario1-v2");

const REWARD = Object.freeze({
    evaluationUtilityWeights: [20, 20, 20, 20, 20],
    latencyScaleMs: 1000,
    costScaleGwei: 75,
    queueDelayScaleMs: 1000,
    lambdaQueue: 1,
    lambdaFailure: 2,
});
const SET_OPTIONS = Object.freeze({
    routing: Object.freeze({ latencyScaleMs: 1000, costScaleGwei: 75 }),
});

test("V2 routing fails closed instead of throwing when no relay is observable", () => {
    const request = structuredClone(generateCommonWorkload("v2-route-none", 1).requests[0]);
    request.relays.forEach(relay => { relay.telemetryAvailable = false; });
    const choice = chooseRelayV2(request, [20, 20, 20, 20, 20], {}, SET_OPTIONS);
    assert.equal(choice.canRoute, false);
    const outcome = executeRouteV2(request, choice, {}, 0);
    assert.equal(outcome.unserved, 1);
    assert.equal(outcome.success, 0);
    assert.equal(realizedRewardV2(choice, outcome, REWARD), -2);
});

test("V2 execution uses an explicit exogenous success draw", () => {
    const request = generateCommonWorkload("v2-success", 1).requests[0];
    request.securityRequirement = 0;
    request.relays[0].reliability = 0.9;
    const choice = { relay: request.relays[0] };
    assert.equal(executeRouteV2(request, choice, {}, 0.89).success, 1);
    assert.equal(executeRouteV2(request, choice, {}, 0.91).success, 0);
});

test("constrained oracle remains inside the five weight-update actions", () => {
    const request = generateCommonWorkload("v2-oracle", 1).requests[0];
    request.securityRequirement = 0;
    const result = constrainedMyopicOracleAction({
        request,
        weights: [20, 20, 20, 20, 20],
        nextAvailableAt: {},
        rewardConfig: REWARD,
    });
    assert.equal(result.candidates.length, 5);
    assert.ok(Number.isInteger(result.action) && result.action >= 0 && result.action < 5);
    assert.equal(result.proposedWeights.reduce((sum, value) => sum + value, 0), 100);
});

test("V2.2 constrained oracle uses the same feasible signed/hold action space", () => {
    const request = generateCommonWorkload("v22-oracle", 1).requests[0];
    request.securityRequirement = 0;
    const result = constrainedMyopicOracleAction({
        request,
        weights: [38, 15.5, 15.5, 15.5, 15.5],
        nextAvailableAt: {},
        rewardConfig: REWARD,
        actionSpace: "signed-five-plus-hold",
    });
    assert.ok(result.candidates.some(candidate => candidate.action === 10));
    assert.equal(result.candidates.some(candidate => candidate.action === 0), false);
    assert.ok(result.candidates.every(candidate => candidate.action >= 1 && candidate.action <= 10));
});

test("queue penalty is dimensionless and clipped", () => {
    const request = generateCommonWorkload("v2-reward", 1).requests[0];
    request.securityRequirement = 0;
    const choice = chooseRelayV2(request, [20, 20, 20, 20, 20], {}, SET_OPTIONS);
    const lowQueue = executeRouteV2(request, choice, {}, 0);
    const highQueue = { ...lowQueue, queueWaitMs: 100000, e2eLatencyMs: 100000 + lowQueue.serviceMs };
    const low = realizedRewardV2(choice, lowQueue, REWARD);
    const high = realizedRewardV2(choice, highQueue, REWARD);
    assert.equal(Number((low - high).toFixed(9)), 1);
});

test("a route selected from stale telemetry fails if the actual relay became ineligible", () => {
    const observed = generateCommonWorkload("v2-stale", 1).requests[0];
    observed.securityRequirement = 0;
    const actual = structuredClone(observed);
    actual.relays[0].eligible = false;
    const observedChoice = { relay: observed.relays[0], score: 1 };
    const executed = executeObservedChoiceV2(actual, observedChoice, {}, 0, SET_OPTIONS);
    assert.equal(executed.attemptedRelay, observed.relays[0].name);
    assert.equal(executed.choice.relay, null);
    assert.equal(executed.outcome.unserved, 1);
});
