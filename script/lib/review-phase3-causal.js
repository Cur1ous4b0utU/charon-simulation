"use strict";

const { chooseRelayV2, predictOutcomeV2, executeRouteV2 } = require("./scenario1-v2");
const { moveTowardWeights } = require("./v24-constrained-headroom");
const {
    requestEvaluation, emptyAccounting, addEvaluation, endpoint, rewritePrototype,
} = require("./v27-governance-gate0");

function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}
function weightKey(weights) { return weights.map(value => value.toFixed(9)).join("|"); }

function buildCausalPrototypes(context) {
    const historyCount = context.workload.epochRequests * context.protocol.governance.causalHistoryEpochs;
    const history = context.accounting.observedRequests.slice(-historyCount);
    if (!history.length) return [];
    const deltas = history.slice(1).map((request, index) => request.arrivalTimeMs - history[index].arrivalTimeMs);
    const spacing = Math.max(1, mean(deltas) * context.nextContext.arrivalSpacingMultiplier);
    return Array.from({ length: context.workload.epochRequests }, (_, index) =>
        rewritePrototype(history[index % history.length], context.nextContext, index,
            context.lastRequest.arrivalTimeMs, spacing));
}

function expectedBatch({ requests, currentWeights, targetWeights, queue, protocol }) {
    const weights = moveTowardWeights(currentWeights, targetWeights,
        protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
    const localQueue = { ...queue }; const rows = [];
    for (const request of requests) {
        const choice = chooseRelayV2(request, weights, localQueue,
            { routing: protocol.routing, telemetryStalenessMs: 10000 });
        const outcome = predictOutcomeV2(request, choice, localQueue);
        if (choice.relay) localQueue[choice.relay.name] = outcome.completionTimeMs;
        rows.push({ request, choice, outcome,
            evaluation: requestEvaluation(request, choice, outcome, protocol, true) });
    }
    return { weights, rows };
}

function projectedAccounting(accounting, batch, remainingRequests) {
    const projected = {};
    for (const [key, value] of Object.entries(accounting)) projected[key] = Array.isArray(value) ? [...value] : value;
    projected.epochRows = []; projected.observedRequests = [...accounting.observedRequests];
    projected.relaySequence = [...accounting.relaySequence];
    for (let index = 0; index < remainingRequests; index++) {
        const row = batch.rows[index % batch.rows.length];
        addEvaluation(projected, row.request, row.choice, row.outcome, row.evaluation);
    }
    return projected;
}

function objectiveMatchedScore(context, targetWeights, prototypes = null) {
    const causalRequests = prototypes ?? buildCausalPrototypes(context);
    if (!causalRequests.length) return { score: -Infinity, weights: [...context.currentWeights],
        simulatedTransitions: 0, residualCostBudgetGwei: context.workload.constraints.costBudgetGwei,
        residualRiskBudget: context.workload.constraints.riskBudget };
    const batch = expectedBatch({ requests: causalRequests, currentWeights: context.currentWeights,
        targetWeights, queue: context.queue, protocol: context.protocol });
    const remaining = context.workload.requests.length - context.accounting.processed;
    const projected = projectedAccounting(context.accounting, batch, remaining);
    const projectedEndpoint = endpoint(projected, context.workload, context.protocol);
    const usedRisk = context.accounting.riskFailures.reduce((sum, value) => sum + value, 0);
    return { score: projectedEndpoint.constrainedUtility, weights: batch.weights,
        simulatedTransitions: causalRequests.length,
        residualCostBudgetGwei: context.workload.constraints.costBudgetGwei - context.accounting.totalCost,
        residualRiskBudget: context.workload.constraints.riskBudget - usedRisk,
        projectedCostBudgetOvershoot: projectedEndpoint.costBudgetOvershoot,
        projectedRiskBudgetExcess: projectedEndpoint.riskBudgetExcess,
        projectedOperationalViolation: projectedEndpoint.aggregateOperationalViolation };
}

function finiteProvenanceDecision(context, candidateTargets, prototypes = null) {
    const causalRequests = prototypes ?? buildCausalPrototypes(context);
    if (!causalRequests.length) return { target: [...context.currentWeights], evaluations: 0,
        simulatedTransitions: 0, elapsedNs: 0n };
    const unique = new Map([[weightKey(context.currentWeights), context.currentWeights]]);
    for (const target of candidateTargets) unique.set(weightKey(target), target);
    let best = { target: context.currentWeights, score: -Infinity, movement: 0 };
    const started = process.hrtime.bigint();
    for (const target of unique.values()) {
        const batch = expectedBatch({ requests: causalRequests, currentWeights: context.currentWeights,
            targetWeights: target, queue: context.queue, protocol: context.protocol });
        const evaluations = batch.rows.map(row => row.evaluation);
        const p = context.protocol.evaluation.terminalPenalties;
        const score = mean(evaluations.map(row => row.reward))
            - p.latencyViolationArea * mean(evaluations.map(row => row.latencyViolation))
            - p.costViolationArea * mean(evaluations.map(row => row.costViolation))
            - p.loadViolationArea * mean(evaluations.map(row => row.loadViolation))
            - p.reliabilityShortfallArea * mean(evaluations.map(row => row.reliabilityShortfall))
            - p.securityShortfallArea * mean(evaluations.map(row => row.securityShortfall));
        const movement = target.reduce((sum, value, index) => sum + Math.abs(value - context.currentWeights[index]), 0);
        if (score > best.score + 1e-12 || (Math.abs(score - best.score) <= 1e-12 && movement < best.movement)) {
            best = { target, score, movement };
        }
    }
    const elapsedNs = process.hrtime.bigint() - started;
    return { ...best, evaluations: unique.size, simulatedTransitions: unique.size * causalRequests.length, elapsedNs };
}

function transferNeighbors(weights, currentWeights, step, space, maxDelta) {
    const low = currentWeights.map(value => Math.max(space.min, value - maxDelta));
    const high = currentWeights.map(value => Math.min(space.max, value + maxDelta));
    const rows = [];
    for (let from = 0; from < weights.length; from++) for (let to = 0; to < weights.length; to++) {
        if (from === to || weights[from] - step < low[from] - 1e-9 || weights[to] + step > high[to] + 1e-9) continue;
        const next = [...weights]; next[from] -= step; next[to] += step; rows.push(next);
    }
    return rows;
}

function objectiveMatchedDecision(context, options = {}, prototypes = null) {
    const requests = prototypes ?? buildCausalPrototypes(context);
    if (!requests.length) return { target: [...context.currentWeights], evaluations: 0,
        simulatedTransitions: 0, elapsedNs: 0n };
    const evaluationBudget = options.evaluationBudget ?? Infinity;
    const wallBudgetNs = options.wallBudgetNs == null ? null : BigInt(options.wallBudgetNs);
    const steps = options.steps ?? [2, 1, 0.5, 0.25];
    const cache = new Map(); const started = process.hrtime.bigint();
    let evaluations = 0; let maximumEvaluationNs = 0n;
    function evaluate(weights) {
        const key = weightKey(weights);
        if (cache.has(key)) return cache.get(key);
        if (evaluations >= evaluationBudget) return null;
        const elapsed = process.hrtime.bigint() - started;
        // Candidate evaluations are non-preemptible. Reserve 125% of the
        // slowest observed evaluation before starting another so the measured
        // finite-MPC deadline is respected rather than knowingly overshot.
        if (wallBudgetNs !== null && evaluations > 0
            && elapsed + (maximumEvaluationNs * 5n) / 4n >= wallBudgetNs) return null;
        const evaluationStarted = process.hrtime.bigint();
        const result = objectiveMatchedScore(context, weights, requests);
        const evaluationNs = process.hrtime.bigint() - evaluationStarted;
        if (evaluationNs > maximumEvaluationNs) maximumEvaluationNs = evaluationNs;
        evaluations++; cache.set(key, result); return result;
    }
    let best = evaluate(context.currentWeights);
    outer: for (const step of steps) {
        let improved = true;
        while (improved) {
            improved = false; let candidateBest = best;
            for (const neighbor of transferNeighbors(best.weights, context.currentWeights, step,
                context.protocol.weightSpace, context.protocol.weightSpace.maxCoordinateDeltaPerEpoch)) {
                const candidate = evaluate(neighbor);
                if (!candidate) break outer;
                const movement = candidate.weights.reduce((sum, value, index) =>
                    sum + Math.abs(value - context.currentWeights[index]), 0);
                const incumbentMovement = candidateBest.weights.reduce((sum, value, index) =>
                    sum + Math.abs(value - context.currentWeights[index]), 0);
                if (candidate.score > candidateBest.score + 1e-12
                    || (Math.abs(candidate.score - candidateBest.score) <= 1e-12 && movement < incumbentMovement)) {
                    candidateBest = candidate; improved = true;
                }
            }
            best = candidateBest;
        }
    }
    // The equal-transition comparator is protocol-locked to the finite MPC's
    // actual candidate-evaluation budget. A local search can exhaust its
    // unique neighborhood before that budget (for example at a simplex
    // boundary). Consume the residual budget with deterministic incumbent
    // reevaluations so accounting reflects real simulator work without
    // changing the frozen search trajectory or selected target.
    let paddingEvaluations = 0;
    if (Number.isFinite(evaluationBudget) && best !== null) {
        while (evaluations < evaluationBudget) {
            objectiveMatchedScore(context, best.weights, requests);
            evaluations++;
            paddingEvaluations++;
        }
    }
    const elapsedNs = process.hrtime.bigint() - started;
    return { target: [...best.weights], score: best.score, evaluations,
        simulatedTransitions: evaluations * requests.length, elapsedNs,
        paddingEvaluations,
        residualCostBudgetGwei: best.residualCostBudgetGwei, residualRiskBudget: best.residualRiskBudget,
        projectedCostBudgetOvershoot: best.projectedCostBudgetOvershoot,
        projectedRiskBudgetExcess: best.projectedRiskBudgetExcess };
}

function simulateInstrumentedPolicy({ protocol, workload, policyName, initialWeights, candidateTargets = [],
    finiteBudgets = null, objectiveMode = null, objectiveSteps = [2, 1, 0.5, 0.25] }) {
    const accounting = emptyAccounting(workload); const queue = {}; let weights = [...initialWeights];
    const decisions = []; let decisionIndex = 0;
    for (let epochIndex = 0; epochIndex < workload.contexts.length; epochIndex++) {
        const start = epochIndex * workload.epochRequests;
        const end = Math.min(workload.requests.length, start + workload.epochRequests);
        for (let index = start; index < end; index++) {
            const request = workload.requests[index];
            const choice = chooseRelayV2(request, weights, queue,
                { routing: protocol.routing, telemetryStalenessMs: 10000 });
            const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
            const outcome = executeRouteV2(request, choice, queue, draw);
            addEvaluation(accounting, request, choice, outcome,
                requestEvaluation(request, choice, outcome, protocol, false));
        }
        if (epochIndex + 1 >= workload.contexts.length || policyName === "continuous_static") continue;
        const context = { protocol, workload, epochIndex, currentContext: workload.contexts[epochIndex],
            nextContext: workload.contexts[epochIndex + 1], currentWeights: weights, accounting,
            queue: { ...queue }, lastRequest: workload.requests[end - 1] };
        const prototypes = buildCausalPrototypes(context); let result;
        if (policyName === "finite_causal_mpc") {
            result = finiteProvenanceDecision(context, candidateTargets, prototypes);
        } else if (objectiveMode === "equal_transitions") {
            result = objectiveMatchedDecision(context,
                { evaluationBudget: finiteBudgets[decisionIndex].evaluations, steps: objectiveSteps }, prototypes);
        } else if (objectiveMode === "equal_wall") {
            const wallBudget = finiteBudgets[decisionIndex].elapsedNs
                ?? finiteBudgets[decisionIndex].latencyNs;
            result = objectiveMatchedDecision(context,
                { wallBudgetNs: wallBudget, steps: objectiveSteps }, prototypes);
        } else throw new RangeError(`Unknown instrumented policy ${policyName}`);
        weights = moveTowardWeights(weights, result.target,
            protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
        decisions.push({ decisionIndex, epochIndex, policy: policyName, appliedWeights: [...weights],
            targetWeights: [...result.target], score: result.score ?? null, evaluations: result.evaluations,
            simulatedTransitions: result.simulatedTransitions, latencyNs: Number(result.elapsedNs),
            paddingEvaluations: result.paddingEvaluations ?? 0,
            latencyMs: Number(result.elapsedNs) / 1e6,
            referenceBudgetNs: finiteBudgets?.[decisionIndex] == null ? null
                : Number(finiteBudgets[decisionIndex].elapsedNs ?? finiteBudgets[decisionIndex].latencyNs),
            residualCostBudgetGwei: result.residualCostBudgetGwei ?? null,
            residualRiskBudget: result.residualRiskBudget ?? null,
            projectedCostBudgetOvershoot: result.projectedCostBudgetOvershoot ?? null,
            projectedRiskBudgetExcess: result.projectedRiskBudgetExcess ?? null });
        decisionIndex++;
    }
    const result = endpoint(accounting, workload, protocol);
    return { policy: policyName, ...result, finalWeights: weights, decisions,
        relaySequence: [...accounting.relaySequence],
        decisionCount: decisions.length,
        objectiveEvaluations: decisions.reduce((sum, row) => sum + row.evaluations, 0),
        simulatorTransitions: decisions.reduce((sum, row) => sum + row.simulatedTransitions, 0),
        meanDecisionLatencyMs: mean(decisions.map(row => row.latencyMs)),
        p95DecisionLatencyMs: percentile(decisions.map(row => row.latencyMs), 0.95) };
}

function percentile(values, p) {
    if (!values.length) return 0; const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * p; const low = Math.floor(position); const high = Math.ceil(position);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

module.exports = { buildCausalPrototypes, expectedBatch, objectiveMatchedScore,
    finiteProvenanceDecision, transferNeighbors, objectiveMatchedDecision, simulateInstrumentedPolicy };
