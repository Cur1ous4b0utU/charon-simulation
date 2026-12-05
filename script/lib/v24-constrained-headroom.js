"use strict";

const seedrandom = require("seedrandom");
const { projectWeights } = require("./maut");
const { generateScenario1V2Workload } = require("./scenario1-v2-workload");
const {
    chooseRelayV2,
    predictOutcomeV2,
    executeRouteV2,
    realizedRewardV2,
    expectedOneStepRewardV2,
} = require("./scenario1-v2");

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function mean(values) { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0; }
function percentile(values, p) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * p;
    const lower = Math.floor(position); const upper = Math.ceil(position);
    if (lower === upper) return sorted[lower];
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function validateProtocol(protocol) {
    if (!protocol || protocol.protocolVersion !== "2.4.0-gate-a-development") {
        throw new Error("Expected the locked V2.4 Gate A protocol");
    }
    const governance = protocol.seedGovernance;
    const groups = [governance.staticBaselineTuningSeeds, governance.developmentGateSeeds,
        governance.lockedFinalSeeds, governance.lockedValidationSeeds];
    const all = groups.flat();
    if (new Set(all).size !== all.length) throw new Error("V2.4 seed groups must be disjoint");
    if (protocol.timing.activationDelayEpochs !== 1 || protocol.timing.fastLoopBlocksOnController) {
        throw new Error("V2.4 requires non-blocking routing and one-epoch causal activation");
    }
}

function epochContract(rng, family, base, epochIndex) {
    const wave = [0.92, 1.12, 0.78, 1.22, 0.86][epochIndex % 5];
    const highValueFraction = clamp(0.12 + 0.68 * rng(), 0.05, 0.90);
    let deadlineMs = base.deadlineBaseMs;
    let reliabilityTarget = base.reliabilityTargetBase;
    let payloadMultiplier = 0.9 + 0.45 * rng();
    if (family === "cost_budget") payloadMultiplier *= 1.15 + 0.35 * rng();
    if (family === "failure_budget") reliabilityTarget += 0.001 + 0.002 * rng();
    if (family === "sla_mix") {
        deadlineMs *= wave;
        reliabilityTarget += highValueFraction * 0.003;
    }
    if (family === "joint_constraints") {
        deadlineMs *= wave;
        reliabilityTarget += highValueFraction * 0.003;
        payloadMultiplier *= 1.05 + 0.30 * rng();
    }
    return {
        epochIndex,
        deadlineMs: Math.round(clamp(deadlineMs, 210, 520)),
        reliabilityTarget: Number(clamp(reliabilityTarget, 0.985, 0.999).toFixed(6)),
        highValueFraction: Number(highValueFraction.toFixed(6)),
        payloadMultiplier: Number(payloadMultiplier.toFixed(6)),
        regimeLabel: family,
    };
}

function buildConstrainedWorkload(protocol, seed, family, transactions = protocol.workload.transactions,
    epochRequests = protocol.workload.epochRequests) {
    validateProtocol(protocol);
    const baseConstraint = protocol.workload.familyConstraints[family];
    if (!baseConstraint) throw new RangeError(`Unknown V2.4 workload family ${family}`);
    if (!Number.isInteger(transactions) || transactions <= 0) throw new RangeError("transactions must be positive");
    if (!Number.isInteger(epochRequests) || epochRequests <= 0) throw new RangeError("epochRequests must be positive");
    const base = generateScenario1V2Workload(`${seed}:v24:${family}`, transactions);
    const rng = seedrandom(`${seed}:v24:${family}:contracts:v1`);
    const epochCount = Math.ceil(transactions / epochRequests);
    const contracts = Array.from({ length: epochCount }, (_, index) => epochContract(rng, family, baseConstraint, index));
    const requests = base.requests.map((request, index) => {
        const epochIndex = Math.floor(index / epochRequests);
        const contract = contracts[epochIndex];
        const highValue = rng() < contract.highValueFraction;
        return {
            ...request,
            payloadKb: Math.max(1, Math.round(request.payloadKb * contract.payloadMultiplier)),
            securityRequirement: highValue
                ? Math.max(request.securityRequirement, Number((0.992 + 0.005 * rng()).toFixed(6)))
                : request.securityRequirement,
            v24: {
                epochIndex,
                highValue,
                deadlineMs: highValue ? Math.round(contract.deadlineMs * 0.88) : contract.deadlineMs,
                reliabilityTarget: highValue
                    ? Number(clamp(contract.reliabilityTarget + 0.0015, 0, 0.9995).toFixed(6))
                    : contract.reliabilityTarget,
            },
        };
    });
    return {
        ...base,
        schemaVersion: 4,
        provenance: "SYNTHETIC_V24_CONSTRAINED_COMMON_OUTCOMES",
        family,
        epochRequests,
        contracts,
        constraints: {
            costBudgetGwei: baseConstraint.costBudgetPerRequest * transactions,
            costBudgetPerRequest: baseConstraint.costBudgetPerRequest,
            failureBudgetCount: baseConstraint.failureBudgetRate * transactions,
            failureBudgetRate: baseConstraint.failureBudgetRate,
        },
        requests,
    };
}

