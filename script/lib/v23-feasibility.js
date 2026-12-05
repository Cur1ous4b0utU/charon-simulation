"use strict";

const { mean, percentile } = require("./scenario1-frozen");
const { observationAt } = require("./scenario1-v2-workload");
const {
    rankEligibleRelaysV2,
    chooseRelayV2,
    predictOutcomeV2,
    executeObservedChoiceV2,
    realizedRewardV2,
    expectedOneStepRewardV2,
} = require("./scenario1-v2");

function rewardConfigFor(config, evaluationUtilityWeights) {
    return { ...config.reward, evaluationUtilityWeights: [...evaluationUtilityWeights] };
}

function setOptions(config) {
    return { routing: config.routing, telemetryStalenessMs: config.telemetryStalenessMs };
}

function causalObservation(workload, index, telemetryLagSteps) {
    // Workload requests are immutable in these audit runners. With zero lag,
    // the actual snapshot is exactly the causal observation, so cloning all
    // relay objects would add substantial cost without changing semantics.
    return telemetryLagSteps === 0 ? workload.requests[index] : observationAt(workload, index, telemetryLagSteps);
}

function summarize(trace) {
    const failures = trace.map(row => Number(Boolean(row.unserved || !row.success)));
    let changes = 0; let comparisons = 0;
    for (let index = 1; index < trace.length; index++) {
        if (trace[index - 1].attemptedRelay === null || trace[index].attemptedRelay === null) continue;
        comparisons++;
        changes += Number(trace[index - 1].attemptedRelay !== trace[index].attemptedRelay);
    }
    return {
        requests: trace.length,
        meanReward: mean(trace.map(row => row.reward)),
        failedRequestRate: mean(failures),
        successRate: mean(trace.map(row => row.success)),
        unservedRate: mean(trace.map(row => row.unserved)),
        p95E2eLatencyMs: percentile(trace.map(row => row.e2eLatencyMs), 0.95),
        meanE2eLatencyMs: mean(trace.map(row => row.e2eLatencyMs)),
        meanCostGwei: mean(trace.map(row => row.costGwei)),
        relayChurnRate: comparisons ? changes / comparisons : 0,
    };
}

function simulateWeightSchedule({ workload, config, routingWeightsAt, evaluationWeightsAt }) {
    const availability = {}; const trace = [];
    for (let index = 0; index < workload.requests.length; index++) {
        const actual = workload.requests[index];
        const observed = causalObservation(workload, index, config.telemetryLagSteps);
        const routingWeights = routingWeightsAt(index, actual, observed);
        const choice = chooseRelayV2(observed, routingWeights, availability, setOptions(config));
        const draw = choice.relay ? actual.successDrawByRelay[choice.relay.name] : 0;
        const executed = executeObservedChoiceV2(actual, choice, availability, draw, setOptions(config));
        const rewardConfig = rewardConfigFor(config, evaluationWeightsAt(index, actual, observed));
        trace.push({
            index,
            reward: realizedRewardV2(executed.choice, executed.outcome, rewardConfig),
            attemptedRelay: executed.attemptedRelay,
            success: executed.outcome.success ?? 0,
            unserved: executed.outcome.unserved ?? 0,
            e2eLatencyMs: executed.outcome.e2eLatencyMs,
            costGwei: executed.outcome.costGwei,
        });
    }
    return { ...summarize(trace), trace };
}

function simulateStaticPreference(workload, routingWeights, evaluationWeights, config) {
    return simulateWeightSchedule({
        workload,
        config,
        routingWeightsAt: () => routingWeights,
        evaluationWeightsAt: () => evaluationWeights,
    });
}

