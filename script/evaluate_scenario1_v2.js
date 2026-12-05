"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, parseNumberList, sha256Value, percentile, mean } = require("./lib/scenario1-frozen");
const { DQNAgent } = require("./DQNAgent");
const { applyIncreaseAction, applySignedAction, feasibleSignedActions } = require("./lib/maut");
const controllerV2 = require("./lib/controller-v2");
const controllerV22 = require("./lib/controller-v22");
const { loadProtocolV2, assertRunAllowed } = require("./lib/protocol-v2");
const {
    chooseRelayV2,
    predictOutcomeV2,
    expectedOneStepRewardV2,
    executeObservedChoiceV2,
    realizedRewardV2,
    constrainedMyopicOracleAction,
} = require("./lib/scenario1-v2");
const {
    generateScenario1V2Workload,
    applyIndependentDisturbance,
    observationAt,
} = require("./lib/scenario1-v2-workload");

const ROOT = path.join(__dirname, "..");
const protocolV22 = process.argv.includes("--protocol-v2-2");
const protocolV21 = process.argv.includes("--protocol-v2-1");
const controllerConstants = protocolV22 ? controllerV22 : controllerV2;
const { STATE_DIMENSION, MODEL_PARAMETER_COUNT, ACTION_DIMENSION } = controllerConstants;
const { encodeControllerStateV2 } = controllerV2;
const role = String(argValue("role", "development"));
const evaluationSeeds = parseSeedList(argValue("evaluation-seeds", role === "finalTest"
    ? "41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60"
    : "21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40"));
const transactions = numericArg("transactions", 1000);
const runId = String(argValue("run-id", `scenario1-${protocolV22 ? "v22" : protocolV21 ? "v21" : "v2"}-${role}`));
const defaultBundle = path.join(ROOT, "evidence", "scenario1-training",
    protocolV22 ? "scenario1-frl-frozen-ensemble-v22-training"
        : protocolV21 ? "scenario1-frl-frozen-ensemble-v21-training" : "scenario1-frl-frozen-ensemble-v2-development",
    "frozen-frl-models.json");
const bundleFile = path.resolve(argValue("model-bundle", defaultBundle));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", protocolV22 ? "scenario1-v22" : protocolV21 ? "scenario1-v21" : "scenario1-v2", runId)));
const v2ConfigFile = path.resolve(argValue("v2-config", path.join(ROOT, "configs",
    protocolV22 ? "protocol-v2.2-development-candidate.json"
        : protocolV21 ? "protocol-v2.1-development-candidate.json" : "protocol-v2-development-candidate.json")));
const offeredLoadArg = argValue("offered-loads", null);
const offeredLoads = offeredLoadArg === null ? [null] : parseNumberList(offeredLoadArg);
const cells = String(argValue("cells", "nominal")).split(",").map(value => value.trim()).filter(Boolean);
const requestedPolicies = String(argValue("policies", "charon,constrained_oracle,acheron,layerzero_inspired,zkbridge_inspired,direct_oracle"))
    .split(",").map(value => value.trim()).filter(Boolean);
const shouldRun = process.argv.includes("--run");
const shouldResume = process.argv.includes("--resume");
const summaryOnly = process.argv.includes("--summary-only");
const artifactPrefix = protocolV22 ? "scenario1_v22" : "scenario1_v2";
const VALID_POLICIES = new Set(["charon", "constrained_oracle", "acheron", "layerzero_inspired", "zkbridge_inspired", "direct_oracle"]);
if (!Number.isInteger(transactions) || transactions <= 0) throw new RangeError("--transactions must be positive");
if (!new Set(["development", "finalTest"]).has(role)) throw new RangeError("--role must be development or finalTest");
for (const policy of requestedPolicies) if (!VALID_POLICIES.has(policy)) throw new RangeError(`Unknown V2 policy ${policy}`);

const { protocol } = loadProtocolV2(path.join(ROOT, "configs", protocolV22 ? "experiment-protocol-v2.2.json"
    : protocolV21 ? "experiment-protocol-v2.1.json" : "experiment-protocol-v2.json"));
assertRunAllowed(protocol, evaluationSeeds.map(Number), role);
const config = JSON.parse(fs.readFileSync(v2ConfigFile, "utf8").replace(/^\uFEFF/, ""));
const expectedDevelopmentStatus = protocolV22 ? "v2.2-gate-b1-controller-redesign-reevaluation"
    : protocolV21 ? "v2.1-gate-b1-training-reevaluation" : "development-candidate-not-final-test-locked";