function moveTowardWeights(current, target, maxDelta, bounds) {
    const projectedTarget = projectWeights(target, bounds);
    const maxDifference = Math.max(...projectedTarget.map((value, index) => Math.abs(value - current[index])));
    if (maxDifference <= maxDelta + 1e-12) return projectedTarget;
    const alpha = maxDelta / maxDifference;
    const moved = current.map((value, index) => value + alpha * (projectedTarget[index] - value));
    // Both endpoints lie in a convex bounded simplex, so the interpolation is valid.
    return moved;
}

function emptyAccounting(workload) {
    return {
        rewards: [], costs: [], failureFlags: [], failures: 0, latencies: [], latencyAreas: [], reliabilityShortfalls: [],
        totalCost: 0, processed: 0, relaySequence: [], observedRequests: [], epochRows: [],
        constraints: workload.constraints,
    };
}

function addOutcome(accounting, request, choice, outcome, reward) {
    const failed = Number(Boolean(outcome.unserved || !outcome.success));
    const deadline = request.v24.deadlineMs;
    const latencyArea = outcome.unserved ? 1 : Math.max(0, outcome.e2eLatencyMs - deadline) / deadline;
    const reliabilityShortfall = Math.max(0, request.v24.reliabilityTarget - (failed ? 0 : 1));
    accounting.rewards.push(reward);
    accounting.costs.push(outcome.costGwei);
    accounting.totalCost += outcome.costGwei;
    accounting.failureFlags.push(failed);
    accounting.failures += failed;
    accounting.latencies.push(outcome.e2eLatencyMs);
    accounting.latencyAreas.push(latencyArea);
    accounting.reliabilityShortfalls.push(reliabilityShortfall);
    accounting.processed++;
    accounting.relaySequence.push(choice.relay?.name ?? "UNSERVED");
    accounting.observedRequests.push(request);
}

function constraintMetrics(accounting, workload, penalties) {
    const n = workload.requests.length;
    const costOvershootFraction = Math.max(0,
        accounting.totalCost - workload.constraints.costBudgetGwei) / workload.constraints.costBudgetGwei;
    const failureBudgetExcessRate = Math.max(0,
        accounting.failures - workload.constraints.failureBudgetCount) / n;
    const latencyViolationArea = mean(accounting.latencyAreas);
    const reliabilityShortfallArea = mean(accounting.reliabilityShortfalls);
    const constrainedUtility = mean(accounting.rewards)
        - penalties.costOvershootFraction * costOvershootFraction
        - penalties.failureBudgetExcessRate * failureBudgetExcessRate
        - penalties.latencyViolationArea * latencyViolationArea
        - penalties.reliabilityShortfallArea * reliabilityShortfallArea;
    return {
        constrainedUtility,
        meanBaseUtility: mean(accounting.rewards),
        costOvershootFraction,
        failureBudgetExcessRate,
        latencyViolationArea,
        reliabilityShortfallArea,
        aggregateOperationalViolation: costOvershootFraction + failureBudgetExcessRate
            + latencyViolationArea + reliabilityShortfallArea,
        successRate: 1 - accounting.failures / n,
        meanCostGwei: accounting.totalCost / n,
        p95E2eMs: percentile(accounting.latencies, 0.95),
    };
}

