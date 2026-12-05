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
const {
    parseSeedList, parseNumberList, readFrozenPolicy, assertDisjoint, summarizeRows,
} = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const evaluationSeeds = parseSeedList(argValue("evaluation-seeds", "21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40"));
const transactions = numericArg("transactions", 1000);
const runId = String(argValue("run-id", "scenario1-heldout-canonical-01"));
const defaultModel = path.join(ROOT, "evidence", "scenario1-training", "scenario1-frozen-policy-canonical-01", "frozen-policy.json");
const modelFile = path.resolve(argValue("model", defaultModel));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario1-heldout", runId)));
const offeredLoadArg = argValue("offered-loads", null);
const offeredLoads = offeredLoadArg === null ? [null] : parseNumberList(offeredLoadArg);
const shouldRun = process.argv.includes("--run");
if (!Number.isInteger(transactions) || transactions <= 0) throw new RangeError("--transactions must be a positive integer");

const { resolved: resolvedModel, payload: frozen } = readFrozenPolicy(modelFile);
assertDisjoint(frozen.trainSeeds, evaluationSeeds);

const BASE_POLICIES = ["random", "oracle", "layerzero_static", "layerzero_reconfigured", "zkbridge", "contextual_bandit"];
const POLICY_LABELS = {
    charon_frozen: "CHARON_DQN_FROZEN_ADAPTIVE_MAUT",
    acheron_static: "ACHERON_STATIC_BALANCED_MAUT",
    ...Object.fromEntries(Object.entries(POLICY_SPECS).map(([key, spec]) => [key, spec.label])),
};
const POLICY_ORDER = ["charon_frozen", "acheron_static", ...BASE_POLICIES];
const rawHeader = [
    "seed", "workload_seed", "provenance", "policy_key", "policy", "offered_load_tps",
    "tx_id", "step", "arrival_time_ms", "burst", "payload_kb", "selected_relay",
    "queue_wait_ms", "network_service_ms", "completion_time_ms", "e2e_latency_ms",
    "queue_depth", "success", "cost_gwei", "evaluation_utility",
    "w_sec", "w_lat", "w_cost", "w_load", "w_rel", "epsilon", "model_sha256",
].join(",") + "\n";

function summaryCsv(rows) {
    const columns = Object.keys(rows[0]);
    return columns.join(",") + "\n" + rows.map(row => columns.map(column => row[column]).join(",")).join("\n") + "\n";
}

function createPolicy(policyKey, seed, loadToken, agent) {
    const staticWeights = [20, 20, 20, 20, 20];
    const random = policyKey === "random" ? createRandomPolicy(`${seed}:${loadToken}`) : null;
    const operator = policyKey === "layerzero_reconfigured" ? createOperatorReconfiguredPolicy(100) : null;
    const bandit = policyKey === "contextual_bandit" ? createContextualBandit(0.8) : null;
    if (policyKey === "charon_frozen") agent.weights = [...staticWeights];
    return {
        weights() { return policyKey === "charon_frozen" ? agent.weights : staticWeights; },
        choose(request, availability) {
            if (policyKey === "charon_frozen") {
                const action = agent.act(stateFromRequest(request));
                agent.weights = agent.getWeightsFromAction(action);
                return chooseRelay(request, agent.weights, availability);
            }
            if (policyKey === "acheron_static") return chooseRelay(request, staticWeights, availability);
            if (policyKey === "random") return random(request, availability);
            if (policyKey === "oracle") return oracleChoice(request, availability);
            if (policyKey === "layerzero_static" || policyKey === "zkbridge") return configuredStaticChoice(request, availability);
            if (policyKey === "layerzero_reconfigured") return operator(request, availability);
            return bandit.choose(request, availability);
        },
        update(choice, reward) { if (bandit) bandit.update(choice, reward); },
    };
}