if (role === "development" && config.status !== expectedDevelopmentStatus) {
    throw new Error("Development evaluation requires a development-candidate V2 config");
}
if ((protocolV21 || protocolV22) && offeredLoadArg !== null) throw new Error("Protocol load sweep is locked until the Gate B advancement review");
if (role === "finalTest" && config.status !== "final-test-locked") {
    throw new Error("Final evaluation requires a final-test-locked config");
}
for (const cell of cells) if (cell !== "nominal" && !config.disturbances?.[cell]) throw new RangeError(`Unknown disturbance cell ${cell}`);

const bundle = JSON.parse(fs.readFileSync(bundleFile, "utf8").replace(/^\uFEFF/, ""));
const expectedBundleSchema = protocolV22 ? 4 : protocolV21 ? 3 : 2;
const expectedBundleProtocol = protocolV22 ? "2.2.0-pre-final-lock" : protocolV21 ? "2.1.0-pre-final-lock" : "2.0.0-pre-final-lock";
if (bundle.schemaVersion !== expectedBundleSchema || bundle.protocolVersion !== expectedBundleProtocol
    || bundle.trainingContract?.stateDimension !== STATE_DIMENSION
    || bundle.trainingContract?.tensorParameters !== MODEL_PARAMETER_COUNT
    || (protocolV22 && bundle.trainingContract?.actionDimension !== ACTION_DIMENSION) || !bundle.models?.length) {
    throw new Error(`Scenario 1 requires a non-empty 15D/${MODEL_PARAMETER_COUNT}-parameter frozen bundle`);
}
const trainedController = bundle.trainingContract?.trainingDynamics?.controller;
if (!trainedController
    || trainedController.updateCadenceRequests !== config.controller.updateCadenceRequests
    || trainedController.activationDelayRequests !== config.controller.activationDelayRequests
    || trainedController.decisionRewardAggregation !== config.controller.decisionRewardAggregation
    || (protocolV22 && trainedController.actionSpace !== config.controller.actionSpace)) {
    throw new Error("Frozen V2 model was not trained with the evaluation cadence, activation delay, and decision-reward aggregation");
}
const observedBundleHash = sha256Value(bundle.models.map(model => ({ trainingSeed: model.trainingSeed, brainSha256: model.brainSha256 })));
if (observedBundleHash !== bundle.bundleSha256) throw new Error("Frozen V2 bundle SHA-256 mismatch");
for (const model of bundle.models) {
    if (sha256Value(model.brain) !== model.brainSha256 || model.brain[0]?.length !== STATE_DIMENSION
        || model.brain.at(-1)?.length !== ACTION_DIMENSION) {
        throw new Error(`Frozen V2 model mismatch for training seed ${model.trainingSeed}`);
    }
}
const trainingSeedSet = new Set(bundle.trainingSeeds.map(String));
const overlap = evaluationSeeds.filter(seed => trainingSeedSet.has(String(seed)));
if (overlap.length) throw new Error(`Training/evaluation seed leakage: ${overlap.join(",")}`);
if (!requestedPolicies.length) throw new RangeError("At least one V2 policy is required");

function csvEscape(value) {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Refusing to write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => csvEscape(row[column])).join(","))].join("\n") + "\n");
}

function buildWorkload(seed, offeredLoad, cell) {
    const base = generateScenario1V2Workload(`eval-${seed}`, transactions, offeredLoad);
    if (cell === "nominal") return base;
    const candidate = config.disturbances[cell];
    return applyIndependentDisturbance(base, {
        ...candidate,
        startStep: Math.max(1, Math.floor(transactions * candidate.startFraction)),
    });
}

function aggregateServiceCapacity(request) {
    return request.relays.reduce((sum, relay) => sum + (relay.telemetryAvailable === false || relay.capacity <= 0
        ? 0 : relay.capacity * 1000 / Math.max(1, relay.latencyMs)), 0);
}

function queueDepth(availability, arrivalTimeMs) {
    return Object.values(availability).filter(time => time > arrivalTimeMs).length;
}

function applyPending(weights, pending, step) {
    let current = weights;
    while (pending.length && pending[0].activateAt <= step) current = pending.shift().weights;
    return current;
}

