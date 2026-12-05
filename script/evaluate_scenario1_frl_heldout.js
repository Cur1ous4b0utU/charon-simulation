"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { init: initRng } = require("./rng");
const { DQNAgent } = require("./DQNAgent");
const {
    generateCommonWorkload, generateOfferedLoadWorkload, stateFromRequest,
    chooseRelay, executeRoute, rewardForOutcome,
} = require("./lib/scenario1-common");
const {
    POLICY_SPECS, createRandomPolicy, oracleChoice, configuredStaticChoice,
    createOperatorReconfiguredPolicy, createContextualBandit,
} = require("./lib/scenario1-baselines");
const { parseSeedList, parseNumberList, sha256Value, assertDisjoint, summarizeRows } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const evaluationSeeds = parseSeedList(argValue("evaluation-seeds", "21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40"));
const transactions = numericArg("transactions", 1000);
const runId = String(argValue("run-id", "scenario1-frl-heldout-robust-v1"));
const defaultBundle = path.join(ROOT, "evidence", "scenario1-training", "scenario1-frl-frozen-ensemble-robust-v1", "frozen-frl-models.json");
const bundleFile = path.resolve(argValue("model-bundle", defaultBundle));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario1-heldout", runId)));
const offeredLoadArg = argValue("offered-loads", null);
const offeredLoads = offeredLoadArg === null ? [null] : parseNumberList(offeredLoadArg);
const shouldRun = process.argv.includes("--run");
if (!Number.isInteger(transactions) || transactions <= 0) throw new RangeError("--transactions must be a positive integer");

const bundle = JSON.parse(fs.readFileSync(bundleFile, "utf8").replace(/^\uFEFF/, ""));
if (bundle.schemaVersion !== 1 || !Array.isArray(bundle.models) || !bundle.models.length) throw new Error("Unsupported or empty frozen FRL bundle");
const observedBundleHash = sha256Value(bundle.models.map(model => ({ trainingSeed: model.trainingSeed, brainSha256: model.brainSha256 })));
if (observedBundleHash !== bundle.bundleSha256) throw new Error("Frozen FRL bundle SHA-256 mismatch");
for (const model of bundle.models) {
    if (sha256Value(model.brain) !== model.brainSha256) throw new Error(`Frozen FRL model hash mismatch for training seed ${model.trainingSeed}`);
}
assertDisjoint(bundle.trainingSeeds, evaluationSeeds);

const BASELINE_KEYS = ["acheron_static", "random", "oracle", "layerzero_static", "layerzero_reconfigured", "zkbridge", "contextual_bandit"];
const LABELS = {
    charon_frl_frozen: "CHARON_FRL_FROZEN_GLOBAL_DQN",
    acheron_static: "ACHERON_STATIC_BALANCED_MAUT",
    ...Object.fromEntries(Object.entries(POLICY_SPECS).map(([key, value]) => [key, value.label])),
};
const header = [
    "training_model_seed", "evaluation_seed", "workload_seed", "provenance", "policy_key", "policy",
    "offered_load_tps", "tx_id", "step", "arrival_time_ms", "burst", "payload_kb", "selected_relay",
    "queue_wait_ms", "network_service_ms", "completion_time_ms", "e2e_latency_ms", "queue_depth",
    "success", "cost_gwei", "evaluation_utility", "w_sec", "w_lat", "w_cost", "w_load", "w_rel",
    "epsilon", "model_sha256",
].join(",") + "\n";

function csv(rows) {
    if (!rows.length) return "";
    const columns = Object.keys(rows[0]);
    return columns.join(",") + "\n" + rows.map(row => columns.map(column => row[column]).join(",")).join("\n") + "\n";
}

