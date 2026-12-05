"use strict";

const path = require("path");
const fs = require("fs");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { generateCommonWorkload, executeRoute, rewardForOutcome } = require("./lib/scenario1-common");
const { POLICY_SPECS, createRandomPolicy, oracleChoice, configuredStaticChoice,
    createOperatorReconfiguredPolicy, createContextualBandit, protocolOverheadMs } = require("./lib/scenario1-baselines");

const ROOT = path.join(__dirname, "..");
const seed = String(argValue("seed", "Charon2026"));
const transactions = numericArg("transactions", 1000);
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "metrics")));
const requested = String(argValue("policies", Object.keys(POLICY_SPECS).join(","))).split(",").map(x => x.trim()).filter(Boolean);
for (const policy of requested) if (!POLICY_SPECS[policy]) throw new Error(`Unknown policy: ${policy}`);
if (!Number.isInteger(transactions) || transactions <= 0) throw new RangeError("--transactions must be positive");
fs.mkdirSync(outputDir, { recursive: true });

const generated = generateCommonWorkload(seed, transactions);
const workloadPath = path.join(outputDir, `scenario1_common_workload_seed${seed}.json`);
let workload = generated;
if (fs.existsSync(workloadPath)) {
    workload = JSON.parse(fs.readFileSync(workloadPath, "utf8"));
    if (JSON.stringify(workload) !== JSON.stringify(generated)) throw new Error(`Existing workload does not match generator: ${workloadPath}`);
} else {
    fs.writeFileSync(workloadPath, JSON.stringify(workload, null, 2));
}

const header = "timestamp,seed,provenance,policy,tx_id,step,burst,payload_kb,selected_relay,queue_wait_ms,network_service_ms,protocol_overhead_ms,e2e_latency_ms,queue_depth,success,cost_gwei,model_version\n";

async function main() {
    const files = [];
    for (const policy of requested) {
        const spec = POLICY_SPECS[policy];
        const output = path.join(outputDir, `scenario1_${policy}_routing_seed${seed}.csv`);
        if (fs.existsSync(output)) throw new Error(`Refusing to append or overwrite existing output: ${output}`);
        const rows = [header]; const nextAvailableAt = {};
        const random = policy === "random" ? createRandomPolicy(seed) : null;
        const operator = policy === "layerzero_reconfigured" ? createOperatorReconfiguredPolicy(100) : null;
        const bandit = policy === "contextual_bandit" ? createContextualBandit(0.8) : null;
        for (const request of workload.requests) {
            let choice;
            if (policy === "random") choice = random(request, nextAvailableAt);
            else if (policy === "oracle") choice = oracleChoice(request, nextAvailableAt);
            else if (policy === "layerzero_static" || policy === "zkbridge") choice = configuredStaticChoice(request, nextAvailableAt);
            else if (policy === "layerzero_reconfigured") choice = operator(request, nextAvailableAt);
            else choice = bandit.choose(request, nextAvailableAt);
            const outcome = executeRoute(request, choice, nextAvailableAt);
            const overhead = protocolOverheadMs(policy);
            outcome.e2eLatencyMs += overhead;
            const queueDepth = Object.values(nextAvailableAt).filter(t => t > request.arrivalTimeMs).length;
            const reward = rewardForOutcome(request, choice, outcome);
            if (bandit) bandit.update(choice, reward);
            rows.push([request.arrivalTimeMs, seed, spec.provenance, spec.label, request.txId, request.step,
                request.burst ? 1 : 0, request.payloadKb, choice.relay.name, outcome.queueWaitMs,
                outcome.serviceMs, overhead, outcome.e2eLatencyMs, queueDepth, outcome.success,
                outcome.costGwei, "scenario1-baselines-v1"].join(",") + "\n");
        }
        fs.writeFileSync(output, rows.join("")); files.push(path.basename(output));
    }
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "scenario1_baseline_suite", seed,
        config: { transactions, provenance: "SYNTHETIC_COMMON_WORKLOAD_AND_PROTOCOL_ABSTRACTIONS",
            workloadVersion: 1, policies: requested, operatorReconfigurationWindow: 100,
            substrateLifecycleOverheadIncluded: false,
            limitation: "LayerZero and zkBridge rows are documented routing/path abstractions. DVN verification, proof generation, chain confirmation and finality are excluded for every policy and must be evaluated separately" },
        files: [path.basename(workloadPath), ...files] });
    console.log(`Completed Scenario 1 baseline suite seed=${seed}: ${requested.join(", ")}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