function scheduleWeights(currentWeights, action, pending, step) {
    const next = protocolV22 ? applySignedAction(currentWeights, action, config.controller.actionDelta)
        : applyIncreaseAction(currentWeights, action, 2);
    const delay = config.controller.activationDelayRequests;
    if (delay === 0) return next;
    pending.push({ activateAt: step + delay, weights: next });
    pending.sort((a, b) => a.activateAt - b.activateAt);
    return currentWeights;
}

function directOracleChoice(request, availability) {
    const candidates = request.relays.map(relay => ({ relay })).filter(candidate => {
        const choice = chooseRelayV2({ ...request, relays: [candidate.relay] }, [20, 20, 20, 20, 20], availability, {
            routing: config.routing,
            telemetryStalenessMs: config.telemetryStalenessMs,
        });
        return choice.canRoute;
    }).map(candidate => {
        const choice = { relay: candidate.relay, score: 0 };
        const prediction = predictOutcomeV2(request, choice, availability);
        return { choice, expectedReward: expectedOneStepRewardV2(choice, prediction, config.reward) };
    }).sort((a, b) => b.expectedReward - a.expectedReward || a.choice.relay.name.localeCompare(b.choice.relay.name));
    return candidates[0]?.choice ?? { relay: null, score: null };
}

function configuredPathChoice(request, availability, configuredPath, fallbackWeights) {
    const selected = request.relays.find(relay => relay.name === configuredPath);
    if (selected) {
        const candidate = chooseRelayV2({ ...request, relays: [selected] }, fallbackWeights, availability, {
            routing: config.routing,
            telemetryStalenessMs: config.telemetryStalenessMs,
        });
        if (candidate.canRoute) return candidate;
    }
    return chooseRelayV2(request, fallbackWeights, availability, {
        routing: config.routing,
        telemetryStalenessMs: config.telemetryStalenessMs,
    });
}

function resultRow({ policy, modelSeed, evaluationSeed, offeredLoad, cell, request, observed, weights, action, attemptedRelay, choice, outcome, reward, availability }) {
    return {
        policy,
        training_model_seed: modelSeed ?? "",
        evaluation_seed: evaluationSeed,
        offered_load_tps: offeredLoad ?? "nominal",
        disturbance_cell: cell,
        disturbance_start_step: cell === "nominal" ? "" : Math.max(1, Math.floor(transactions * config.disturbances[cell].startFraction)),
        tx_id: request.txId,
        step: request.step,
        arrival_time_ms: request.arrivalTimeMs,
        observation_source_step: observed.observationSourceStep,
        selected_relay: attemptedRelay ?? "",
        actual_relay_eligible: choice.relay ? 1 : 0,
        action: action ?? "",
        queue_depth: queueDepth(availability, request.arrivalTimeMs),
        queue_wait_ms: outcome.queueWaitMs,
        service_ms: outcome.serviceMs,
        completion_time_ms: outcome.completionTimeMs,
        e2e_latency_ms: outcome.e2eLatencyMs,
        success: outcome.success,
        unserved: outcome.unserved ?? 0,
        cost_gwei: outcome.costGwei,
        reward,
        w_sec: weights[0], w_lat: weights[1], w_cost: weights[2], w_load: weights[3], w_rel: weights[4],
    };
}

function executeObserved(request, observed, observedChoice, availability) {
    const draw = observedChoice.relay ? request.successDrawByRelay[observedChoice.relay.name] : 0;
    return executeObservedChoiceV2(request, observedChoice, availability, draw, {
        routing: config.routing,
        telemetryStalenessMs: config.telemetryStalenessMs,
    });
}

