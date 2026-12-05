"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const tf = require("@tensorflow/tfjs");
const { DQNAgent } = require("./DQNAgent");
const { aggregate } = require("./lib/aggregation");
const { aggregateFlat } = require("./lib/tensor-aggregation");
const { projectWeights } = require("./lib/maut");
const {
    generateCommonWorkload,
    stateFromRequest,
    chooseRelay,
    executeRoute,
    rewardForOutcome,
} = require("./lib/scenario1-common");
const { generateScenario1V2Workload } = require("./lib/scenario1-v2-workload");
const { encodeControllerStateV2, STATE_DIMENSION, MODEL_PARAMETER_COUNT } = require("./lib/controller-v2");
const { chooseRelayV2, executeRouteV2, realizedRewardV2 } = require("./lib/scenario1-v2");
const { loadProtocolV2, assertRunAllowed } = require("./lib/protocol-v2");
const {
    BALANCED_WEIGHTS,
    armConfig,
    faultProfile,
    faultyWorkerIds,
    imbalanceScore,
    convexBlend,
    mean,
    percentile,
} = require("./lib/scenario6-ablation");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");

const ROOT = path.join(__dirname, "..");
const argv = process.argv.slice(2);
const authorized = argv.includes("--run");
const seed = String(argValue("seed", "Charon2026"));
const protocolV2 = argv.includes("--protocol-v2");
const requestedRole = String(argValue("role", "development"));
const v2ConfigFile = path.resolve(argValue("v2-config", path.join(ROOT, "configs", "protocol-v2-development-candidate.json")));
const v2Config = protocolV2
    ? JSON.parse(fs.readFileSync(v2ConfigFile, "utf8").replace(/^\uFEFF/, ""))
    : null;
if (protocolV2) {
    if (!new Set(["development", "finalTest"]).has(requestedRole)) {
        throw new RangeError("--role must be development or finalTest for Protocol V2");
    }
    const { protocol } = loadProtocolV2();
    assertRunAllowed(protocol, Number(seed), requestedRole);
    if (v2Config.status !== "development-candidate-not-final-test-locked") {
        throw new Error("Scenario 6 V2 requires an explicit development-candidate configuration");
    }
}
const arm = String(argValue("arm", "swarm-no-controller"));
const design = armConfig(arm);
const steps = numericArg("steps", 250);
const rounds = numericArg("rounds", 125);
const workersCount = numericArg("workers", 30);
const faultCount = numericArg("fault-count", 1);
const controllerAlpha = numericArg("controller-alpha", design.controller ? 0.15 : 0);
const federationTau = numericArg("federation-tau", 0.30);
const localActionAlpha = numericArg("local-action-alpha", 0.10);
const recoveryThreshold = numericArg("recovery-threshold", 5);
const recoveryWindow = numericArg("recovery-window", 20);
const relapseThreshold = numericArg("relapse-threshold", 7);
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "scratch", "scenario6-ablation")));

for (const [name, value] of Object.entries({ steps, rounds, workersCount, faultCount, recoveryWindow })) {
    if (!Number.isInteger(value) || value < 1) throw new RangeError(`--${name} must be a positive integer`);
}
if (workersCount < 3) throw new RangeError("--workers must be at least 3");
if (faultCount >= workersCount) throw new RangeError("--fault-count must leave at least one healthy worker");
if (rounds > steps) throw new RangeError("--rounds cannot exceed --steps");
if (!(controllerAlpha >= 0 && controllerAlpha <= 1)) throw new RangeError("--controller-alpha must be in [0, 1]");
if (!(federationTau > 0 && federationTau <= 1)) throw new RangeError("--federation-tau must be in (0, 1]");
if (!(localActionAlpha > 0 && localActionAlpha <= 1)) throw new RangeError("--local-action-alpha must be in (0, 1]");
if (design.controller !== (controllerAlpha > 0)) {
    throw new Error(`${arm} requires controller alpha ${design.controller ? "> 0" : "= 0"}`);
}
if (!(recoveryThreshold >= 0) || !(relapseThreshold > recoveryThreshold)) {
    throw new RangeError("Recovery threshold must be non-negative and relapse threshold must be larger");
}

