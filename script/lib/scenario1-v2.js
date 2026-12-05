"use strict";

const { applyIncreaseAction, applySignedAction, feasibleSignedActions, scoreMetrics } = require("./maut");
const { classifyRelaySets } = require("./controller-v2");

function assertWeightVector(weights, label = "weights") {
    if (!Array.isArray(weights) || weights.length !== 5 || !weights.every(Number.isFinite)) {
        throw new RangeError(`${label} must contain five finite values`);
    }
    const total = weights.reduce((sum, value) => sum + value, 0);
    if (Math.abs(total - 100) > 1e-6) throw new RangeError(`${label} must sum to 100`);
}

function validateRewardConfig(config) {
    if (!config || typeof config !== "object") throw new TypeError("rewardConfig is required");
    assertWeightVector(config.evaluationUtilityWeights, "evaluationUtilityWeights");
    for (const key of ["latencyScaleMs", "costScaleGwei", "queueDelayScaleMs"]) {
        if (!Number.isFinite(config[key]) || config[key] <= 0) {
            throw new RangeError(`rewardConfig.${key} must be positive`);
        }
    }
    for (const key of ["lambdaQueue", "lambdaFailure"]) {
        if (!Number.isFinite(config[key]) || config[key] < 0) {
            throw new RangeError(`rewardConfig.${key} must be non-negative`);
        }
    }
}

function predictedQueueMs(request, relay, nextAvailableAt) {
    return Math.max(0, (nextAvailableAt[relay.name] || 0) - request.arrivalTimeMs);
}

function predictedServiceMs(request, relay) {
    return Math.round((relay.latencyMs + request.payloadKb * 0.35) / relay.capacity);
}

function routingCaps(options) {
    const routing = options?.routing;
    if (!routing || !Number.isFinite(routing.latencyScaleMs) || routing.latencyScaleMs <= 0
        || !Number.isFinite(routing.costScaleGwei) || routing.costScaleGwei <= 0) {
        throw new TypeError("setOptions.routing must declare positive latencyScaleMs and costScaleGwei");
    }
    return { latencyMs: routing.latencyScaleMs, gasGwei: routing.costScaleGwei, load: 1 };
}

function rankEligibleRelaysV2(request, weights, nextAvailableAt, setOptions = {}) {
    assertWeightVector(weights);
    const caps = routingCaps(setOptions);
    const { active, observable, eligible } = classifyRelaySets(request, setOptions);
    const counts = { active: active.length, observable: observable.length, eligible: eligible.length };
    if (!observable.length || !eligible.length) return { ranked: [], counts };
    const ranked = eligible.map(relay => {
        const queueMs = predictedQueueMs(request, relay, nextAvailableAt);
        const score = scoreMetrics(weights, {
            security: relay.security,
            latencyMs: relay.latencyMs + queueMs,
            gasGwei: relay.gasGwei,
            load: relay.load,
            reliability: relay.reliability,
        }, caps);
        return { relay, score, predictedQueueMs: queueMs };
    }).sort((left, right) => right.score - left.score || left.relay.name.localeCompare(right.relay.name));
    return { ranked, counts };
}

function chooseRelayV2(request, weights, nextAvailableAt, setOptions = {}) {
    const { ranked, counts } = rankEligibleRelaysV2(request, weights, nextAvailableAt, setOptions);
    if (!ranked.length) {
        return {
            relay: null,
            score: null,
            predictedQueueMs: 0,
            canRoute: false,
            counts,
        };
    }

    return {
        ...ranked[0],
        canRoute: true,
        counts,
    };
}

function routeUtilityV2(choice, outcome, rewardConfig) {
    validateRewardConfig(rewardConfig);
    if (!choice?.relay) return 0;
    // Service/network latency is used here. Queue delay is accounted for once,
    // by the explicit queue penalty in realizedRewardV2.
    return scoreMetrics(rewardConfig.evaluationUtilityWeights, {
        security: choice.relay.security,
        latencyMs: outcome.serviceMs,
        gasGwei: outcome.costGwei,
        load: choice.relay.load,
        reliability: choice.relay.reliability,
    }, {
        latencyMs: rewardConfig.latencyScaleMs,
        gasGwei: rewardConfig.costScaleGwei,
        load: 1,
    }) / 100;
}

function unservedOutcome(request, reason = "NO_ELIGIBLE_RELAY") {
    return {
        queueWaitMs: 0,
        serviceMs: 0,
        completionTimeMs: request.arrivalTimeMs,
        e2eLatencyMs: 0,
        success: 0,
        costGwei: 0,
        unserved: 1,
        failureReason: reason,
    };
}

