"use strict";

const { assertWeights } = require("./controller-v23");
const { rankEligibleRelaysV2, chooseRelayV2, executeRouteV2 } = require("./scenario1-v2");
const {
    validateV27Protocol, emptyAccounting, addEvaluation, endpoint, requestEvaluation,
    rewritePrototype, evaluateCandidateRequests, causalOptimizer,
} = require("./v27-governance-gate0");
const { moveTowardWeights } = require("./v24-constrained-headroom");
const { BASIS_ID, intrinsicToCentered, centeredToIntrinsic, basisDiagnostics }
    = require("./intrinsic-four-action");

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function standardDeviation(values) {
    if (values.length < 2) return 0; const average = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}
function normalize(value, range) { return clamp((value - range[0]) / Math.max(1e-12, range[1] - range[0]), 0, 1); }
function relayNaturalOrder(left, right) {
    const parse = value => {
        const match = String(value).match(/^(.*?)(\d+)$/);
        return match ? { prefix: match[1], number: Number(match[2]) }
            : { prefix: String(value), number: Number.MAX_SAFE_INTEGER };
    };
    const a = parse(left); const b = parse(right);
    return a.prefix.localeCompare(b.prefix) || a.number - b.number || String(left).localeCompare(String(right));
}

function validateV28Config(config, v27Protocol, sourceGate) {
    const supported = new Set([
        "2.8.0-cumulative-residual-sac-development",
        "2.8.1-demonstration-warmstarted-cumulative-sac-development",
        "2.8.3-rate-aligned-continuous-residual-sac-development",
        "2.8.4-conservative-teacher-anchored-sac-development",
        "2.8.5-dagger-conservative-sac-development",
        "2.8.6-federated-dagger-conservative-sac-development",
        "2.8.7-coverage-aware-federated-dagger-sac-development",
        "2.8.9-geometric-median-coverage-federated-dagger-sac-development",
        "2.9.1-feedback-aware-byzantine-geometric-median-pilot",
        "post-final-centered-five-dagger-sac-development-v1",
        "centered-five-independent-sac-lagrangian-v1",
        "post-final-centered-five-federated-base-v1",
        "post-final-centered-five-coordinate-median-federated-pilot-v1",
        "post-final-centered-five-geometric-median-federated-pilot-v1",
        "review-intrinsic-four-sac-pilot-v1",
        "review-phase11-intrinsic-four-final-v1",
    ]);
    if (!config || (!supported.has(config.protocolVersion)
        && config.componentAblation?.enabled !== true
        && config.postFinalFeedbackPilot?.enabled !== true)) {
        throw new Error("Expected a locked cumulative SAC protocol");
    }
    validateV27Protocol(v27Protocol);
    if (!sourceGate || sourceGate.protocolVersion !== v27Protocol.protocolVersion
        || sourceGate.decision !== v27Protocol.gate0.passDecision || sourceGate.gatePass?.all !== true) {
        throw new Error("V2.8 requires the corrected passed V2.7.1 Gate 0 evidence");
    }
    const g = config.seedGovernance;
    const groups = [g.canonicalAlgorithmAndTrainingSeeds, g.frozenDevelopmentGateSeeds,
        g.consumedDevelopmentSeeds ?? g.consumedV28PilotSeeds ?? g.consumedDiagnosticSeeds ?? [],
        g.lockedValidationSeeds, g.lockedFinalSeeds];
    if (new Set(groups.flat()).size !== groups.flat().length) throw new Error("V2.8 seed roles must be disjoint");
    if (config.runtimeArchitecture.daoSetsWeightsEveryEpoch !== false
        || config.runtimeArchitecture.mpcProvidesRuntimeActions !== false
        || config.safetyShield.mayReplaceActionWithMpc !== false
        || config.safetyShield.mayReplaceActionWithDao !== false) {
        throw new Error("V2.8 runtime must remain autonomous from DAO and MPC actions");
    }
    if (config.trainingAssistance?.causalOptimizerDemonstrations === true
        && (config.runtimeArchitecture.teacherProvidesRuntimeActions !== false
            || config.safetyShield.mayReplaceActionWithTeacher !== false
            || config.trainingAssistance?.teacherAvailableAtRuntime !== false
            || config.evaluation?.teacherAvailable !== false)) {
        throw new Error("V2.8.1 teacher assistance must remain training-only");
    }
    if (config.environment.stateDimension !== config.environment.stateLayout.length) {
        throw new Error("V2.8 state dimension/layout mismatch");
    }
    if (config.action.zeroActionMeansHold !== true || config.action.deltaAlwaysSumsToZero !== true) {
        throw new Error("V2.8 cumulative residual semantics are incomplete");
    }
    const mapping = config.action.mappingId ?? "dependent_fifth";
    const expectedActionDimension = mapping === "centered_five" ? 5 : 4;
    if (!["dependent_fifth", "centered_five", "intrinsic_four"].includes(mapping)
        || config.action.stochasticDimension !== expectedActionDimension) {
        throw new Error("Cumulative SAC action mapping/dimension mismatch");
    }
    if (mapping === "centered_five" && config.action.permutationEquivariant !== true) {
        throw new Error("Centered-five mapping must declare permutation equivariance");
    }
    if (mapping === "intrinsic_four") {
        const diagnostic = basisDiagnostics();
        if (config.action.basisId !== BASIS_ID || config.action.effectiveActionDimension !== 4
            || config.action.constantActionNullDirection !== false
            || diagnostic.identityError > 1e-12 || diagnostic.zeroSumError > 1e-12) {
            throw new Error("Intrinsic-four action basis/invariants are not satisfied");
        }
    }
}