const stem = `scenario6_ablation_${arm}_fault${faultCount}_seed${seed}${protocolV2 ? "_v2" : ""}`;
const stepFile = path.join(outputDir, `${stem}_steps.csv`);
const workerFile = path.join(outputDir, `${stem}_workers.csv`);
const summaryFile = path.join(outputDir, `${stem}_summary.json`);
const expectedFiles = [stepFile, workerFile, summaryFile];

console.log(`Scenario 6${protocolV2 ? " V2" : ""} self-healing ablation preflight`);
console.log(`  Arm:         ${arm}`);
console.log(`  DQN clients: ${workersCount}; faulty=${faultCount}`);
console.log(`  Workload:    ${steps} local steps; ${design.federation ? `${rounds} synchronous median rounds` : "no federation"}`);
console.log(`  Controller:  ${design.controller ? `target-informed stabilization from step 1 (alpha=${controllerAlpha})` : "disabled"}`);
if (protocolV2) console.log(`  State/model: 15 features; ${MODEL_PARAMETER_COUNT} DQN parameters; role=${requestedRole}`);
console.log(`  Output:      ${outputDir}`);
console.log(`  Provenance:  controlled synthetic Non-IID simulation; no physical E2E claim`);
if (!authorized) {
    console.log("Preflight passed. No experiment was run (add --run).");
    process.exit(0);
}

