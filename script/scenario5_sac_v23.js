"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { SACAgent } = require("./SACAgent");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { loadProtocolV2, assertRunAllowed } = require("./lib/protocol-v2");
const { generateScenario1V2Workload } = require("./lib/scenario1-v2-workload");
const { createCurriculum, episodeAt, applyRegime } = require("./lib/scenario5-v21-curriculum");
const { encodeControllerStateV2 } = require("./lib/controller-v2");
const { chooseRelayV2, executeRouteV2, realizedRewardV2 } = require("./lib/scenario1-v2");
const { smoothTargetWeights, activationStep, FEDERATED_MODEL_PARAMETER_COUNT } = require("./lib/controller-v23");
const { coordinateMedianFlat } = require("./lib/tensor-aggregation");

const ROOT = path.join(__dirname, "..");
const configFile = path.resolve(argValue("config", path.join(ROOT, "configs", "protocol-v2.3-sac-development-candidate.json")));
const protocolFile = path.join(ROOT, "configs", "experiment-protocol-v2.3.json");
const config = JSON.parse(fs.readFileSync(configFile, "utf8").replace(/^\uFEFF/, ""));
const { protocol } = loadProtocolV2(protocolFile);
const seed = Number(argValue("seed", "1"));
const steps = numericArg("steps", config.trainingCurriculum.canonicalSteps);
const workersCount = numericArg("workers", 30);
const rounds = numericArg("rounds", config.sac.federationRounds);
const runId = String(argValue("run-id", "scenario5-v23-sac-training-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario5-v23-sac", runId)));
const shouldRun = process.argv.includes("--run");

assertRunAllowed(protocol, seed, "training");
if (config.status !== "v2.3-sac-training-only-before-development-gate") throw new Error("V2.3 SAC runner requires the training-only candidate config");
if (![steps, workersCount, rounds].every(value => Number.isInteger(value) && value > 0)) throw new RangeError("steps, workers, and rounds must be positive integers");
if (steps % config.trainingCurriculum.blockLengthRequests !== 0) throw new Error("steps must preserve complete curriculum blocks");
if (rounds > steps) throw new Error("rounds cannot exceed steps");

function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function percentile(values, q) {
    const sorted = [...values].sort((a,b) => a-b); const position = (sorted.length - 1) * q;
    const lower = Math.floor(position), upper = Math.ceil(position);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}
