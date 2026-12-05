"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const tf = require("@tensorflow/tfjs");
const { init: initRNG } = require("./rng");
const { DQNAgent } = require("./DQNAgent");
const { generateCommonWorkload, stateFromRequest, chooseRelay, executeRoute, rewardForOutcome } = require("./lib/scenario1-common");
const { generateScenario1V2Workload } = require("./lib/scenario1-v2-workload");
const controllerV2 = require("./lib/controller-v2");
const controllerV22 = require("./lib/controller-v22");
const { chooseRelayV2, executeRouteV2, realizedRewardV2 } = require("./lib/scenario1-v2");
const { loadProtocolV2, assertRunAllowed } = require("./lib/protocol-v2");
const { createCurriculum, episodeAt, applyRegime, actionEntropy, jensenShannon } = require("./lib/scenario5-v21-curriculum");
const { aggregate } = require("./lib/aggregation");
const { aggregateFlat } = require("./lib/tensor-aggregation");
const { projectWeights, feasibleSignedActions } = require("./lib/maut");
const {
    canonicalMautAggregation,
    quantizeMautVectors,
} = require("./lib/robust-aggregation-proof");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");

const ROOT = path.join(__dirname, "..");
const seed = String(argValue("seed", "Charon2026"));
const protocolV22 = process.argv.includes("--protocol-v2-2");
const protocolV21 = process.argv.includes("--protocol-v2-1");
const protocolV2 = process.argv.includes("--protocol-v2") || protocolV21 || protocolV22;
const curriculumProtocol = protocolV21 || protocolV22;
const controllerConstants = protocolV22 ? controllerV22 : controllerV2;
const { STATE_DIMENSION, MODEL_PARAMETER_COUNT, ACTION_DIMENSION } = controllerConstants;
const { encodeControllerStateV2 } = controllerV2;
const protocolVersion = protocolV22 ? "2.2.0-pre-final-lock" : protocolV21 ? "2.1.0-pre-final-lock" : "2.0.0-pre-final-lock";
const steps = numericArg("steps", 2700);
const rounds = numericArg("rounds", 200);
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "metrics")));
const configNames = String(argValue("configs", "reference,lr_low,lr_high,epsilon_fast,epsilon_slow,discount_low,discount_high")).split(",").filter(Boolean);
const attacks = String(argValue("attacks", "clean,sign_flip,model_replacement,little_is_enough,in_distribution")).split(",").filter(Boolean);
const strategies = String(argValue("strategies", "fedavg,median,trimmed_mean,geometric_median")).split(",").filter(Boolean);
const frlWorkers = numericArg("frl-workers", 30);
const byzantineWorkers = numericArg("byzantine-workers", 9);
const polyakTau = numericArg("polyak-tau", 0.3);
const robustnessEvery = numericArg("robustness-every", Math.max(1, Math.floor(rounds / 20)));
const probeCount = numericArg("probe-count", 32);
const trainingTopology = String(argValue("training-topology", "median_federated"));
const skipAuxiliary = process.argv.includes("--skip-auxiliary");
const v2ConfigFile = path.resolve(argValue("v2-config", path.join(ROOT, "configs",
    protocolV22 ? "protocol-v2.2-development-candidate.json"
        : protocolV21 ? "protocol-v2.1-development-candidate.json" : "protocol-v2-development-candidate.json")));
const v2Config = protocolV2
    ? JSON.parse(fs.readFileSync(v2ConfigFile, "utf8").replace(/^\uFEFF/, ""))
    : null;
if (protocolV2) {
    const protocolFile = path.join(ROOT, "configs", protocolV22 ? "experiment-protocol-v2.2.json"
        : protocolV21 ? "experiment-protocol-v2.1.json" : "experiment-protocol-v2.json");
    const { protocol } = loadProtocolV2(protocolFile);
    assertRunAllowed(protocol, Number(seed), "training");
    const expectedStatus = protocolV22 ? "v2.2-gate-b1-controller-redesign-reevaluation"
        : protocolV21 ? "v2.1-gate-b1-training-reevaluation" : "development-candidate-not-final-test-locked";
    if (v2Config.status !== expectedStatus) {
        throw new Error("Scenario 5 V2 training requires an explicit development-candidate configuration");
    }
}
if (![steps, rounds, frlWorkers, robustnessEvery, probeCount].every(value => Number.isInteger(value) && value > 0)
    || !Number.isInteger(byzantineWorkers) || byzantineWorkers < 0) {
    throw new Error("--steps, --rounds, --frl-workers, --robustness-every and --probe-count must be positive integers; --byzantine-workers may be zero");
}
if (byzantineWorkers >= frlWorkers / 2) throw new Error("--byzantine-workers must be below half of --frl-workers");
if (!new Set(["centralized", "independent_local", "fedavg_federated", "median_federated"]).has(trainingTopology)) {
    throw new Error("--training-topology must be centralized, independent_local, fedavg_federated, or median_federated");
}
if (!(polyakTau > 0 && polyakTau <= 1)) throw new Error("--polyak-tau must be in (0, 1]");
if (rounds > steps) throw new Error("--rounds cannot exceed --steps because each federation round requires local observations");
if (curriculumProtocol && steps % v2Config.trainingCurriculum.blockLengthRequests !== 0) {
    throw new Error(`Scenario 5 curriculum steps must be a multiple of ${v2Config.trainingCurriculum.blockLengthRequests}`);
}
const v21Curriculum = curriculumProtocol ? createCurriculum({ seed, steps, config: v2Config.trainingCurriculum }) : null;

const CONFIGS = Object.freeze({
    reference: { learningRate: 0.0005, discountFactor: 0.95, epsilonDecay: 0.998, targetUpdateFreq: 50 },
    lr_low: { learningRate: 0.0001, discountFactor: 0.95, epsilonDecay: 0.998, targetUpdateFreq: 50 },
    lr_high: { learningRate: 0.001, discountFactor: 0.95, epsilonDecay: 0.998, targetUpdateFreq: 50 },
    epsilon_fast: { learningRate: 0.0005, discountFactor: 0.95, epsilonDecay: 0.995, targetUpdateFreq: 50 },
    epsilon_slow: { learningRate: 0.0005, discountFactor: 0.95, epsilonDecay: 0.999, targetUpdateFreq: 50 },
    discount_low: { learningRate: 0.0005, discountFactor: 0.90, epsilonDecay: 0.998, targetUpdateFreq: 50 },
    discount_high: { learningRate: 0.0005, discountFactor: 0.99, epsilonDecay: 0.998, targetUpdateFreq: 50 },
});
const agentConfig = name => {
    const base = CONFIGS[name];
    if (!protocolV2) return { ...base };
    const cadence = v2Config.controller.updateCadenceRequests;
    return {
        ...base,
        stateSize: STATE_DIMENSION,
        ...(protocolV22 ? { actionSize: ACTION_DIMENSION, actionMode: "signed-with-hold" } : {}),
        // Preserve per-request temporal schedules when one V2 action becomes a
        // semi-MDP decision held for `cadence` requests.
        discountFactor: base.discountFactor ** cadence,
        epsilonDecay: base.epsilonDecay ** cadence,
        targetUpdateFreq: Math.max(1, Math.round(base.targetUpdateFreq / cadence)),
        clampEpsilon: true,
    };
};
for (const name of configNames) if (!CONFIGS[name]) throw new Error(`Unknown DQN config: ${name}`);
for (const name of attacks) if (!new Set(["clean", "sign_flip", "model_replacement", "little_is_enough", "in_distribution"]).has(name)) throw new Error(`Unknown attack: ${name}`);
for (const name of strategies) aggregate([[1], [2], [3]], name);