fs.mkdirSync(outputDir, { recursive: true });
for (const file of expectedFiles) if (fs.existsSync(file)) throw new Error(`Refusing to overwrite existing evidence: ${file}`);

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function gaussian(rng) {
    const u = Math.max(Number.EPSILON, rng());
    const v = Math.max(Number.EPSILON, rng());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function modelShapes(agent) { return agent.model.getWeights().map(weight => [...weight.shape]); }
function flattenModel(agent) {
    const flat = [];
    for (const tensor of agent.model.getWeights()) flat.push(...tensor.dataSync());
    return Float64Array.from(flat);
}
function setFlatModel(model, flat, shapes) {
    let offset = 0;
    const tensors = shapes.map(shape => {
        const length = shape.reduce((product, value) => product * value, 1);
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
function blendFlatAgent(agent, globalFlat, shapes, alpha) {
    const local = agent.model.getWeights();
    let offset = 0;
    const blended = local.map((tensor, index) => tf.tidy(() => {
        const length = shapes[index].reduce((product, value) => product * value, 1);
        const globalTensor = tf.tensor(Float32Array.from(globalFlat.slice(offset, offset + length)), shapes[index]);
        offset += length;
        return tensor.mul(1 - alpha).add(globalTensor.mul(alpha));
    }));
    agent.model.setWeights(blended);
    blended.forEach(tensor => tensor.dispose());
    agent.updateTargetModel();
}
function normalizeMaut(values) {
    const positive = values.map(value => Math.max(0.01, value));
    const total = positive.reduce((sum, value) => sum + value, 0);
    return projectWeights(positive.map(value => value * 100 / total));
}
function csvEscape(value) {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty CSV: ${file}`);
    const columns = Object.keys(rows[0]);
    const content = [columns.join(","), ...rows.map(row => columns.map(column => csvEscape(row[column])).join(","))].join("\n") + "\n";
    fs.writeFileSync(file, content);
}

function aggregateServiceCapacity(request) {
    return request.relays.reduce((total, relay) => total + Math.max(0, relay.capacity || 0), 0);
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

function isV2DecisionStep(step) {
    return (step - 1) % v2Config.controller.updateCadenceRequests === 0;
}

function applyPendingV2Actions(worker, step) {
    while (worker.pendingActions.length && worker.pendingActions[0].activateAt <= step) {
        worker.agent.weights = worker.agent.getWeightsFromAction(worker.pendingActions.shift().action);
    }
}

function scheduleV2Action(worker, action, step) {
    const delay = v2Config.controller.activationDelayRequests;
    if (delay === 0) worker.agent.weights = worker.agent.getWeightsFromAction(action);
    else worker.pendingActions.push({ activateAt: step + delay, action });
}

function v2DecisionReward(rewards) {
    if (!rewards.length) throw new Error("Protocol V2 decision interval has no realized rewards");
    if (v2Config.controller.decisionRewardAggregation !== "mean_over_cadence") {
        throw new Error("Unsupported Protocol V2 decision reward aggregation");
    }
    return mean(rewards);
}

function buildWorkerProfiles() {
    return Array.from({ length: workersCount }, (_, index) => {
        const rng = seedrandom(`${seed}:scenario6:worker-profile:${index}:v1`);
        const profile = {
            workerId: index + 1,
            latencyOffsetMs: Number((-12 + rng() * 42).toFixed(3)),
            loadOffset: Number((-0.06 + rng() * 0.12).toFixed(6)),
            costMultiplier: Number((0.88 + rng() * 0.24).toFixed(6)),
            reliabilityOffset: Number((-0.004 + rng() * 0.008).toFixed(6)),
            relayLatencyBiasMs: Array.from({ length: 10 }, () => Number((gaussian(rng) * 9).toFixed(3))),
        };
        if (protocolV2) profile.securityOffset = Number((-0.0005 + rng() * 0.001).toFixed(6));
        return profile;
    });
}

function workerView(request, profile, rng) {
    return {
        ...request,
        relays: request.relays.map((relay, index) => {
            const load = clamp(relay.load + profile.loadOffset + gaussian(rng) * 0.012, 0.02, 0.98);
            const latencyMs = Math.max(1, Math.round(relay.latencyMs + profile.latencyOffsetMs + profile.relayLatencyBiasMs[index] + gaussian(rng) * 3));
            const gasGwei = Math.max(0.1, relay.gasGwei * profile.costMultiplier);
            const reliability = clamp(relay.reliability + profile.reliabilityOffset, 0.90, 1);
            const security = protocolV2
                ? clamp(relay.security + profile.securityOffset, 0, 1)
                : relay.security;
            return {
                ...relay,
                load: Number(load.toFixed(6)),
                latencyMs,
                gasGwei: Number(gasGwei.toFixed(3)),
                reliability: Number(reliability.toFixed(6)),
                security: Number(security.toFixed(6)),
            };
        }),
    };
}

function updateRecovery(worker, step, faultResidual) {
    if (worker.sustainedRecoveryStep !== null) {
        if (faultResidual > relapseThreshold) {
            worker.relapses++;
            worker.sustainedRecoveryStep = null;
            worker.recoveryStreak = 0;
        }
    }
    if (faultResidual <= recoveryThreshold) {
        worker.firstRecoveryStep ??= step;
        worker.recoveryStreak++;
        if (worker.sustainedRecoveryStep === null && worker.recoveryStreak >= recoveryWindow) {
            worker.sustainedRecoveryStep = step;
            worker.firstSustainedRecoveryStep ??= step;
        }
    } else if (worker.sustainedRecoveryStep === null) {
        worker.recoveryStreak = 0;
    }
}

function recoveryState(worker) {
    if (worker.sustainedRecoveryStep !== null) return "STABILIZED";
    if (worker.recoveryStreak > 0) return "RECOVERING";
    return "SEARCHING";
}

function healthyConsensus(workers) {
    const healthy = workers.filter(worker => !worker.faulty);
    if (!healthy.length) throw new Error("Scenario 6 requires at least one healthy worker as a counterfactual consensus");
    return normalizeMaut(aggregate(healthy.map(worker => worker.agent.weights), "median"));
}

function makeStepRow(step, federationRound, workers, globalMaut) {
    const faulty = workers.filter(worker => worker.faulty);
    const healthy = workers.filter(worker => !worker.faulty);
    const consensus = healthyConsensus(workers);
    const faultyTargetDeviation = faulty.map(worker => imbalanceScore(worker.agent.weights));
    const faultyConsensusGap = faulty.map(worker => imbalanceScore(worker.agent.weights, consensus));
    const healthyTargetDeviation = healthy.map(worker => imbalanceScore(worker.agent.weights));
    const latencies = workers.map(worker => worker.lastLatency).filter(Number.isFinite);
    const faultyLatencies = faulty.map(worker => worker.lastLatency).filter(Number.isFinite);
    const rewards = workers.map(worker => worker.lastReward).filter(Number.isFinite);
    const faultyRewards = faulty.map(worker => worker.lastReward).filter(Number.isFinite);
    return {
        seed,
        arm,
        provenance: "SYNTHETIC_NON_IID_30_DQN_CONTROLLED_ABLATION",
        step,
        federation_round: federationRound,
        workers: workersCount,
        faulty_workers: faultCount,
        fault_fraction: faultCount / workersCount,
        federation_enabled: design.federation ? 1 : 0,
        controller_enabled: design.controller ? 1 : 0,
        ...(protocolV2 ? { protocol_version: "2.0.0-pre-final-lock", state_dimension: STATE_DIMENSION } : {}),
        controller_alpha: controllerAlpha,
        global_w_sec: globalMaut?.[0] ?? "",
        global_w_lat: globalMaut?.[1] ?? "",
        global_w_cost: globalMaut?.[2] ?? "",
        global_w_load: globalMaut?.[3] ?? "",
        global_w_rel: globalMaut?.[4] ?? "",
        global_imbalance: globalMaut ? imbalanceScore(globalMaut) : "",
        healthy_consensus_w_sec: consensus[0],
        healthy_consensus_w_lat: consensus[1],
        healthy_consensus_w_cost: consensus[2],
        healthy_consensus_w_load: consensus[3],
        healthy_consensus_w_rel: consensus[4],
        faulty_mean_target_deviation: mean(faultyTargetDeviation),
        faulty_p95_target_deviation: percentile(faultyTargetDeviation, 0.95),
        faulty_mean_consensus_gap: mean(faultyConsensusGap),
        faulty_p95_consensus_gap: percentile(faultyConsensusGap, 0.95),
        faulty_recovered_fraction: faultyConsensusGap.filter(value => value <= recoveryThreshold).length / faulty.length,
        healthy_mean_target_deviation: healthyTargetDeviation.length ? mean(healthyTargetDeviation) : "",
        all_mean_reward: rewards.length ? mean(rewards) : "",
        faulty_mean_reward: faultyRewards.length ? mean(faultyRewards) : "",
        all_p50_simulated_routing_latency_ms: latencies.length ? percentile(latencies, 0.50) : "",
        all_p95_simulated_routing_latency_ms: latencies.length ? percentile(latencies, 0.95) : "",
        faulty_p50_simulated_routing_latency_ms: faultyLatencies.length ? percentile(faultyLatencies, 0.50) : "",
    };
}

function appendWorkerRows(rows, step, federationRound, workers) {
    const consensus = healthyConsensus(workers);
    for (const worker of workers) {
        rows.push({
            seed,
            arm,
            provenance: "SYNTHETIC_NON_IID_30_DQN_CONTROLLED_ABLATION",
            step,
            federation_round: federationRound,
            worker_id: worker.profile.workerId,
            faulty: worker.faulty ? 1 : 0,
            fault_rank: worker.faultRank ?? "",
            w_sec: worker.agent.weights[0],
            w_lat: worker.agent.weights[1],
            w_cost: worker.agent.weights[2],
            w_load: worker.agent.weights[3],
            w_rel: worker.agent.weights[4],
            target_deviation: imbalanceScore(worker.agent.weights),
            healthy_consensus_gap: imbalanceScore(worker.agent.weights, consensus),
            recovery_streak: worker.recoveryStreak,
            recovery_state: recoveryState(worker),
            first_recovery_step: worker.firstRecoveryStep ?? "",
            sustained_recovery_step: worker.sustainedRecoveryStep ?? "",
            first_sustained_recovery_step: worker.firstSustainedRecoveryStep ?? "",
            relapse_count: worker.relapses,
            epsilon: worker.agent.epsilon,
            reward: worker.lastReward ?? "",
            simulated_routing_latency_ms: worker.lastLatency ?? "",
            selected_relay: worker.lastRelay ?? "",
            ...(protocolV2 ? {
                success: worker.lastSuccess ?? "",
                unserved: worker.lastUnserved ?? "",
            } : {}),
        });
    }
}

async function runExperiment() {
    const runStartedAt = process.hrtime.bigint();
    const workload = protocolV2
        ? generateScenario1V2Workload(`${seed}:scenario6-ablation:common:v2`, steps)
        : generateCommonWorkload(`${seed}:scenario6-ablation:common:v1`, steps);
    const profiles = buildWorkerProfiles();
    const faultyIds = faultyWorkerIds(workersCount, faultCount, seed);
    const faultRanks = new Map(faultyIds.map((workerId, rank) => [workerId, rank]));

    Math.random = seedrandom(`${seed}:scenario6-ablation:shared-model:v1`);
    const template = new DQNAgent(protocolV2 ? { stateSize: STATE_DIMENSION } : {});
    const shapes = modelShapes(template);
    const initialModel = flattenModel(template);
    template.dispose();
    if (protocolV2 && initialModel.length !== MODEL_PARAMETER_COUNT) {
        throw new Error(`Protocol V2 model has ${initialModel.length} parameters, expected ${MODEL_PARAMETER_COUNT}`);
    }

    const workers = profiles.map((profile, index) => {
        Math.random = seedrandom(`${seed}:scenario6-ablation:constructor:${index}:v1`);
        const agent = new DQNAgent(protocolV2 ? { stateSize: STATE_DIMENSION } : {});
        restoreFlatAgent(agent, initialModel, shapes);
        const faultRank = faultRanks.get(profile.workerId);
        const faulty = faultRank !== undefined;
        agent.weights = faulty ? faultProfile(faultRank) : [...BALANCED_WEIGHTS];
        return {
            profile,
            agent,
            faulty,
            faultRank,
            trainRng: seedrandom(`${seed}:scenario6-ablation:training:${index}:v1`),
            observationRng: seedrandom(`${seed}:scenario6-ablation:observation:${index}:v1`),
            availability: {},
            pendingActions: [],
            laggedServiceCapacity: v2Config?.normalization.nominalCapacity ?? 0,
            previous: null,
            recoveryStreak: 0,
            firstRecoveryStep: null,
            sustainedRecoveryStep: null,
            firstSustainedRecoveryStep: null,
            relapses: 0,
            lastReward: null,
            lastLatency: null,
            lastRelay: null,
            lastSuccess: null,
            lastUnserved: null,
        };
    });

    const roundAtStep = new Map();
    for (let round = 1; round <= rounds; round++) roundAtStep.set(Math.floor(round * steps / rounds), round);
    const stepRows = [makeStepRow(0, 0, workers, null)];
    const workerRows = [];
    appendWorkerRows(workerRows, 0, 0, workers);
    let federationRound = 0;
    let globalMaut = null;

    for (const request of workload.requests) {
        const views = new Map();
        for (const worker of workers) {
            Math.random = worker.trainRng;
            const view = workerView(request, worker.profile, worker.observationRng);
            if (protocolV2) applyPendingV2Actions(worker, request.step);
            const state = protocolV2
                ? v2State(view, worker.agent.weights, worker.availability, worker.laggedServiceCapacity)
                : stateFromRequest(view);
            let action = null;
            if (protocolV2) {
                if (isV2DecisionStep(request.step)) {
                    if (worker.previous) await worker.agent.train(
                        worker.previous.state,
                        worker.previous.action,
                        v2DecisionReward(worker.previous.rewards),
                        state
                    );
                    action = worker.agent.act(state);
                    scheduleV2Action(worker, action, request.step);
                    worker.previous = { state, action, rewards: [] };
                }
            } else {
                if (worker.previous) await worker.agent.train(worker.previous.state, worker.previous.action, worker.previous.reward, state);
                action = worker.agent.act(state);
                const actionTarget = worker.agent.getWeightsFromAction(action);
                worker.agent.weights = convexBlend(worker.agent.weights, actionTarget, localActionAlpha);
            }
            views.set(worker.profile.workerId, { view, state, action });
        }

        const scheduledRound = roundAtStep.get(request.step);
        if (design.federation && scheduledRound !== undefined) {
            federationRound = scheduledRound;
            const localModels = workers.map(worker => flattenModel(worker.agent));
            const globalModel = aggregateFlat(localModels, "median");
            globalMaut = normalizeMaut(aggregate(workers.map(worker => worker.agent.weights), "median"));
            for (const worker of workers) {
                blendFlatAgent(worker.agent, globalModel, shapes, federationTau);
                worker.agent.weights = convexBlend(worker.agent.weights, globalMaut, federationTau);
            }
        }

        if (design.controller) {
            for (const worker of workers) {
                worker.agent.weights = convexBlend(worker.agent.weights, BALANCED_WEIGHTS, controllerAlpha);
            }
        }
        const consensus = healthyConsensus(workers);
        for (const worker of workers) {
            const { view, state, action } = views.get(worker.profile.workerId);
            const choice = protocolV2
                ? chooseRelayV2(view, worker.agent.weights, worker.availability, {
                    routing: v2Config.routing,
                    telemetryStalenessMs: v2Config.telemetryStalenessMs,
                })
                : chooseRelay(view, worker.agent.weights, worker.availability);
            const outcome = protocolV2
                ? executeRouteV2(view, choice, worker.availability, choice.relay ? view.successDrawByRelay[choice.relay.name] : 0)
                : executeRoute(view, choice, worker.availability);
            const reward = protocolV2
                ? realizedRewardV2(choice, outcome, v2Config.reward)
                : rewardForOutcome(view, choice, outcome);
            if (protocolV2) worker.previous.rewards.push(reward);
            else worker.previous = { state, action, reward };
            worker.lastReward = reward;
            worker.lastLatency = outcome.e2eLatencyMs;
            worker.lastRelay = choice.relay?.name ?? "UNSERVED";
            if (protocolV2) {
                worker.lastSuccess = outcome.success;
                worker.lastUnserved = outcome.unserved ?? 0;
                worker.laggedServiceCapacity = aggregateServiceCapacity(view);
            }
            updateRecovery(worker, request.step, imbalanceScore(worker.agent.weights, consensus));
        }

        stepRows.push(makeStepRow(request.step, federationRound, workers, globalMaut));
        appendWorkerRows(workerRows, request.step, federationRound, workers);
        if (request.step === 1 || request.step % Math.max(1, Math.floor(steps / 10)) === 0 || request.step === steps) {
            const row = stepRows.at(-1);
            console.log(`  step ${request.step}/${steps}: fault residual=${Number(row.faulty_mean_consensus_gap).toFixed(3)}, target deviation=${Number(row.faulty_mean_target_deviation).toFixed(3)}, recovered=${(Number(row.faulty_recovered_fraction) * 100).toFixed(1)}%, round=${federationRound}`);
        }
    }

    const faulty = workers.filter(worker => worker.faulty);
    const elapsedSeconds = Number(process.hrtime.bigint() - runStartedAt) / 1e9;
    const finalConsensus = healthyConsensus(workers);
    const finalTargetDeviations = faulty.map(worker => imbalanceScore(worker.agent.weights));
    const finalConsensusGaps = faulty.map(worker => imbalanceScore(worker.agent.weights, finalConsensus));
    const summary = {
        schemaVersion: protocolV2 ? 3 : 2,
        ...(protocolV2 ? {
            protocolVersion: "2.0.0-pre-final-lock",
            seedRole: requestedRole,
            stateSchema: { dimension: STATE_DIMENSION, parameterCount: initialModel.length },
            developmentCandidateConfig: path.relative(ROOT, v2ConfigFile).replace(/\\/g, "/"),
        } : {}),
        seed,
        arm,
        provenance: "SYNTHETIC_NON_IID_30_DQN_CONTROLLED_ABLATION",
        design: {
            workers: workersCount,
            faultyWorkers: faultCount,
            faultyWorkerIds: faultyIds,
            faultProfiles: faulty.map(worker => ({ workerId: worker.profile.workerId, rank: worker.faultRank, weights: faultProfile(worker.faultRank) })),
            steps,
            federationRounds: design.federation ? rounds : 0,
            federation: design.federation,
            aggregation: design.federation ? "coordinate_median_full_DQN_tensor_and_MAUT" : "none",
            federationTau: design.federation ? federationTau : 0,
            controller: design.controller,
            controllerActivation: design.controller
                ? (protocolV2
                    ? "target-informed convex stabilization toward declared balanced target, every step from step 1"
                    : "every step from step 1")
                : "disabled",
            controllerAlpha,
            localActionAlpha: protocolV2 ? null : localActionAlpha,
            ...(protocolV2 ? { localActionApplication: "canonical_delta_2_percent_at_decision_epoch" } : {}),
            recoveryThreshold,
            recoveryWindow,
            relapseThreshold,
            commonRandomNumbers: true,
            nestedFaultSetsAcrossFaultCounts: true,
            ...(protocolV2 ? { dqnDecisionCadence: v2Config.controller } : {}),
        },
        outcome: {
            finalHealthyConsensus: finalConsensus,
            finalFaultyMeanTargetDeviation: mean(finalTargetDeviations),
            finalFaultyP95TargetDeviation: percentile(finalTargetDeviations, 0.95),
            finalFaultyMeanConsensusGap: mean(finalConsensusGaps),
            finalFaultyP95ConsensusGap: percentile(finalConsensusGaps, 0.95),
            recoveredFaultyWorkers: finalConsensusGaps.filter(value => value <= recoveryThreshold).length,
            sustainedRecoveredFaultyWorkers: faulty.filter(worker => worker.sustainedRecoveryStep !== null).length,
            faultyWorkers: faulty.map(worker => ({
                workerId: worker.profile.workerId,
                finalTargetDeviation: imbalanceScore(worker.agent.weights),
                finalConsensusGap: imbalanceScore(worker.agent.weights, finalConsensus),
                firstRecoveryStep: worker.firstRecoveryStep,
                sustainedRecoveryStep: worker.sustainedRecoveryStep,
                firstSustainedRecoveryStep: worker.firstSustainedRecoveryStep,
                ...(protocolV2 ? {
                    recoveryStatus: worker.firstSustainedRecoveryStep === null ? "CENSORED" : "RECOVERED",
                    censoredRecoveryTime: worker.firstSustainedRecoveryStep ?? steps,
                } : {}),
                currentlyStable: worker.sustainedRecoveryStep !== null,
                relapses: worker.relapses,
            })),
        },
        runtime: { elapsedSeconds, clock: "process.hrtime.bigint", excludesExternalServiceWaits: true },
        primaryEndpoint: "L2 distance from each faulty client's MAUT vector to the coordinate-wise median of labeled healthy clients",
        secondaryEndpoint: "L2 distance to the configured balanced vector [20,20,20,20,20]",
        claimScope: protocolV2
            ? "Controlled synthetic configuration-recovery ablation; controller arms use an explicit declared-target prior and are not evidence of purely emergent self-healing; healthy labels are available only to analysis; no public-chain, physical-latency, Byzantine-client, or production-E2E claim"
            : "Controlled synthetic configuration-recovery ablation; healthy labels are available only to analysis; no public-chain, physical-latency, Byzantine-client, or production-E2E claim",
    };

    writeCsv(stepFile, stepRows);
    writeCsv(workerFile, workerRows);
    fs.writeFileSync(summaryFile, JSON.stringify(summary, null, 2));
    for (const worker of workers) worker.agent.dispose();
    return { summary, elapsedSeconds };
}

runExperiment().then(({ summary, elapsedSeconds }) => {
    writeRunManifest({
        projectRoot: ROOT,
        outputDir,
        scenario: protocolV2 ? "scenario6_self_healing_ablation_v2" : "scenario6_self_healing_ablation",
        seed,
        config: {
            ...summary.design,
            arm,
            provenance: summary.provenance,
            fullSystemRequired: false,
            synchronizedWorkers: true,
            wallClockDelayExcluded: true,
            ...(protocolV2 ? { protocolVersion: "2.0.0-pre-final-lock", stateDimension: STATE_DIMENSION, tensorParameters: MODEL_PARAMETER_COUNT, seedRole: requestedRole } : {}),
        },
        files: expectedFiles.map(file => path.basename(file)),
    });
    console.log(`Scenario 6 ablation evidence written to ${outputDir}`);
    console.log(`  Final faulty mean consensus gap: ${summary.outcome.finalFaultyMeanConsensusGap.toFixed(3)}`);
    console.log(`  Final faulty mean target deviation: ${summary.outcome.finalFaultyMeanTargetDeviation.toFixed(3)}`);
    console.log(`  Sustained recovery: ${summary.outcome.sustainedRecoveredFaultyWorkers}/${faultCount}`);
    console.log(`  Runtime: ${elapsedSeconds.toFixed(1)}s`);
}).catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
});
