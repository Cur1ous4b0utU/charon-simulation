"use strict";

const { assertWeights } = require("./controller-v23");
const { rankEligibleRelaysV2, chooseRelayV2, executeRouteV2 } = require("./scenario1-v2");
const { emptyAccounting, addEvaluation, endpoint, requestEvaluation } = require("./v25-application-objectives");

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function standardDeviation(values) {
    if (values.length < 2) return 0;
    const average = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}
function normalize(value, range) { return clamp((value - range[0]) / (range[1] - range[0]), 0, 1); }
function sameVector(left, right, tolerance = 2e-4) {
    return left.length === right.length && left.every((value, index) => Math.abs(value - right[index]) <= tolerance);
}

function validateV26Config(config, v25Protocol) {
    if (!config || config.protocolVersion !== "2.6.0-centralized-sac-characterization") {
        throw new Error("Expected locked V2.6 centralized SAC protocol");
    }
    if (!v25Protocol || v25Protocol.protocolVersion !== "2.5.0-gate-a-development") {
        throw new Error("V2.6 must retain the locked V2.5 objective");
    }
    const governance = config.seedGovernance;
    const environmentGroups = [governance.environmentDevelopmentSeeds, governance.frozenDevelopmentGateSeeds,
        governance.lockedValidationSeeds, governance.lockedFinalSeeds];
    if (new Set(environmentGroups.flat()).size !== environmentGroups.flat().length) {
        throw new Error("V2.6 environment seed roles must be disjoint");
    }
    if (config.action.activationDelayEpochs !== 1 || config.action.criticAction !== "effective_applied_weights") {
        throw new Error("V2.6 requires one-epoch activation and effective-action critics");
    }
    const maxPossible = config.action.smoothingBeta * (config.action.bounds.max - config.action.bounds.min);
    if (maxPossible > config.action.maxCoordinateDeltaPerEpoch + 1e-12) {
        throw new Error("V2.6 smoothing would clip and invalidate the declared affine action density");
    }
    if (config.environment.stateDimension !== config.environment.stateLayout.length) {
        throw new Error("V2.6 state dimension/layout mismatch");
    }
}

function effectiveFromTarget(currentWeights, targetWeights, config) {
    assertWeights(currentWeights, config.action.bounds, "currentWeights");
    assertWeights(targetWeights, config.action.bounds, "targetWeights");
    const beta = config.action.smoothingBeta;
    const effectiveWeights = currentWeights.map((value, index) => value + beta * (targetWeights[index] - value));
    effectiveWeights[effectiveWeights.length - 1] += config.action.bounds.total
        - effectiveWeights.reduce((sum, value) => sum + value, 0);
    assertWeights(effectiveWeights, config.action.bounds, "effectiveWeights");
    const maxCoordinateChange = Math.max(...effectiveWeights.map((value, index) => Math.abs(value - currentWeights[index])));
    if (maxCoordinateChange > config.action.maxCoordinateDeltaPerEpoch + 1e-8) {
        throw new Error("Effective V2.6 action exceeds rate limit");
    }
    return { effectiveWeights, maxCoordinateChange };
}

class V26SacEnvironment {
    constructor({ config, v25Protocol, workload }) {
        validateV26Config(config, v25Protocol);
        if (!workload || workload.schemaVersion !== 5) throw new TypeError("A V2.5 workload is required");
        this.config = config; this.protocol = v25Protocol; this.workload = workload;
        this.initialWeights = [...config.environment.initialWeights];
        assertWeights(this.initialWeights, config.action.bounds, "V2.6 initial weights");
        this.epochCount = workload.contexts.length;
        if (this.epochCount < 2) throw new Error("V2.6 episodes require at least two epochs");
        this.reset();
    }

    reset() {
        this.accounting = emptyAccounting(this.workload); this.queue = {};
        this.weights = [...this.initialWeights]; this.completedEpoch = -1;
        this.decisionRows = []; this.initialUncontrolledContribution = 0; this.finalMetrics = null;
        const first = this._routeEpoch(0, this.weights);
        this.initialUncontrolledContribution = first.baseRewardContribution;
        return { state: this._state(), initialUncontrolledContribution: this.initialUncontrolledContribution };
    }

    _routeEpoch(epochIndex, appliedWeights) {
        const start = epochIndex * this.workload.epochRequests;
        const end = Math.min(this.workload.requests.length, start + this.workload.epochRequests);
        const rewardStart = this.accounting.rewards.length;
        for (let index = start; index < end; index++) {
            const request = this.workload.requests[index];
            const choice = chooseRelayV2(request, appliedWeights, this.queue, {
                routing: this.protocol.routing, telemetryStalenessMs: 10000,
            });
            const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
            const outcome = executeRouteV2(request, choice, this.queue, draw);
            addEvaluation(this.accounting, request, choice, outcome,
                requestEvaluation(request, choice, outcome, this.protocol, false));
        }
        this.completedEpoch = epochIndex;
        const epochRewards = this.accounting.rewards.slice(rewardStart);
        return { baseRewardContribution: epochRewards.reduce((sum, value) => sum + value, 0)
            / this.workload.requests.length, requests: end - start };
    }