async function main() {
    console.log(`Scenario 1 frozen held-out preflight for ${runId}`);
    console.log(`  Model:            ${resolvedModel}`);
    console.log(`  Model SHA-256:    ${frozen.brainSha256}`);
    console.log(`  Train seeds:      ${frozen.trainSeeds.join(",")}`);
    console.log(`  Evaluation seeds: ${evaluationSeeds.join(",")}`);
    console.log(`  Transactions:     ${transactions} per seed/load/policy`);
    console.log(`  Offered loads:    ${offeredLoads[0] === null ? "nominal v1 workload" : offeredLoads.join(",") + " tx/s"}`);
    console.log("  Policy contract:  frozen neural weights; epsilon=0; no replay updates");
    console.log("  Baseline scope:   routing abstraction only; protocol lifecycle excluded");
    if (!shouldRun) {
        console.log("Preflight passed. Seed sets are disjoint. No evaluation was run (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite existing run directory: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    initRng(`${frozen.masterSeed}:heldout-evaluator`);
    const agent = new DQNAgent({ ...frozen.hyperparameters, epsilon: 0, epsilonMin: 0, epsilonDecay: 1 });
    agent.restoreBrainStrict(frozen.brain);
    if (agent.epsilon !== 0) throw new Error(`Frozen-policy contract violation: epsilon=${agent.epsilon}`);
    const summaries = [];
    try {
        for (let seedIndex = 0; seedIndex < evaluationSeeds.length; seedIndex++) {
            const seed = evaluationSeeds[seedIndex];
            const rawRows = [rawHeader];
            for (const offeredLoad of offeredLoads) {
                const workloadSeed = `eval-${seed}`;
                const workload = offeredLoad === null
                    ? generateCommonWorkload(workloadSeed, transactions)
                    : generateOfferedLoadWorkload(workloadSeed, transactions, offeredLoad);
                const loadToken = offeredLoad === null ? "nominal" : String(offeredLoad);
                for (const policyKey of POLICY_ORDER) {
                    const availability = {};
                    const policy = createPolicy(policyKey, seed, loadToken, agent);
                    const policyRows = [];
                    for (const request of workload.requests) {
                        const choice = policy.choose(request, availability);
                        const outcome = executeRoute(request, choice, availability);
                        const evaluationUtility = rewardForOutcome(request, choice, outcome);
                        policy.update(choice, evaluationUtility);
                        const queueDepth = Object.values(availability).filter(time => time > request.arrivalTimeMs).length;
                        const weights = policy.weights();
                        const row = {
                            arrivalTimeMs: request.arrivalTimeMs,
                            completionTimeMs: outcome.completionTimeMs,
                            queueWaitMs: outcome.queueWaitMs,
                            e2eLatencyMs: outcome.e2eLatencyMs,
                            success: outcome.success,
                            costGwei: outcome.costGwei,
                            evaluationUtility,
                        };
                        policyRows.push(row);
                        rawRows.push([
                            seed, workloadSeed, workload.provenance, policyKey, POLICY_LABELS[policyKey],
                            offeredLoad === null ? "" : offeredLoad, request.txId, request.step,
                            request.arrivalTimeMs, request.burst ? 1 : 0, request.payloadKb, choice.relay.name,
                            outcome.queueWaitMs, outcome.serviceMs, outcome.completionTimeMs, outcome.e2eLatencyMs,
                            queueDepth, outcome.success, outcome.costGwei, evaluationUtility,
                            ...weights, policyKey === "charon_frozen" ? 0 : "", frozen.brainSha256,
                        ].join(",") + "\n");
                    }
                    summaries.push(summarizeRows({ seed, policy: policyKey, offeredLoadTps: offeredLoad, rows: policyRows }));
                }
            }
            const rawPath = path.join(outputDir, `scenario1_heldout_seed${seed}.csv`);
            fs.writeFileSync(rawPath, rawRows.join(""));
            console.log(`Seed ${seedIndex + 1}/${evaluationSeeds.length} (${seed}) complete`);
        }
    } finally {
        agent.dispose();
    }

    const summaryPath = path.join(outputDir, "scenario1_heldout_seed_summary.csv");
    fs.writeFileSync(summaryPath, summaryCsv(summaries));
    fs.writeFileSync(path.join(outputDir, "scenario1_heldout_seed_summary.json"), JSON.stringify(summaries, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "scenario1_frozen_heldout_evaluation", seed: evaluationSeeds.join("-"),
        config: {
            runId, modelFile: resolvedModel, modelSha256: frozen.brainSha256,
            trainSeeds: frozen.trainSeeds, evaluationSeeds, seedSetsDisjoint: true,
            transactions, offeredLoads: offeredLoads[0] === null ? null : offeredLoads,
            neuralWeightsFrozen: true, epsilon: 0, replayTraining: false,
            primaryEndpoint: "mean_evaluation_utility under fixed balanced evaluator",
            secondaryEndpoints: ["median_e2e_ms", "p95_e2e_ms", "mean_cost_gwei", "success_rate"],
            loadSweepCriterion: "success>=0.99, delivered>=0.95*actual offered, p95 queue wait<=1000ms, queue-wait slope<=0.5ms/request",
            limitation: "All policies share a discrete-event routing workload. LayerZero and zkBridge are routing abstractions; proof/finality lifecycle is excluded.",
        },
        files: [...evaluationSeeds.map(seed => `scenario1_heldout_seed${seed}.csv`), "scenario1_heldout_seed_summary.csv", "scenario1_heldout_seed_summary.json"],
    });
    console.log(`Held-out evaluation written to ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