function gaussian(rng) {
    const u = Math.max(Number.EPSILON, rng()); const v = Math.max(Number.EPSILON, rng());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function modelHash(flat) { return crypto.createHash("sha256").update(Buffer.from(Float64Array.from(flat).buffer)).digest("hex"); }
function nrmse(values, reference) {
    const mse = mean(Array.from(values, (value, index) => (value - reference[index]) ** 2));
    const scale = Math.sqrt(mean(Array.from(reference, value => value ** 2)));
    return Math.sqrt(mse) / Math.max(1e-9, scale);
}
function csv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    const escape = value => /[",\r\n]/.test(String(value ?? "")) ? `"${String(value ?? "").replace(/"/g, '""')}"` : value ?? "";
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}

function buildProfile(index) {
    const rng = seedrandom(`CHARON_V2_3_SAC_PROFILE:${seed}:${index}`);
    return {
        workerId: index + 1,
        latencyOffsetMs: -12 + rng() * 42,
        loadOffset: -0.06 + rng() * 0.12,
        costMultiplier: 0.88 + rng() * 0.24,
        reliabilityOffset: -0.004 + rng() * 0.008,
        securityOffset: -0.0005 + rng() * 0.001,
        relayLatencyBiasMs: Array.from({ length: 10 }, () => gaussian(rng) * 9),
    };
}

function workerView(baseRequest, profile, observationRng, curriculum) {
    const disturbed = applyRegime(baseRequest, episodeAt(curriculum, baseRequest.step));
    return {
        ...disturbed,
        relays: disturbed.relays.map((relay, index) => ({
            ...relay,
            load: Number(clamp(relay.load + profile.loadOffset + gaussian(observationRng) * 0.012, 0.02, 0.99).toFixed(6)),
            latencyMs: Math.max(1, Math.round(relay.latencyMs + profile.latencyOffsetMs
                + profile.relayLatencyBiasMs[index] + gaussian(observationRng) * 3)),
            gasGwei: Number(Math.max(0.1, relay.gasGwei * profile.costMultiplier).toFixed(3)),
            reliability: Number(clamp(relay.reliability + profile.reliabilityOffset, 0, 1).toFixed(6)),
            security: Number(clamp(relay.security + profile.securityOffset, 0, 1).toFixed(6)),
        })),
    };
}

function serviceCapacity(request) {
    return request.relays.reduce((sum, relay) => sum + (relay.telemetryAvailable === false || relay.capacity <= 0
        ? 0 : relay.capacity * 1000 / Math.max(1, relay.latencyMs)), 0);
}

function encodeState(request, worker) {
    return encodeControllerStateV2({
        request, weights: worker.weights, nextAvailableAt: worker.availability,
        laggedServiceCapacity: worker.laggedServiceCapacity, normalization: config.normalization,
        telemetryStalenessMs: config.telemetryStalenessMs,
    }).state;
}

function agentConfig(index) {
    return {
        stateSize: 15,
        bounds: config.controller.actionBounds,
        actorLearningRate: config.sac.actorLearningRate,
        criticLearningRate: config.sac.criticLearningRate,
        discountFactor: config.sac.discountPerRequest ** config.controller.updateCadenceRequests,
        temperatureAlpha: config.sac.temperatureAlpha,
        logStdMin: config.sac.logStdMin, logStdMax: config.sac.logStdMax,
        batchSize: config.sac.batchSize, replayCapacity: config.sac.replayCapacity,
        warmupTransitions: config.sac.warmupTransitions,
        gradientStepsPerTransition: config.sac.gradientStepsPerTransition,
        targetPolyakTau: config.sac.targetPolyakTau,
        rng: seedrandom(`CHARON_V2_3_SAC_REPLAY_AND_ACTION:${seed}:${index}`),
    };
}

function applyPending(worker, step) {
    while (worker.pending.length && worker.pending[0].activateAt <= step) {
        const pending = worker.pending.shift(); worker.weights = [...pending.appliedWeights];
    }
}

function schedule(worker, targetWeights, step) {
    const smoothed = smoothTargetWeights(worker.weights, targetWeights, {
        bounds: config.controller.actionBounds,
        beta: config.controller.smoothing.beta,
        maxDelta: config.controller.smoothing.maxDeltaPerDecision,
    });
    worker.pending.push({ activateAt: activationStep(step, config.controller.activationDelayRequests),
        targetWeights: [...targetWeights], appliedWeights: smoothed.weights });
    return smoothed;
}

async function main() {
    console.log("Scenario 5 V2.3 federated SAC preflight");
    console.log(`  Seed:        ${seed} (training role)`);
    console.log(`  Workload:    ${steps} requests/worker; ${workersCount} workers; ${rounds} federation rounds`);
    console.log(`  Model:       actor + twin critics = ${FEDERATED_MODEL_PARAMETER_COUNT} federated parameters`);
    console.log(`  Action:      bounded stick-breaking; smoothing beta=${config.controller.smoothing.beta}, maxDelta=${config.controller.smoothing.maxDeltaPerDecision}`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  no development, validation, final, circuit, contract, or testnet execution");
    if (!shouldRun) { console.log("Preflight passed. No training was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const started = process.hrtime.bigint();
    const curriculum = createCurriculum({ seed: String(seed), steps, config: config.trainingCurriculum });
    const workload = generateScenario1V2Workload(`CHARON_V2_3_SAC_WORKLOAD_ONLY:${seed}`, steps);
    const workloadSha256 = crypto.createHash("sha256").update(JSON.stringify(workload)).digest("hex");

    const originalRandom = Math.random;
    Math.random = seedrandom(`CHARON_V2_3_SAC_INITIAL_MODEL:${seed}`);
    const template = new SACAgent(agentConfig("template")); const initialModel = template.extractFederatedParameters(); template.dispose();
    const workers = Array.from({ length: workersCount }, (_, index) => {
        Math.random = seedrandom(`CHARON_V2_3_SAC_WORKER_CONSTRUCTOR:${seed}:${index}`);
        const agent = new SACAgent(agentConfig(index)); agent.restoreFederatedParameters(initialModel);
        return {
            profile: buildProfile(index), agent, weights: [20,20,20,20,20], availability: {}, pending: [], transition: null,
            observationRng: seedrandom(`CHARON_V2_3_SAC_OBSERVATION:${seed}:${index}`),
            laggedServiceCapacity: config.normalization.nominalCapacity,
            roundRewards: [], roundLatencies: [], roundCosts: [], roundFailures: [],
        };
    });
    Math.random = originalRandom;

    const decisionRows = []; const convergenceRows = []; const workerRows = []; const checkpoints = [];
    let completedSteps = 0; let previousGlobal = Float64Array.from(initialModel);
    const checkpointRounds = new Set([1, Math.ceil(rounds/2), rounds]);
    for (let round = 1; round <= rounds; round++) {
        const roundEnd = Math.floor(round * steps / rounds);
        while (completedSteps < roundEnd) {
            const base = workload.requests[completedSteps];
            for (const worker of workers) {
                const request = workerView(base, worker.profile, worker.observationRng, curriculum);
                applyPending(worker, request.step);
                const choice = chooseRelayV2(request, worker.weights, worker.availability, {
                    routing: config.routing, telemetryStalenessMs: config.telemetryStalenessMs,
                });
                const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
                const outcome = executeRouteV2(request, choice, worker.availability, draw);
                const reward = realizedRewardV2(choice, outcome, config.reward);
                worker.roundRewards.push(reward); worker.roundLatencies.push(outcome.e2eLatencyMs);
                worker.roundCosts.push(outcome.costGwei); worker.roundFailures.push(Number(Boolean(outcome.unserved || !outcome.success)));
                if (worker.transition && request.step >= worker.transition.creditStartStep) worker.transition.rewards.push(reward);

                const decisionDue = (request.step - 1) % config.controller.updateCadenceRequests === 0;
                if (decisionDue) {
                    const state = encodeState(request, worker);
                    let trainingMetrics = null;
                    if (worker.transition) {
                        if (worker.transition.rewards.length !== config.controller.updateCadenceRequests) {
                            throw new Error(`Decision timing mismatch: expected ${config.controller.updateCadenceRequests} rewards, got ${worker.transition.rewards.length}`);
                        }
                        trainingMetrics = worker.agent.trainTransition(worker.transition.state, worker.transition.targetWeights,
                            mean(worker.transition.rewards), state, false);
                    }
                    const actorAction = worker.agent.act(state, { deterministic: false });
                    const smoothed = schedule(worker, actorAction.weights, request.step);
                    const episode = episodeAt(curriculum, request.step);
                    decisionRows.push({
                        seed, worker_id: worker.profile.workerId, step: request.step, regime_label: episode.regimeLabel,
                        activation_step: activationStep(request.step, config.controller.activationDelayRequests),
                        decision_reward_samples: worker.transition?.rewards.length ?? 0,
                        actor_log_probability: actorAction.logProbability,
                        smoothing_scale: smoothed.scale, max_absolute_weight_change: smoothed.maxAbsoluteChange,
                        target_sec: actorAction.weights[0], target_lat: actorAction.weights[1], target_cost: actorAction.weights[2],
                        target_load: actorAction.weights[3], target_rel: actorAction.weights[4],
                        applied_sec: smoothed.weights[0], applied_lat: smoothed.weights[1], applied_cost: smoothed.weights[2],
                        applied_load: smoothed.weights[3], applied_rel: smoothed.weights[4],
                        actor_loss: trainingMetrics?.actorLoss ?? "", q1_loss: trainingMetrics?.q1Loss ?? "", q2_loss: trainingMetrics?.q2Loss ?? "",
                    });
                    worker.transition = { state, targetWeights: actorAction.weights, rewards: [],
                        creditStartStep: activationStep(request.step, config.controller.activationDelayRequests) };
                }
                worker.laggedServiceCapacity = serviceCapacity(request);
            }
            completedSteps++;
        }

        const localModels = workers.map(worker => worker.agent.extractFederatedParameters());
        const globalModel = coordinateMedianFlat(localModels);
        const divergences = localModels.map(model => nrmse(model, globalModel));
        for (let index = 0; index < workers.length; index++) {
            const blended = Float64Array.from(localModels[index], (value, coordinate) =>
                value * (1 - config.sac.federatedBlendTau) + globalModel[coordinate] * config.sac.federatedBlendTau);
            workers[index].agent.restoreFederatedParameters(blended);
        }
        const allRewards = workers.flatMap(worker => worker.roundRewards);
        const allLatencies = workers.flatMap(worker => worker.roundLatencies);
        const allCosts = workers.flatMap(worker => worker.roundCosts);
        const allFailures = workers.flatMap(worker => worker.roundFailures);
        convergenceRows.push({ seed, round, step_end: completedSteps, workers: workersCount,
            aggregation: "coordinate_median_actor_q1_q2_online_parameters", federated_parameters: globalModel.length,
            mean_reward: mean(allRewards), p95_latency_ms: percentile(allLatencies, .95), mean_cost_gwei: mean(allCosts),
            failed_request_rate: mean(allFailures), worker_model_divergence_mean: mean(divergences),
            global_model_update_nrmse: nrmse(globalModel, previousGlobal), global_model_sha256: modelHash(globalModel) });
        workers.forEach((worker, index) => workerRows.push({ seed, round, step_end: completedSteps, worker_id: worker.profile.workerId,
            decisions_in_replay: worker.agent.replay.length, sac_train_steps: worker.agent.trainSteps,
            mean_reward: mean(worker.roundRewards), p95_latency_ms: percentile(worker.roundLatencies,.95),
            failed_request_rate: mean(worker.roundFailures), model_divergence_nrmse: divergences[index],
            w_sec: worker.weights[0], w_lat: worker.weights[1], w_cost: worker.weights[2], w_load: worker.weights[3], w_rel: worker.weights[4] }));
        if (checkpointRounds.has(round)) checkpoints.push({ round, step: completedSteps, sha256: modelHash(globalModel), flatModel: Array.from(globalModel) });
        previousGlobal = Float64Array.from(globalModel);
        for (const worker of workers) { worker.roundRewards=[]; worker.roundLatencies=[]; worker.roundCosts=[]; worker.roundFailures=[]; }
        console.log(`  SAC federation round ${round}/${rounds}: step=${completedSteps}, reward=${convergenceRows.at(-1).mean_reward.toFixed(4)}, divergence=${convergenceRows.at(-1).worker_model_divergence_mean.toExponential(2)}`);
    }

    const finalModels = workers.map(worker => worker.agent.extractFederatedParameters());
    const finalGlobal = coordinateMedianFlat(finalModels);
    const deterministicProbeStates = workers.map((worker, index) => {
        const base = workload.requests[steps - 1]; const request = workerView(base, worker.profile,
            seedrandom(`CHARON_V2_3_SAC_FINAL_PROBE:${seed}:${index}`), curriculum);
        return encodeState(request, worker);
    });
    const evaluator = new SACAgent(agentConfig("evaluator")); evaluator.restoreFederatedParameters(finalGlobal);
    const deterministicActions = deterministicProbeStates.map(state => evaluator.act(state, { deterministic: true }).weights);
    evaluator.dispose(); workers.forEach(worker => worker.agent.dispose());

    const elapsedSeconds = Number(process.hrtime.bigint() - started) / 1e9;
    csv(path.join(outputDir, `scenario5_sac_convergence_v23_seed${seed}.csv`), convergenceRows);
    csv(path.join(outputDir, `scenario5_sac_worker_trace_v23_seed${seed}.csv`), workerRows);
    csv(path.join(outputDir, `scenario5_sac_decision_trace_v23_seed${seed}.csv`), decisionRows);
    fs.writeFileSync(path.join(outputDir, `scenario5_sac_model_v23_seed${seed}.json`), JSON.stringify({
        schemaVersion:1, protocolVersion:config.protocolVersion, seed, workloadSha256,
        federatedParameters: FEDERATED_MODEL_PARAMETER_COUNT, aggregation: config.sac.federatedAggregation,
        targetCriticsAggregated:false, optimizerStateAggregated:false, replayBuffersAggregated:false,
        initialModelSha256:modelHash(initialModel), finalGlobalSha256:modelHash(finalGlobal),
        flatModel:Array.from(finalGlobal), checkpoints, deterministicProbeActions:deterministicActions,
        incompleteTerminalTransitionRewards: workersCount ? (steps - (1 + (Math.floor((steps - 1) / config.controller.updateCadenceRequests)) * config.controller.updateCadenceRequests)) : 0,
    }));
    fs.writeFileSync(path.join(outputDir, `scenario5_sac_summary_v23_seed${seed}.json`), JSON.stringify({
        schemaVersion:1, protocolVersion:config.protocolVersion, seed, steps, workers:workersCount, rounds,
        provenance:"SYNTHETIC_NON_IID_FEDERATED_SAC_TRAINING", stateDimension:15,
        actionParameterization:config.controller.actionParameterization, deterministicEvaluation:true,
        decisionTiming:config.controller, modelParameters:FEDERATED_MODEL_PARAMETER_COUNT,
        finalMeanReward:convergenceRows.at(-1).mean_reward, finalFailedRequestRate:convergenceRows.at(-1).failed_request_rate,
        elapsedSeconds, validationSeedsTouched:false, finalSeedsTouched:false, proofStackTouched:false,
    },null,2));
    writeRunManifest({ projectRoot:ROOT, outputDir, scenario:"scenario5_v23_federated_sac_training", seed,
        config:{ runId, protocolVersion:config.protocolVersion, steps, workers:workersCount, rounds,
            provenance:"SYNTHETIC_NON_IID_FEDERATED_SAC_TRAINING", validationSeedsTouched:false,
            finalSeedsTouched:false, proofStackTouched:false },
        files:fs.readdirSync(outputDir) });
    console.log(`Scenario 5 V2.3 SAC training written to ${outputDir}`);
    console.log(`  Runtime: ${elapsedSeconds.toFixed(1)}s; final global SHA-256: ${modelHash(finalGlobal)}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode=1; });