function residualActionToUpdate(currentWeights, residualAction, config) {
    const bounds = config.action.bounds; assertWeights(currentWeights, bounds, "V2.8 current weights");
    const mapping = config.action.mappingId ?? "dependent_fifth";
    const expectedActionDimension = mapping === "centered_five" ? 5 : 4;
    if (!Array.isArray(residualAction) || residualAction.length !== expectedActionDimension || !residualAction.every(Number.isFinite)
        || residualAction.some(value => value < -1 - 1e-6 || value > 1 + 1e-6)) {
        throw new RangeError(`V2.8 residual action must contain ${expectedActionDimension} values in [-1,1]`);
    }
    const raw = mapping === "centered_five"
        ? residualAction.map(value => value - mean(residualAction))
        : mapping === "intrinsic_four" ? intrinsicToCentered(residualAction)
        : [...residualAction, -residualAction.reduce((sum, value) => sum + value, 0)];
    if (raw.every(value => Math.abs(value) <= 1e-12)) {
        return { rawFiveDimensionalResidual: raw, centeredResidual: [...raw],
            intrinsicAction: mapping === "intrinsic_four" ? [...residualAction] : null,
            commonMode: mean(raw), direction: [...raw], projectionLambda: 0,
            deltaWeights: [0,0,0,0,0], proposedWeights: [...currentWeights],
            maxCoordinateChange: 0, deltaL1: 0, projectionActivated: false,
            boundClippingCoordinates: 0, intrinsicDirectionSaturated: false };
    }
    // The legacy mappings normalized oversized directions before projection.
    // Intrinsic-four deliberately applies delta = Bz exactly; the existing
    // bounded-simplex/rate-box projection is the only environment-side map
    // allowed to clip that five-dimensional displacement.
    const denominator = mapping === "intrinsic_four" ? 1 : Math.max(1, ...raw.map(Math.abs));
    const direction = raw.map(value => value / denominator);
    const maxDelta = config.action.maximumCoordinateDeltaPerEpoch;
    const lower = currentWeights.map(value => Math.max(bounds.min, value - maxDelta));
    const upper = currentWeights.map(value => Math.min(bounds.max, value + maxDelta));
    const desired = currentWeights.map((value, index) => value + maxDelta * direction[index]);
    let lambdaLow = Math.min(...desired.map((value, index) => value - upper[index]));
    let lambdaHigh = Math.max(...desired.map((value, index) => value - lower[index]));
    for (let iteration = 0; iteration < 100; iteration++) {
        const lambda = (lambdaLow + lambdaHigh) / 2;
        const total = desired.reduce((sum, value, index) => sum + clamp(value - lambda, lower[index], upper[index]), 0);
        if (total > bounds.total) lambdaLow = lambda; else lambdaHigh = lambda;
    }
    const lambda = (lambdaLow + lambdaHigh) / 2;
    const proposedWeights = desired.map((value, index) => clamp(value - lambda, lower[index], upper[index]));
    proposedWeights[proposedWeights.length - 1] += bounds.total
        - proposedWeights.reduce((sum, value) => sum + value, 0);
    const deltaWeights = proposedWeights.map((value, index) => value - currentWeights[index]);
    assertWeights(proposedWeights, bounds, "V2.8 proposed weights");
    const maxCoordinateChange = Math.max(...proposedWeights.map((value, index) => Math.abs(value - currentWeights[index])));
    if (maxCoordinateChange > config.action.maximumCoordinateDeltaPerEpoch + 1e-8) {
        throw new Error("V2.8 residual mapping exceeds the rate limit");
    }
    const projectionMismatch = Math.max(...proposedWeights.map((value, index) =>
        Math.abs(value - desired[index])));
    const boundClippingCoordinates = proposedWeights.filter((value, index) =>
        Math.abs(value - lower[index]) <= 1e-8 || Math.abs(value - upper[index]) <= 1e-8).length;
    return { rawFiveDimensionalResidual: raw, centeredResidual: [...raw],
        intrinsicAction: mapping === "intrinsic_four" ? [...residualAction] : null,
        commonMode: mean(raw), direction, projectionLambda: lambda, deltaWeights,
        proposedWeights, maxCoordinateChange,
        deltaL1: deltaWeights.reduce((sum, value) => sum + Math.abs(value), 0),
        projectionActivated: projectionMismatch > 1e-8,
        boundClippingCoordinates,
        intrinsicDirectionSaturated: mapping === "intrinsic_four"
            && Math.max(...raw.map(Math.abs)) > 1 + 1e-12 };
}

