"use strict";

const seedrandom = require("seedrandom");
const { projectWeights } = require("./maut");
const { generateScenario1V2Workload } = require("./scenario1-v2-workload");
const { chooseRelayV2, predictOutcomeV2, executeRouteV2 } = require("./scenario1-v2");
const { moveTowardWeights } = require("./v24-constrained-headroom");

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function normalize(value, min, max) { return clamp((value - min) / (max - min), 0, 1); }
function percentile(values, p) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * p; const low = Math.floor(position); const high = Math.ceil(position);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

function validateV25Protocol(protocol) {
    if (!protocol || protocol.protocolVersion !== "2.5.0-gate-a-development") throw new Error("Expected locked V2.5 protocol");
    const groups = [protocol.seedGovernance.developmentTuningSeeds,
        protocol.seedGovernance.frozenDevelopmentGateSeeds,
        protocol.seedGovernance.lockedValidationSeeds,
        protocol.seedGovernance.lockedFinalSeeds,
        protocol.seedGovernance.historicalDevelopmentSeedsBlocked];
    if (new Set(groups.flat()).size !== groups.flat().length) throw new Error("V2.5 seed roles must be disjoint");
    if (protocol.timing.activationDelayEpochs !== 1 || protocol.timing.fastLoopBlocksOnController) {
        throw new Error("V2.5 requires one-epoch activation and non-blocking fast-loop routing");
    }
}

function latentContext(family, t, phase) {
    const cycle = x => (Math.sin(2 * Math.PI * x + phase) + 1) / 2;
    if (family === "smooth_tradeoff") return {
        latencyUrgency: cycle(t), costUrgency: cycle(t + 0.31),
        reliabilityUrgency: cycle(t + 0.62), securityUrgency: cycle(t + 0.71), risk: cycle(t + 0.55),
    };
    if (family === "risk_ramp") return {
        latencyUrgency: 0.35 + 0.25 * cycle(t), costUrgency: 0.25 + 0.20 * cycle(t + 0.4),
        reliabilityUrgency: 0.15 + 0.80 * t, securityUrgency: 0.10 + 0.85 * t, risk: 0.08 + 0.84 * t,
    };
    if (family === "budget_tightening") return {
        latencyUrgency: 0.25 + 0.25 * cycle(t), costUrgency: 0.10 + 0.88 * t,
        reliabilityUrgency: 0.35 + 0.20 * cycle(t + 0.5), securityUrgency: 0.30 + 0.18 * cycle(t + 0.3),
        risk: 0.25 + 0.35 * t,
    };
    if (family === "compound_cycle") return {
        latencyUrgency: cycle(t * 0.8), costUrgency: cycle(t * 0.8 + 0.28),
        reliabilityUrgency: cycle(t * 0.8 + 0.51), securityUrgency: cycle(t * 0.8 + 0.66),
        risk: 0.2 + 0.65 * cycle(t * 0.55 + 0.44),
    };
    throw new RangeError(`Unknown V2.5 family ${family}`);
}

function generateContexts(protocol, seed, family, epochCount) {
    const ranges = protocol.workload.contextRanges;
    const rng = seedrandom(`${seed}:v25:${family}:application-context:v1`);
    const phase = rng() * Math.PI * 2;
    let state = latentContext(family, 0, phase);
    return Array.from({ length: epochCount }, (_, epochIndex) => {
        const t = epochCount === 1 ? 0 : epochIndex / (epochCount - 1);
        const target = latentContext(family, t, phase);
        for (const key of Object.keys(state)) {
            const jitter = (rng() - 0.5) * 0.04;
            state[key] = clamp(0.55 * state[key] + 0.45 * target[key] + jitter, 0, 1);
        }
        const interpolate = (key, urgency, reverse = false) => {
            const [low, high] = ranges[key];
            const u = reverse ? 1 - urgency : urgency;
            return low + (high - low) * u;
        };
        return {
            epochIndex,
            deadlineMs: Math.round(interpolate("deadlineMs", state.latencyUrgency, true)),
            maxCostGwei: Number(interpolate("maxCostGwei", state.costUrgency, true).toFixed(3)),
            requiredReliability: Number(interpolate("requiredReliability", state.reliabilityUrgency).toFixed(6)),
            requiredSecurity: Number(interpolate("requiredSecurity", state.securityUrgency).toFixed(6)),
            highValueFraction: Number(interpolate("highValueFraction", state.risk).toFixed(6)),
            payloadMultiplier: Number(interpolate("payloadMultiplier", 0.35 * state.costUrgency + 0.65 * state.risk).toFixed(6)),
        };
    });
}

