"use strict";

const seedrandom = require("seedrandom");
const { generateScenario1V2Workload } = require("./scenario1-v2-workload");
const { chooseRelayV2, predictOutcomeV2, executeRouteV2 } = require("./scenario1-v2");
const { moveTowardWeights } = require("./v24-constrained-headroom");
const { projectWeights } = require("./maut");

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function percentile(values, p) {
    if (!values.length) return 0; const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * p; const low = Math.floor(position); const high = Math.ceil(position);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}
function shuffled(values, rng) {
    const copy = [...values];
    for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; }
    return copy;
}
function uniform(range, rng) { return range[0] + (range[1] - range[0]) * rng(); }

function validateV27Protocol(protocol) {
    if (!protocol || protocol.protocolVersion !== "2.7.1-governance-gate0-hold-enabled-development") {
        throw new Error("Expected locked V2.7.1 Gate 0 protocol");
    }
    const g = protocol.seedGovernance;
    const groups = [g.profileAndGate0DevelopmentSeeds, g.frozenGate0Seeds, g.futureSacTrainingSeeds,
        g.futureFrozenResidualSacGateSeeds, g.lockedValidationSeeds, g.lockedFinalSeeds];
    if (new Set(groups.flat()).size !== groups.flat().length) throw new Error("V2.7 seed roles must be disjoint");
    if (protocol.blockedUntilGatePasses.residualSacTraining !== true
        || protocol.blockedUntilGatePasses.validationSeeds !== true
        || protocol.blockedUntilGatePasses.finalSeeds !== true) throw new Error("V2.7 downstream firewall is incomplete");
    if (protocol.gate0.witnessMinusCausalMpcIsDiagnosticOnly !== true) {
        throw new Error("Witness-minus-MPC must remain diagnostic in V2.7");
    }
    if (protocol.governance.sameCausalOptimizerForAllGovernanceBaselines !== true
        || protocol.governance.zeroDelayUsesSameEventTrigger !== true
        || protocol.governance.exactCurrentWeightsIncludedAsHoldCandidate !== true) {
        throw new Error("V2.7 governance comparators must share the frozen causal optimizer and event trigger");
    }
}

function scheduleRegimes(protocol, seed, family, epochCount, fixedRegime = null) {
    if (fixedRegime) {
        if (!protocol.workload.regimes.includes(fixedRegime)) throw new RangeError(`Unknown fixed regime ${fixedRegime}`);
        return Array(epochCount).fill(fixedRegime);
    }
    if (!protocol.workload.scheduleFamilies.includes(family)) throw new RangeError(`Unknown schedule family ${family}`);
    const rng = seedrandom(`${seed}:v27:${family}:regime-schedule:v1`); const regimes = protocol.workload.regimes;
    const output = [];
    if (family === "persistent_blocks") {
        for (const regime of shuffled(regimes, rng)) for (let i = 0; i < 4 && output.length < epochCount; i++) output.push(regime);
    } else if (family === "alternating_blocks") {
        while (output.length < epochCount) for (const regime of shuffled(regimes, rng))
            for (let i = 0; i < 2 && output.length < epochCount; i++) output.push(regime);
    } else {
        let previous = null;
        // Start with a randomized two-epoch block for every regime. This
        // guarantees coverage without destroying the declared persistence.
        for (const regime of shuffled(regimes, rng)) {
            for (let i = 0; i < 2 && output.length < epochCount; i++) output.push(regime);
            previous = regime;
        }
        while (output.length < epochCount) {
            const options = shuffled(regimes.filter(item => item !== previous), rng); const regime = options[0];
            const length = 2 + Math.floor(rng() * 4);
            for (let i = 0; i < length && output.length < epochCount; i++) output.push(regime);
            previous = regime;
        }
    }
    while (output.length < epochCount) output.push(...output.slice(0, epochCount - output.length));
    return output.slice(0, epochCount);
}