    _state() {
        const cfg = this.config.environment.fixedNormalization;
        const requestIndex = Math.min(this.workload.requests.length - 1,
            (this.completedEpoch + 1) * this.workload.epochRequests - 1);
        const request = this.workload.requests[requestIndex];
        const observable = request.relays.filter(relay => relay.telemetryAvailable !== false);
        const rank = rankEligibleRelaysV2(request, this.weights, this.queue, {
            routing: this.protocol.routing, telemetryStalenessMs: 10000,
        });
        const scores = rank.ranked.map(item => item.score);
        const utilityGap = scores.length >= 2 ? scores[0] - scores[1] : scores[0] ?? 0;
        const serviceCapacity = observable.reduce((sum, relay) => sum
            + (relay.capacity > 0 ? relay.capacity * 1000 / Math.max(1, relay.latencyMs) : 0), 0);
        const nextEpoch = Math.min(this.epochCount - 1, this.completedEpoch + 1);
        const context = this.workload.contexts[nextEpoch]; const ranges = this.protocol.workload.contextRanges;
        const riskUsed = this.accounting.riskFailures.reduce((sum, value) => sum + value, 0);
        const telemetry = [
            normalize(mean(observable.map(relay => relay.security)), cfg.security),
            normalize(mean(observable.map(relay => relay.latencyMs)), cfg.latencyMs),
            normalize(standardDeviation(observable.map(relay => relay.latencyMs)), cfg.latencyDispersionMs),
            normalize(mean(observable.map(relay => relay.load)), cfg.load),
            observable.length ? observable.filter(relay => relay.load >= 0.75).length / observable.length : 1,
            normalize(mean(observable.map(relay => relay.gasGwei)), cfg.costGwei),
            normalize(mean(observable.map(relay => relay.reliability)), cfg.reliability),
            normalize(serviceCapacity, cfg.serviceCapacity),
            request.relays.length ? rank.counts.eligible / request.relays.length : 0,
            normalize(utilityGap, cfg.utilityGap),
        ];
        const application = [
            normalize(context.deadlineMs, ranges.deadlineMs),
            normalize(context.maxCostGwei, ranges.maxCostGwei),
            normalize(context.requiredReliability, ranges.requiredReliability),
            normalize(context.requiredSecurity, ranges.requiredSecurity),
            normalize(context.highValueFraction, ranges.highValueFraction),
            normalize(context.payloadMultiplier, ranges.payloadMultiplier),
        ];
        const budgets = [
            clamp(1 - this.accounting.totalCost / this.workload.constraints.costBudgetGwei, -1, 1),
            clamp(1 - riskUsed / this.workload.constraints.riskBudget, -1, 1),
        ];
        const progress = [this.completedEpoch / Math.max(1, this.epochCount - 1)];
        const currentWeights = this.weights.map(value => value / 100);
        const state = [...telemetry, ...application, ...budgets, ...progress, ...currentWeights];
        if (state.length !== this.config.environment.stateDimension || !state.every(Number.isFinite)) {
            throw new Error("Invalid V2.6 state encoding");
        }
        return state;
    }

    step(action) {
        if (this.completedEpoch >= this.epochCount - 1) throw new Error("V2.6 episode is already complete");
        if (!action || !Array.isArray(action.rawLatent) || !Array.isArray(action.targetWeights)
            || !Array.isArray(action.effectiveWeights)) throw new TypeError("Complete audited SAC action is required");
        const expected = effectiveFromTarget(this.weights, action.targetWeights, this.config);
        if (!sameVector(expected.effectiveWeights, action.effectiveWeights)) {
            throw new Error("Actor effective action does not match the locked environment transform");
        }
        const previous = [...this.weights]; this.weights = [...expected.effectiveWeights];
        const routed = this._routeEpoch(this.completedEpoch + 1, this.weights);
        const done = this.completedEpoch === this.epochCount - 1;
        let terminalPenalty = 0;
        if (done) {
            this.finalMetrics = endpoint(this.accounting, this.workload, this.protocol);
            terminalPenalty = this.finalMetrics.constrainedUtility - this.finalMetrics.meanBaseUtility;
        }
        const unscaledReward = routed.baseRewardContribution + terminalPenalty;
        const nextState = this._state();
        const row = { epoch: this.completedEpoch, previousWeights: previous,
            rawLatent: [...action.rawLatent], targetWeights: [...action.targetWeights],
            effectiveWeights: [...this.weights], maxCoordinateChange: expected.maxCoordinateChange,
            unscaledReward, scaledReward: unscaledReward * this.config.training.rewardScale,
            terminalPenalty, actorLogProbability: action.logProbability };
        this.decisionRows.push(row);
        return { nextState, reward: row.scaledReward, unscaledReward, done, diagnostics: row,
            finalMetrics: done ? this.finalMetrics : null };
    }

    result() {
        if (!this.finalMetrics) throw new Error("V2.6 episode has not completed");
        return { ...this.finalMetrics, family: this.workload.family, decisions: this.decisionRows,
            finalWeights: [...this.weights], initialUncontrolledContribution: this.initialUncontrolledContribution };
    }
}

function runFrozenActorEpisode({ config, v25Protocol, workload, agent }) {
    const environment = new V26SacEnvironment({ config, v25Protocol, workload });
    let state = environment.reset().state;
    while (true) {
        const action = agent.act(state, { deterministic: true });
        const transition = environment.step(action); state = transition.nextState;
        if (transition.done) break;
    }
    return environment.result();
}

module.exports = { validateV26Config, effectiveFromTarget, V26SacEnvironment, runFrozenActorEpisode };