function epochSnapshot(accounting, startIndex) {
    const count = accounting.processed - startIndex;
    const costs = accounting.costs.slice(startIndex);
    const latencyAreas = accounting.latencyAreas.slice(startIndex);
    const shortfalls = accounting.reliabilityShortfalls.slice(startIndex);
    const epochFailures = accounting.failureFlags.slice(startIndex).reduce((sum, value) => sum + value, 0);
    return {
        count,
        meanCostGwei: mean(costs),
        failureRate: count ? epochFailures / count : 0,
        latencyViolationArea: mean(latencyAreas),
        reliabilityShortfallArea: mean(shortfalls),
    };
}

function simulatePolicy({ protocol, workload, policyName, initialWeights, decideTarget, candidates = [], initialControllerState = {} }) {
    const routingOptions = { routing: protocol.routing, telemetryStalenessMs: 10000 };
    const rewardConfig = protocol.utility;
    const accounting = emptyAccounting(workload);
    const nextAvailableAt = {};
    let weights = [...initialWeights];
    const controllerState = initialControllerState;
    let epochStartAccountingIndex = 0;
    for (let index = 0; index < workload.requests.length; index++) {
        const request = workload.requests[index];
        const choice = chooseRelayV2(request, weights, nextAvailableAt, routingOptions);
        const successDraw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
        const outcome = executeRouteV2(request, choice, nextAvailableAt, successDraw);
        const reward = realizedRewardV2(choice, outcome, rewardConfig);
        addOutcome(accounting, request, choice, outcome, reward);

        const closesEpoch = (index + 1) % workload.epochRequests === 0 || index === workload.requests.length - 1;
        if (!closesEpoch) continue;
        const epochIndex = request.v24.epochIndex;
        const lastEpoch = epochSnapshot(accounting, epochStartAccountingIndex);
        const row = {
            policy: policyName,
            epoch: epochIndex,
            startRequest: epochStartAccountingIndex + 1,
            endRequest: index + 1,
            appliedWeights: [...weights],
            constrainedUtilitySoFar: constraintMetrics(accounting, {
                ...workload, requests: workload.requests.slice(0, accounting.processed),
                constraints: {
                    ...workload.constraints,
                    costBudgetGwei: workload.constraints.costBudgetPerRequest * accounting.processed,
                    failureBudgetCount: workload.constraints.failureBudgetRate * accounting.processed,
                },
            }, protocol.constraintPenalties).constrainedUtility,
            lastEpoch,
            nextTargetWeights: null,
            nextAppliedWeights: null,
        };
        if (epochIndex + 1 < workload.contracts.length && decideTarget) {
            const target = decideTarget({
                protocol, workload, epochIndex, currentWeights: weights,
                accounting, nextAvailableAt: { ...nextAvailableAt }, lastRequest: request,
                lastEpoch, nextContract: workload.contracts[epochIndex + 1], controllerState, candidates,
            });
            const nextWeights = moveTowardWeights(weights, target,
                protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
            row.nextTargetWeights = [...target]; row.nextAppliedWeights = [...nextWeights];
            weights = nextWeights;
        }
        accounting.epochRows.push(row);
        epochStartAccountingIndex = accounting.processed;
    }
    return {
        policy: policyName,
        ...constraintMetrics(accounting, workload, protocol.constraintPenalties),
        finalWeights: weights,
        epochRows: accounting.epochRows,
        relaySequence: accounting.relaySequence,
    };
}

function simpleRuleTarget(context) {
    const { protocol, workload, accounting, nextContract } = context;
    const profiles = protocol.baselines.simpleProfiles;
    const progress = accounting.processed / workload.requests.length;
    const costProgress = accounting.totalCost / workload.constraints.costBudgetGwei;
    const failureProgress = accounting.failures / Math.max(workload.constraints.failureBudgetCount, 1e-9);
    if (failureProgress > progress + 0.05 || nextContract.reliabilityTarget >= 0.996) return profiles.reliability;
    if (costProgress > progress + 0.05) return profiles.cost;
    if (nextContract.deadlineMs <= 285) return profiles.latency;
    return profiles.hold;
}

function primalDualTarget(context) {
    const { protocol, workload, lastEpoch, controllerState } = context;
    const cfg = protocol.baselines.primalDual;
    controllerState.costDual = cfg.decay * (controllerState.costDual || 0)
        + cfg.stepSize * Math.max(0, lastEpoch.meanCostGwei / workload.constraints.costBudgetPerRequest - 1);
    controllerState.failureDual = cfg.decay * (controllerState.failureDual || 0)
        + cfg.stepSize * Math.max(0, lastEpoch.failureRate - workload.constraints.failureBudgetRate);
    controllerState.latencyDual = cfg.decay * (controllerState.latencyDual || 0)
        + cfg.stepSize * lastEpoch.latencyViolationArea;
    const base = protocol.baselines.tunedAcheronWeights;
    return projectWeights([
        base[0],
        base[1] + controllerState.latencyDual,
        base[2] + controllerState.costDual,
        base[3],
        base[4] + controllerState.failureDual * 10,
    ], protocol.weightSpace);
}

function expectedPrototypeScore(context, target) {
    const { protocol, workload, currentWeights, accounting, nextAvailableAt, lastRequest, nextContract } = context;
    const weights = moveTowardWeights(currentWeights, target,
        protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
    const queue = { ...nextAvailableAt };
    const prototypeCount = Math.min(20, workload.epochRequests);
    const spacingMs = 195.5;
    let expectedReward = 0; let expectedCost = 0; let expectedFailures = 0;
    let latencyArea = 0; let reliabilityShortfall = 0;
    for (let i = 0; i < prototypeCount; i++) {
        const highValue = i / prototypeCount < nextContract.highValueFraction;
        const request = {
            ...lastRequest,
            txId: `oracle_prototype_${i + 1}`,
            arrivalTimeMs: lastRequest.arrivalTimeMs + spacingMs * (i + 1),
            payloadKb: Math.max(1, Math.round(33 * nextContract.payloadMultiplier)),
            securityRequirement: highValue ? 0.995 : 0.990,
            relays: lastRequest.relays.map(relay => ({ ...relay })),
            v24: {
                epochIndex: lastRequest.v24.epochIndex + 1,
                highValue,
                deadlineMs: highValue ? Math.round(nextContract.deadlineMs * 0.88) : nextContract.deadlineMs,
                reliabilityTarget: highValue
                    ? clamp(nextContract.reliabilityTarget + 0.0015, 0, 0.9995)
                    : nextContract.reliabilityTarget,
            },
        };
        const choice = chooseRelayV2(request, weights, queue, {
            routing: protocol.routing,
            observationTimeMs: request.arrivalTimeMs,
            telemetryStalenessMs: 10000,
        });
        const outcome = predictOutcomeV2(request, choice, queue);
        if (choice.relay) queue[choice.relay.name] = outcome.completionTimeMs;
        expectedReward += expectedOneStepRewardV2(choice, outcome, protocol.utility);
        expectedCost += outcome.costGwei;
        const failureProbability = outcome.unserved ? 1 : outcome.expectedFailureProbability;
        expectedFailures += failureProbability;
        latencyArea += outcome.unserved ? 1 : Math.max(0, outcome.e2eLatencyMs - request.v24.deadlineMs) / request.v24.deadlineMs;
        reliabilityShortfall += Math.max(0, request.v24.reliabilityTarget - (1 - failureProbability));
    }
    const meanCost = expectedCost / prototypeCount;
    const failureRate = expectedFailures / prototypeCount;
    const remaining = workload.requests.length - accounting.processed;
    const projectedCost = accounting.totalCost + meanCost * remaining;
    const projectedFailures = accounting.failures + failureRate * remaining;
    const costOvershoot = Math.max(0, projectedCost - workload.constraints.costBudgetGwei)
        / workload.constraints.costBudgetGwei;
    const failureExcess = Math.max(0, projectedFailures - workload.constraints.failureBudgetCount)
        / workload.requests.length;
    const penalties = protocol.constraintPenalties;
    return expectedReward / prototypeCount
        - penalties.costOvershootFraction * costOvershoot
        - penalties.failureBudgetExcessRate * failureExcess
        - penalties.latencyViolationArea * (latencyArea / prototypeCount)
        - penalties.reliabilityShortfallArea * (reliabilityShortfall / prototypeCount);
}

function causalOracleTarget(context) {
    let best = { score: Number.NEGATIVE_INFINITY, target: context.currentWeights };
    const unique = [...context.candidates, context.currentWeights];
    for (let index = 0; index < unique.length; index++) {
        const target = unique[index];
        const score = expectedPrototypeScore(context, target);
        if (score > best.score + 1e-12) best = { score, target };
    }
    return best.target;
}

function cloneAccounting(accounting) {
    return {
        rewards: [...accounting.rewards], costs: [...accounting.costs],
        failureFlags: [...accounting.failureFlags], failures: accounting.failures,
        latencies: [...accounting.latencies], latencyAreas: [...accounting.latencyAreas],
        reliabilityShortfalls: [...accounting.reliabilityShortfalls],
        totalCost: accounting.totalCost, processed: accounting.processed,
        relaySequence: [...accounting.relaySequence],
        observedRequests: [...(accounting.observedRequests || [])], epochRows: [],
        constraints: accounting.constraints,
    };
}

/**
 * Non-causal but feasible development oracle. For each possible target it
 * evaluates the complete realized remainder while preserving the current
 * queue, common outcome draws, one-epoch activation, bounded simplex and rate
 * limit. The winning constant-target continuation is a feasible witness, not
 * a mathematical upper bound on every possible dynamic policy.
 */
function hindsightPersistentTarget(context) {
    const { protocol, workload, currentWeights, accounting, nextAvailableAt, candidates, controllerState } = context;
    const unique = new Map();
    for (const target of [...candidates, currentWeights]) unique.set(target.map(value => value.toFixed(9)).join("|"), target);
    let best = { score: Number.NEGATIVE_INFINITY, target: currentWeights };
    let evaluated = 0;
    for (const target of unique.values()) {
        const local = cloneAccounting(accounting);
        const queue = { ...nextAvailableAt };
        let weights = moveTowardWeights(currentWeights, target,
            protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
        for (let index = accounting.processed; index < workload.requests.length; index++) {
            const request = workload.requests[index];
            const choice = chooseRelayV2(request, weights, queue, {
                routing: protocol.routing,
                telemetryStalenessMs: 10000,
            });
            const successDraw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
            const outcome = executeRouteV2(request, choice, queue, successDraw);
            addOutcome(local, request, choice, outcome, realizedRewardV2(choice, outcome, protocol.utility));
            const closesEpoch = (index + 1) % workload.epochRequests === 0 || index === workload.requests.length - 1;
            if (closesEpoch && index < workload.requests.length - 1) {
                weights = moveTowardWeights(weights, target,
                    protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
            }
        }
        const score = constraintMetrics(local, workload, protocol.constraintPenalties).constrainedUtility;
        const movement = target.reduce((sum, value, index) => sum + Math.abs(value - currentWeights[index]), 0);
        if (score > best.score + 1e-12 || (Math.abs(score - best.score) <= 1e-12 && movement < best.movement)) {
            best = { score, target, movement };
        }
        evaluated++;
        if (typeof controllerState.onHindsightProgress === "function"
            && (evaluated % 250 === 0 || evaluated === unique.size)) {
            controllerState.onHindsightProgress({
                epochIndex: context.epochIndex,
                evaluated,
                total: unique.size,
                bestScore: best.score,
            });
        }
    }
    controllerState.hindsightEvaluations = (controllerState.hindsightEvaluations || 0) + unique.size;
    controllerState.lastHindsightScore = best.score;
    return best.target;
}

function expectedContinuationScore(context, target) {
    const { protocol, workload, currentWeights, accounting, nextAvailableAt } = context;
    const queue = { ...nextAvailableAt };
    let weights = moveTowardWeights(currentWeights, target,
        protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
    let rewardSum = accounting.rewards.reduce((sum, value) => sum + value, 0);
    let totalCost = accounting.totalCost;
    let expectedFailures = accounting.failures;
    let latencyAreaSum = accounting.latencyAreas.reduce((sum, value) => sum + value, 0);
    let reliabilityShortfallSum = accounting.reliabilityShortfalls.reduce((sum, value) => sum + value, 0);
    for (let index = accounting.processed; index < workload.requests.length; index++) {
        const request = workload.requests[index];
        const choice = chooseRelayV2(request, weights, queue, {
            routing: protocol.routing, telemetryStalenessMs: 10000,
        });
        const outcome = predictOutcomeV2(request, choice, queue);
        if (choice.relay) queue[choice.relay.name] = outcome.completionTimeMs;
        rewardSum += expectedOneStepRewardV2(choice, outcome, protocol.utility);
        totalCost += outcome.costGwei;
        const failureProbability = outcome.unserved ? 1 : outcome.expectedFailureProbability;
        expectedFailures += failureProbability;
        latencyAreaSum += outcome.unserved ? 1
            : Math.max(0, outcome.e2eLatencyMs - request.v24.deadlineMs) / request.v24.deadlineMs;
        reliabilityShortfallSum += Math.max(0,
            request.v24.reliabilityTarget - (1 - failureProbability));
        const closesEpoch = (index + 1) % workload.epochRequests === 0 || index === workload.requests.length - 1;
        if (closesEpoch && index < workload.requests.length - 1) {
            weights = moveTowardWeights(weights, target,
                protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
        }
    }
    const n = workload.requests.length;
    const penalties = protocol.constraintPenalties;
    return rewardSum / n
        - penalties.costOvershootFraction * Math.max(0,
            totalCost - workload.constraints.costBudgetGwei) / workload.constraints.costBudgetGwei
        - penalties.failureBudgetExcessRate * Math.max(0,
            expectedFailures - workload.constraints.failureBudgetCount) / n
        - penalties.latencyViolationArea * latencyAreaSum / n
        - penalties.reliabilityShortfallArea * reliabilityShortfallSum / n;
}

/**
 * Non-causal telemetry witness with outcome randomness integrated out. Future
 * request metadata and relay telemetry are visible, but successDrawByRelay is
 * never read. It isolates structural/telemetry headroom from outcome hindsight.
 */
function expectedTelemetryPersistentTarget(context) {
    const unique = new Map();
    for (const target of [...context.candidates, context.currentWeights]) {
        unique.set(target.map(value => value.toFixed(9)).join("|"), target);
    }
    let best = { score: Number.NEGATIVE_INFINITY, target: context.currentWeights, movement: 0 };
    let evaluated = 0;
    for (const target of unique.values()) {
        const score = expectedContinuationScore(context, target);
        const movement = target.reduce((sum, value, index) => sum + Math.abs(value - context.currentWeights[index]), 0);
        if (score > best.score + 1e-12
            || (Math.abs(score - best.score) <= 1e-12 && movement < best.movement)) {
            best = { score, target, movement };
        }
        evaluated++;
        if (typeof context.controllerState.onExpectedOracleProgress === "function"
            && (evaluated % 250 === 0 || evaluated === unique.size)) {
            context.controllerState.onExpectedOracleProgress({
                epochIndex: context.epochIndex, evaluated, total: unique.size, bestScore: best.score,
            });
        }
    }
    context.controllerState.lastExpectedTelemetryScore = best.score;
    return best.target;
}

function sampleStandardDeviation(values) {
    if (values.length < 2) return 0;
    const average = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}

function empiricalForecastBlockScore(context, target, samples) {
    const { protocol, workload, currentWeights, accounting, nextAvailableAt, nextContract } = context;
    const weights = moveTowardWeights(currentWeights, target,
        protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
    const queue = { ...nextAvailableAt };
    let rewardSum = 0; let expectedCost = 0; let expectedFailures = 0;
    let latencyArea = 0; let reliabilityShortfall = 0;
    const startTime = context.lastRequest.arrivalTimeMs;
    for (let i = 0; i < samples.length; i++) {
        const source = samples[i];
        const highValue = i / samples.length < nextContract.highValueFraction;
        const arrivalTimeMs = startTime + 195.5 * (i + 1);
        const request = {
            ...source,
            txId: `empirical_forecast_${i + 1}`,
            arrivalTimeMs,
            payloadKb: Math.max(1, Math.round(33 * nextContract.payloadMultiplier)),
            securityRequirement: highValue ? 0.995 : 0.990,
            relays: source.relays.map(relay => ({ ...relay, telemetryTimestampMs: arrivalTimeMs })),
            v24: {
                epochIndex: context.epochIndex + 1,
                highValue,
                deadlineMs: highValue ? Math.round(nextContract.deadlineMs * 0.88) : nextContract.deadlineMs,
                reliabilityTarget: highValue
                    ? clamp(nextContract.reliabilityTarget + 0.0015, 0, 0.9995)
                    : nextContract.reliabilityTarget,
            },
        };
        const choice = chooseRelayV2(request, weights, queue, {
            routing: protocol.routing, observationTimeMs: arrivalTimeMs, telemetryStalenessMs: 10000,
        });
        const outcome = predictOutcomeV2(request, choice, queue);
        if (choice.relay) queue[choice.relay.name] = outcome.completionTimeMs;
        rewardSum += expectedOneStepRewardV2(choice, outcome, protocol.utility);
        expectedCost += outcome.costGwei;
        const failureProbability = outcome.unserved ? 1 : outcome.expectedFailureProbability;
        expectedFailures += failureProbability;
        latencyArea += outcome.unserved ? 1
            : Math.max(0, outcome.e2eLatencyMs - request.v24.deadlineMs) / request.v24.deadlineMs;
        reliabilityShortfall += Math.max(0, request.v24.reliabilityTarget - (1 - failureProbability));
    }
    const count = samples.length;
    const remaining = workload.requests.length - accounting.processed;
    const projectedCost = accounting.totalCost + (expectedCost / count) * remaining;
    const projectedFailures = accounting.failures + (expectedFailures / count) * remaining;
    const penalties = protocol.constraintPenalties;
    return rewardSum / count
        - penalties.costOvershootFraction * Math.max(0,
            projectedCost - workload.constraints.costBudgetGwei) / workload.constraints.costBudgetGwei
        - penalties.failureBudgetExcessRate * Math.max(0,
            projectedFailures - workload.constraints.failureBudgetCount) / workload.requests.length
        - penalties.latencyViolationArea * latencyArea / count
        - penalties.reliabilityShortfallArea * reliabilityShortfall / count;
}

/**
 * Causal safe-policy-improvement controller. It uses only already observed
 * telemetry and changes target only when the uncertainty-adjusted candidate
 * score clears the exact-hold score by a frozen development-tuned margin.
 */
function safeEmpiricalMpcTarget(context) {
    const cfg = context.controllerState.empiricalConfig;
    if (!cfg) throw new Error("safe empirical MPC requires controllerState.empiricalConfig");
    const history = (context.accounting.observedRequests || []).slice(-cfg.windowRequests);
    if (!history.length) return context.currentWeights;
    const blockCount = Math.max(1, Math.min(cfg.ensembleBlocks, history.length));
    const blocks = Array.from({ length: blockCount }, (_, block) => {
        const start = Math.floor(block * history.length / blockCount);
        const end = Math.floor((block + 1) * history.length / blockCount);
        return history.slice(start, Math.max(start + 1, end));
    });
    const unique = new Map();
    for (const target of [...context.candidates, context.currentWeights]) {
        unique.set(target.map(value => value.toFixed(9)).join("|"), target);
    }
    const evaluate = target => {
        const scores = blocks.map(samples => empiricalForecastBlockScore(context, target, samples));
        const average = mean(scores);
        return { average, conservative: average - cfg.riskPenalty * sampleStandardDeviation(scores) };
    };
    const hold = evaluate(context.currentWeights);
    let best = { target: context.currentWeights, ...hold, movement: 0 };
    for (const target of unique.values()) {
        const score = evaluate(target);
        const movement = target.reduce((sum, value, index) => sum + Math.abs(value - context.currentWeights[index]), 0);
        if (score.conservative > best.conservative + 1e-12
            || (Math.abs(score.conservative - best.conservative) <= 1e-12 && movement < best.movement)) {
            best = { target, ...score, movement };
        }
    }
    context.controllerState.empiricalDecisions = (context.controllerState.empiricalDecisions || 0) + 1;
    if (best.conservative < hold.conservative + cfg.improvementMargin) {
        context.controllerState.empiricalHolds = (context.controllerState.empiricalHolds || 0) + 1;
        return context.currentWeights;
    }
    return best.target;
}

module.exports = {
    validateProtocol,
    buildConstrainedWorkload,
    moveTowardWeights,
    constraintMetrics,
    simulatePolicy,
    simpleRuleTarget,
    primalDualTarget,
    causalOracleTarget,
    expectedPrototypeScore,
    hindsightPersistentTarget,
    expectedContinuationScore,
    expectedTelemetryPersistentTarget,
    safeEmpiricalMpcTarget,
};
