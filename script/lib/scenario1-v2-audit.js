"use strict";

const { generateScenario1V2Workload, applyIndependentDisturbance, observationAt } = require("./scenario1-v2-workload");
const { chooseRelayV2, predictOutcomeV2, executeObservedChoiceV2, realizedRewardV2, expectedOneStepRewardV2 } = require("./scenario1-v2");

function buildAuditWorkload(config, seed, transactions, cell) {
    const base = generateScenario1V2Workload(`eval-${seed}`, transactions, null);
    if (cell === "nominal") return base;
    const candidate = config.disturbances[cell];
    if (!candidate) throw new RangeError(`Unknown disturbance cell ${cell}`);
    return applyIndependentDisturbance(base, {
        ...candidate,
        startStep: Math.max(1, Math.floor(transactions * candidate.startFraction)),
    });
}

function observedChoice(request, workload, index, weights, availability, config) {
    const observed = observationAt(workload, index, config.telemetryLagSteps);
    const choice = chooseRelayV2(observed, weights, availability, {
        routing: config.routing,
        telemetryStalenessMs: config.telemetryStalenessMs,
    });
    return { observed, choice };
}

function simulateStaticWeights(workload, weights, config) {
    const availability = {}; let reward = 0; let successes = 0; let unserved = 0;
    const relays = [];
    for (let index = 0; index < workload.requests.length; index++) {
        const request = workload.requests[index];
        const { choice } = observedChoice(request, workload, index, weights, availability, config);
        const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
        const executed = executeObservedChoiceV2(request, choice, availability, draw, {
            routing: config.routing,
            telemetryStalenessMs: config.telemetryStalenessMs,
        });
        reward += realizedRewardV2(executed.choice, executed.outcome, config.reward);
        successes += executed.outcome.success;
        unserved += executed.outcome.unserved ?? 0;
        relays.push(executed.attemptedRelay ?? "UNSERVED");
    }
    return {
        meanReward: reward / workload.requests.length,
        successRate: successes / workload.requests.length,
        unservedRate: unserved / workload.requests.length,
        relaySequence: relays,
    };
}

function simulateStaticWeightsPhases(workload, weights, config, splitStep) {
    if (!Number.isInteger(splitStep) || splitStep <= 0 || splitStep >= workload.requests.length) {
        throw new RangeError("splitStep must divide the workload into two non-empty phases");
    }
    const availability = {};
    const phases = [
        { reward: 0, successes: 0, unserved: 0, requests: 0 },
        { reward: 0, successes: 0, unserved: 0, requests: 0 },
    ];
    for (let index = 0; index < workload.requests.length; index++) {
        const request = workload.requests[index];
        const { choice } = observedChoice(request, workload, index, weights, availability, config);
        const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
        const executed = executeObservedChoiceV2(request, choice, availability, draw, {
            routing: config.routing,
            telemetryStalenessMs: config.telemetryStalenessMs,
        });
        const phase = phases[index < splitStep ? 0 : 1];
        phase.reward += realizedRewardV2(executed.choice, executed.outcome, config.reward);
        phase.successes += executed.outcome.success;
        phase.unserved += executed.outcome.unserved ?? 0;
        phase.requests++;
    }
    const summarize = phase => ({
        requests: phase.requests,
        meanReward: phase.reward / phase.requests,
        successRate: phase.successes / phase.requests,
        unservedRate: phase.unserved / phase.requests,
    });
    return { pre: summarize(phases[0]), post: summarize(phases[1]) };
}

function rolloutExpectedAction({ workload, decisionIndex, baseWeights, candidateWeights, availability, config, activationDelay, horizon }) {
    const queue = { ...availability }; let cumulativeReward = 0; const selectedRelays = [];
    const startAffected = decisionIndex + activationDelay;
    const endExclusive = Math.min(workload.requests.length, startAffected + horizon);
    for (let index = decisionIndex; index < endExclusive; index++) {
        const weights = index >= startAffected ? candidateWeights : baseWeights;
        const request = workload.requests[index];
        const { choice } = observedChoice(request, workload, index, weights, queue, config);
        const prediction = predictOutcomeV2(request, choice, queue);
        if (index >= startAffected) {
            cumulativeReward += expectedOneStepRewardV2(choice, prediction, config.reward);
            selectedRelays.push(choice.relay?.name ?? "UNSERVED");
        }
        if (choice.relay) queue[choice.relay.name] = prediction.completionTimeMs;
    }
    return { cumulativeReward, selectedRelays, affectedRequests: selectedRelays.length };
}

function enumerateBoundedSimplex({ min, max, total, step }) {
    if (![min, max, total, step].every(Number.isFinite) || step <= 0 || min > max) {
        throw new RangeError("Invalid bounded-simplex enumeration configuration");
    }
    const values = [];
    const recurse = (prefix, remaining, dimensions) => {
        if (dimensions === 1) {
            const rounded = Math.round(remaining * 1e9) / 1e9;
            if (rounded >= min - 1e-9 && rounded <= max + 1e-9
                && Math.abs((rounded - min) / step - Math.round((rounded - min) / step)) < 1e-8) {
                values.push([...prefix, rounded]);
            }
            return;
        }
        for (let value = min; value <= max + 1e-9; value += step) {
            const rest = remaining - value;
            if (rest < min * (dimensions - 1) - 1e-9 || rest > max * (dimensions - 1) + 1e-9) continue;
            recurse([...prefix, Math.round(value * 1e9) / 1e9], rest, dimensions - 1);
        }
    };
    recurse([], total, 5);
    return values;
}

module.exports = {
    buildAuditWorkload,
    simulateStaticWeights,
    simulateStaticWeightsPhases,
    rolloutExpectedAction,
    enumerateBoundedSimplex,
};
