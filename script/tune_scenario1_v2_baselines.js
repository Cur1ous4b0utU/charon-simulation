"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, mean } = require("./lib/scenario1-frozen");
const { loadProtocolV2, assertRunAllowed } = require("./lib/protocol-v2");
const {
    chooseRelayV2, predictOutcomeV2, expectedOneStepRewardV2,
    executeObservedChoiceV2, realizedRewardV2,
} = require("./lib/scenario1-v2");
const {
    generateScenario1V2Workload, applyIndependentDisturbance, observationAt,
} = require("./lib/scenario1-v2-workload");

const ROOT = path.join(__dirname, "..");
const seeds = parseSeedList(argValue("development-seeds", "21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40"));
const transactions = numericArg("transactions", 1000);
const runId = String(argValue("run-id", "scenario1-v2-baseline-tuning-01"));
const configFile = path.resolve(argValue("v2-config", path.join(ROOT, "configs", "protocol-v2-development-candidate.json")));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario1-v2-tuning", runId)));
const shouldRun = process.argv.includes("--run");

const { protocol } = loadProtocolV2();
assertRunAllowed(protocol, seeds.map(Number), "development");
const configText = fs.readFileSync(configFile, "utf8").replace(/^\uFEFF/, "");
const config = JSON.parse(configText);
const plan = config.baselineTuningPlan;
if (!plan || config.status !== "development-candidate-not-final-test-locked") {
    throw new Error("A preregistered development baselineTuningPlan is required");
}
if (transactions !== plan.transactionsPerSeedCell) {
    throw new Error(`Tuning workload is locked to ${plan.transactionsPerSeedCell} transactions per seed/cell`);
}
for (const cell of plan.cells) {
    if (cell !== "nominal" && !config.disturbances[cell]) throw new Error(`Unknown tuning cell ${cell}`);
}

const OBJECTIVES = ["security", "latency", "cost", "load", "reliability"];

function acheronCandidates(tuningPlan = plan.acheron) {
    const candidates = [{ id: "center", weights: [...tuningPlan.center] }];
    for (let i = 0; i < OBJECTIVES.length; i++) {
        const weights = Array(5).fill(tuningPlan.singleRemainder);
        weights[i] = tuningPlan.singleEmphasis;
        candidates.push({ id: `single_${OBJECTIVES[i]}`, weights });
    }
    for (let i = 0; i < OBJECTIVES.length; i++) for (let j = i + 1; j < OBJECTIVES.length; j++) {
        const weights = Array(5).fill(tuningPlan.pairRemainder);
        weights[i] = tuningPlan.pairEmphasis;
        weights[j] = tuningPlan.pairEmphasis;
        candidates.push({ id: `pair_${OBJECTIVES[i]}_${OBJECTIVES[j]}`, weights });
    }
    if (candidates.length !== tuningPlan.candidateCount) throw new Error("ACHERON candidate-count mismatch");
    for (const candidate of candidates) {
        const total = candidate.weights.reduce((sum, value) => sum + value, 0);
        if (Math.abs(total - 100) > 1e-8) throw new Error(`ACHERON weights do not sum to 100: ${candidate.id}`);
    }
    return candidates;
}

function layerzeroCandidates(tuningPlan = plan.layerzeroInspired) {
    const candidates = tuningPlan.reconfigurationWindows.map(window => ({ id: `window_${String(window).padStart(3, "0")}`, window }));
    if (candidates.length !== tuningPlan.candidateCount) throw new Error("LayerZero-inspired candidate-count mismatch");
    return candidates;
}

function buildWorkload(seed, cell) {
    const base = generateScenario1V2Workload(`eval-${seed}`, transactions, null);
    if (cell === "nominal") return base;
    const disturbance = config.disturbances[cell];
    return applyIndependentDisturbance(base, {
        ...disturbance,
        startStep: Math.max(1, Math.floor(transactions * disturbance.startFraction)),
    });
}

function configuredPathChoice(request, availability, configuredPath, fallbackWeights) {
    const selected = request.relays.find(relay => relay.name === configuredPath);
    if (selected) {
        const candidate = chooseRelayV2({ ...request, relays: [selected] }, fallbackWeights, availability, {
            routing: config.routing, telemetryStalenessMs: config.telemetryStalenessMs,
        });
        if (candidate.canRoute) return candidate;
    }
    return chooseRelayV2(request, fallbackWeights, availability, {
        routing: config.routing, telemetryStalenessMs: config.telemetryStalenessMs,
    });
}