function generateContexts(protocol, seed, scheduleFamily, epochCount, fixedRegime = null) {
    const rng = seedrandom(`${seed}:v27:${scheduleFamily}:${fixedRegime ?? "mixed"}:contexts:v1`);
    const labels = scheduleRegimes(protocol, seed, scheduleFamily, epochCount, fixedRegime);
    let previous = null;
    return labels.map((regimeLabel, epochIndex) => {
        const ranges = protocol.workload.contextRanges[regimeLabel];
        const sampled = Object.fromEntries(Object.entries(ranges).map(([key, range]) => [key, uniform(range, rng)]));
        if (previous?.regimeLabel === regimeLabel) for (const key of Object.keys(sampled)) {
            sampled[key] = 0.78 * previous[key] + 0.22 * sampled[key];
        }
        const context = { epochIndex, regimeLabel,
            deadlineMs: Math.round(sampled.deadlineMs), maxCostGwei: Number(sampled.maxCostGwei.toFixed(3)),
            requiredReliability: Number(sampled.requiredReliability.toFixed(6)),
            requiredSecurity: Number(sampled.requiredSecurity.toFixed(6)), maxLoad: Number(sampled.maxLoad.toFixed(6)),
            highValueFraction: Number(sampled.highValueFraction.toFixed(6)),
            payloadMultiplier: Number(sampled.payloadMultiplier.toFixed(6)),
            arrivalSpacingMultiplier: Number(sampled.arrivalSpacingMultiplier.toFixed(6)) };
        previous = context; return context;
    });
}

function applyRelayProfile(relay, profile, protocol) {
    if (profile === "trace_grounded") return { ...relay };
    if (profile !== "pareto_stress") throw new RangeError(`Unknown relay profile ${profile}`);
    const transform = protocol.profiles.pareto_stress.groups[relay.name];
    if (!transform) throw new Error(`Missing Pareto transform for ${relay.name}`);
    return { ...relay,
        latencyMs: Math.max(1, Math.round(relay.latencyMs * transform.latency)),
        gasGwei: Number(Math.max(0.1, relay.gasGwei * transform.cost).toFixed(3)),
        load: Number(clamp(relay.load * transform.load, 0.02, 0.99).toFixed(6)),
        reliability: Number(clamp(relay.reliability + transform.reliability, 0.90, 1).toFixed(6)),
        security: Number(clamp(relay.security + transform.security, 0.97, 1).toFixed(6)),
        capacity: Number(Math.max(0.05, relay.capacity * transform.capacity).toFixed(6)) };
}

function generateV27Workload(protocol, seed, scheduleFamily, relayProfile, transactions = protocol.workload.transactions,
    epochRequests = protocol.workload.epochRequests, fixedRegime = null) {
    validateV27Protocol(protocol);
    if (!protocol.workload.relayProfileFamilies.includes(relayProfile)) throw new RangeError(`Unknown profile ${relayProfile}`);
    // Relay profiles are paired transforms of exactly the same base requests,
    // application contexts, and outcome draws.
    const base = generateScenario1V2Workload(`${seed}:v27:${scheduleFamily}:${fixedRegime ?? "mixed"}`, transactions);
    const epochCount = Math.ceil(transactions / epochRequests);
    const contexts = generateContexts(protocol, seed, scheduleFamily, epochCount, fixedRegime);
    const mixRng = seedrandom(`${seed}:v27:${scheduleFamily}:${fixedRegime ?? "mixed"}:risk-mix:v1`);
    let arrivalTimeMs = 0; let previousBaseArrival = 0;
    const requests = base.requests.map((request, index) => {
        const context = contexts[Math.floor(index / epochRequests)];
        const baseDelta = index === 0 ? request.arrivalTimeMs : request.arrivalTimeMs - previousBaseArrival;
        previousBaseArrival = request.arrivalTimeMs;
        arrivalTimeMs += Math.max(1, baseDelta * context.arrivalSpacingMultiplier);
        const highValue = mixRng() < context.highValueFraction;
        const requiredSecurity = highValue ? clamp(context.requiredSecurity + 0.0004, 0, 0.9995)
            : context.requiredSecurity;
        return { ...request, arrivalTimeMs, payloadKb: Math.max(1, Math.round(request.payloadKb * context.payloadMultiplier)),
            securityRequirement: requiredSecurity,
            relays: request.relays.map(relay => ({ ...applyRelayProfile(relay, relayProfile, protocol),
                telemetryTimestampMs: arrivalTimeMs })),
            v27: { epochIndex: context.epochIndex, highValue,
                riskValue: highValue ? 1 : context.highValueFraction * 0.35,
                deadlineMs: highValue ? Math.round(context.deadlineMs * 0.9) : context.deadlineMs,
                maxCostGwei: highValue ? context.maxCostGwei * 1.12 : context.maxCostGwei,
                requiredReliability: highValue ? clamp(context.requiredReliability + 0.0004, 0, 0.9995)
                    : context.requiredReliability,
                requiredSecurity,
                maxLoad: highValue ? Math.max(0.35, context.maxLoad * 0.95) : context.maxLoad,
                regimeLabel: context.regimeLabel } };
    });
    const constraints = {
        costBudgetGwei: requests.reduce((sum, request) => sum + request.v27.maxCostGwei, 0),
        riskBudget: requests.reduce((sum, request) => sum
            + (1 - request.v27.requiredReliability) * (1 + request.v27.riskValue), 0),
    };
    return { ...base, schemaVersion: 7, provenance: relayProfile === "trace_grounded"
        ? "SYNTHETIC_V27_APPLICATION_CONTEXT_ON_EXISTING_TRACE_GENERATOR"
        : "SYNTHETIC_V27_CONTROLLED_PARETO_STRESS",
    seed, scheduleFamily, relayProfile, fixedRegime, epochRequests, contexts, requests, constraints };
}