function generateV25Workload(protocol, seed, family, transactions = protocol.workload.transactions,
    epochRequests = protocol.workload.epochRequests) {
    validateV25Protocol(protocol);
    if (!protocol.workload.families.includes(family)) throw new RangeError(`Unknown V2.5 family ${family}`);
    const base = generateScenario1V2Workload(`${seed}:v25:${family}`, transactions);
    const epochCount = Math.ceil(transactions / epochRequests);
    const contexts = generateContexts(protocol, seed, family, epochCount);
    const rng = seedrandom(`${seed}:v25:${family}:transaction-mix:v1`);
    const requests = base.requests.map((request, index) => {
        const context = contexts[Math.floor(index / epochRequests)];
        const highValue = rng() < context.highValueFraction;
        const requiredSecurity = highValue ? clamp(context.requiredSecurity + 0.0005, 0, 0.999) : context.requiredSecurity;
        return {
            ...request,
            payloadKb: Math.max(1, Math.round(request.payloadKb * context.payloadMultiplier)),
            securityRequirement: Math.max(request.securityRequirement, requiredSecurity),
            v25: {
                epochIndex: context.epochIndex,
                highValue,
                riskValue: highValue ? 1 : context.highValueFraction * 0.35,
                deadlineMs: highValue ? Math.round(context.deadlineMs * 0.9) : context.deadlineMs,
                maxCostGwei: highValue ? context.maxCostGwei * 1.15 : context.maxCostGwei,
                requiredReliability: highValue
                    ? clamp(context.requiredReliability + 0.0005, 0, 0.9995)
                    : context.requiredReliability,
                requiredSecurity,
            },
        };
    });
    const costBudgetGwei = requests.reduce((sum, request) => sum + request.v25.maxCostGwei, 0);
    const riskBudget = requests.reduce((sum, request) => sum
        + (1 - request.v25.requiredReliability) * (1 + request.v25.riskValue), 0);
    return { ...base, schemaVersion: 5, provenance: "SYNTHETIC_V25_CONTINUOUS_APPLICATION_CONTEXT",
        family, epochRequests, contexts, requests,
        constraints: { costBudgetGwei, riskBudget } };
}

function requestEvaluation(request, choice, outcome, protocol, expected = false) {
    const cfg = protocol.evaluation;
    const relay = choice?.relay;
    const failureProbability = outcome.unserved ? 1
        : expected ? outcome.expectedFailureProbability : Number(!outcome.success);
    const security = relay ? clamp(relay.security / request.v25.requiredSecurity, 0, 1) : 0;
    const latency = outcome.unserved ? 0 : clamp(1 - outcome.e2eLatencyMs / request.v25.deadlineMs, 0, 1);
    const cost = outcome.unserved ? 0 : clamp(1 - outcome.costGwei / request.v25.maxCostGwei, 0, 1);
    const load = relay ? clamp(1 - relay.load, 0, 1) : 0;
    const reliability = relay ? clamp(relay.reliability / request.v25.requiredReliability, 0, 1) : 0;
    const utility = cfg.componentWeights.security * security + cfg.componentWeights.latency * latency
        + cfg.componentWeights.cost * cost + cfg.componentWeights.load * load
        + cfg.componentWeights.reliability * reliability;
    const failurePenalty = failureProbability
        * (cfg.failurePenaltyBase + cfg.failurePenaltyRiskMultiplier * request.v25.riskValue);
    return {
        reward: utility - failurePenalty - (outcome.unserved ? cfg.unservedPenalty : 0),
        failureProbability,
        riskFailure: failureProbability * (1 + request.v25.riskValue),
        latencyViolation: outcome.unserved ? 1
            : Math.max(0, outcome.e2eLatencyMs - request.v25.deadlineMs) / request.v25.deadlineMs,
        costViolation: outcome.unserved ? 1
            : Math.max(0, outcome.costGwei - request.v25.maxCostGwei) / request.v25.maxCostGwei,
        reliabilityShortfall: relay ? Math.max(0, request.v25.requiredReliability - relay.reliability) : 1,
        securityShortfall: relay ? Math.max(0, request.v25.requiredSecurity - relay.security) : 1,
    };
}