function runAdaptive({ policy, agent, model, workload, evaluationSeed, offeredLoad, cell }) {
    if (policy === "charon") agent.restoreBrainStrict(model.brain);
    let weights = [...model.initialMautWeights];
    let laggedCapacity = config.normalization.nominalCapacity;
    const availability = {}; const pending = []; const rows = [];
    for (let index = 0; index < workload.requests.length; index++) {
        const request = workload.requests[index];
        weights = applyPending(weights, pending, request.step);
        const observed = observationAt(workload, index, config.telemetryLagSteps);
        const encoded = encodeControllerStateV2({
            request: observed, weights, nextAvailableAt: availability,
            laggedServiceCapacity: laggedCapacity, normalization: config.normalization,
            telemetryStalenessMs: config.telemetryStalenessMs,
        });
        let action = null;
        if ((request.step - 1) % config.controller.updateCadenceRequests === 0) {
            const validActions = protocolV22 ? feasibleSignedActions(weights, config.controller.actionDelta) : null;
            action = policy === "charon" ? agent.act(encoded.state, validActions) : constrainedMyopicOracleAction({
                request: observed, weights, nextAvailableAt: availability,
                rewardConfig: config.reward,
                setOptions: { routing: config.routing, telemetryStalenessMs: config.telemetryStalenessMs },
                actionSpace: config.controller.actionSpace,
            }).action;
            weights = scheduleWeights(weights, action, pending, request.step);
        }
        const observedChoice = chooseRelayV2(observed, weights, availability, {
            routing: config.routing,
            telemetryStalenessMs: config.telemetryStalenessMs,
        });
        const executed = executeObserved(request, observed, observedChoice, availability);
        const reward = realizedRewardV2(executed.choice, executed.outcome, config.reward);
        rows.push(resultRow({ policy, modelSeed: model.trainingSeed, evaluationSeed, offeredLoad, cell,
            request, observed, weights, action, attemptedRelay: executed.attemptedRelay,
            choice: executed.choice, outcome: executed.outcome, reward, availability }));
        laggedCapacity = aggregateServiceCapacity(observed);
    }
    return rows;
}

function runStatic({ policy, workload, evaluationSeed, offeredLoad, cell }) {
    const weights = policy === "acheron" ? config.baselines.acheronWeights : [20, 20, 20, 20, 20];
    let configuredPath = policy === "zkbridge_inspired"
        ? config.baselines.zkbridgeConfiguredPath : config.baselines.layerzeroConfiguredPath;
    let history = [];
    const availability = {}; const rows = [];
    for (let index = 0; index < workload.requests.length; index++) {
        const request = workload.requests[index];
        const observed = observationAt(workload, index, config.telemetryLagSteps);
        if (policy === "layerzero_inspired" && (request.step - 1) % config.baselines.layerzeroReconfigurationWindow === 0 && history.length) {
            const relayScores = new Map();
            for (const prior of history) for (const relay of prior.relays) {
                const row = relayScores.get(relay.name) ?? { total: 0, count: 0 };
                const choice = { relay };
                row.total += expectedOneStepRewardV2(choice, predictOutcomeV2(prior, choice, {}), config.reward);
                row.count++;
                relayScores.set(relay.name, row);
            }
            configuredPath = [...relayScores.entries()].map(([name, row]) => ({ name, score: row.total / row.count }))
                .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))[0].name;
            history = [];
        }
        history.push(observed);
        let observedChoice;
        if (policy === "acheron") observedChoice = chooseRelayV2(observed, weights, availability, {
            routing: config.routing, telemetryStalenessMs: config.telemetryStalenessMs,
        });
        else if (policy === "direct_oracle") observedChoice = directOracleChoice(observed, availability);
        else observedChoice = configuredPathChoice(observed, availability, configuredPath, weights);
        const executed = executeObserved(request, observed, observedChoice, availability);
        const reward = realizedRewardV2(executed.choice, executed.outcome, config.reward);
        rows.push(resultRow({ policy, evaluationSeed, offeredLoad, cell, request, observed, weights,
            attemptedRelay: executed.attemptedRelay, choice: executed.choice, outcome: executed.outcome, reward, availability }));
    }
    return rows;
}