function globalContextRanges(protocol) {
    const fields = ["deadlineMs","maxCostGwei","requiredReliability","requiredSecurity","maxLoad",
        "highValueFraction","payloadMultiplier","arrivalSpacingMultiplier"];
    return Object.fromEntries(fields.map(field => { const values = protocol.workload.regimes
        .flatMap(regime => protocol.workload.contextRanges[regime][field]);
    return [field, [Math.min(...values), Math.max(...values)]]; }));
}

function protocolWithActionRate(protocol, maximumCoordinateDeltaPerEpoch) {
    if (!Number.isFinite(maximumCoordinateDeltaPerEpoch) || maximumCoordinateDeltaPerEpoch <= 0) {
        throw new RangeError("Action-rate limit must be a positive finite number");
    }
    return {
        ...protocol,
        weightSpace: {
            ...protocol.weightSpace,
            maxCoordinateDeltaPerEpoch: maximumCoordinateDeltaPerEpoch,
        },
    };
}

function actionForWeights(currentWeights, nextWeights, config) {
    const rate = config.action.maximumCoordinateDeltaPerEpoch;
    const mapping = config.action.mappingId ?? "dependent_fifth";
    let targetReachabilityScale = 1;
    const residualAction = mapping === "centered_five"
        ? nextWeights.map((value, index) => clamp((value - currentWeights[index]) / rate, -1, 1))
        : mapping === "intrinsic_four" ? (() => {
            const centered = nextWeights.map((value, index) => (value - currentWeights[index]) / rate);
            const intrinsic = centeredToIntrinsic(centered);
            targetReachabilityScale = 1 / Math.max(1, ...intrinsic.map(Math.abs));
            return intrinsic.map(value => value * targetReachabilityScale);
        })()
        : nextWeights.slice(0, 4).map((value, index) =>
            clamp((value - currentWeights[index]) / rate, -1, 1));
    const mapped = residualActionToUpdate(currentWeights, residualAction, config);
    const mismatch = Math.max(...mapped.proposedWeights.map((value, index) =>
        Math.abs(value - nextWeights[index])));
    if (mapping !== "intrinsic_four" && mismatch > 1e-7) {
        throw new Error(`V2.8 action inversion mismatch ${mismatch}`);
    }
    const rawLatent = residualAction.map(value => {
        const bounded = clamp(value, -0.999999, 0.999999);
        return 0.5 * Math.log((1 + bounded) / (1 - bounded));
    });
    return { residualAction, intrinsicAction: mapping === "intrinsic_four" ? [...residualAction] : null,
        centeredResidual: [...mapped.rawFiveDimensionalResidual], rawLatent,
        logProbability: 0, deterministic: true, projectedWeights: [...mapped.proposedWeights],
        targetReachabilityScale, targetProjectionMismatch: mismatch };
}