function simulateStaticPreferenceContexts(workload, routingWeights, evaluationByContext, config) {
    const entries = Object.entries(evaluationByContext);
    if (!entries.length) throw new RangeError("At least one evaluation context is required");
    const availability = {}; const traces = Object.fromEntries(entries.map(([name]) => [name, []]));
    const options = setOptions(config);
    for (let index = 0; index < workload.requests.length; index++) {
        const actual = workload.requests[index];
        const observed = causalObservation(workload, index, config.telemetryLagSteps);
        const choice = chooseRelayV2(observed, routingWeights, availability, options);
        const draw = choice.relay ? actual.successDrawByRelay[choice.relay.name] : 0;
        const executed = executeObservedChoiceV2(actual, choice, availability, draw, options);
        const common = {
            index, attemptedRelay: executed.attemptedRelay,
            success: executed.outcome.success ?? 0, unserved: executed.outcome.unserved ?? 0,
            e2eLatencyMs: executed.outcome.e2eLatencyMs, costGwei: executed.outcome.costGwei,
        };
        for (const [name, evaluationWeights] of entries) {
            traces[name].push({ ...common,
                reward: realizedRewardV2(executed.choice, executed.outcome, rewardConfigFor(config, evaluationWeights)) });
        }
    }
    return Object.fromEntries(entries.map(([name]) => [name, { ...summarize(traces[name]), trace: traces[name] }]));
}

function simulateTopKPolicy({ workload, config, k, baseWeights }) {
    if (!Number.isInteger(k) || k <= 0) throw new RangeError("k must be a positive integer");
    const availability = {}; const trace = []; const options = setOptions(config);
    for (let index = 0; index < workload.requests.length; index++) {
        const actual = workload.requests[index];
        const observed = causalObservation(workload, index, config.telemetryLagSteps);
        const { ranked, counts } = rankEligibleRelaysV2(observed, baseWeights, availability, options);
        let choice;
        if (!ranked.length) {
            choice = { relay: null, score: null, predictedQueueMs: 0, canRoute: false, counts };
        } else if (k === 1) {
            choice = { ...ranked[0], canRoute: true, counts };
        } else {
            const rewardConfig = rewardConfigFor(config, config.reward.evaluationUtilityWeights);
            const candidates = ranked.slice(0, k).map(candidate => ({
                choice: { ...candidate, canRoute: true, counts },
                expectedReward: expectedOneStepRewardV2(
                    { ...candidate, canRoute: true, counts },
                    predictOutcomeV2(observed, candidate, availability),
                    rewardConfig
                ),
            }));
            candidates.sort((left, right) => right.expectedReward - left.expectedReward
                || left.choice.relay.name.localeCompare(right.choice.relay.name));
            choice = candidates[0].choice;
        }
        const draw = choice.relay ? actual.successDrawByRelay[choice.relay.name] : 0;
        const executed = executeObservedChoiceV2(actual, choice, availability, draw, options);
        trace.push({
            index,
            reward: realizedRewardV2(executed.choice, executed.outcome, config.reward),
            attemptedRelay: executed.attemptedRelay,
            success: executed.outcome.success ?? 0,
            unserved: executed.outcome.unserved ?? 0,
            e2eLatencyMs: executed.outcome.e2eLatencyMs,
            costGwei: executed.outcome.costGwei,
        });
    }
    return { ...summarize(trace), trace };
}

function projectBoundedSimplex(values, min, max, total = 100) {
    if (!Array.isArray(values) || values.length !== 5 || !values.every(Number.isFinite)) {
        throw new RangeError("values must contain five finite numbers");
    }
    if (!(min <= max) || !(total >= 5 * min && total <= 5 * max)) {
        throw new RangeError("bounded simplex is infeasible");
    }
    let low = Math.min(...values) - max;
    let high = Math.max(...values) - min;
    for (let iteration = 0; iteration < 100; iteration++) {
        const lambda = (low + high) / 2;
        const sum = values.reduce((acc, value) => acc + Math.max(min, Math.min(max, value - lambda)), 0);
        if (sum > total) low = lambda; else high = lambda;
    }
    const lambda = (low + high) / 2;
    const projected = values.map(value => Math.max(min, Math.min(max, value - lambda)));
    const residual = total - projected.reduce((acc, value) => acc + value, 0);
    const adjustable = projected.findIndex(value => value > min + 1e-9 && value < max - 1e-9);
    if (adjustable >= 0) projected[adjustable] += residual;
    return projected;
}

module.exports = {
    rewardConfigFor,
    summarize,
    simulateWeightSchedule,
    simulateStaticPreference,
    simulateStaticPreferenceContexts,
    simulateTopKPolicy,
    projectBoundedSimplex,
};