function summarize(rows) {
    const latencies = rows.filter(row => !row.unserved).map(row => Number(row.e2e_latency_ms));
    const rewards = rows.map(row => Number(row.reward));
    const shiftStep = rows[0].disturbance_start_step === "" ? null : Number(rows[0].disturbance_start_step);
    const post = shiftStep === null ? rows : rows.filter(row => row.step >= shiftStep);
    const lastArrival = Number(rows.at(-1).arrival_time_ms);
    const lastCompletion = Math.max(...rows.map(row => Number(row.completion_time_ms)));
    // Synthetic traces start at time zero. Use a common time origin and include
    // the terminal drain so short runs cannot report throughput_ratio > 1 from
    // mismatched (n versus n-1) boundary conventions.
    const actualOfferedTps = rows.length * 1000 / Math.max(1, lastArrival);
    const successful = rows.reduce((sum, row) => sum + Number(row.success), 0);
    const achievedThroughputTps = successful * 1000 / Math.max(1, lastCompletion);
    return {
        policy: rows[0].policy,
        training_model_seed: rows[0].training_model_seed,
        evaluation_seed: rows[0].evaluation_seed,
        offered_load_tps: rows[0].offered_load_tps,
        disturbance_cell: rows[0].disturbance_cell,
        n: rows.length,
        total_return: rewards.reduce((sum, value) => sum + value, 0),
        mean_reward: mean(rewards),
        post_shift_return: post.reduce((sum, row) => sum + Number(row.reward), 0),
        success_rate: mean(rows.map(row => Number(row.success))),
        unserved_rate: mean(rows.map(row => Number(row.unserved))),
        failed_request_exposure: rows.reduce((sum, row) => sum + Number(!Number(row.success)), 0),
        actual_offered_tps: actualOfferedTps,
        achieved_throughput_tps: achievedThroughputTps,
        throughput_ratio: actualOfferedTps ? achievedThroughputTps / actualOfferedTps : null,
        median_e2e_ms: percentile(latencies, 0.5),
        p95_e2e_ms: percentile(latencies, 0.95),
        mean_cost_gwei: mean(rows.map(row => Number(row.cost_gwei))),
        mean_queue_wait_ms: mean(rows.map(row => Number(row.queue_wait_ms))),
    };
}

function pairedRecovery(policyRows, oracleRows) {
    const shiftStep = policyRows[0].disturbance_start_step === ""
        ? null : Number(policyRows[0].disturbance_start_step);
    if (shiftStep === null) return {
        degradation_detected: null,
        recovery_status: "NOT_APPLICABLE",
        recovered: null, recovery_time_requests: null, recovery_time_censored: null,
        recovery_gap_threshold: null,
    };
    const gaps = policyRows.map((row, index) => Number(oracleRows[index].reward) - Number(row.reward));
    const preShift = gaps.slice(0, Math.max(0, shiftStep - 1));
    const baselineGap = preShift.length ? mean(preShift) : 0;
    const threshold = baselineGap + config.recovery.gapTolerance;
    const window = config.recovery.windowRequests;
    const required = config.recovery.consecutiveWindows;
    let degradationDetected = false; let consecutive = 0; let recoveredAt = null;
    for (let end = shiftStep - 1 + window - 1; end < gaps.length; end++) {
        const rolling = mean(gaps.slice(end - window + 1, end + 1));
        if (!degradationDetected) {
            degradationDetected = rolling > threshold;
            continue;
        }
        consecutive = rolling <= threshold ? consecutive + 1 : 0;
        if (consecutive >= required) {
            recoveredAt = policyRows[end].step;
            break;
        }
    }
    const censorTime = policyRows.at(-1).step - shiftStep + 1;
    if (!degradationDetected) return {
        degradation_detected: 0,
        recovery_status: "NOT_REQUIRED",
        recovered: null,
        recovery_time_requests: null,
        recovery_time_censored: null,
        recovery_gap_threshold: threshold,
    };
    return {
        degradation_detected: 1,
        recovery_status: recoveredAt === null ? "CENSORED" : "RECOVERED",
        recovered: recoveredAt === null ? 0 : 1,
        recovery_time_requests: recoveredAt === null ? null : recoveredAt - shiftStep + 1,
        recovery_time_censored: recoveredAt === null ? censorTime : recoveredAt - shiftStep + 1,
        recovery_gap_threshold: threshold,
    };
}

function finalizeTrajectorySummary(rows, oracleRows = null) {
    const summary = summarize(rows);
    if (summary.policy === "charon") {
        summary.paired_cumulative_return_gap = oracleRows
            ? oracleRows.reduce((sum, row, index) => sum + Number(row.reward) - Number(rows[index].reward), 0)
            : null;
        Object.assign(summary, oracleRows ? pairedRecovery(rows, oracleRows) : {
            degradation_detected: null, recovery_status: "ORACLE_NOT_RUN", recovered: null,
            recovery_time_requests: null, recovery_time_censored: null, recovery_gap_threshold: null,
        });
    } else {
        summary.paired_cumulative_return_gap = null;
        Object.assign(summary, { degradation_detected: null, recovery_status: "NOT_APPLICABLE", recovered: null,
            recovery_time_requests: null, recovery_time_censored: null, recovery_gap_threshold: null });
    }
    return summary;
}