class V28CumulativeSacEnvironment {
    constructor({ config, v27Protocol, sourceGate, workload }) {
        validateV28Config(config, v27Protocol, sourceGate);
        if (!workload || workload.schemaVersion !== 7) throw new TypeError("A V2.7.1 workload is required");
        this.config = config; this.protocol = v27Protocol; this.sourceGate = sourceGate; this.workload = workload;
        this.initialWeights = [...sourceGate.bestStatic.weights];
        assertWeights(this.initialWeights, config.action.bounds, "V2.8 bootstrap weights");
        this.epochCount = workload.contexts.length;
        if (this.epochCount < 2) throw new Error("V2.8 episodes require at least two epochs");
        this.contextRanges = globalContextRanges(v27Protocol); this.reset();
    }
    reset() {
        this.accounting = emptyAccounting(this.workload); this.queue = {}; this.weights = [...this.initialWeights];
        this.completedEpoch = -1; this.decisionRows = []; this.finalMetrics = null; this.initialUncontrolledContribution = 0;
        const first = this._routeEpoch(0, this.weights); this.initialUncontrolledContribution = first.baseRewardContribution;
        return { state: this._state(), initialUncontrolledContribution: this.initialUncontrolledContribution };
    }
    _routeEpoch(epochIndex, weights) {
        const start = epochIndex * this.workload.epochRequests;
        const end = Math.min(this.workload.requests.length, start + this.workload.epochRequests);
        const rewardStart = this.accounting.rewards.length;
        for (let index = start; index < end; index++) {
            const request = this.workload.requests[index];
            const choice = chooseRelayV2(request, weights, this.queue,
                { routing: this.protocol.routing, telemetryStalenessMs: 10000 });
            const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
            const outcome = executeRouteV2(request, choice, this.queue, draw);
            addEvaluation(this.accounting, request, choice, outcome,
                requestEvaluation(request, choice, outcome, this.protocol, false));
        }
        this.completedEpoch = epochIndex;
        return { baseRewardContribution: this.accounting.rewards.slice(rewardStart)
            .reduce((sum, value) => sum + value, 0) / this.workload.requests.length };
    }
    _prototypeRequests(nextContext) {
        const count = this.workload.epochRequests;
        const history = this.accounting.observedRequests.slice(-count);
        const last = history[history.length - 1];
        const deltas = history.slice(1).map((request, index) => request.arrivalTimeMs - history[index].arrivalTimeMs);
        const spacing = Math.max(1, mean(deltas) * nextContext.arrivalSpacingMultiplier);
        return Array.from({ length: count }, (_, index) => rewritePrototype(history[index % history.length],
            nextContext, index, last.arrivalTimeMs, spacing));
    }
    _state() {
        const cfg = this.config.environment.fixedNormalization;
        const requestIndex = Math.min(this.workload.requests.length - 1,
            (this.completedEpoch + 1) * this.workload.epochRequests - 1);
        const request = this.workload.requests[requestIndex];
        const observable = request.relays.filter(relay => relay.telemetryAvailable !== false);
        const rank = rankEligibleRelaysV2(request, this.weights, this.queue,
            { routing: this.protocol.routing, telemetryStalenessMs: 10000 });
        const scores = rank.ranked.map(item => item.score);
        const utilityGap = scores.length >= 2 ? scores[0] - scores[1] : scores[0] ?? 0;
        const capacity = observable.reduce((sum, relay) => sum
            + (relay.capacity > 0 ? relay.capacity * 1000 / Math.max(1, relay.latencyMs) : 0), 0);
        const nextEpoch = Math.min(this.epochCount - 1, this.completedEpoch + 1);
        const context = this.workload.contexts[nextEpoch]; const riskUsed = this.accounting.riskFailures
            .reduce((sum, value) => sum + value, 0);
        const telemetry = [normalize(mean(observable.map(relay => relay.security)), cfg.security),
            normalize(mean(observable.map(relay => relay.latencyMs)), cfg.latencyMs),
            normalize(standardDeviation(observable.map(relay => relay.latencyMs)), cfg.latencyDispersionMs),
            normalize(mean(observable.map(relay => relay.load)), cfg.load),
            observable.length ? observable.filter(relay => relay.load >= 0.75).length / observable.length : 1,
            normalize(mean(observable.map(relay => relay.gasGwei)), cfg.costGwei),
            normalize(mean(observable.map(relay => relay.reliability)), cfg.reliability),
            normalize(capacity, cfg.serviceCapacity), request.relays.length ? rank.counts.eligible / request.relays.length : 0,
            normalize(utilityGap, cfg.utilityGap)];
        const application = [normalize(context.deadlineMs, this.contextRanges.deadlineMs),
            normalize(context.maxCostGwei, this.contextRanges.maxCostGwei),
            normalize(context.requiredReliability, this.contextRanges.requiredReliability),
            normalize(context.requiredSecurity, this.contextRanges.requiredSecurity),
            normalize(context.maxLoad, this.contextRanges.maxLoad),
            normalize(context.highValueFraction, this.contextRanges.highValueFraction),
            normalize(context.payloadMultiplier, this.contextRanges.payloadMultiplier),
            normalize(context.arrivalSpacingMultiplier, this.contextRanges.arrivalSpacingMultiplier)];
        const budgets = [clamp(1 - this.accounting.totalCost / this.workload.constraints.costBudgetGwei, -1, 1),
            clamp(1 - riskUsed / this.workload.constraints.riskBudget, -1, 1)];
        const state = [...telemetry, ...application, ...budgets,
            this.completedEpoch / Math.max(1, this.epochCount - 1), ...this.weights.map(value => value / 100)];
        if (state.length !== this.config.environment.stateDimension || !state.every(Number.isFinite)) {
            throw new Error("Invalid V2.8 state encoding");
        }
        return state;
    }
    stateForRepresentation(name = "aggregate26", representationalProtocol = null) {
        const aggregate = this._state();
        if (name === "aggregate26") return aggregate;
        if (name !== "relayAware116" || !representationalProtocol) {
            throw new RangeError(`Unknown V2.8 representational encoding ${name}`);
        }
        const spec = representationalProtocol.relayAwareEncoding;
        const expected = representationalProtocol.representations.find(item => item.name === name);
        if (!spec || !expected || spec.featuresPerRelay.length !== 9) {
            throw new Error("Invalid V2.8.2 relay-aware encoding specification");
        }
        const historyCount = this.workload.epochRequests * spec.historyEpochs;
        const history = this.accounting.observedRequests.slice(-historyCount);
        const requestIndex = Math.min(this.workload.requests.length - 1,
            (this.completedEpoch + 1) * this.workload.epochRequests - 1);
        const currentRequest = this.workload.requests[requestIndex];
        const relayNames = [...new Set(this.workload.requests[0].relays.map(relay => relay.name))]
            .sort(relayNaturalOrder);
        if (relayNames.length > spec.maximumRelays) {
            throw new Error(`V2.8.2 workload exposes ${relayNames.length} relays; maximum is ${spec.maximumRelays}`);
        }
        const eligible = new Set(rankEligibleRelaysV2(currentRequest, this.weights, this.queue,
            { routing: this.protocol.routing, telemetryStalenessMs: 10000 })
            .ranked.map(item => item.relay.name));
        const lastArrival = currentRequest.arrivalTimeMs;
        const ranges = spec.normalization;
        const encoded = [];
        for (let relayIndex = 0; relayIndex < spec.maximumRelays; relayIndex++) {
            const relayName = relayNames[relayIndex];
            if (!relayName) {
                encoded.push(0,0,0,0,0,0,0,0,0);
                continue;
            }
            const samples = history.map(request => request.relays.find(relay => relay.name === relayName))
                .filter(Boolean);
            const observed = samples.filter(relay => relay.telemetryAvailable !== false);
            const observedFraction = samples.length ? observed.length / samples.length : 0;
            const averageOrLower = (field, range) => observed.length
                ? normalize(mean(observed.map(relay => relay[field])), range) : 0;
            const serviceCapacity = observed.length ? normalize(mean(observed.map(relay =>
                relay.capacity > 0 ? relay.capacity * 1000 / Math.max(1, relay.latencyMs) : 0)),
            ranges.serviceCapacity) : 0;
            const queueWait = normalize(Math.max(0, (this.queue[relayName] ?? lastArrival) - lastArrival),
                ranges.queueWaitMs);
            encoded.push(observedFraction,
                averageOrLower("security", ranges.security),
                averageOrLower("latencyMs", ranges.latencyMs),
                averageOrLower("gasGwei", ranges.costGwei),
                averageOrLower("load", ranges.load),
                averageOrLower("reliability", ranges.reliability),
                serviceCapacity, queueWait, eligible.has(relayName) ? 1 : 0);
        }
        const state = [...aggregate, ...encoded];
        if (state.length !== expected.dimension || !state.every(Number.isFinite)) {
            throw new Error(`Invalid V2.8.2 ${name} encoding`);
        }
        return state;
    }
    causalActionModeProfile(candidateTargets) {
        if (!Array.isArray(candidateTargets) || !candidateTargets.length) {
            throw new TypeError("V2.8.1 causal teacher requires a non-empty candidate set");
        }
        if (this.completedEpoch < 0 || this.completedEpoch >= this.epochCount - 1) {
            throw new Error("V2.8.1 causal teacher is unavailable outside a live decision epoch");
        }
        const alignedProtocol = protocolWithActionRate(this.protocol,
            this.config.action.maximumCoordinateDeltaPerEpoch);
        const prototypes = this._prototypeRequests(this.workload.contexts[this.completedEpoch + 1]);
        const raw = [{ classId: 0, targetWeights: [...this.weights], source: "hold" },
            ...candidateTargets.map((targetWeights, index) => ({
                classId: index + 1, targetWeights: [...targetWeights], source: `candidate_${index}`,
            }))];
        const effective = new Map();
        for (const candidate of raw) {
            const desiredNextWeights = moveTowardWeights(this.weights, candidate.targetWeights,
                this.config.action.maximumCoordinateDeltaPerEpoch, this.config.action.bounds);
            const action = actionForWeights(this.weights, desiredNextWeights, this.config);
            const nextWeights = action.projectedWeights ?? desiredNextWeights;
            const key = nextWeights.map(value => value.toFixed(9)).join("|");
            if (!effective.has(key)) effective.set(key, {
                nextWeights, desiredNextWeights, action, classIds: [], sources: [],
                targetWeights: candidate.targetWeights,
            });
            const mode = effective.get(key);
            mode.classIds.push(candidate.classId); mode.sources.push(candidate.source);
            if (candidate.classId === 0) mode.targetWeights = candidate.targetWeights;
        }
        const modes = [...effective.values()].map(mode => {
            const movementL1 = mode.nextWeights.reduce((sum, value, index) =>
                sum + Math.abs(value - this.weights[index]), 0);
            const score = evaluateCandidateRequests({ requests: prototypes, currentWeights: this.weights,
                targetWeights: mode.nextWeights, queue: this.queue, protocol: alignedProtocol });
            const canonicalClassId = mode.classIds.includes(0) ? 0 : Math.min(...mode.classIds);
            return { ...mode, canonicalClassId, movementL1, score,
                action: mode.action ?? actionForWeights(this.weights, mode.nextWeights, this.config) };
        }).sort((left, right) => right.score - left.score
            || left.movementL1 - right.movementL1 || left.canonicalClassId - right.canonicalClassId);
        return {
            modes,
            best: modes[0],
            actionRate: this.config.action.maximumCoordinateDeltaPerEpoch,
            originalProtocolActionRate: this.protocol.weightSpace.maxCoordinateDeltaPerEpoch,
            rateAligned: this.config.action.maximumCoordinateDeltaPerEpoch
                === alignedProtocol.weightSpace.maxCoordinateDeltaPerEpoch,
        };
    }
    causalTeacherAction(candidateTargets) {
        const profile = this.causalActionModeProfile(candidateTargets);
        return { targetWeights: [...profile.best.targetWeights],
            nextWeights: [...profile.best.nextWeights], ...profile.best.action,
            classId: profile.best.canonicalClassId, expectedScore: profile.best.score,
            effectiveModeCount: profile.modes.length, actionRate: profile.actionRate,
            trainingOnly: true };
    }
    step(action) {
        return this._step(action, null);
    }
    stepWithProjectedWeights(action, proposedWeights) {
        return this._step(action, proposedWeights);
    }
    _step(action, proposedWeightsOverride) {
        if (this.completedEpoch >= this.epochCount - 1) throw new Error("V2.8 episode is complete");
        if (!action || !Array.isArray(action.rawLatent) || !Array.isArray(action.residualAction)) {
            throw new TypeError("Complete V2.8 audited action is required");
        }
        const measureControlDecisionLatency = this.config.instrumentation?.measureControlDecisionLatency === true;
        const controlDecisionStarted = measureControlDecisionLatency ? process.hrtime.bigint() : null;
        const previousWeights = [...this.weights];
        const floatingMapping = residualActionToUpdate(previousWeights, action.residualAction, this.config);
        let mapped = floatingMapping;
        if (proposedWeightsOverride !== null) {
            assertWeights(proposedWeightsOverride, this.config.action.bounds,
                "V2.8 externally audited proposed weights");
            const deltaWeights = proposedWeightsOverride.map((value, index) => value - previousWeights[index]);
            const maxCoordinateChange = Math.max(...deltaWeights.map(Math.abs));
            if (maxCoordinateChange > this.config.action.maximumCoordinateDeltaPerEpoch + 1e-8) {
                throw new RangeError("V2.8 externally audited projection exceeds the rate limit");
            }
            const projectionMismatch = Math.max(...proposedWeightsOverride.map((value, index) =>
                Math.abs(value - floatingMapping.proposedWeights[index])));
            if (projectionMismatch > 1e-5) {
                throw new Error(`V2.8 externally audited projection does not match the action: ${projectionMismatch}`);
            }
            mapped = { ...floatingMapping, proposedWeights: [...proposedWeightsOverride], deltaWeights,
                maxCoordinateChange, deltaL1: deltaWeights.reduce((sum, value) => sum + Math.abs(value), 0),
                externallyAuditedProjection: true, projectionMismatch };
        }
        const nextContext = this.workload.contexts[this.completedEpoch + 1];
        const prototypes = this._prototypeRequests(nextContext);
        const holdExpectedScore = evaluateCandidateRequests({ requests: prototypes, currentWeights: previousWeights,
            targetWeights: previousWeights, queue: this.queue, protocol: this.protocol });
        const proposedExpectedScore = evaluateCandidateRequests({ requests: prototypes, currentWeights: previousWeights,
            targetWeights: mapped.proposedWeights, queue: this.queue, protocol: this.protocol });
        const shieldEnabled = this.config.safetyShield.enabled !== false;
        const minimumImprovement = this.config.safetyShield.minimumExpectedScoreImprovementVersusHold
            ?? -this.config.safetyShield.maximumExpectedScoreDegradationVersusHold;
        const accepted = !shieldEnabled || proposedExpectedScore - holdExpectedScore >= minimumImprovement;
        this.weights = accepted ? [...mapped.proposedWeights] : previousWeights;
        const controlDecisionEnded = measureControlDecisionLatency ? process.hrtime.bigint() : null;
        const routed = this._routeEpoch(this.completedEpoch + 1, this.weights);
        const done = this.completedEpoch === this.epochCount - 1; let terminalPenalty = 0;
        if (done) { this.finalMetrics = endpoint(this.accounting, this.workload, this.protocol);
            terminalPenalty = this.finalMetrics.constrainedUtility - this.finalMetrics.meanBaseUtility; }
        const movementPenalty = (this.config.training.movementPenaltyPerAcceptedL1 ?? 0)
            * (accepted ? mapped.deltaL1 : 0);
        const unscaledReward = routed.baseRewardContribution + terminalPenalty - movementPenalty;
        const nextState = this._state();
        const row = { epoch: this.completedEpoch, previousWeights, rawLatent: [...action.rawLatent],
            residualAction: [...action.residualAction], deltaWeights: mapped.deltaWeights,
            intrinsicAction: mapped.intrinsicAction, centeredResidual: mapped.centeredResidual,
            commonMode: mapped.commonMode, projectionActivated: mapped.projectionActivated,
            boundClippingCoordinates: mapped.boundClippingCoordinates,
            intrinsicDirectionSaturated: mapped.intrinsicDirectionSaturated,
            proposedWeights: mapped.proposedWeights, acceptedWeights: [...this.weights], accepted,
            shieldEnabled,
            vetoed: !accepted, deltaL1: mapped.deltaL1, acceptedDeltaL1: accepted ? mapped.deltaL1 : 0,
            maxCoordinateChange: mapped.maxCoordinateChange, holdExpectedScore, proposedExpectedScore,
            externallyAuditedProjection: mapped.externallyAuditedProjection === true,
            projectionMismatch: mapped.projectionMismatch ?? 0,
            controlDecisionLatencyNs: measureControlDecisionLatency
                ? Number(controlDecisionEnded - controlDecisionStarted) : null,
            unscaledReward, scaledReward: unscaledReward * this.config.training.rewardScale,
            terminalPenalty, movementPenalty, actorLogProbability: action.logProbability };
        row.nextHighValueFractionNormalized = normalize(nextContext.highValueFraction,
            this.contextRanges.highValueFraction);
        this.decisionRows.push(row);
        return { nextState, reward: row.scaledReward, unscaledReward, done, diagnostics: row,
            finalMetrics: done ? this.finalMetrics : null };
    }
    result() {
        if (!this.finalMetrics) throw new Error("V2.8 episode has not completed");
        return { ...this.finalMetrics, scheduleFamily: this.workload.scheduleFamily,
            relayProfile: this.workload.relayProfile, decisions: this.decisionRows,
            relaySequence: [...this.accounting.relaySequence],
            finalWeights: [...this.weights], initialUncontrolledContribution: this.initialUncontrolledContribution };
    }
}

function runFrozenV28ActorEpisode({ config, v27Protocol, sourceGate, workload, agent }) {
    const environment = new V28CumulativeSacEnvironment({ config, v27Protocol, sourceGate, workload });
    let state = environment.reset().state;
    while (true) {
        const action = agent.act(state, { deterministic: true });
        const transition = environment.step(action); state = transition.nextState;
        if (transition.done) break;
    }
    return environment.result();
}

module.exports = { validateV28Config, residualActionToUpdate, protocolWithActionRate,
    actionForWeights, V28CumulativeSacEnvironment, runFrozenV28ActorEpisode };