function baselinePolicy(key, evaluationSeed, loadToken) {
    const weights = [20, 20, 20, 20, 20];
    const random = key === "random" ? createRandomPolicy(`${evaluationSeed}:${loadToken}:frl-heldout`) : null;
    const operator = key === "layerzero_reconfigured" ? createOperatorReconfiguredPolicy(100) : null;
    const bandit = key === "contextual_bandit" ? createContextualBandit(0.8) : null;
    return {
        weights,
        choose(request, availability) {
            if (key === "acheron_static") return chooseRelay(request, weights, availability);
            if (key === "random") return random(request, availability);
            if (key === "oracle") return oracleChoice(request, availability);
            if (key === "layerzero_static" || key === "zkbridge") return configuredStaticChoice(request, availability);
            if (key === "layerzero_reconfigured") return operator(request, availability);
            return bandit.choose(request, availability);
        },
        update(choice, reward) { if (bandit) bandit.update(choice, reward); },
    };
}

function pushRaw(raw, { modelSeed = "", evaluationSeed, workloadSeed, workload, policyKey, offeredLoad, request, choice, outcome, queueDepth, utility, weights, modelHash = "" }) {
    raw.push([
        modelSeed, evaluationSeed, workloadSeed, workload.provenance, policyKey, LABELS[policyKey],
        offeredLoad === null ? "" : offeredLoad, request.txId, request.step, request.arrivalTimeMs,
        request.burst ? 1 : 0, request.payloadKb, choice.relay.name, outcome.queueWaitMs,
        outcome.serviceMs, outcome.completionTimeMs, outcome.e2eLatencyMs, queueDepth,
        outcome.success, outcome.costGwei, utility, ...weights,
        policyKey === "charon_frl_frozen" ? 0 : "", modelHash,
    ].join(",") + "\n");
}