function emptyAccounting(workload) {
    return { rewards: [], costs: [], failureProbabilities: [], riskFailures: [], latencies: [],
        latencyViolations: [], costViolations: [], reliabilityShortfalls: [], securityShortfalls: [],
        totalCost: 0, processed: 0, observedRequests: [], relaySequence: [], epochRows: [],
        constraints: workload.constraints };
}

function addEvaluation(accounting, request, choice, outcome, evaluation) {
    accounting.rewards.push(evaluation.reward); accounting.costs.push(outcome.costGwei);
    accounting.failureProbabilities.push(evaluation.failureProbability);
    accounting.riskFailures.push(evaluation.riskFailure); accounting.latencies.push(outcome.e2eLatencyMs);
    accounting.latencyViolations.push(evaluation.latencyViolation); accounting.costViolations.push(evaluation.costViolation);
    accounting.reliabilityShortfalls.push(evaluation.reliabilityShortfall);
    accounting.securityShortfalls.push(evaluation.securityShortfall);
    accounting.totalCost += outcome.costGwei; accounting.processed++;
    accounting.observedRequests.push(request); accounting.relaySequence.push(choice.relay?.name ?? "UNSERVED");
}

function endpoint(accounting, workload, protocol) {
    const p = protocol.evaluation.terminalPenalties; const n = workload.requests.length;
    const riskTotal = accounting.riskFailures.reduce((sum, value) => sum + value, 0);
    const costOvershoot = Math.max(0, accounting.totalCost - workload.constraints.costBudgetGwei)
        / workload.constraints.costBudgetGwei;
    const riskExcess = Math.max(0, riskTotal - workload.constraints.riskBudget) / n;
    const constrainedUtility = mean(accounting.rewards)
        - p.costBudgetOvershoot * costOvershoot - p.riskBudgetExcess * riskExcess
        - p.latencyViolationArea * mean(accounting.latencyViolations)
        - p.costViolationArea * mean(accounting.costViolations)
        - p.reliabilityShortfallArea * mean(accounting.reliabilityShortfalls)
        - p.securityShortfallArea * mean(accounting.securityShortfalls);
    return { constrainedUtility, meanBaseUtility: mean(accounting.rewards),
        aggregateOperationalViolation: costOvershoot + riskExcess + mean(accounting.latencyViolations)
            + mean(accounting.costViolations) + mean(accounting.reliabilityShortfalls) + mean(accounting.securityShortfalls),
        costBudgetOvershoot: costOvershoot, riskBudgetExcess: riskExcess,
        meanLatencyViolation: mean(accounting.latencyViolations), meanCostViolation: mean(accounting.costViolations),
        successRate: 1 - mean(accounting.failureProbabilities), meanCostGwei: accounting.totalCost / n,
        p95E2eMs: percentile(accounting.latencies, 0.95) };
}

