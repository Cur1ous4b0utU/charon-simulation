"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { runPairedSeed } = require("./lib/scenario4-paired");

const ROOT = path.join(__dirname, "..");
const seed = String(argValue("seed", "Charon2026"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario4-paired", "scenario4-paired-canonical-01")));
const offeredLoads = String(argValue("offered-loads", "1,2,5,10,20,40,60,80"))
    .split(",").map(Number).filter(Number.isFinite);
const writeTransactions = !process.argv.includes("--summary-only");
const config = {
    provenance: "SYNTHETIC_PAIRED_DISCRETE_EVENT",
    durationMs: numericArg("duration-seconds", 180) * 1000,
    aggregationPeriodMs: numericArg("aggregation-period-seconds", 30) * 1000,
    aggregationDelayMinMs: numericArg("delay-min-ms", 8000),
    aggregationDelayMaxMs: numericArg("delay-max-ms", 15000),
    dispatchServiceMs: numericArg("dispatch-ms", 10),
    deadlineMs: numericArg("deadline-ms", 15000),
    minThroughputRatio: numericArg("min-throughput-ratio", 0.95),
    minDeadlineSuccessRate: numericArg("min-deadline-success-rate", 0.99),
    relays: 10,
};
if (!offeredLoads.length || offeredLoads.some(load => load <= 0)) throw new Error("--offered-loads must contain positive numbers");
fs.mkdirSync(outputDir, { recursive: true });

function csvValue(value) {
    if (typeof value === "boolean") return value ? "true" : "false";
    if (value === null || value === undefined) return "";
    return String(value);
}

function writeCsv(file, rows, fields) {
    const lines = [fields.join(",")];
    for (const row of rows) lines.push(fields.map(field => csvValue(row[field])).join(","));
    fs.writeFileSync(file, lines.join("\n") + "\n");
}

function refuseExisting(files) {
    const existing = files.filter(file => fs.existsSync(file));
    if (existing.length) throw new Error(`Refusing to overwrite existing Scenario 4 paired output:\n${existing.join("\n")}`);
}

function main() {
    const transactionFile = path.join(outputDir, `scenario4_paired_transactions_seed${seed}.csv`);
    const summaryFile = path.join(outputDir, `scenario4_paired_summary_seed${seed}.csv`);
    const windowsFile = path.join(outputDir, `scenario4_paired_aggregation_windows_seed${seed}.csv`);
    const planned = [summaryFile, windowsFile];
    if (writeTransactions) planned.push(transactionFile);
    refuseExisting(planned);
    console.log(`Scenario 4 paired seed=${seed}`);
    console.log(`  Loads: ${offeredLoads.join(", ")} tx/s; simulated duration=${config.durationMs / 1000}s`);
    console.log(`  Aggregation: every ${config.aggregationPeriodMs / 1000}s, blocking sensitivity=${config.aggregationDelayMinMs}-${config.aggregationDelayMaxMs}ms`);
    console.log("  Pairing: identical arrivals, relay service trace, and aggregation windows");
    const result = runPairedSeed(seed, offeredLoads, config);
    if (writeTransactions) {
        writeCsv(transactionFile, result.transactions, [
            "seed", "offeredLoadTps", "policy", "txId", "arrivalMs", "selectedRelay",
            "controllerWaitMs", "dispatchStartMs", "dispatchEndMs", "networkServiceMs",
            "relayQueueWaitMs", "completionMs", "e2eLatencyMs", "controllerQueueDepth",
            "blockedByAggregation", "completedWithinWindow", "deadlineMet",
        ]);
    }
    writeCsv(summaryFile, result.summaries, Object.keys(result.summaries[0]));
    writeCsv(windowsFile, result.windows, ["epoch", "startMs", "delayMs", "endMs"]);
    const files = [path.basename(summaryFile), path.basename(windowsFile)];
    if (writeTransactions) files.unshift(path.basename(transactionFile));
    writeRunManifest({
        projectRoot: ROOT, outputDir, scenario: "scenario4_paired_timescale_v1", seed,
        config: {
            ...config, offeredLoads, writeTransactions,
            comparison: "paired dual-loop versus single-loop controller availability",
            aggregationSemantics: "scheduled synthetic control-plane blocking window; not measured FedAvg or proof latency",
            dualLoopSemantics: "routing dispatcher continues with cached model during background aggregation",
            singleLoopSemantics: "routing dispatcher is unavailable during the same aggregation windows",
            commonRandomNumbers: true,
        },
        files,
    });
    for (const row of result.summaries) {
        console.log(`  ${row.offered_load_tps} tx/s ${row.policy}: throughput=${row.delivered_throughput_tps.toFixed(2)}, p95=${row.p95_e2e_ms.toFixed(1)}ms, backlog=${row.backlog_at_window_end}`);
    }
    console.log(`Scenario 4 paired evidence written to ${outputDir}`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