async function main() {
    console.log(`Scenario 1 FRL crossed held-out preflight for ${runId}`);
    console.log(`  Frozen globals:   ${bundle.models.length} independent Scenario 5 FRL models`);
    console.log(`  Training seeds:   ${bundle.trainingSeeds.join(",")}`);
    console.log(`  Evaluation seeds: ${evaluationSeeds.join(",")}`);
    console.log(`  Crossed cells:    ${bundle.models.length} x ${evaluationSeeds.length} = ${bundle.models.length * evaluationSeeds.length}`);
    console.log(`  Workload:         ${transactions} tx per model/evaluation-seed/load cell`);
    console.log(`  Offered loads:    ${offeredLoads[0] === null ? "nominal v1 workload" : offeredLoads.join(",") + " tx/s"}`);
    console.log("  Evaluation:       global tensors frozen, epsilon=0, no local/replay training");
    console.log("  Baseline scope:   routing abstraction only; protocol lifecycle excluded");
    if (!shouldRun) {
        console.log("Preflight passed. Bundle hashes and seed disjointness validated. Add --run to evaluate.");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite existing output directory: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    initRng(`${bundle.bundleSha256}:frl-heldout-evaluator`);
    const agent = new DQNAgent({ learningRate: 0.0005, discountFactor: 0.95, epsilon: 0, epsilonMin: 0, epsilonDecay: 1, batchSize: 32, memorySize: 10000, targetUpdateFreq: 50 });
    const summaries = [];
    try {
        for (let evalIndex = 0; evalIndex < evaluationSeeds.length; evalIndex++) {
            const evaluationSeed = evaluationSeeds[evalIndex];
            const raw = [header];
            for (const offeredLoad of offeredLoads) {
                const workloadSeed = `eval-${evaluationSeed}`;
                const workload = offeredLoad === null
                    ? generateCommonWorkload(workloadSeed, transactions)
                    : generateOfferedLoadWorkload(workloadSeed, transactions, offeredLoad);
                const loadToken = offeredLoad === null ? "nominal" : String(offeredLoad);

                for (const model of bundle.models) {
                    agent.restoreBrainStrict(model.brain);
                    agent.weights = [...model.initialMautWeights];
                    const availability = {}; const rows = [];
                    for (const request of workload.requests) {
                        const action = agent.act(stateFromRequest(request));
                        agent.weights = agent.getWeightsFromAction(action);
                        const choice = chooseRelay(request, agent.weights, availability);
                        const outcome = executeRoute(request, choice, availability);
                        const utility = rewardForOutcome(request, choice, outcome);
                        const queueDepth = Object.values(availability).filter(time => time > request.arrivalTimeMs).length;
                        rows.push({ arrivalTimeMs: request.arrivalTimeMs, completionTimeMs: outcome.completionTimeMs,
                            queueWaitMs: outcome.queueWaitMs, e2eLatencyMs: outcome.e2eLatencyMs,
                            success: outcome.success, costGwei: outcome.costGwei, evaluationUtility: utility });
                        pushRaw(raw, { modelSeed: model.trainingSeed, evaluationSeed, workloadSeed, workload,
                            policyKey: "charon_frl_frozen", offeredLoad, request, choice, outcome, queueDepth,
                            utility, weights: agent.weights, modelHash: model.brainSha256 });
                    }
                    summaries.push({ training_model_seed: model.trainingSeed, evaluation_seed: evaluationSeed,
                        ...summarizeRows({ seed: evaluationSeed, policy: "charon_frl_frozen", offeredLoadTps: offeredLoad, rows }) });
                }

                for (const policyKey of BASELINE_KEYS) {
                    const policy = baselinePolicy(policyKey, evaluationSeed, loadToken);
                    const availability = {}; const rows = [];
                    for (const request of workload.requests) {
                        const choice = policy.choose(request, availability);
                        const outcome = executeRoute(request, choice, availability);
                        const utility = rewardForOutcome(request, choice, outcome);
                        policy.update(choice, utility);
                        const queueDepth = Object.values(availability).filter(time => time > request.arrivalTimeMs).length;
                        rows.push({ arrivalTimeMs: request.arrivalTimeMs, completionTimeMs: outcome.completionTimeMs,
                            queueWaitMs: outcome.queueWaitMs, e2eLatencyMs: outcome.e2eLatencyMs,
                            success: outcome.success, costGwei: outcome.costGwei, evaluationUtility: utility });
                        pushRaw(raw, { evaluationSeed, workloadSeed, workload, policyKey, offeredLoad,
                            request, choice, outcome, queueDepth, utility, weights: policy.weights });
                    }
                    summaries.push({ training_model_seed: "", evaluation_seed: evaluationSeed,
                        ...summarizeRows({ seed: evaluationSeed, policy: policyKey, offeredLoadTps: offeredLoad, rows }) });
                }
            }
            fs.writeFileSync(path.join(outputDir, `scenario1_frl_heldout_eval_seed${evaluationSeed}.csv`), raw.join(""));
            console.log(`Evaluation seed ${evalIndex + 1}/${evaluationSeeds.length} (${evaluationSeed}) complete`);
        }
    } finally { agent.dispose(); }

    fs.writeFileSync(path.join(outputDir, "scenario1_frl_heldout_cell_summary.csv"), csv(summaries));
    fs.writeFileSync(path.join(outputDir, "scenario1_frl_heldout_cell_summary.json"), JSON.stringify(summaries, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "scenario1_frl_frozen_crossed_heldout", seed: evaluationSeeds.join("-"),
        config: {
            runId, modelBundle: bundleFile, bundleSha256: bundle.bundleSha256,
            trainingSeeds: bundle.trainingSeeds, evaluationSeeds, seedSetsDisjoint: true,
            independentTrainingModels: bundle.models.length, crossedCells: bundle.models.length * evaluationSeeds.length,
            clientsPerTrainingModel: 30, federationRounds: 200, tensorParameters: 4869,
            aggregation: "coordinate_median_full_dqn_tensor", transactions,
            offeredLoads: offeredLoads[0] === null ? null : offeredLoads,
            neuralWeightsFrozen: true, epsilon: 0, replayTraining: false,
            primaryEndpoint: "mean_evaluation_utility under fixed balanced evaluator",
            limitation: "Synthetic Non-IID FRL training and discrete-event held-out routing evaluation; no public-chain or production-protocol lifecycle claim.",
        },
        files: [...evaluationSeeds.map(seed => `scenario1_frl_heldout_eval_seed${seed}.csv`),
            "scenario1_frl_heldout_cell_summary.csv", "scenario1_frl_heldout_cell_summary.json"],
    });
    console.log(`FRL held-out evaluation written to ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