function runCandidate(policy, candidate, workload) {
    const availability = {};
    let configuredPath = config.baselines.layerzeroConfiguredPath;
    let history = [];
    const rewards = []; const queues = []; const successes = []; const unserved = [];
    for (let index = 0; index < workload.requests.length; index++) {
        const request = workload.requests[index];
        const observed = observationAt(workload, index, config.telemetryLagSteps);
        let observedChoice;
        if (policy === "acheron") {
            observedChoice = chooseRelayV2(observed, candidate.weights, availability, {
                routing: config.routing, telemetryStalenessMs: config.telemetryStalenessMs,
            });
        } else {
            if ((request.step - 1) % candidate.window === 0 && history.length) {
                const relayScores = new Map();
                for (const prior of history) for (const relay of prior.relays) {
                    const row = relayScores.get(relay.name) ?? { total: 0, count: 0 };
                    const choice = { relay };
                    row.total += expectedOneStepRewardV2(choice, predictOutcomeV2(prior, choice, {}), config.reward);
                    row.count++;
                    relayScores.set(relay.name, row);
                }
                configuredPath = [...relayScores.entries()]
                    .map(([name, row]) => ({ name, score: row.total / row.count }))
                    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))[0].name;
                history = [];
            }
            history.push(observed);
            observedChoice = configuredPathChoice(observed, availability, configuredPath, [20, 20, 20, 20, 20]);
        }
        const draw = observedChoice.relay ? request.successDrawByRelay[observedChoice.relay.name] : 0;
        const executed = executeObservedChoiceV2(request, observedChoice, availability, draw, {
            routing: config.routing, telemetryStalenessMs: config.telemetryStalenessMs,
        });
        rewards.push(realizedRewardV2(executed.choice, executed.outcome, config.reward));
        queues.push(executed.outcome.queueWaitMs);
        successes.push(Number(executed.outcome.success));
        unserved.push(Number(Boolean(executed.outcome.unserved)));
    }
    return {
        total_return: rewards.reduce((sum, value) => sum + value, 0),
        mean_reward: mean(rewards), success_rate: mean(successes),
        unserved_rate: mean(unserved), mean_queue_wait_ms: mean(queues),
    };
}

function rank(candidates, cellRows) {
    return candidates.map(candidate => {
        const rows = cellRows.filter(row => row.candidate_id === candidate.id);
        return {
            candidate_id: candidate.id,
            parameters: JSON.stringify(candidate.weights ?? { reconfigurationWindow: candidate.window }),
            n_seed_cell_units: rows.length,
            mean_realized_reward: mean(rows.map(row => row.mean_reward)),
            mean_success_rate: mean(rows.map(row => row.success_rate)),
            mean_unserved_rate: mean(rows.map(row => row.unserved_rate)),
            mean_queue_wait_ms: mean(rows.map(row => row.mean_queue_wait_ms)),
        };
    }).sort((a, b) => b.mean_realized_reward - a.mean_realized_reward
        || a.mean_unserved_rate - b.mean_unserved_rate
        || a.mean_queue_wait_ms - b.mean_queue_wait_ms
        || a.candidate_id.localeCompare(b.candidate_id));
}

function csvEscape(value) {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Refusing to write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => csvEscape(row[column])).join(","))].join("\n") + "\n");
}

async function main() {
    const acheron = acheronCandidates(); const layerzero = layerzeroCandidates();
    console.log(`Scenario 1 V2 baseline-tuning preflight for ${runId}`);
    console.log(`  Development seeds: ${seeds.join(",")}`);
    console.log(`  Cells:             ${plan.cells.join(",")}`);
    console.log(`  Workload:          ${transactions} requests per seed/cell`);
    console.log(`  ACHERON:           ${acheron.length} preregistered candidates`);
    console.log(`  LayerZero-inspired:${layerzero.length} preregistered windows`);
    console.log(`  Output:            ${outputDir}`);
    if (!shouldRun) { console.log("Preflight passed. No tuning was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const cellRows = [];
    for (const seed of seeds) for (const cell of plan.cells) {
        const workload = buildWorkload(seed, cell);
        for (const candidate of acheron) cellRows.push({ policy: "acheron", candidate_id: candidate.id,
            evaluation_seed: seed, disturbance_cell: cell, ...runCandidate("acheron", candidate, workload) });
        for (const candidate of layerzero) cellRows.push({ policy: "layerzero_inspired", candidate_id: candidate.id,
            evaluation_seed: seed, disturbance_cell: cell, ...runCandidate("layerzero_inspired", candidate, workload) });
        console.log(`  seed=${seed} cell=${cell} complete`);
    }
    const acheronRanking = rank(acheron, cellRows.filter(row => row.policy === "acheron"));
    const layerzeroRanking = rank(layerzero, cellRows.filter(row => row.policy === "layerzero_inspired"));
    const selection = {
        schemaVersion: 1, protocolVersion: protocol.protocolVersion, runId,
        configSha256: crypto.createHash("sha256").update(configText).digest("hex"),
        partition: plan.partition, objective: plan.objective, tieBreak: plan.tieBreak,
        selected: {
            acheron: { ...acheronRanking[0], weights: acheron.find(row => row.id === acheronRanking[0].candidate_id).weights },
            layerzeroInspired: { ...layerzeroRanking[0], reconfigurationWindow: layerzero.find(row => row.id === layerzeroRanking[0].candidate_id).window },
        },
    };
    writeCsv(path.join(outputDir, "baseline_tuning_seed_cell.csv"), cellRows);
    writeCsv(path.join(outputDir, "acheron_ranking.csv"), acheronRanking);
    writeCsv(path.join(outputDir, "layerzero_inspired_ranking.csv"), layerzeroRanking);
    fs.writeFileSync(path.join(outputDir, "selected_baselines.json"), JSON.stringify(selection, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "scenario1_v2_baseline_tuning", seed: seeds.join("-"),
        config: { runId, protocolVersion: protocol.protocolVersion, configFile, configSha256: selection.configSha256,
            developmentSeeds: seeds, transactions, tuningPlan: plan, futureInformation: "none" },
        files: ["baseline_tuning_seed_cell.csv", "acheron_ranking.csv", "layerzero_inspired_ranking.csv", "selected_baselines.json"] });
    console.log(`Selected ACHERON ${selection.selected.acheron.candidate_id}: ${selection.selected.acheron.weights.join(",")}`);
    console.log(`Selected LayerZero-inspired window: ${selection.selected.layerzeroInspired.reconfigurationWindow}`);
    console.log(`Tuning evidence written to ${outputDir}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
module.exports = { acheronCandidates, layerzeroCandidates, rank };