async function main() {
    console.log(`Scenario 1 V2 ${role} preflight for ${runId}`);
    if (protocolV22) console.log("  Amendment:    V2.2 signed/masked controller; load sweep and final seeds locked");
    else if (protocolV21) console.log("  Amendment:    V2.1 Gate B1 training/reevaluation; load sweep and final seeds locked");
    console.log(`  Models:       ${bundle.models.length} frozen 15D/${MODEL_PARAMETER_COUNT.toLocaleString("en-US")}-parameter globals`);
    console.log(`  Eval seeds:   ${evaluationSeeds.join(",")}`);
    console.log(`  Cells:        ${cells.join(",")}`);
    console.log(`  Loads:        ${offeredLoads[0] === null ? "nominal" : offeredLoads.join(",") + " tx/s"}`);
    console.log(`  Policies:     ${requestedPolicies.join(",")}`);
    console.log(`  Final lock:   ${protocol.finalTestLocked}`);
    console.log(`  Resume:       ${shouldResume}`);
    if (!shouldRun) {
        console.log("Preflight passed. No evaluation was run (add --run).");
        return;
    }
    if (fs.existsSync(outputDir) && !shouldResume) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const partialSummaryFile = path.join(outputDir, `${artifactPrefix}_cell_summary.partial.json`);
    const allSummaries = fs.existsSync(partialSummaryFile)
        ? JSON.parse(fs.readFileSync(partialSummaryFile, "utf8").replace(/^\uFEFF/, "")) : [];
    if (!Array.isArray(allSummaries)) throw new Error("Invalid Scenario 1 V2 partial summary checkpoint");
    const completedSeeds = new Set(allSummaries.map(row => String(row.evaluation_seed)));
    for (const evaluationSeed of evaluationSeeds) {
        const checkpointName = summaryOnly ? `${artifactPrefix}_eval_seed${evaluationSeed}.complete.json`
            : `${artifactPrefix}_eval_seed${evaluationSeed}.csv`;
        const rawExists = fs.existsSync(path.join(outputDir, checkpointName));
        const summaryExists = completedSeeds.has(String(evaluationSeed));
        if (rawExists !== summaryExists) {
            throw new Error(`Partial seed ${evaluationSeed}: raw CSV/checkpoint mismatch; archive this run directory before rerunning`);
        }
    }
    const allRequestedSeedsComplete = evaluationSeeds.every(seed => completedSeeds.has(String(seed)));
    const finalArtifactsComplete = fs.existsSync(path.join(outputDir, `${artifactPrefix}_cell_summary.csv`))
        && fs.existsSync(path.join(outputDir, `${artifactPrefix}_cell_summary.json`))
        && fs.existsSync(path.join(outputDir, `${runId}_manifest.json`));
    if (shouldResume && allRequestedSeedsComplete && finalArtifactsComplete) {
        console.log("All requested evaluation seeds are already complete; no files were changed.");
        return;
    }
    const agent = new DQNAgent({ stateSize: STATE_DIMENSION, actionSize: ACTION_DIMENSION,
        ...(protocolV22 ? { actionMode: "signed-with-hold" } : {}), epsilon: 0, epsilonMin: 0, epsilonDecay: 1 });
    const files = [...evaluationSeeds.filter(seed => completedSeeds.has(String(seed))).map(seed => summaryOnly
        ? `${artifactPrefix}_eval_seed${seed}.complete.json` : `${artifactPrefix}_eval_seed${seed}.csv`)];
    try {
        for (const evaluationSeed of evaluationSeeds) {
            if (completedSeeds.has(String(evaluationSeed))) {
                console.log(`  Evaluation seed ${evaluationSeed}: already checkpointed`);
                continue;
            }
            const raw = [];
            for (const offeredLoad of offeredLoads) for (const cell of cells) {
                const workload = buildWorkload(evaluationSeed, offeredLoad, cell);
                if (summaryOnly) {
                    for (const model of bundle.models) {
                        let oracleRows = null;
                        if (requestedPolicies.includes("constrained_oracle")) {
                            oracleRows = runAdaptive({ policy: "constrained_oracle", agent, model, workload, evaluationSeed, offeredLoad, cell });
                            allSummaries.push(finalizeTrajectorySummary(oracleRows));
                        }
                        if (requestedPolicies.includes("charon")) {
                            const rows = runAdaptive({ policy: "charon", agent, model, workload, evaluationSeed, offeredLoad, cell });
                            allSummaries.push(finalizeTrajectorySummary(rows, oracleRows));
                        }
                    }
                    for (const policy of ["acheron", "layerzero_inspired", "zkbridge_inspired", "direct_oracle"]) {
                        if (requestedPolicies.includes(policy)) {
                            allSummaries.push(finalizeTrajectorySummary(runStatic({ policy, workload, evaluationSeed, offeredLoad, cell })));
                        }
                    }
                    continue;
                }
                const paired = new Map();
                for (const model of bundle.models) {
                    if (requestedPolicies.includes("charon")) {
                        const rows = runAdaptive({ policy: "charon", agent, model, workload, evaluationSeed, offeredLoad, cell });
                        raw.push(...rows); paired.set(`charon:${model.trainingSeed}`, rows);
                    }
                    if (requestedPolicies.includes("constrained_oracle")) {
                        const rows = runAdaptive({ policy: "constrained_oracle", agent, model, workload, evaluationSeed, offeredLoad, cell });
                        raw.push(...rows); paired.set(`oracle:${model.trainingSeed}`, rows);
                    }
                }
                for (const policy of ["acheron", "layerzero_inspired", "zkbridge_inspired", "direct_oracle"]) {
                    if (requestedPolicies.includes(policy)) raw.push(...runStatic({ policy, workload, evaluationSeed, offeredLoad, cell }));
                }
                const grouped = new Map();
                for (const row of raw.filter(row => row.evaluation_seed === evaluationSeed
                    && row.offered_load_tps === (offeredLoad ?? "nominal") && row.disturbance_cell === cell)) {
                    const key = `${row.policy}:${row.training_model_seed}`;
                    if (!grouped.has(key)) grouped.set(key, []);
                    grouped.get(key).push(row);
                }
                for (const rows of grouped.values()) {
                    const baseSummary = summarize(rows);
                    allSummaries.push(finalizeTrajectorySummary(rows,
                        baseSummary.policy === "charon" ? paired.get(`oracle:${baseSummary.training_model_seed}`) : null));
                }
            }
            const file = summaryOnly ? `${artifactPrefix}_eval_seed${evaluationSeed}.complete.json`
                : `${artifactPrefix}_eval_seed${evaluationSeed}.csv`;
            if (summaryOnly) fs.writeFileSync(path.join(outputDir, file), JSON.stringify({ evaluationSeed,
                summaries: allSummaries.filter(row => String(row.evaluation_seed) === String(evaluationSeed)).length }, null, 2));
            else writeCsv(path.join(outputDir, file), raw);
            files.push(file);
            fs.writeFileSync(partialSummaryFile, JSON.stringify(allSummaries, null, 2));
            completedSeeds.add(String(evaluationSeed));
            console.log(`  Evaluation seed ${evaluationSeed} complete (${summaryOnly ? "summary-only" : raw.length + " rows"})`);
        }
    } finally { agent.dispose(); }
    writeCsv(path.join(outputDir, `${artifactPrefix}_cell_summary.csv`), allSummaries);
    fs.writeFileSync(path.join(outputDir, `${artifactPrefix}_cell_summary.json`), JSON.stringify(allSummaries, null, 2));
    files.push(`${artifactPrefix}_cell_summary.partial.json`, `${artifactPrefix}_cell_summary.csv`, `${artifactPrefix}_cell_summary.json`);
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: `${artifactPrefix}_crossed_evaluation`, seed: evaluationSeeds.join("-"),
        config: { runId, role, protocolVersion: protocol.protocolVersion, modelBundle: bundleFile,
            bundleSha256: bundle.bundleSha256, evaluationSeeds, transactions, offeredLoads, cells,
            requestedPolicies, telemetryLagSteps: config.telemetryLagSteps, controller: config.controller,
            queueEvolution: "independent_per_policy", commonRandomness: "per_request_per_relay",
            summaryOnly, finalTestLocked: protocol.finalTestLocked }, files });
    console.log(`Scenario 1 V2 evidence written to ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
