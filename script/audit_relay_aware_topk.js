"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, parseNumberList, mean } = require("./lib/scenario1-frozen");
const { buildAuditWorkload } = require("./lib/scenario1-v2-audit");
const { simulateTopKPolicy } = require("./lib/v23-feasibility");

const ROOT = path.join(__dirname, "..");
const protocol = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "v23-feasibility-audit.json"), "utf8"));
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "protocol-v2.2-development-candidate.json"), "utf8"));
const seeds = parseSeedList(argValue("evaluation-seeds", protocol.allowedSeeds.join(","))).map(Number);
const transactions = numericArg("transactions", 1000);
const cells = String(argValue("cells", "nominal,latency,capacity,reliability,cost,eligibility,security"))
    .split(",").map(value => value.trim()).filter(Boolean);
const topK = parseNumberList(argValue("top-k", protocol.relayAware.topK.join(","))).map(Number);
const runId = String(argValue("run-id", "v23-relay-aware-topk-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "v23-feasibility", runId)));
const shouldRun = process.argv.includes("--run");

function csvEscape(value) { const text = String(value ?? ""); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; }
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(key => csvEscape(row[key])).join(","))].join("\n") + "\n");
}

function validate() {
    if (!Number.isInteger(transactions) || transactions <= 0) throw new RangeError("--transactions must be positive");
    if (seeds.some(seed => !protocol.allowedSeeds.includes(seed))) {
        throw new Error("Relay-aware audit permits only development seeds 21--40; validation 61--80 and final 41--60 are blocked");
    }
    if (topK.some(k => !Number.isInteger(k))) throw new RangeError("--top-k values must be positive integers");
    if (!topK.includes(1)) throw new Error("Relay-aware audit must include k=1 as the exact tuned-ACHERON baseline");
    for (const cell of cells) if (cell !== "nominal" && !config.disturbances[cell]) throw new RangeError(`Unknown disturbance cell ${cell}`);
}