function requestEvaluation(request, choice, outcome, protocol, expected = false) {
    const cfg = protocol.evaluation; const relay = choice?.relay;
    const failureProbability = outcome.unserved ? 1 : expected ? outcome.expectedFailureProbability : Number(!outcome.success);
    const security = relay ? clamp(relay.security / request.v27.requiredSecurity, 0, 1) : 0;
    const latency = outcome.unserved ? 0 : clamp(1 - outcome.e2eLatencyMs / request.v27.deadlineMs, 0, 1);
    const cost = outcome.unserved ? 0 : clamp(1 - outcome.costGwei / request.v27.maxCostGwei, 0, 1);
    const load = relay ? clamp(1 - relay.load / request.v27.maxLoad, 0, 1) : 0;
    const reliability = relay ? clamp(relay.reliability / request.v27.requiredReliability, 0, 1) : 0;
    const utility = cfg.componentWeights.security * security + cfg.componentWeights.latency * latency
        + cfg.componentWeights.cost * cost + cfg.componentWeights.load * load
        + cfg.componentWeights.reliability * reliability;
    const failurePenalty = failureProbability * (cfg.failurePenaltyBase + cfg.failurePenaltyRiskMultiplier * request.v27.riskValue);
    return { reward: utility - failurePenalty - (outcome.unserved ? cfg.unservedPenalty : 0), failureProbability,
        securityScore: security, latencyScore: latency, costScore: cost, loadScore: load,
        reliabilityScore: reliability,
        riskFailure: failureProbability * (1 + request.v27.riskValue),
        latencyViolation: outcome.unserved ? 1 : Math.max(0, outcome.e2eLatencyMs - request.v27.deadlineMs) / request.v27.deadlineMs,
        costViolation: outcome.unserved ? 1 : Math.max(0, outcome.costGwei - request.v27.maxCostGwei) / request.v27.maxCostGwei,
        loadViolation: relay ? Math.max(0, relay.load - request.v27.maxLoad) / request.v27.maxLoad : 1,
        reliabilityShortfall: relay ? Math.max(0, request.v27.requiredReliability - relay.reliability) : 1,
        securityShortfall: relay ? Math.max(0, request.v27.requiredSecurity - relay.security) : 1 };
}