function simulateV25Policy({ protocol, workload, policyName, initialWeights, decideTarget = null,
    candidates = [], initialControllerState = {} }) {
    const accounting = emptyAccounting(workload); const queue = {}; let weights = [...initialWeights];
    let epochStart = 0;
    for (let index = 0; index < workload.requests.length; index++) {
        const request = workload.requests[index];
        const choice = chooseRelayV2(request, weights, queue, { routing: protocol.routing, telemetryStalenessMs: 10000 });
        const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
        const outcome = executeRouteV2(request, choice, queue, draw);
        addEvaluation(accounting, request, choice, outcome, requestEvaluation(request, choice, outcome, protocol, false));
        const closesEpoch = (index + 1) % workload.epochRequests === 0 || index === workload.requests.length - 1;
        if (!closesEpoch) continue;
        const epochIndex = request.v25.epochIndex;
        const slice = (key) => accounting[key].slice(epochStart);
        const lastEpoch = { meanCost: mean(slice("costs")), failureRate: mean(slice("failureProbabilities")),
            riskFailure: mean(slice("riskFailures")), latencyViolation: mean(slice("latencyViolations")),
            costViolation: mean(slice("costViolations")), reliabilityShortfall: mean(slice("reliabilityShortfalls")),
            securityShortfall: mean(slice("securityShortfalls")) };
        const row = { epoch: epochIndex, appliedWeights: [...weights], nextTargetWeights: null,
            nextAppliedWeights: null, lastEpoch };
        if (decideTarget && epochIndex + 1 < workload.contexts.length) {
            const target = decideTarget({ protocol, workload, epochIndex, currentWeights: weights,
                accounting, nextAvailableAt: { ...queue }, lastRequest: request, lastEpoch,
                nextContext: workload.contexts[epochIndex + 1], candidates,
                controllerState: initialControllerState });
            const next = moveTowardWeights(weights, target,
                protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
            row.nextTargetWeights = [...target]; row.nextAppliedWeights = [...next]; weights = next;
        }
        accounting.epochRows.push(row); epochStart = accounting.processed;
    }
    return { policy: policyName, ...endpoint(accounting, workload, protocol),
        finalWeights: weights, epochRows: accounting.epochRows, relaySequence: accounting.relaySequence };
}

function continuousSlaRuleTarget(context) {
    const ranges = context.protocol.workload.contextRanges; const c = context.nextContext;
    const gain = context.controllerState.ruleResponseGain ?? 1;
    const urgency = [
        normalize(c.requiredSecurity, ...ranges.requiredSecurity),
        1 - normalize(c.deadlineMs, ...ranges.deadlineMs),
        1 - normalize(c.maxCostGwei, ...ranges.maxCostGwei),
        0.35 + 0.45 * c.highValueFraction,
        normalize(c.requiredReliability, ...ranges.requiredReliability),
    ];
    return projectWeights(urgency.map(value => 12 + gain * 20 * value), context.protocol.weightSpace);
}

function v25PrimalDualTarget(context) {
    const cfg = context.controllerState.primalDualConfig; if (!cfg) throw new Error("primal-dual config required");
    const d = context.controllerState.duals || [0, 0, 0, 0, 0]; const e = context.lastEpoch;
    const signals = [e.securityShortfall, e.latencyViolation, e.costViolation, e.riskFailure, e.reliabilityShortfall];
    for (let i = 0; i < d.length; i++) d[i] = cfg.decay * d[i] + cfg.stepSize * signals[i];
    context.controllerState.duals = d;
    return projectWeights(context.controllerState.baseWeights.map((value, index) => value + d[index]),
        context.protocol.weightSpace);
}

function expectedContinuationScore(context, target, requestSource) {
    const queue = { ...context.nextAvailableAt }; let weights = moveTowardWeights(context.currentWeights, target,
        context.protocol.weightSpace.maxCoordinateDeltaPerEpoch, context.protocol.weightSpace);
    const local = emptyAccounting(context.workload);
    for (const key of ["rewards", "costs", "failureProbabilities", "riskFailures", "latencies", "latencyViolations",
        "costViolations", "reliabilityShortfalls", "securityShortfalls"]) local[key] = [...context.accounting[key]];
    local.totalCost = context.accounting.totalCost; local.processed = context.accounting.processed;
    for (let index = context.accounting.processed; index < context.workload.requests.length; index++) {
        const request = requestSource(index);
        const choice = chooseRelayV2(request, weights, queue, { routing: context.protocol.routing, telemetryStalenessMs: 10000 });
        const outcome = predictOutcomeV2(request, choice, queue); if (choice.relay) queue[choice.relay.name] = outcome.completionTimeMs;
        addEvaluation(local, request, choice, outcome, requestEvaluation(request, choice, outcome, context.protocol, true));
        const closes = (index + 1) % context.workload.epochRequests === 0 || index === context.workload.requests.length - 1;
        if (closes && index < context.workload.requests.length - 1) weights = moveTowardWeights(weights, target,
            context.protocol.weightSpace.maxCoordinateDeltaPerEpoch, context.protocol.weightSpace);
    }
    return endpoint(local, context.workload, context.protocol).constrainedUtility;
}

function v25ExpectedWitnessTarget(context) {
    const unique = new Map(); for (const target of [...context.candidates, context.currentWeights])
        unique.set(target.map(v => v.toFixed(9)).join("|"), target);
    let best = { score: -Infinity, target: context.currentWeights, movement: 0 }; let evaluated = 0;
    for (const target of unique.values()) {
        const score = expectedContinuationScore(context, target, index => context.workload.requests[index]);
        const movement = target.reduce((sum, value, index) => sum + Math.abs(value - context.currentWeights[index]), 0);
        if (score > best.score + 1e-12 || (Math.abs(score - best.score) <= 1e-12 && movement < best.movement))
            best = { score, target, movement };
        evaluated++;
        if (typeof context.controllerState.onProgress === "function" && (evaluated % 250 === 0 || evaluated === unique.size))
            context.controllerState.onProgress({ epochIndex: context.epochIndex, evaluated, total: unique.size, bestScore: best.score });
    }
    return best.target;
}

function v25CausalMpcTarget(context) {
    const cfg = context.controllerState.mpcConfig; if (!cfg) throw new Error("causal MPC config required");
    const history = context.accounting.observedRequests.slice(-cfg.windowRequests); if (!history.length) return context.currentWeights;
    const makeRequest = (source, i) => {
        const arrivalTimeMs = context.lastRequest.arrivalTimeMs + 195.5 * (i + 1);
        const highValue = i / history.length < context.nextContext.highValueFraction;
        return { ...source, arrivalTimeMs, payloadKb: Math.max(1, Math.round(33 * context.nextContext.payloadMultiplier)),
            securityRequirement: context.nextContext.requiredSecurity,
            relays: source.relays.map(relay => ({ ...relay, telemetryTimestampMs: arrivalTimeMs })),
            v25: { epochIndex: context.epochIndex + 1, highValue,
                riskValue: highValue ? 1 : context.nextContext.highValueFraction * 0.35,
                deadlineMs: highValue ? Math.round(context.nextContext.deadlineMs * 0.9) : context.nextContext.deadlineMs,
                maxCostGwei: highValue ? context.nextContext.maxCostGwei * 1.15 : context.nextContext.maxCostGwei,
                requiredReliability: highValue ? clamp(context.nextContext.requiredReliability + 0.0005, 0, 0.9995)
                    : context.nextContext.requiredReliability,
                requiredSecurity: context.nextContext.requiredSecurity } };
    };
    const evaluate = target => {
        const queue = { ...context.nextAvailableAt }; const weights = moveTowardWeights(context.currentWeights, target,
            context.protocol.weightSpace.maxCoordinateDeltaPerEpoch, context.protocol.weightSpace);
        const rewards = [];
        for (let i = 0; i < history.length; i++) {
            const request = makeRequest(history[i], i);
            const choice = chooseRelayV2(request, weights, queue, { routing: context.protocol.routing, telemetryStalenessMs: 10000 });
            const outcome = predictOutcomeV2(request, choice, queue); if (choice.relay) queue[choice.relay.name] = outcome.completionTimeMs;
            rewards.push(requestEvaluation(request, choice, outcome, context.protocol, true).reward);
        }
        return mean(rewards);
    };
    const hold = evaluate(context.currentWeights); let best = { score: hold, target: context.currentWeights, movement: 0 };
    for (const target of context.candidates) {
        const score = evaluate(target); const movement = target.reduce((sum, value, index) => sum + Math.abs(value - context.currentWeights[index]), 0);
        if (score > best.score + 1e-12 || (Math.abs(score - best.score) <= 1e-12 && movement < best.movement)) best = { score, target, movement };
    }
    return best.score >= hold + cfg.improvementMargin ? best.target : context.currentWeights;
}

module.exports = { validateV25Protocol, generateContexts, generateV25Workload, requestEvaluation,
    emptyAccounting, addEvaluation, endpoint,
    simulateV25Policy, continuousSlaRuleTarget, v25PrimalDualTarget, v25ExpectedWitnessTarget,
    v25CausalMpcTarget, expectedContinuationScore };