function percentile(values, p) {
    const sorted = [...values].sort((a, b) => a - b); const pos = (sorted.length - 1) * p;
    const lo = Math.floor(pos), hi = Math.ceil(pos); return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
function entropy(values) {
    const counts = new Map(); for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
    return -[...counts.values()].reduce((sum, count) => { const p = count / values.length; return sum + p * Math.log(p); }, 0);
}
function gaussian(rng) {
    const u = Math.max(Number.EPSILON, rng()); const v = Math.max(Number.EPSILON, rng());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function l2(a, b) { return Math.sqrt(a.reduce((sum, value, i) => sum + (value - b[i]) ** 2, 0)); }
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function projectSimplex(values) {
    const clipped = values.map(value => Math.max(0.01, value)); const total = clipped.reduce((a, b) => a + b, 0);
    return clipped.map(value => value * 100 / total);
}

function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function variance(values) { const center = mean(values); return mean(values.map(value => (value - center) ** 2)); }
function phaseForStep(step) {
    if (curriculumProtocol) return episodeAt(v21Curriculum, step).regimeLabel;
    if (step <= steps / 3) return "normal";
    if (step <= 2 * steps / 3) return "burst";
    return "recovery";
}

function modelShapes(agent) { return agent.model.getWeights().map(weight => [...weight.shape]); }
function flattenModel(agent) {
    const flat = [];
    for (const weight of agent.model.getWeights()) flat.push(...weight.dataSync());
    return Float64Array.from(flat);
}
function setFlatModel(model, flat, shapes) {
    let offset = 0;
    const tensors = shapes.map(shape => {
        const length = shape.reduce((a, b) => a * b, 1);
        const tensor = tf.tensor(Float32Array.from(flat.slice(offset, offset + length)), shape);
        offset += length;
        return tensor;
    });
    if (offset !== flat.length) throw new Error(`Flat model length mismatch: consumed ${offset}, received ${flat.length}`);
    model.setWeights(tensors);
    tensors.forEach(tensor => tensor.dispose());
}
function restoreFlatAgent(agent, flat, shapes) {
    setFlatModel(agent.model, flat, shapes);
    agent.updateTargetModel();
}
function blendFlatAgent(agent, globalFlat, shapes, tau) {
    const local = agent.model.getWeights(); let offset = 0;
    const blended = local.map((tensor, index) => tf.tidy(() => {
        const length = shapes[index].reduce((a, b) => a * b, 1);
        const global = tf.tensor(Float32Array.from(globalFlat.slice(offset, offset + length)), shapes[index]);
        offset += length;
        return tensor.mul(1 - tau).add(global.mul(tau));
    }));
    agent.model.setWeights(blended); blended.forEach(tensor => tensor.dispose()); agent.updateTargetModel();
}
function normalizedRmse(a, b) {
    let error = 0, scale = 0;
    for (let i = 0; i < a.length; i++) { error += (a[i] - b[i]) ** 2; scale += b[i] ** 2; }
    return Math.sqrt(error / a.length) / Math.max(1e-12, Math.sqrt(scale / a.length));
}
function cosineDistance(a, b) {
    let dot = 0, aa = 0, bb = 0;
    for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; }
    return 1 - dot / Math.max(1e-12, Math.sqrt(aa * bb));
}
function modelHash(flat) {
    return crypto.createHash("sha256").update(Buffer.from(Float64Array.from(flat).buffer)).digest("hex");
}

function v2State(request, weights, availability, laggedServiceCapacity) {
    return encodeControllerStateV2({
        request,
        weights,
        nextAvailableAt: availability,
        laggedServiceCapacity,
        normalization: v2Config.normalization,
        telemetryStalenessMs: v2Config.telemetryStalenessMs,
    }).state;
}

function aggregateServiceCapacity(request) {
    return request.relays.reduce((sum, relay) => {
        if (relay.telemetryAvailable === false || relay.telemetryStale === true || relay.capacity <= 0) return sum;
        return sum + relay.capacity * 1000 / Math.max(1, relay.latencyMs);
    }, 0);
}

function trainingChoice(request, weights, availability) {
    return protocolV2
        ? chooseRelayV2(request, weights, availability, {
            routing: v2Config.routing,
            telemetryStalenessMs: v2Config.telemetryStalenessMs,
        })
        : chooseRelay(request, weights, availability);
}

function trainingOutcome(request, choice, availability) {
    if (!protocolV2) return executeRoute(request, choice, availability);
    const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
    return executeRouteV2(request, choice, availability, draw);
}

function trainingReward(request, choice, outcome) {
    return protocolV2 ? realizedRewardV2(choice, outcome, v2Config.reward) : rewardForOutcome(request, choice, outcome);
}

function isV2DecisionStep(step) {
    return (step - 1) % v2Config.controller.updateCadenceRequests === 0;
}

function applyPendingV2Actions(agent, pending, step) {
    while (pending.length && pending[0].activateAt <= step) {
        agent.weights = agent.getWeightsFromAction(pending.shift().action);
    }
}

function scheduleV2Action(agent, pending, action, step) {
    const delay = v2Config.controller.activationDelayRequests;
    if (delay === 0) agent.weights = agent.getWeightsFromAction(action);
    else pending.push({ activateAt: step + delay, action });
}

function decisionReward(rewards) {
    if (!rewards.length) throw new Error("Protocol V2 decision interval has no realized rewards");
    const expected = protocolV22 ? "mean_after_activation" : "mean_over_cadence";
    if (v2Config.controller.decisionRewardAggregation !== expected) {
        throw new Error("Unsupported Protocol V2 decision reward aggregation");
    }
    return mean(rewards);
}

function validControllerActions(weights) {
    return protocolV22 ? feasibleSignedActions(weights, v2Config.controller.actionDelta) : null;
}

async function runDqn() {
    const workload = protocolV2
        ? generateScenario1V2Workload(`${protocolV22 ? "CHARON_V2_2_TRAINING_WORKLOAD_ONLY" : protocolV21 ? "CHARON_V2_1_TRAINING_WORKLOAD_ONLY" : "scenario5-v2"}:${seed}`, steps)
        : generateCommonWorkload(`${seed}:scenario5`, steps);
    const rows = []; const summaries = [];
    for (const name of configNames) {
        initRNG(`${protocolV22 ? "CHARON_V2_2_AGENT_TRAINING_ONLY" : protocolV21 ? "CHARON_V2_1_AGENT_TRAINING_ONLY" : seed}:scenario5:${name}:${protocolV22 ? seed + ":v22" : protocolV21 ? seed + ":v21" : protocolV2 ? "v2" : "v1"}`);
        const agent = new DQNAgent(agentConfig(name)); agent.weights = [20, 20, 20, 20, 20];
        const availability = {}; let previous = null; let cumulativeReward = 0; const rewards = [], latencies = [], relays = [];
        const pending = [];
        let laggedServiceCapacity = v2Config?.normalization.nominalCapacity ?? 0;
        for (const baseRequest of workload.requests) {
            const request = curriculumProtocol ? applyRegime(baseRequest, episodeAt(v21Curriculum, baseRequest.step)) : baseRequest;
            if (protocolV2) applyPendingV2Actions(agent, pending, request.step);
            const state = protocolV2
                ? v2State(request, agent.weights, availability, laggedServiceCapacity)
                : stateFromRequest(request);
            let action = null;
            if (protocolV2) {
                if (isV2DecisionStep(request.step)) {
                    const nextValidActions = validControllerActions(agent.weights);
                    if (previous) await agent.train(previous.state, previous.action, decisionReward(previous.rewards), state,
                        { nextValidActions });
                    action = agent.act(state, nextValidActions);
                    scheduleV2Action(agent, pending, action, request.step);
                    previous = { state, action, rewards: [], creditStartStep: request.step + v2Config.controller.activationDelayRequests };
                }
            } else {
                if (previous) await agent.train(previous.state, previous.action, previous.reward, state);
                action = agent.act(state); agent.weights = agent.getWeightsFromAction(action);
            }
            const choice = trainingChoice(request, agent.weights, availability);
            const outcome = trainingOutcome(request, choice, availability); const reward = trainingReward(request, choice, outcome);
            rewards.push(reward); cumulativeReward += reward; latencies.push(outcome.e2eLatencyMs); relays.push(choice.relay?.name ?? "UNSERVED");
            rows.push({ seed, config: name, step: request.step, phase: curriculumProtocol ? request.regimeLabel : request.burst ? "burst" : "normal",
                ...(curriculumProtocol ? { regime_label: request.regimeLabel, curriculum_block: request.curriculumBlock,
                    curriculum_episode: request.curriculumEpisode } : {}),
                reward, cumulative_reward: cumulativeReward, epsilon: agent.epsilon,
                action, selected_relay: choice.relay?.name ?? "", e2e_latency_ms: outcome.e2eLatencyMs,
                queue_wait_ms: outcome.queueWaitMs, cost_gwei: outcome.costGwei,
                ...(protocolV2 ? { success: outcome.success, unserved: outcome.unserved ?? 0 } : {}),
                w_sec: agent.weights[0], w_lat: agent.weights[1], w_cost: agent.weights[2],
                w_load: agent.weights[3], w_rel: agent.weights[4] });
            if (protocolV2) {
                if (!protocolV22 || request.step >= previous.creditStartStep) previous.rewards.push(reward);
            } else previous = { state, action, reward };
            if (protocolV2) laggedServiceCapacity = aggregateServiceCapacity(request);
        }
        const tail = Math.max(1, Math.floor(steps * 0.2));
        summaries.push({ seed, config: name, steps, meanReward: rewards.reduce((a,b)=>a+b,0)/steps,
            tailMeanReward: rewards.slice(-tail).reduce((a,b)=>a+b,0)/tail,
            medianLatencyMs: percentile(latencies, .5), p95LatencyMs: percentile(latencies, .95),
            relayEntropy: entropy(relays), finalEpsilon: agent.epsilon, finalWeights: agent.weights });
        agent.dispose();
    }
    return { rows, summaries };
}

function targetForRound(round) {
    if (round <= rounds / 3) return [24, 18, 18, 20, 20];
    if (round <= 2 * rounds / 3) return [18, 28, 16, 20, 18];
    return [20, 20, 20, 20, 20];
}
function attackVector(name, honest, target, rng) {
    if (name === "sign_flip") return projectSimplex(honest.map((value, i) => 40 - value + (i === 0 ? 20 : 0)));
    if (name === "model_replacement") return [80, 5, 5, 5, 5];
    if (name === "little_is_enough") return projectSimplex(honest.map((value, i) => value + (i === 0 ? 3 : -0.75)));
    if (name === "in_distribution") return projectSimplex(target.map((value, i) => value + (i === 0 ? 5 : -1.25) + gaussian(rng) * .3));
    return honest;
}
function runAggregation() {
    const rows = []; const workerCount = 30; const byzantineCount = 9;
    for (const attack of attacks) for (const strategy of strategies) {
        const rng = seedrandom(`${seed}:scenario5:${attack}:${strategy}:v1`);
        for (let round = 1; round <= rounds; round++) {
            const target = targetForRound(round); const updates = [];
            for (let worker = 0; worker < workerCount; worker++) {
                const bias = (worker % 5 - 2) * .35;
                const honest = projectSimplex(target.map((value, i) => value + bias * (i - 2) + gaussian(rng) * 1.2));
                updates.push(worker < byzantineCount && attack !== "clean" ? attackVector(attack, honest, target, rng) : honest);
            }
            const result = projectSimplex(aggregate(updates, strategy, { trimRatio: 0.2 })); const error = l2(result, target);
            rows.push({ seed, attack, strategy, round, workers: workerCount, byzantine_workers: attack === "clean" ? 0 : byzantineCount,
                byzantine_fraction: attack === "clean" ? 0 : byzantineCount / workerCount,
                target_sec: target[0], target_lat: target[1], target_cost: target[2], target_load: target[3], target_rel: target[4],
                global_sec: result[0], global_lat: result[1], global_cost: result[2], global_load: result[3], global_rel: result[4],
                l2_error: error, attack_success: error > 5 ? 1 : 0 });
        }
    }
    return rows;
}

function buildWorkerProfiles() {
    return Array.from({ length: frlWorkers }, (_, index) => {
        const rng = seedrandom(`${seed}:scenario5:worker-profile:${index}:v2`);
        const profile = {
            workerId: index + 1,
            latencyOffsetMs: Number((-12 + rng() * 42).toFixed(3)),
            loadOffset: Number((-0.06 + rng() * 0.12).toFixed(6)),
            costMultiplier: Number((0.88 + rng() * 0.24).toFixed(6)),
            reliabilityOffset: Number((-0.004 + rng() * 0.008).toFixed(6)),
        };
        if (protocolV2) profile.securityOffset = Number((-0.0005 + rng() * 0.001).toFixed(6));
        profile.relayLatencyBiasMs = Array.from({ length: 10 }, () => Number((gaussian(rng) * 9).toFixed(3)));
        return profile;
    });
}

function centralizedProfile() {
    return { workerId: 1, latencyOffsetMs: 0, loadOffset: 0, costMultiplier: 1,
        reliabilityOffset: 0, securityOffset: 0, relayLatencyBiasMs: Array(10).fill(0) };
}

function centralizedView(request) {
    if (!curriculumProtocol) return request;
    const disturbed = applyRegime(request, episodeAt(v21Curriculum, request.step));
    return { ...disturbed, phase: disturbed.regimeLabel };
}

function workerView(request, profile, rng) {
    if (curriculumProtocol) {
        const episode = episodeAt(v21Curriculum, request.step);
        const disturbed = applyRegime(request, episode);
        return {
            ...disturbed,
            phase: disturbed.regimeLabel,
            relays: disturbed.relays.map((relay, index) => ({
                ...relay,
                load: Number(clamp(relay.load + profile.loadOffset + gaussian(rng) * 0.012, 0.02, 0.99).toFixed(6)),
                latencyMs: Math.max(1, Math.round(relay.latencyMs + profile.latencyOffsetMs
                    + profile.relayLatencyBiasMs[index] + gaussian(rng) * 3)),
                gasGwei: Number(Math.max(0.1, relay.gasGwei * profile.costMultiplier).toFixed(3)),
                reliability: Number(clamp(relay.reliability + profile.reliabilityOffset, 0, 1).toFixed(6)),
                security: Number(clamp(relay.security + profile.securityOffset, 0, 1).toFixed(6)),
            })),
        };
    }
    const phase = phaseForStep(request.step);
    const recoveryProgress = phase === "recovery" ? (request.step - 2 * steps / 3) / (steps / 3) : 0;
    const stress = phase === "burst" ? 1 : phase === "recovery" ? Math.max(0, 1 - recoveryProgress) : 0;
    const stressed = new Set([0, 1, 4, 5, 8]);
    return {
        ...request,
        phase,
        relays: request.relays.map((relay, index) => {
            const targetedStress = stress * (stressed.has(index) ? 1 : 0.22);
            const load = clamp(relay.load + targetedStress * 0.30 + profile.loadOffset + gaussian(rng) * 0.012, 0.02, 0.98);
            const latencyMs = Math.max(1, Math.round(
                relay.latencyMs * (1 + targetedStress * 0.75) + profile.latencyOffsetMs + profile.relayLatencyBiasMs[index] + gaussian(rng) * 3
            ));
            const gasGwei = Math.max(0.1, relay.gasGwei * profile.costMultiplier * (1 + targetedStress * 0.18));
            const reliability = clamp(relay.reliability + profile.reliabilityOffset - targetedStress * 0.025, 0.90, 1);
            const security = protocolV2
                ? clamp(relay.security + profile.securityOffset - (index === 0 ? stress * 0.003 : 0), 0, 1)
                : relay.security;
            return { ...relay, load: Number(load.toFixed(6)), latencyMs, gasGwei: Number(gasGwei.toFixed(3)),
                reliability: Number(reliability.toFixed(6)), security: Number(security.toFixed(6)) };
        }),
    };
}

function summarizeV21ActionResponse(decisionRows, routeRows, activeWorkers = frlWorkers) {
    if (!curriculumProtocol) return { summaryRows: [], jsdRows: [] };
    const labels = ["nominal_recovery", ...v2Config.trainingCurriculum.regimes];
    const summaryRows = [];
    const distributions = new Map();
    for (const label of labels) {
        const decisions = decisionRows.filter(row => row.regime_label === label);
        const counts = Array.from({ length: ACTION_DIMENSION }, (_, action) => decisions.filter(row => row.action === action).length);
        distributions.set(label, counts);
        const firstResponses = decisions.filter(row => row.first_target_response === 1).map(row => row.response_delay_requests);
        const shockEpisodes = label === "nominal_recovery" ? 0
            : v21Curriculum.episodes.filter(row => row.regimeLabel === label).length * activeWorkers;
        const routes = routeRows.filter(row => row.regime_label === label);
        let transitions = 0; let churns = 0;
        const routeGroups = new Map();
        for (const row of routes) {
            const groupKey = `${row.worker_id}:${row.curriculum_episode}`;
            if (!routeGroups.has(groupKey)) routeGroups.set(groupKey, []);
            routeGroups.get(groupKey).push(row.selected_relay);
        }
        for (const relays of routeGroups.values()) for (let index = 1; index < relays.length; index++) {
            transitions++; churns += Number(relays[index] !== relays[index - 1]);
        }
        const boundaryRate = decisions.length
            ? mean(decisions.map(row => Number(row.boundary_saturated))) : 0;
        for (let action = 0; action < ACTION_DIMENSION; action++) summaryRows.push({ seed, regime_label: label, action,
            action_count: counts[action], action_fraction: decisions.length ? counts[action] / decisions.length : 0,
            decisions: decisions.length, action_entropy_nats: actionEntropy(counts),
            boundary_saturation_rate: boundaryRate,
            target_response_observed: firstResponses.length,
            target_response_censored: Math.max(0, shockEpisodes - firstResponses.length),
            mean_observed_response_delay_requests: firstResponses.length ? mean(firstResponses) : "",
            relay_churn_rate: transitions ? churns / transitions : 0 });
    }
    const jsdRows = [];
    for (let left = 0; left < labels.length; left++) for (let right = left + 1; right < labels.length; right++) {
        jsdRows.push({ seed, regime_left: labels[left], regime_right: labels[right],
            jensen_shannon_divergence_nats: jensenShannon(distributions.get(labels[left]), distributions.get(labels[right])) });
    }
    return { summaryRows, jsdRows };
}

function predictPolicy(evaluator, flat, shapes, states) {
    setFlatModel(evaluator.model, flat, shapes);
    return tf.tidy(() => {
        const input = tf.tensor2d(states, [states.length, evaluator.stateSize]);
        const values = evaluator.model.predict(input).arraySync();
        const actions = []; const relativeMargins = [];
        for (const row of values) {
            const sorted = row.map((value, action) => ({ value, action })).sort((a, b) => b.value - a.value);
            actions.push(sorted[0].action);
            relativeMargins.push((sorted[0].value - sorted[1].value) / Math.max(1e-6, Math.abs(sorted[0].value) + Math.abs(sorted[1].value)));
        }
        return { actions, relativeMargins, qValues: values };
    });
}

function deltaMoments(models, previousGlobal) {
    const dimension = previousGlobal.length;
    const meanDelta = new Float64Array(dimension); const stdDelta = new Float64Array(dimension);
    for (const model of models) for (let i = 0; i < dimension; i++) meanDelta[i] += (model[i] - previousGlobal[i]) / models.length;
    for (const model of models) for (let i = 0; i < dimension; i++) {
        const centered = (model[i] - previousGlobal[i]) - meanDelta[i]; stdDelta[i] += centered * centered / models.length;
    }
    for (let i = 0; i < dimension; i++) stdDelta[i] = Math.sqrt(stdDelta[i]);
    return { meanDelta, stdDelta };
}

function attackedModels(name, honestModels, previousGlobal, moments, round) {
    if (name === "clean") return honestModels;
    const rng = seedrandom(`${seed}:scenario5:tensor-attack:${name}:${round}:v2`);
    return honestModels.map((model, worker) => {
        if (worker >= byzantineWorkers) return model;
        const attacked = new Float64Array(model.length);
        if (name === "sign_flip") {
            for (let i = 0; i < model.length; i++) attacked[i] = previousGlobal[i] - 3 * (model[i] - previousGlobal[i]);
        } else if (name === "model_replacement") {
            for (let i = 0; i < model.length; i++) attacked[i] = previousGlobal[i] + 8 * (model[i] - previousGlobal[i]);
            const outputBiasStart = model.length - ACTION_DIMENSION;
            attacked[outputBiasStart] += 4;
            for (let action = 1; action < ACTION_DIMENSION; action++) attacked[outputBiasStart + action] -= 1;
        } else if (name === "little_is_enough") {
            for (let i = 0; i < model.length; i++) attacked[i] = previousGlobal[i] + moments.meanDelta[i] + 1.5 * moments.stdDelta[i];
        } else if (name === "in_distribution") {
            for (let i = 0; i < model.length; i++) {
                attacked[i] = previousGlobal[i] + moments.meanDelta[i] + gaussian(rng) * moments.stdDelta[i] * 0.5;
            }
        } else throw new Error(`Unknown full-tensor attack: ${name}`);
        return attacked;
    });
}

function aggregateTensorModels(models, strategy) {
    return aggregateFlat(models, strategy, { trimRatio: 0.2, iterations: 8, tolerance: 1e-5 });
}

async function runFederatedDqn() {
    const workload = protocolV2
        ? generateScenario1V2Workload(`${protocolV22 ? "CHARON_V2_2_FRL_WORKLOAD_ONLY" : protocolV21 ? "CHARON_V2_1_FRL_WORKLOAD_ONLY" : "scenario5-frl:v3"}:${seed}`, steps)
        : generateCommonWorkload(`${seed}:scenario5-frl:v2`, steps);
    const workloadSha256 = crypto.createHash("sha256").update(JSON.stringify(workload)).digest("hex");
    const profiles = trainingTopology === "centralized" ? [centralizedProfile()] : buildWorkerProfiles();
    Math.random = seedrandom(`${protocolV22 ? "CHARON_V2_2_MODEL_INIT_ONLY:" : protocolV21 ? "CHARON_V2_1_MODEL_INIT_ONLY:" : ""}${seed}:scenario5:shared-initial-model:${protocolV22 ? "v22" : protocolV21 ? "v21" : protocolV2 ? "v3" : "v2"}`);
    const template = new DQNAgent(agentConfig("reference")); const shapes = modelShapes(template); const initialGlobal = flattenModel(template);
    template.dispose();
    if (protocolV2 && initialGlobal.length !== MODEL_PARAMETER_COUNT) {
        throw new Error(`Protocol V2 model has ${initialGlobal.length} parameters, expected ${MODEL_PARAMETER_COUNT}`);
    }

    const workers = profiles.map((profile, index) => {
        Math.random = seedrandom(`${protocolV22 ? "CHARON_V2_2_WORKER_CONSTRUCTOR_ONLY:" : protocolV21 ? "CHARON_V2_1_WORKER_CONSTRUCTOR_ONLY:" : ""}${seed}:scenario5:worker-constructor:${index}:${protocolV22 ? "v22" : protocolV21 ? "v21" : "v2"}`);
        const agent = new DQNAgent(agentConfig("reference")); restoreFlatAgent(agent, initialGlobal, shapes); agent.weights = [20, 20, 20, 20, 20];
        return { profile, agent,
            trainRng: seedrandom(`${protocolV22 ? "CHARON_V2_2_WORKER_REPLAY_ONLY:" : protocolV21 ? "CHARON_V2_1_WORKER_REPLAY_ONLY:" : ""}${seed}:scenario5:worker-train:${index}:${protocolV22 ? "v22" : protocolV21 ? "v21" : "v2"}`),
            observationRng: seedrandom(`${protocolV22 ? "CHARON_V2_2_WORKER_OBSERVATION_ONLY:" : protocolV21 ? "CHARON_V2_1_WORKER_OBSERVATION_ONLY:" : ""}${seed}:scenario5:worker-observation:${index}:${protocolV22 ? "v22" : protocolV21 ? "v21" : "v2"}`),
            availability: {}, previous: null, pendingActions: [], respondedEpisodes: new Set(),
            laggedServiceCapacity: v2Config?.normalization.nominalCapacity ?? 0,
            roundRewards: [], roundLatencies: [], roundRelays: [], roundSuccesses: [], roundUnserved: [] };
    });
    Math.random = seedrandom(`${protocolV22 ? "CHARON_V2_2_EVALUATOR_ONLY:" : protocolV21 ? "CHARON_V2_1_EVALUATOR_ONLY:" : ""}${seed}:scenario5:evaluator:${protocolV22 ? "v22" : protocolV21 ? "v21" : "v2"}`);
    const evaluator = new DQNAgent(agentConfig("reference")); restoreFlatAgent(evaluator, initialGlobal, shapes);
    const probeStates = Array.from({ length: probeCount }, (_, i) => {
        const index = Math.min(steps - 1, Math.floor(i * steps / probeCount));
        const baseRequest = workload.requests[index];
        const request = curriculumProtocol ? applyRegime(baseRequest, episodeAt(v21Curriculum, baseRequest.step)) : baseRequest;
        return protocolV2
            ? v2State(request, [20, 20, 20, 20, 20], {}, v2Config.normalization.nominalCapacity)
            : stateFromRequest(request);
    });
    const convergenceRows = []; const workerRows = []; const robustnessRows = []; const checkpoints = [];
    const decisionRows = []; const routeRows = [];
    const checkpointRounds = new Set([1, Math.ceil(rounds / 4), Math.ceil(rounds / 2), Math.ceil(3 * rounds / 4), rounds]);
    let previousGlobal = Float64Array.from(initialGlobal); let completedSteps = 0;

    for (let round = 1; round <= rounds; round++) {
        const roundEnd = Math.floor(round * steps / rounds);
        while (completedSteps < roundEnd) {
            const request = workload.requests[completedSteps];
            for (const worker of workers) {
                Math.random = worker.trainRng;
                const view = trainingTopology === "centralized"
                    ? centralizedView(request) : workerView(request, worker.profile, worker.observationRng);
                if (protocolV2) applyPendingV2Actions(worker.agent, worker.pendingActions, request.step);
                const state = protocolV2
                    ? v2State(view, worker.agent.weights, worker.availability, worker.laggedServiceCapacity)
                    : stateFromRequest(view);
                let action = null;
                let decisionRecord = null;
                if (protocolV2) {
                    if (isV2DecisionStep(request.step)) {
                        const nextValidActions = validControllerActions(worker.agent.weights);
                        if (worker.previous) await worker.agent.train(
                            worker.previous.state,
                            worker.previous.action,
                            decisionReward(worker.previous.rewards),
                            state,
                            { nextValidActions }
                        );
                        action = worker.agent.act(state, nextValidActions);
                        if (curriculumProtocol) {
                            const episode = episodeAt(v21Curriculum, request.step);
                            const before = [...worker.agent.weights];
                            const proposed = worker.agent.getWeightsFromAction(action);
                            const firstTargetResponse = episode.targetAction !== null && action === episode.targetAction
                                && !worker.respondedEpisodes.has(episode.episodeId);
                            if (firstTargetResponse) worker.respondedEpisodes.add(episode.episodeId);
                            decisionRecord = { seed, worker_id: worker.profile.workerId, step: request.step,
                                curriculum_block: episode.block, curriculum_episode: episode.episodeId,
                                regime_label: episode.regimeLabel, onset_step: episode.onsetStep,
                                duration_requests: episode.durationRequests, target_relays: episode.targetRelays.join("|"),
                                severity: JSON.stringify(episode.severity), target_action: episode.targetAction ?? "", action,
                                action_direction: action < 5 ? "increase" : action < 10 ? "decrease" : "hold",
                                feasible_action_count: nextValidActions?.length ?? ACTION_DIMENSION,
                                action_matches_target: episode.targetAction === null ? "" : Number(action === episode.targetAction),
                                first_target_response: Number(firstTargetResponse),
                                response_delay_requests: firstTargetResponse ? request.step - episode.onsetStep : "",
                                boundary_saturated: Number(proposed.some(value => value <= 12.000001 || value >= 37.999999)),
                                w_sec_before: before[0], w_lat_before: before[1], w_cost_before: before[2],
                                w_load_before: before[3], w_rel_before: before[4],
                                w_sec_proposed: proposed[0], w_lat_proposed: proposed[1], w_cost_proposed: proposed[2],
                                w_load_proposed: proposed[3], w_rel_proposed: proposed[4] };
                        }
                        scheduleV2Action(worker.agent, worker.pendingActions, action, request.step);
                        worker.previous = { state, action, rewards: [],
                            creditStartStep: request.step + v2Config.controller.activationDelayRequests };
                    }
                } else {
                    if (worker.previous) await worker.agent.train(worker.previous.state, worker.previous.action, worker.previous.reward, state);
                    action = worker.agent.act(state); worker.agent.weights = worker.agent.getWeightsFromAction(action);
                }
                const choice = trainingChoice(view, worker.agent.weights, worker.availability);
                const outcome = trainingOutcome(view, choice, worker.availability); const reward = trainingReward(view, choice, outcome);
                if (curriculumProtocol) {
                    const selectedRelay = choice.relay?.name ?? "UNSERVED";
                    routeRows.push({ worker_id: worker.profile.workerId, curriculum_episode: view.curriculumEpisode,
                        regime_label: view.regimeLabel, selected_relay: selectedRelay });
                    if (decisionRecord) decisionRows.push({ ...decisionRecord, selected_relay: selectedRelay, realized_reward: reward });
                }
                worker.roundRewards.push(reward); worker.roundLatencies.push(outcome.e2eLatencyMs); worker.roundRelays.push(choice.relay?.name ?? "UNSERVED");
                worker.roundSuccesses.push(outcome.success); worker.roundUnserved.push(outcome.unserved ?? 0);
                if (protocolV2) {
                    if (!protocolV22 || request.step >= worker.previous.creditStartStep) worker.previous.rewards.push(reward);
                } else worker.previous = { state, action, reward };
                if (protocolV2) worker.laggedServiceCapacity = aggregateServiceCapacity(view);
            }
            completedSteps++;
        }

        const localModels = workers.map(worker => flattenModel(worker.agent));
        const localMaut = workers.map(worker => worker.agent.weights);
        const usesMedian = trainingTopology === "median_federated";
        const globalModel = trainingTopology === "centralized" ? localModels[0]
            : aggregateTensorModels(localModels, usesMedian ? "median" : "fedavg");
        // The median topology uses the exact circuit-bound MAUT aggregation.
        // Other topologies use a transparent arithmetic-mean diagnostic and
        // are not represented as robust-aggregation proof evidence.
        const globalMaut = usesMedian
            ? canonicalMautAggregation(quantizeMautVectors(localMaut)).proposed
            : projectWeights(Array.from({ length: 5 }, (_, dimension) => mean(localMaut.map(weights => weights[dimension]))));
        const aggregationLabel = trainingTopology === "median_federated" ? "coordinate_median_full_dqn_tensor"
            : trainingTopology === "fedavg_federated" ? "fedavg_full_dqn_tensor"
                : trainingTopology === "independent_local" ? "none_independent_local_posthoc_mean_diagnostic"
                    : "none_centralized_single_dqn";
        const modelDivergence = localModels.map(model => normalizedRmse(model, globalModel));
        const mautVariance = mean(Array.from({ length: 5 }, (_, dimension) => variance(localMaut.map(weights => weights[dimension]))));
        const rewards = workers.flatMap(worker => worker.roundRewards); const latencies = workers.flatMap(worker => worker.roundLatencies);
        const relays = workers.flatMap(worker => worker.roundRelays);
        convergenceRows.push({ seed, round, step_end: completedSteps, phase: phaseForStep(completedSteps), workers: frlWorkers,
            local_steps_this_round: roundEnd - Math.floor((round - 1) * steps / rounds), aggregation: aggregationLabel,
            polyak_tau: polyakTau, mean_reward: mean(rewards), p50_latency_ms: percentile(latencies, .5), p95_latency_ms: percentile(latencies, .95),
            relay_entropy: entropy(relays), model_update_nrmse: normalizedRmse(globalModel, previousGlobal),
            worker_model_divergence_mean: mean(modelDivergence), worker_model_divergence_p95: percentile(modelDivergence, .95),
            ...(protocolV2 ? {
                success_rate: mean(workers.flatMap(worker => worker.roundSuccesses)),
                unserved_rate: mean(workers.flatMap(worker => worker.roundUnserved)),
            } : {}),
            worker_maut_variance: mautVariance, global_sec: globalMaut[0], global_lat: globalMaut[1], global_cost: globalMaut[2],
            global_load: globalMaut[3], global_rel: globalMaut[4], global_model_sha256: modelHash(globalModel) });
        workers.forEach((worker, index) => workerRows.push({ seed, round, step_end: completedSteps, phase: phaseForStep(completedSteps),
            worker_id: worker.profile.workerId, latency_offset_ms: worker.profile.latencyOffsetMs,
            load_offset: worker.profile.loadOffset, cost_multiplier: worker.profile.costMultiplier,
            reliability_offset: worker.profile.reliabilityOffset,
            ...(protocolV2 ? { security_offset: worker.profile.securityOffset } : {}),
            mean_reward: mean(worker.roundRewards),
            ...(protocolV2 ? {
                success_rate: mean(worker.roundSuccesses),
                unserved_rate: mean(worker.roundUnserved),
            } : {}),
            p50_latency_ms: percentile(worker.roundLatencies, .5), p95_latency_ms: percentile(worker.roundLatencies, .95),
            relay_entropy: entropy(worker.roundRelays), epsilon: worker.agent.epsilon,
            model_divergence_nrmse: modelDivergence[index], local_model_sha256: modelHash(localModels[index]),
            w_sec: worker.agent.weights[0], w_lat: worker.agent.weights[1], w_cost: worker.agent.weights[2],
            w_load: worker.agent.weights[3], w_rel: worker.agent.weights[4] }));

        if (!skipAuxiliary && (round % robustnessEvery === 0 || round === rounds)) {
            const moments = deltaMoments(localModels, previousGlobal);
            const variants = new Map(attacks.map(attack => [attack, attackedModels(attack, localModels, previousGlobal, moments, round)]));
            for (const strategy of strategies) {
                const cleanGlobal = aggregateTensorModels(localModels, strategy); const cleanPolicy = predictPolicy(evaluator, cleanGlobal, shapes, probeStates);
                for (const attack of attacks) {
                    const attackedGlobal = aggregateTensorModels(variants.get(attack), strategy);
                    const attackedPolicy = predictPolicy(evaluator, attackedGlobal, shapes, probeStates);
                    const disagreements = attackedPolicy.actions.filter((action, i) => action !== cleanPolicy.actions[i]).length / probeCount;
                    const policyRegrets = attackedPolicy.actions.map((action, i) => {
                        const cleanAction = cleanPolicy.actions[i]; const cleanBest = cleanPolicy.qValues[i][cleanAction];
                        const cleanAttackedChoice = cleanPolicy.qValues[i][action];
                        return (cleanBest - cleanAttackedChoice) / Math.max(1e-6, Math.abs(cleanBest) + Math.abs(cleanAttackedChoice));
                    });
                    const meanPolicyRegret = mean(policyRegrets);
                    const cleanTargetRate = cleanPolicy.actions.filter(action => action === 0).length / probeCount;
                    const attackedTargetRate = attackedPolicy.actions.filter(action => action === 0).length / probeCount;
                    robustnessRows.push({ seed, round, step_end: completedSteps, phase: phaseForStep(completedSteps), attack, strategy,
                        workers: frlWorkers, byzantine_workers: attack === "clean" ? 0 : byzantineWorkers,
                        byzantine_fraction: attack === "clean" ? 0 : byzantineWorkers / frlWorkers,
                        tensor_parameters: globalModel.length, parameter_nrmse: normalizedRmse(attackedGlobal, cleanGlobal),
                        cosine_distance: cosineDistance(attackedGlobal, cleanGlobal), policy_action_diversion: disagreements,
                        mean_clean_relative_margin: mean(cleanPolicy.relativeMargins), mean_clean_policy_regret: meanPolicyRegret,
                        targeted_action_rate_delta: attackedTargetRate - cleanTargetRate,
                        attack_success: disagreements >= 0.10 && meanPolicyRegret >= 0.01 ? 1 : 0 });
                }
            }
        }

        if (checkpointRounds.has(round)) checkpoints.push({ round, step: completedSteps, sha256: modelHash(globalModel), flatModel: Array.from(globalModel) });
        for (const worker of workers) {
            if (trainingTopology === "median_federated" || trainingTopology === "fedavg_federated") {
                blendFlatAgent(worker.agent, globalModel, shapes, polyakTau);
                worker.agent.weights = projectWeights(worker.agent.weights.map((value, i) => value * (1 - polyakTau) + globalMaut[i] * polyakTau));
            }
            worker.roundRewards = []; worker.roundLatencies = []; worker.roundRelays = [];
            worker.roundSuccesses = []; worker.roundUnserved = [];
        }
        previousGlobal = globalModel;
        if (round === 1 || round % Math.max(1, Math.floor(rounds / 10)) === 0 || round === rounds) {
            console.log(`  FRL round ${round}/${rounds}: step=${completedSteps}, reward=${convergenceRows.at(-1).mean_reward.toFixed(4)}, divergence=${convergenceRows.at(-1).worker_model_divergence_mean.toExponential(2)}`);
        }
    }

    const finalWorkerModels = trainingTopology === "independent_local"
        ? workers.map(worker => Array.from(flattenModel(worker.agent))) : null;
    const finalWorkerMautWeights = trainingTopology === "independent_local"
        ? workers.map(worker => [...worker.agent.weights]) : null;
    for (const worker of workers) worker.agent.dispose();
    evaluator.dispose();
    const actionResponse = summarizeV21ActionResponse(decisionRows, routeRows, workers.length);
    return { convergenceRows, workerRows, robustnessRows, decisionRows,
        actionResponseRows: actionResponse.summaryRows, regimeJsdRows: actionResponse.jsdRows, checkpoints: {
        schemaVersion: protocolV22 ? 4 : protocolV21 ? 3 : protocolV2 ? 2 : 1,
        ...(protocolV2 ? { protocolVersion, stateDimension: STATE_DIMENSION } : {}),
        ...(protocolV2 ? { trainingDynamics: {
            trainingTopology,
            controller: v2Config.controller,
            temporalTransformation: "gamma_decision=gamma_request^cadence; epsilon_decay_decision=epsilon_decay_request^cadence; target_updates_scaled_by_cadence",
            effectiveReferenceDqn: agentConfig("reference"),
            ...(curriculumProtocol ? { curriculum: { rngDomain: v21Curriculum.rngDomain,
                schemaVersion: v21Curriculum.schemaVersion, blocks: v21Curriculum.blocks,
                blockLengthRequests: v21Curriculum.blockLengthRequests,
                curriculumSha256: crypto.createHash("sha256").update(JSON.stringify(v21Curriculum)).digest("hex"),
                regimeLabelInObservation: false } } : {}),
        } } : {}),
        seed, trainingTopology, initialModelSha256: modelHash(initialGlobal), workloadSha256,
        tensorShapes: shapes, parameters: initialGlobal.length, workerProfiles: profiles, checkpoints,
        ...(finalWorkerModels ? { finalWorkerModels, finalWorkerMautWeights } : {}),
    } };
}

function csv(file, rows) {
    const columns = Object.keys(rows[0]); const escape = value => /[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : value;
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}

async function main() {
    const runStartedAt = process.hrtime.bigint();
    fs.mkdirSync(outputDir, { recursive: true });
    const versionTag = protocolV22 ? "_v22" : protocolV21 ? "_v21" : protocolV2 ? "_v2" : "";
    const dqnFile = path.join(outputDir, `scenario5_dqn_sensitivity${versionTag}_seed${seed}.csv`);
    const aggregationFile = path.join(outputDir, `scenario5_aggregation_robustness${versionTag}_seed${seed}.csv`);
    const frlFile = path.join(outputDir, `scenario5_frl_convergence${versionTag}_seed${seed}.csv`);
    const workerFile = path.join(outputDir, `scenario5_worker_trace${versionTag}_seed${seed}.csv`);
    const tensorFile = path.join(outputDir, `scenario5_tensor_robustness${versionTag}_seed${seed}.csv`);
    const checkpointFile = path.join(outputDir, `scenario5_frl_checkpoints${versionTag}_seed${seed}.json`);
    const summaryFile = path.join(outputDir, `scenario5_summary${versionTag}_seed${seed}.json`);
    const curriculumFile = curriculumProtocol ? path.join(outputDir, `scenario5_curriculum_${protocolV22 ? "v22" : "v21"}_seed${seed}.json`) : null;
    const decisionFile = curriculumProtocol ? path.join(outputDir, `scenario5_decision_trace_${protocolV22 ? "v22" : "v21"}_seed${seed}.csv`) : null;
    const actionResponseFile = curriculumProtocol ? path.join(outputDir, `scenario5_action_response_${protocolV22 ? "v22" : "v21"}_seed${seed}.csv`) : null;
    const regimeJsdFile = curriculumProtocol ? path.join(outputDir, `scenario5_regime_jsd_${protocolV22 ? "v22" : "v21"}_seed${seed}.csv`) : null;
    const outputFiles = [...(!skipAuxiliary ? [dqnFile, aggregationFile, tensorFile] : []), frlFile, workerFile, checkpointFile, summaryFile,
        ...(curriculumProtocol ? [curriculumFile, decisionFile, actionResponseFile, regimeJsdFile] : [])];
    for (const file of outputFiles) {
        if (fs.existsSync(file)) throw new Error(`Refusing to overwrite: ${file}`);
    }
    const versionLabel = protocolV22 ? " V2.2" : protocolV21 ? " V2.1" : protocolV2 ? " V2" : "";
    if (!skipAuxiliary) console.log(`Scenario 5${versionLabel}A: ${configNames.length} single-agent DQN sensitivity configurations...`);
    const dqn = skipAuxiliary ? { rows: [], summaries: [] } : await runDqn();
    const aggregationRows = skipAuxiliary ? [] : runAggregation();
    const activeWorkers = trainingTopology === "centralized" ? 1 : frlWorkers;
    console.log(`Scenario 5${versionLabel}B: topology=${trainingTopology}, ${activeWorkers} DQN worker(s), ${rounds} trace intervals...`);
    const federated = await runFederatedDqn();
    const elapsedSeconds = Number(process.hrtime.bigint() - runStartedAt) / 1e9;
    if (!skipAuxiliary) { csv(dqnFile, dqn.rows); csv(aggregationFile, aggregationRows); csv(tensorFile, federated.robustnessRows); }
    csv(frlFile, federated.convergenceRows); csv(workerFile, federated.workerRows);
    if (curriculumProtocol) {
        csv(decisionFile, federated.decisionRows); csv(actionResponseFile, federated.actionResponseRows);
        csv(regimeJsdFile, federated.regimeJsdRows);
        fs.writeFileSync(curriculumFile, JSON.stringify(v21Curriculum, null, 2));
    }
    fs.writeFileSync(checkpointFile, JSON.stringify(federated.checkpoints));
    fs.writeFileSync(summaryFile, JSON.stringify({ schemaVersion: protocolV22 ? 4 : protocolV21 ? 3 : protocolV2 ? 2 : 1, seed,
        ...(protocolV2 ? {
            protocolVersion,
            stateSchema: { dimension: STATE_DIMENSION, parameterCount: MODEL_PARAMETER_COUNT },
            controllerCadence: v2Config.controller,
            effectiveDqnConfigs: Object.fromEntries(configNames.map(name => [name, agentConfig(name)])),
            developmentCandidateConfig: path.relative(ROOT, v2ConfigFile).replace(/\\/g, "/"),
            ...(curriculumProtocol ? { trainingCurriculum: { curriculumFile: path.basename(curriculumFile),
                curriculumSha256: crypto.createHash("sha256").update(JSON.stringify(v21Curriculum)).digest("hex"),
                rngDomain: v21Curriculum.rngDomain, blocks: v21Curriculum.blocks,
                regimeLabelInObservation: false, actionResponseDiagnostics: {
                    decisionRows: federated.decisionRows.length, summaryRows: federated.actionResponseRows.length,
                    jsdRows: federated.regimeJsdRows.length } } } : {}),
        } : {}),
        provenance: "SYNTHETIC_NON_IID_MULTIWORKER_DQN_AND_CONTROLLED_FULL_TENSOR_ATTACK_REPLAY",
        dqn: dqn.summaries, mautUpdateReplay: { rounds, attacks, strategies, workers: 30, byzantineWorkers: 9 },
        federatedDqn: { workers: activeWorkers, byzantineWorkers, rounds, polyakTau, trainingTopology,
            aggregation: federated.convergenceRows[0].aggregation,
            mautAggregation: trainingTopology === "median_federated"
                ? "commitment_bound_quantized_coordinate_median_v1" : "diagnostic_arithmetic_mean_or_not_applicable",
            tensorParameters: federated.checkpoints.parameters, robustnessEvery, probeCount,
            attacksInjectedIntoTraining: false, robustnessDesign: "one-round deterministic replay over honest Non-IID DQN worker updates",
            attackerKnowledge: "static Byzantine set with white-box coordinate moments",
            attackSuccessPolicyDiversion: 0.10, attackSuccessMeanCleanPolicyRegret: 0.01 },
        runtime: { elapsedSeconds, clock: "process.hrtime.bigint", excludesExternalServiceWaits: true },
        limitations: ["Synthetic deterministic relay observations rather than public-chain wall-clock telemetry",
            "Adaptive poisoning is evaluated by one-round trace replay and is not fed back into later worker training",
            "No privacy, secure-aggregation, or production-network claim"] }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: protocolV22 ? "scenario5_convergence_sensitivity_v22"
        : protocolV21 ? "scenario5_convergence_sensitivity_v21"
        : protocolV2 ? "scenario5_convergence_sensitivity_v2" : "scenario5_convergence_sensitivity", seed,
        config: { provenance: "SYNTHETIC_NON_IID_MULTIWORKER_DQN_AND_CONTROLLED_FULL_TENSOR_ATTACK_REPLAY", steps, rounds,
            configs: configNames, attacks, strategies, frlWorkers: activeWorkers, byzantineWorkers, polyakTau, robustnessEvery, probeCount,
            trainingTopology, skipAuxiliary,
            ...(protocolV2 ? { protocolVersion, stateDimension: STATE_DIMENSION,
              tensorParameters: federated.checkpoints.parameters } : {}),
              ...(protocolV2 ? { controllerCadence: v2Config.controller } : {}),
            fullTensorFederation: true, fullSystemRequired: false, wallClockDelayExcluded: true, measuredRunDurationSeconds: elapsedSeconds },
        files: outputFiles.map(file => path.basename(file)) });
    console.log(`Completed Scenario 5${versionLabel} seed=${seed}: ${dqn.rows.length} sensitivity rows, ${federated.convergenceRows.length} FRL rounds, ${federated.workerRows.length} worker-trace rows, ${federated.robustnessRows.length} tensor-attack rows${curriculumProtocol ? `, ${federated.decisionRows.length} decision rows` : ""} in ${elapsedSeconds.toFixed(1)}s`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