function emptyAccounting(workload) {
    return { rewards: [], costs: [], failureProbabilities: [], riskFailures: [], latencies: [], latencyViolations: [],
        securityScores: [], latencyScores: [], costScores: [], loadScores: [], reliabilityScores: [],
        costViolations: [], loadViolations: [], reliabilityShortfalls: [], securityShortfalls: [], totalCost: 0,
        unservedFlags: [], processed: 0, observedRequests: [], relaySequence: [], epochRows: [],
        constraints: workload.constraints };
}
function addEvaluation(a, request, choice, outcome, e) {
    a.rewards.push(e.reward); a.costs.push(outcome.costGwei); a.failureProbabilities.push(e.failureProbability);
    a.riskFailures.push(e.riskFailure); a.latencies.push(outcome.e2eLatencyMs); a.latencyViolations.push(e.latencyViolation);
    a.costViolations.push(e.costViolation); a.loadViolations.push(e.loadViolation);
    a.reliabilityShortfalls.push(e.reliabilityShortfall); a.securityShortfalls.push(e.securityShortfall);
    a.securityScores.push(e.securityScore); a.latencyScores.push(e.latencyScore); a.costScores.push(e.costScore);
    a.loadScores.push(e.loadScore); a.reliabilityScores.push(e.reliabilityScore);
    a.unservedFlags.push(Number(outcome.unserved));
    a.totalCost += outcome.costGwei; a.processed++; a.observedRequests.push(request);
    a.relaySequence.push(choice.relay?.name ?? "UNSERVED");
}
function penaltyMean(accounting, protocol) {
    const p = protocol.evaluation.terminalPenalties;
    return p.latencyViolationArea * mean(accounting.latencyViolations)
        + p.costViolationArea * mean(accounting.costViolations)
        + p.loadViolationArea * mean(accounting.loadViolations)
        + p.reliabilityShortfallArea * mean(accounting.reliabilityShortfalls)
        + p.securityShortfallArea * mean(accounting.securityShortfalls);
}
function endpoint(accounting, workload, protocol) {
    const p = protocol.evaluation.terminalPenalties, n = workload.requests.length;
    const riskTotal = accounting.riskFailures.reduce((sum, value) => sum + value, 0);
    const costOvershoot = Math.max(0, accounting.totalCost - workload.constraints.costBudgetGwei)
        / workload.constraints.costBudgetGwei;
    const riskExcess = Math.max(0, riskTotal - workload.constraints.riskBudget) / n;
    const constrainedUtility = mean(accounting.rewards) - p.costBudgetOvershoot * costOvershoot
        - p.riskBudgetExcess * riskExcess - penaltyMean(accounting, protocol);
    return { constrainedUtility, meanBaseUtility: mean(accounting.rewards),
        meanSecurityScore: mean(accounting.securityScores), meanLatencyScore: mean(accounting.latencyScores),
        meanCostScore: mean(accounting.costScores), meanLoadScore: mean(accounting.loadScores),
        meanReliabilityScore: mean(accounting.reliabilityScores),
        aggregateOperationalViolation: costOvershoot + riskExcess + mean(accounting.latencyViolations)
            + mean(accounting.costViolations) + mean(accounting.loadViolations)
            + mean(accounting.reliabilityShortfalls) + mean(accounting.securityShortfalls),
        costBudgetOvershoot: costOvershoot, riskBudgetExcess: riskExcess,
        meanLatencyViolation: mean(accounting.latencyViolations), meanCostViolation: mean(accounting.costViolations),
        meanLoadViolation: mean(accounting.loadViolations),
        meanReliabilityShortfall: mean(accounting.reliabilityShortfalls),
        meanSecurityShortfall: mean(accounting.securityShortfalls),
        latencyViolationRate: mean(accounting.latencyViolations.map(value => Number(value > 0))),
        costViolationRate: mean(accounting.costViolations.map(value => Number(value > 0))),
        loadViolationRate: mean(accounting.loadViolations.map(value => Number(value > 0))),
        reliabilityShortfallRate: mean(accounting.reliabilityShortfalls.map(value => Number(value > 0))),
        securityShortfallRate: mean(accounting.securityShortfalls.map(value => Number(value > 0))),
        successRate: 1 - mean(accounting.failureProbabilities),
        failureRate: mean(accounting.failureProbabilities), failureCount: accounting.failureProbabilities.reduce((sum, value) => sum + value, 0),
        unservedRate: mean(accounting.unservedFlags), unservedCount: accounting.unservedFlags.reduce((sum, value) => sum + value, 0),
        meanCostGwei: accounting.totalCost / n, meanE2eMs: mean(accounting.latencies),
        p50E2eMs: percentile(accounting.latencies, 0.50), p95E2eMs: percentile(accounting.latencies, 0.95),
        p99E2eMs: percentile(accounting.latencies, 0.99), maxE2eMs: Math.max(0, ...accounting.latencies) };
}

function contextDistance(left, right, protocol) {
    const fields = ["deadlineMs","maxCostGwei","requiredReliability","requiredSecurity","maxLoad","highValueFraction","payloadMultiplier"];
    const global = {};
    for (const field of fields) {
        const values = protocol.workload.regimes.flatMap(regime => protocol.workload.contextRanges[regime][field] ?? []);
        global[field] = [Math.min(...values), Math.max(...values)];
    }
    return mean(fields.map(field => Math.abs(left[field] - right[field])
        / Math.max(1e-12, global[field][1] - global[field][0])));
}