async function main() {
    validate();
    const baseWeights = config.baselines.acheronWeights;
    console.log("CHARON V2.3 causal relay-aware top-k ceiling preflight");
    console.log(`  Seeds:       ${seeds.join(",")}`);
    console.log(`  Cells:       ${cells.join(",")}`);
    console.log(`  Top-k:       ${topK.join(",")}; k=1 is exactly tuned ACHERON ranking`);
    console.log(`  Workload:    ${transactions} requests/cell/seed`);
    console.log(`  Simulations: ${(seeds.length * cells.length * topK.length).toLocaleString("en-US")}`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  development seeds 21--40 only; validation 61--80 and final 41--60 untouched");
    if (!shouldRun) { console.log("Preflight passed. No audit was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const seedRows = [];
    for (const cell of cells) {
        for (const seed of seeds) {
            const workload = buildAuditWorkload(config, seed, transactions, cell);
            for (const k of topK) {
                const result = simulateTopKPolicy({ workload, config, k, baseWeights });
                seedRows.push({
                    disturbance_cell: cell, top_k: k, seed,
                    mean_reward: result.meanReward, failed_request_rate: result.failedRequestRate,
                    success_rate: result.successRate, unserved_rate: result.unservedRate,
                    p95_e2e_ms: result.p95E2eLatencyMs, mean_e2e_ms: result.meanE2eLatencyMs,
                    mean_cost_gwei: result.meanCostGwei, relay_churn_rate: result.relayChurnRate,
                });
            }
        }
        console.log(`  ${cell}: complete`);
    }
    const summaryRows = [];
    for (const cell of cells) for (const k of topK) {
        const rows = seedRows.filter(row => row.disturbance_cell === cell && row.top_k === k);
        summaryRows.push({
            disturbance_cell: cell, top_k: k, n_seeds: rows.length,
            mean_reward: mean(rows.map(row => row.mean_reward)),
            mean_failed_request_rate: mean(rows.map(row => row.failed_request_rate)),
            mean_success_rate: mean(rows.map(row => row.success_rate)),
            mean_unserved_rate: mean(rows.map(row => row.unserved_rate)),
            mean_p95_e2e_ms: mean(rows.map(row => row.p95_e2e_ms)),
            mean_cost_gwei: mean(rows.map(row => row.mean_cost_gwei)),
            mean_relay_churn_rate: mean(rows.map(row => row.relay_churn_rate)),
        });
    }
    const decisions = [];
    for (const cell of cells) {
        const baseline = summaryRows.find(row => row.disturbance_cell === cell && row.top_k === 1);
        for (const k of topK.filter(value => value !== 1)) {
            const candidate = summaryRows.find(row => row.disturbance_cell === cell && row.top_k === k);
            const rewardGain = candidate.mean_reward - baseline.mean_reward;
            const failureReductionPp = 100 * (baseline.mean_failed_request_rate - candidate.mean_failed_request_rate);
            const latencyReductionFraction = baseline.mean_p95_e2e_ms > 0
                ? (baseline.mean_p95_e2e_ms - candidate.mean_p95_e2e_ms) / baseline.mean_p95_e2e_ms : null;
            const costIncreaseFraction = baseline.mean_cost_gwei > 0
                ? (candidate.mean_cost_gwei - baseline.mean_cost_gwei) / baseline.mean_cost_gwei : null;
            decisions.push({
                disturbanceCell: cell, topK: k, rewardGainOverAcheronTop1: rewardGain,
                failureExposureReductionPercentagePoints: failureReductionPp,
                p95LatencyReductionFraction: latencyReductionFraction, costIncreaseFraction,
                passesRewardGate: rewardGain >= protocol.practicalEffect.minimumMeanRewardGain,
                passesSecondaryGate: failureReductionPp >= protocol.practicalEffect.minimumFailureExposureReductionPercentagePoints
                    || (latencyReductionFraction >= protocol.practicalEffect.minimumP95LatencyReductionFraction
                        && costIncreaseFraction <= protocol.practicalEffect.maximumCostIncreaseFraction),
            });
        }
    }
    const aggregate = topK.map(k => {
        const rows = summaryRows.filter(row => row.top_k === k);
        return { topK: k, meanRewardAcrossCells: mean(rows.map(row => row.mean_reward)),
            meanFailedRequestRateAcrossCells: mean(rows.map(row => row.mean_failed_request_rate)),
            meanP95E2eMsAcrossCells: mean(rows.map(row => row.mean_p95_e2e_ms)),
            meanCostGweiAcrossCells: mean(rows.map(row => row.mean_cost_gwei)) };
    });
    const top1 = aggregate.find(item => item.topK === 1);
    for (const item of aggregate) item.rewardGainOverAcheronTop1 = item.meanRewardAcrossCells - top1.meanRewardAcrossCells;
    const audit = {
        schemaVersion: 1, status: "development-relay-selection-ceiling-not-learned-policy",
        seeds, transactions, cells, topK, baseWeights, top1Semantics: "exact tuned ACHERON ranking",
        selectorSemantics: "causal one-step expected reward among ACHERON top-k using own queue state",
        decisions, aggregate, practicalEffect: protocol.practicalEffect,
        anyCellPassesBothGates: decisions.some(item => item.passesRewardGate && item.passesSecondaryGate),
        reservedValidationSeedsUntouched: true, finalSeedsUntouched: true,
    };
    writeCsv(path.join(outputDir, "relay_aware_seed_summary.csv"), seedRows);
    writeCsv(path.join(outputDir, "relay_aware_cell_summary.csv"), summaryRows);
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(audit, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v23_relay_aware_topk_ceiling", seed: seeds.join("-"),
        config: { runId, seeds, transactions, cells, topK, baseWeights,
            reservedValidationSeedsUntouched: true, finalSeedsUntouched: true },
        files: ["relay_aware_seed_summary.csv", "relay_aware_cell_summary.csv", "audit.json"] });
    console.log(`Relay-aware top-k evidence written to ${outputDir}`);
    for (const item of aggregate) console.log(`  top-${item.topK}: mean reward=${item.meanRewardAcrossCells.toFixed(6)}, gain=${item.rewardGainOverAcheronTop1.toFixed(6)}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