function predictOutcomeV2(request, choice, nextAvailableAt) {
    if (!choice?.relay) return unservedOutcome(request);
    const queueWaitMs = predictedQueueMs(request, choice.relay, nextAvailableAt);
    const serviceMs = predictedServiceMs(request, choice.relay);
    return {
        queueWaitMs,
        serviceMs,
        completionTimeMs: request.arrivalTimeMs + queueWaitMs + serviceMs,
        e2eLatencyMs: queueWaitMs + serviceMs,
        // This is a causal expectation used only by the myopic oracle model.
        expectedFailureProbability: 1 - choice.relay.reliability,
        costGwei: Number((choice.relay.gasGwei * (1 + request.payloadKb / 256)).toFixed(3)),
        unserved: 0,
    };
}

function executeRouteV2(request, choice, nextAvailableAt, successDraw = 0) {
    if (!choice?.relay) return unservedOutcome(request);
    if (!Number.isFinite(successDraw) || successDraw < 0 || successDraw >= 1) {
        throw new RangeError("successDraw must be in [0, 1)");
    }
    const outcome = predictOutcomeV2(request, choice, nextAvailableAt);
    nextAvailableAt[choice.relay.name] = outcome.completionTimeMs;
    return {
        ...outcome,
        success: successDraw < choice.relay.reliability ? 1 : 0,
        expectedFailureProbability: undefined,
    };
}

function executeObservedChoiceV2(actualRequest, observedChoice, nextAvailableAt, successDraw = 0, setOptions = {}) {
    if (!observedChoice?.relay) return {
        choice: { ...observedChoice, relay: null },
        outcome: unservedOutcome(actualRequest),
        attemptedRelay: null,
    };
    const attemptedRelay = observedChoice.relay.name;
    const actualRelay = actualRequest.relays.find(relay => relay.name === attemptedRelay);
    const { eligible } = classifyRelaySets(actualRequest, setOptions);
    if (!actualRelay || !eligible.some(relay => relay.name === attemptedRelay)) {
        return {
            choice: { ...observedChoice, relay: null },
            outcome: unservedOutcome(actualRequest, "SELECTED_RELAY_NOT_ACTUALLY_ELIGIBLE"),
            attemptedRelay,
        };
    }
    const choice = { ...observedChoice, relay: actualRelay };
    return {
        choice,
        outcome: executeRouteV2(actualRequest, choice, nextAvailableAt, successDraw),
        attemptedRelay,
    };
}

function realizedRewardV2(choice, outcome, rewardConfig) {
    const utility = routeUtilityV2(choice, outcome, rewardConfig);
    const queuePenalty = rewardConfig.lambdaQueue
        * Math.min(1, outcome.queueWaitMs / rewardConfig.queueDelayScaleMs);
    const failed = outcome.unserved || !outcome.success;
    return utility - queuePenalty - rewardConfig.lambdaFailure * Number(Boolean(failed));
}

function expectedOneStepRewardV2(choice, outcome, rewardConfig) {
    const utility = routeUtilityV2(choice, outcome, rewardConfig);
    const queuePenalty = rewardConfig.lambdaQueue
        * Math.min(1, outcome.queueWaitMs / rewardConfig.queueDelayScaleMs);
    const expectedFailure = outcome.unserved ? 1 : outcome.expectedFailureProbability;
    return utility - queuePenalty - rewardConfig.lambdaFailure * expectedFailure;
}

function constrainedMyopicOracleAction({
    request,
    weights,
    nextAvailableAt,
    rewardConfig,
    setOptions,
    actionSpace = "increase-only",
}) {
    validateRewardConfig(rewardConfig);
    const oracleSetOptions = {
        ...setOptions,
        routing: setOptions?.routing ?? {
            latencyScaleMs: rewardConfig.latencyScaleMs,
            costScaleGwei: rewardConfig.costScaleGwei,
        },
    };
    const actions = actionSpace === "signed-five-plus-hold"
        ? feasibleSignedActions(weights, 2.0)
        : Array.from({ length: 5 }, (_, action) => action);
    const applyAction = actionSpace === "signed-five-plus-hold" ? applySignedAction : applyIncreaseAction;
    const candidates = actions.map(action => {
        const proposedWeights = applyAction(weights, action, 2.0);
        const choice = chooseRelayV2(request, proposedWeights, nextAvailableAt, oracleSetOptions);
        const outcome = predictOutcomeV2(request, choice, nextAvailableAt);
        return {
            action,
            proposedWeights,
            expectedReward: expectedOneStepRewardV2(choice, outcome, rewardConfig),
            selectedRelay: choice.relay?.name ?? null,
        };
    });
    candidates.sort((left, right) => right.expectedReward - left.expectedReward || left.action - right.action);
    return { ...candidates[0], candidates };
}

module.exports = {
    validateRewardConfig,
    rankEligibleRelaysV2,
    chooseRelayV2,
    routeUtilityV2,
    unservedOutcome,
    predictOutcomeV2,
    executeRouteV2,
    executeObservedChoiceV2,
    realizedRewardV2,
    expectedOneStepRewardV2,
    constrainedMyopicOracleAction,
};