function rewritePrototype(source, context, index, startTime, spacing) {
    const highValue = index / 100 < context.highValueFraction;
    const requiredSecurity = highValue ? clamp(context.requiredSecurity + 0.0004, 0, 0.9995)
        : context.requiredSecurity;
    return { ...source, arrivalTimeMs: startTime + spacing * (index + 1),
        payloadKb: Math.max(1, Math.round(32 * context.payloadMultiplier)),
        securityRequirement: requiredSecurity,
        relays: source.relays.map(relay => ({ ...relay, telemetryTimestampMs: startTime + spacing * (index + 1) })),
        v27: { epochIndex: context.epochIndex, highValue, riskValue: highValue ? 1 : context.highValueFraction * 0.35,
            deadlineMs: highValue ? Math.round(context.deadlineMs * 0.9) : context.deadlineMs,
            maxCostGwei: highValue ? context.maxCostGwei * 1.12 : context.maxCostGwei,
            requiredReliability: highValue ? clamp(context.requiredReliability + 0.0004, 0, 0.9995) : context.requiredReliability,
            requiredSecurity,
            maxLoad: highValue ? Math.max(0.35, context.maxLoad * 0.95) : context.maxLoad,
            regimeLabel: context.regimeLabel } };
}

function evaluateCandidateRequests({ requests, currentWeights, targetWeights, queue, protocol, expected = true }) {
    const weights = moveTowardWeights(currentWeights, targetWeights,
        protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
    const localQueue = { ...queue }; const evaluations = [];
    for (const request of requests) {
        const choice = chooseRelayV2(request, weights, localQueue, { routing: protocol.routing, telemetryStalenessMs: 10000 });
        const outcome = predictOutcomeV2(request, choice, localQueue);
        if (choice.relay) localQueue[choice.relay.name] = outcome.completionTimeMs;
        evaluations.push(requestEvaluation(request, choice, outcome, protocol, expected));
    }
    return mean(evaluations.map(item => item.reward)) - protocol.evaluation.terminalPenalties.latencyViolationArea
        * mean(evaluations.map(item => item.latencyViolation))
        - protocol.evaluation.terminalPenalties.costViolationArea * mean(evaluations.map(item => item.costViolation))
        - protocol.evaluation.terminalPenalties.loadViolationArea * mean(evaluations.map(item => item.loadViolation))
        - protocol.evaluation.terminalPenalties.reliabilityShortfallArea * mean(evaluations.map(item => item.reliabilityShortfall))
        - protocol.evaluation.terminalPenalties.securityShortfallArea * mean(evaluations.map(item => item.securityShortfall));
}

function bestTarget({ candidateTargets, currentWeights, requests, queue, protocol }) {
    const unique = new Map([[currentWeights.map(value => value.toFixed(9)).join("|"), currentWeights]]);
    for (const target of candidateTargets) unique.set(target.map(value => value.toFixed(9)).join("|"), target);
    let best = { target: currentWeights, score: -Infinity, movement: 0 };
    for (const target of unique.values()) {
        const score = evaluateCandidateRequests({ requests, currentWeights, targetWeights: target, queue, protocol });
        const movement = target.reduce((sum, value, index) => sum + Math.abs(value - currentWeights[index]), 0);
        if (score > best.score + 1e-12 || (Math.abs(score - best.score) <= 1e-12 && movement < best.movement)) {
            best = { target, score, movement };
        }
    }
    return best;
}

function causalOptimizer(context) {
    const historyCount = context.workload.epochRequests * context.protocol.governance.causalHistoryEpochs;
    const history = context.accounting.observedRequests.slice(-historyCount);
    if (!history.length) return context.currentWeights;
    const last = context.lastRequest;
    const deltas = history.slice(1).map((request, index) => request.arrivalTimeMs - history[index].arrivalTimeMs);
    const spacing = Math.max(1, mean(deltas) * context.nextContext.arrivalSpacingMultiplier);
    const prototypes = Array.from({ length: context.workload.epochRequests }, (_, index) =>
        rewritePrototype(history[index % history.length], context.nextContext, index, last.arrivalTimeMs, spacing));
    return bestTarget({ candidateTargets: context.candidates, currentWeights: context.currentWeights,
        requests: prototypes, queue: context.queue, protocol: context.protocol }).target;
}

function expectedWitnessOptimizer(context) {
    const start = (context.epochIndex + 1) * context.workload.epochRequests;
    const requests = context.workload.requests.slice(start, start + context.workload.epochRequests);
    return bestTarget({ candidateTargets: context.candidates, currentWeights: context.currentWeights,
        requests, queue: context.queue, protocol: context.protocol }).target;
}

// A deliberately simple causal adaptive baseline. It observes only the just
// completed epoch, exponentiates the five MAUT coordinates in proportion to
// their measured constraint deficits, projects back to the same bounded
// simplex, and is activated on the next epoch like every other controller.
// It is a comparator, not an input to CHARON or a teacher for the frozen actor.
function onlineMirrorDescentTarget(context) {
    const count = context.workload.epochRequests;
    const recentMean = key => mean(context.accounting[key].slice(-count));
    const deficits = [recentMean("securityShortfalls"), recentMean("latencyViolations"),
        recentMean("costViolations"), recentMean("loadViolations"),
        recentMean("reliabilityShortfalls")];
    const center = mean(deficits);
    const eta = context.protocol.governance.onlineMirrorDescentEta ?? 2;
    const raw = context.currentWeights.map((weight, index) =>
        weight * Math.exp(eta * (deficits[index] - center)));
    return projectWeights(raw, context.protocol.weightSpace);
}

function controllerDecision(type, delay, context) {
    const { protocol, epochIndex, currentContext, nextContext, controllerState } = context;
    if (type === "causal_mpc") return { target: causalOptimizer(context), delay: 0 };
    if (type === "expected_witness") return { target: expectedWitnessOptimizer(context), delay: 0 };
    if (type === "online_mirror_descent") return { target: onlineMirrorDescentTarget(context), delay: 0 };
    const changed = contextDistance(currentContext, nextContext, protocol)
        >= protocol.governance.eventTriggerNormalizedContextDistance;
    if (type === "zero_delay_governance") return changed ? { target: causalOptimizer(context), delay: 0 } : null;
    if (type === "periodic_governance") {
        const due = (epochIndex + 1) % protocol.governance.periodicProposalIntervalEpochs === 0;
        return due ? { target: causalOptimizer(context), delay } : null;
    }
    if (type === "event_governance") {
        if (!changed) return null;
        controllerState.eventsTriggered = (controllerState.eventsTriggered ?? 0) + 1;
        return { target: causalOptimizer(context), delay };
    }
    throw new RangeError(`Unknown V2.7 controller ${type}`);
}

// Fast path for fixed-weight baselines. It uses the identical routing,
// outcome, utility, and terminal-penalty functions as simulateV27Policy but
// deliberately omits epoch/controller traces that a static policy cannot use.
function simulateStaticV27Endpoint({ protocol, workload, weights }) {
    const accounting = emptyAccounting(workload); const queue = {};
    for (const request of workload.requests) {
        const choice = chooseRelayV2(request, weights, queue, {
            routing: protocol.routing, telemetryStalenessMs: 10000,
        });
        const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
        const outcome = executeRouteV2(request, choice, queue, draw);
        addEvaluation(accounting, request, choice, outcome,
            requestEvaluation(request, choice, outcome, protocol, false));
    }
    return endpoint(accounting, workload, protocol);
}

function simulateV27Policy({ protocol, workload, policyName, initialWeights, controllerType = null,
    delayEpochs = 0, candidates = [] }) {
    const accounting = emptyAccounting(workload); const queue = {}; let weights = [...initialWeights];
    let pending = null; const state = {}; let epochStart = 0; let actionChanges = 0; let proposals = 0; let activations = 0;
    for (let epochIndex = 0; epochIndex < workload.contexts.length; epochIndex++) {
        if (pending && pending.activateEpoch <= epochIndex) {
            const next = moveTowardWeights(weights, pending.target, protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
            if (next.some((value, index) => Math.abs(value - weights[index]) > 1e-9)) actionChanges++;
            weights = next; pending = null; activations++;
        }
        const start = epochIndex * workload.epochRequests;
        const end = Math.min(workload.requests.length, start + workload.epochRequests);
        const relayStart = accounting.relaySequence.length;
        for (let index = start; index < end; index++) {
            const request = workload.requests[index];
            const choice = chooseRelayV2(request, weights, queue, { routing: protocol.routing, telemetryStalenessMs: 10000 });
            const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
            const outcome = executeRouteV2(request, choice, queue, draw);
            addEvaluation(accounting, request, choice, outcome, requestEvaluation(request, choice, outcome, protocol, false));
        }
        const slice = key => accounting[key].slice(epochStart);
        const epochAccounting = { rewards: slice("rewards"), latencyViolations: slice("latencyViolations"),
            costViolations: slice("costViolations"), loadViolations: slice("loadViolations"),
            reliabilityShortfalls: slice("reliabilityShortfalls"), securityShortfalls: slice("securityShortfalls") };
        const epochScore = mean(epochAccounting.rewards) - penaltyMean(epochAccounting, protocol);
        const row = { epoch: epochIndex, regimeLabel: workload.contexts[epochIndex].regimeLabel,
            appliedWeights: [...weights], epochScore,
            relaySequence: accounting.relaySequence.slice(relayStart), proposalTarget: null, proposalDelay: null,
            pendingActivationEpoch: pending?.activateEpoch ?? null };
        if (controllerType && epochIndex + 1 < workload.contexts.length && !pending) {
            const decision = controllerDecision(controllerType, delayEpochs, { protocol, workload, epochIndex,
                currentContext: workload.contexts[epochIndex], nextContext: workload.contexts[epochIndex + 1],
                currentWeights: weights, accounting, queue: { ...queue }, lastRequest: workload.requests[end - 1],
                candidates, controllerState: state });
            if (decision) {
                pending = { target: [...decision.target], activateEpoch: epochIndex + 1 + decision.delay };
                row.proposalTarget = [...decision.target]; row.proposalDelay = decision.delay;
                row.pendingActivationEpoch = pending.activateEpoch; proposals++;
            }
        }
        accounting.epochRows.push(row); epochStart = accounting.processed;
    }
    return { policy: policyName, ...endpoint(accounting, workload, protocol), finalWeights: weights,
        epochRows: accounting.epochRows, relaySequence: accounting.relaySequence,
        proposals, activations, actionChanges, actionChangeRate: actionChanges / Math.max(1, workload.contexts.length - 1) };
}

function relaySelectionDisagreement(sequences) {
    if (sequences.length < 2) return 0; const rates = [];
    for (let left = 0; left < sequences.length; left++) for (let right = left + 1; right < sequences.length; right++) {
        let different = 0; for (let i = 0; i < sequences[left].length; i++) if (sequences[left][i] !== sequences[right][i]) different++;
        rates.push(different / sequences[left].length);
    }
    return mean(rates);
}

function paretoAudit(workload) {
    const frontierCounts = []; const dominatedCounts = [];
    for (const request of workload.requests) {
        const relays = request.relays; const dominated = new Set();
        for (let i = 0; i < relays.length; i++) for (let j = 0; j < relays.length; j++) if (i !== j) {
            const a = relays[j], b = relays[i];
            const noWorse = a.security >= b.security && a.reliability >= b.reliability && a.latencyMs <= b.latencyMs
                && a.gasGwei <= b.gasGwei && a.load <= b.load && a.capacity >= b.capacity;
            const strict = a.security > b.security || a.reliability > b.reliability || a.latencyMs < b.latencyMs
                || a.gasGwei < b.gasGwei || a.load < b.load || a.capacity > b.capacity;
            if (noWorse && strict) dominated.add(i);
        }
        dominatedCounts.push(dominated.size); frontierCounts.push(relays.length - dominated.size);
    }
    return { meanFrontierRelays: mean(frontierCounts), meanDominatedRelays: mean(dominatedCounts),
        minimumFrontierRelays: Math.min(...frontierCounts), maximumFrontierRelays: Math.max(...frontierCounts) };
}

module.exports = { validateV27Protocol, scheduleRegimes, generateContexts, applyRelayProfile, generateV27Workload,
    requestEvaluation, emptyAccounting, addEvaluation, endpoint, contextDistance, rewritePrototype,
    evaluateCandidateRequests, bestTarget,
    causalOptimizer, expectedWitnessOptimizer, onlineMirrorDescentTarget,
    simulateStaticV27Endpoint, simulateV27Policy, relaySelectionDisagreement, paretoAudit };
