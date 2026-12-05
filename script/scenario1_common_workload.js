"use strict";

const path = require("path");
const fs = require("fs");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { init: initRNG } = require("./rng");
const { DQNAgent } = require("./DQNAgent");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const {
    generateCommonWorkload, stateFromRequest, chooseRelay, executeRoute, rewardForOutcome,
} = require("./lib/scenario1-common");

const PROJECT_ROOT = path.join(__dirname, "..");
const SEED = String(argValue("seed", "Charon2026"));
const TRANSACTIONS = numericArg("transactions", 1000);
const OUTPUT_DIR = path.resolve(argValue("output-dir", path.join(PROJECT_ROOT, "metrics")));
if (!Number.isInteger(TRANSACTIONS) || TRANSACTIONS <= 0) throw new RangeError("--transactions must be a positive integer");
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

const files = {
    workload: path.join(OUTPUT_DIR, `scenario1_common_workload_seed${SEED}.json`),
    charonRouting: path.join(OUTPUT_DIR, `scenario1_charon_routing_seed${SEED}.csv`),
    acheronRouting: path.join(OUTPUT_DIR, `scenario1_acheron_routing_seed${SEED}.csv`),
    charonWeights: path.join(OUTPUT_DIR, `scenario1_charon_weights_seed${SEED}.csv`),
    acheronWeights: path.join(OUTPUT_DIR, `scenario1_acheron_weights_seed${SEED}.csv`),
};
for (const file of Object.values(files)) {
    if (fs.existsSync(file)) throw new Error(`Refusing to append or overwrite existing output: ${file}`);
}

const workload = generateCommonWorkload(SEED, TRANSACTIONS);
fs.writeFileSync(files.workload, JSON.stringify(workload, null, 2));

const routeHeader = "timestamp,seed,provenance,policy,tx_id,step,burst,payload_kb,selected_relay,queue_wait_ms,network_service_ms,e2e_latency_ms,queue_depth,success,cost_gwei\n";
const weightHeader = "timestamp,seed,provenance,policy,step,w_sec,w_lat,w_cost,w_load,w_rel,reward,epsilon\n";
const charonRoutes = [routeHeader];
const acheronRoutes = [routeHeader];
const charonWeights = [weightHeader];
const acheronWeights = [weightHeader];

function routeLine(policy, request, choice, outcome, queueDepth) {
    return [
        request.arrivalTimeMs, SEED, "SYNTHETIC_COMMON_WORKLOAD", policy, request.txId,
        request.step, request.burst ? 1 : 0, request.payloadKb, choice.relay.name,
        outcome.queueWaitMs, outcome.serviceMs, outcome.e2eLatencyMs, queueDepth,
        outcome.success, outcome.costGwei,
    ].join(",") + "\n";
}

async function run() {
    initRNG(`${SEED}:scenario1-charon-policy:v1`);
    const agent = new DQNAgent();
    agent.weights = [20, 20, 20, 20, 20];
    const staticWeights = [20, 20, 20, 20, 20];
    const charonAvailable = {};
    const acheronAvailable = {};
    let previous = null;

    for (const request of workload.requests) {
        const state = stateFromRequest(request);
        if (previous) await agent.train(previous.state, previous.action, previous.reward, state);
        const action = agent.act(state);
        agent.weights = agent.getWeightsFromAction(action);

        const charonChoice = chooseRelay(request, agent.weights, charonAvailable);
        const charonOutcome = executeRoute(request, charonChoice, charonAvailable);
        const charonQueueDepth = Object.values(charonAvailable).filter(t => t > request.arrivalTimeMs).length;
        const reward = rewardForOutcome(request, charonChoice, charonOutcome);
        charonRoutes.push(routeLine("CHARON_DQN_ADAPTIVE_MAUT", request, charonChoice, charonOutcome, charonQueueDepth));
        charonWeights.push([
            request.arrivalTimeMs, SEED, "SYNTHETIC_COMMON_WORKLOAD", "CHARON_DQN_ADAPTIVE_MAUT", request.step,
            ...agent.weights, reward.toFixed(6), agent.epsilon.toFixed(6),
        ].join(",") + "\n");
        previous = { state, action, reward };

        const acheronChoice = chooseRelay(request, staticWeights, acheronAvailable);
        const acheronOutcome = executeRoute(request, acheronChoice, acheronAvailable);
        const acheronQueueDepth = Object.values(acheronAvailable).filter(t => t > request.arrivalTimeMs).length;
        acheronRoutes.push(routeLine("ACHERON_STATIC_MAUT", request, acheronChoice, acheronOutcome, acheronQueueDepth));
        acheronWeights.push([
            request.arrivalTimeMs, SEED, "SYNTHETIC_COMMON_WORKLOAD", "ACHERON_STATIC_MAUT", request.step,
            ...staticWeights, "0.000000", "0.000000",
        ].join(",") + "\n");
    }

    fs.writeFileSync(files.charonRouting, charonRoutes.join(""));
    fs.writeFileSync(files.acheronRouting, acheronRoutes.join(""));
    fs.writeFileSync(files.charonWeights, charonWeights.join(""));
    fs.writeFileSync(files.acheronWeights, acheronWeights.join(""));
    writeRunManifest({
        projectRoot: PROJECT_ROOT,
        outputDir: OUTPUT_DIR,
        scenario: "scenario1_common_workload",
        seed: SEED,
        config: {
            transactions: TRANSACTIONS,
            provenance: "SYNTHETIC_COMMON_WORKLOAD",
            clock: "DISCRETE_EVENT",
            workloadVersion: 1,
            charonPolicy: "DQN-adaptive five-dimensional MAUT",
            acheronPolicy: "static balanced five-dimensional MAUT",
            fairComparison: "Both policies consume the identical pre-generated request stream and relay snapshots",
        },
        files: Object.values(files).map(file => path.basename(file)),
    });
    console.log(`Completed Scenario 1 common-workload seed=${SEED}, transactions=${TRANSACTIONS}`);
    console.log(`Output directory: ${OUTPUT_DIR}`);
}

run().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
});
