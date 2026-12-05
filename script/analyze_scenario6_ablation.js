"use strict";

const fs = require("fs");
const path = require("path");
const csvParser = require("csv-parser");
const seedrandom = require("seedrandom");
const { argValue } = require("./lib/experiment");
const { mean, percentile } = require("./lib/scenario6-ablation");

const ROOT = path.join(__dirname, "..");
const argv = process.argv.slice(2);
const authorized = argv.includes("--run");
const inputDir = path.resolve(argValue("input-dir", path.join(ROOT, "evidence", "scenario6-ablation", "scenario6-self-healing-canonical-01")));
const outputDir = path.resolve(argValue("output-dir", path.join(inputDir, "analysis")));

function walk(directory) {
    if (!fs.existsSync(directory)) return [];
    const files = [];
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) files.push(...walk(absolute));
        else files.push(absolute);
    }
    return files;
}
function sd(values) {
    if (values.length < 2) return 0;
    const center = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1));
}
function bootstrapMeanCi(values, label, repetitions = 10000) {
    if (values.length === 1) return [values[0], values[0]];
    const rng = seedrandom(`scenario6-ablation-bootstrap:${label}:v1`);
    const samples = new Array(repetitions);
    for (let repetition = 0; repetition < repetitions; repetition++) {
        let total = 0;
        for (let index = 0; index < values.length; index++) total += values[Math.floor(rng() * values.length)];
        samples[repetition] = total / values.length;
    }
    return [percentile(samples, 0.025), percentile(samples, 0.975)];
}
function csvEscape(value) {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty CSV: ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => csvEscape(row[column])).join(","))].join("\n") + "\n");
}
function readCsv(file) {
    return new Promise((resolve, reject) => {
        const rows = [];
        fs.createReadStream(file).pipe(csvParser()).on("data", row => rows.push(row)).on("end", () => resolve(rows)).on("error", reject);
    });
}
function numeric(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

async function loadSeedRow(summaryFile) {
    const summary = JSON.parse(fs.readFileSync(summaryFile, "utf8"));
    if (![2, 3].includes(summary.schemaVersion)) {
        throw new Error(`Unsupported Scenario 6 summary schema ${summary.schemaVersion} in ${summaryFile}; canonical analysis requires schemaVersion 2 or 3 consensus-gap evidence`);
    }
    const stepFile = fs.readdirSync(path.dirname(summaryFile)).find(name => name.endsWith("_steps.csv"));
    if (!stepFile) throw new Error(`Missing step trace beside ${summaryFile}`);
    const steps = await readCsv(path.join(path.dirname(summaryFile), stepFile));
    if (steps.length !== summary.design.steps + 1) {
        throw new Error(`Expected ${summary.design.steps + 1} step rows, received ${steps.length}: ${stepFile}`);
    }
    const measured = steps.filter(row => numeric(row.step) > 0);
    const tailLength = Math.max(1, Math.floor(measured.length * 0.2));
    const tail = measured.slice(-tailLength);
    const faultyOutcomes = summary.outcome.faultyWorkers;
    const firstSteps = faultyOutcomes.map(worker => worker.firstRecoveryStep).filter(Number.isFinite);
    const sustainedSteps = faultyOutcomes.map(worker => worker.firstSustainedRecoveryStep).filter(Number.isFinite);
    const censoredRecoveryTimes = faultyOutcomes.map(worker => Number.isFinite(worker.censoredRecoveryTime)
        ? worker.censoredRecoveryTime
        : (Number.isFinite(worker.firstSustainedRecoveryStep) ? worker.firstSustainedRecoveryStep : summary.design.steps));
    return {
        schema_version: summary.schemaVersion,
        protocol_version: summary.protocolVersion ?? "v1",
        seed: summary.seed,
        arm: summary.arm,
        faulty_workers: summary.design.faultyWorkers,
        workers: summary.design.workers,
        fault_fraction: summary.design.faultyWorkers / summary.design.workers,
        federation_enabled: summary.design.federation ? 1 : 0,
        controller_enabled: summary.design.controller ? 1 : 0,
        final_faulty_mean_target_deviation: summary.outcome.finalFaultyMeanTargetDeviation,
        final_faulty_p95_target_deviation: summary.outcome.finalFaultyP95TargetDeviation,
        final_faulty_mean_consensus_gap: summary.outcome.finalFaultyMeanConsensusGap,
        final_faulty_p95_consensus_gap: summary.outcome.finalFaultyP95ConsensusGap,
        recovered_faulty_rate: summary.outcome.recoveredFaultyWorkers / summary.design.faultyWorkers,
        sustained_recovery_rate: summary.outcome.sustainedRecoveredFaultyWorkers / summary.design.faultyWorkers,
        first_recovery_step_mean: firstSteps.length ? mean(firstSteps) : null,
        sustained_recovery_step_mean: sustainedSteps.length ? mean(sustainedSteps) : null,
        restricted_mean_recovery_time: mean(censoredRecoveryTimes),
        target_deviation_auc_mean: mean(measured.map(row => Number(row.faulty_mean_target_deviation))),
        consensus_gap_auc_mean: mean(measured.map(row => Number(row.faulty_mean_consensus_gap))),
        tail_faulty_mean_reward: mean(tail.map(row => Number(row.faulty_mean_reward))),
        tail_all_p50_simulated_latency_ms: mean(tail.map(row => Number(row.all_p50_simulated_routing_latency_ms))),
        tail_faulty_p50_simulated_latency_ms: mean(tail.map(row => Number(row.faulty_p50_simulated_routing_latency_ms))),
        runtime_seconds: summary.runtime.elapsedSeconds,
        source_summary: path.relative(inputDir, summaryFile).replace(/\\/g, "/"),
    };
}

function aggregateRows(seedRows) {
    const metrics = [
        "final_faulty_mean_target_deviation",
        "final_faulty_mean_consensus_gap",
        "recovered_faulty_rate",
        "sustained_recovery_rate",
        "first_recovery_step_mean",
        "sustained_recovery_step_mean",
        "restricted_mean_recovery_time",
        "target_deviation_auc_mean",
        "consensus_gap_auc_mean",
        "tail_faulty_mean_reward",
        "tail_all_p50_simulated_latency_ms",
        "tail_faulty_p50_simulated_latency_ms",
        "runtime_seconds",
    ];
    const groups = new Map();
    for (const row of seedRows) {
        const key = `${row.arm}|${row.faulty_workers}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    const rows = [];
    for (const [key, group] of groups) {
        const [arm, faultCount] = key.split("|");
        for (const metric of metrics) {
            const values = group.map(row => row[metric]).filter(Number.isFinite);
            if (!values.length) continue;
            const [ciLow, ciHigh] = bootstrapMeanCi(values, `${key}:${metric}`);
            rows.push({
                arm,
                faulty_workers: Number(faultCount),
                metric,
                n_seeds: values.length,
                mean: mean(values),
                median: percentile(values, 0.5),
                sd: sd(values),
                ci95_low: ciLow,
                ci95_high: ciHigh,
            });
        }
    }
    return rows.sort((a, b) => a.faulty_workers - b.faulty_workers || a.arm.localeCompare(b.arm) || a.metric.localeCompare(b.metric));
}

function causalContrasts(seedRows) {
    const byCellSeed = new Map();
    for (const row of seedRows) {
        const key = `${row.faulty_workers}|${row.seed}`;
        if (!byCellSeed.has(key)) byCellSeed.set(key, new Map());
        byCellSeed.get(key).set(row.arm, row);
    }
    const metrics = ["final_faulty_mean_consensus_gap", "final_faulty_mean_target_deviation", "sustained_recovery_rate", "restricted_mean_recovery_time", "consensus_gap_auc_mean", "tail_faulty_mean_reward", "tail_faulty_p50_simulated_latency_ms"];
    const seedContrasts = [];
    for (const [cellSeed, arms] of byCellSeed) {
        const [faultCountText, seed] = cellSeed.split("|");
        const faultCount = Number(faultCountText);
        const definitions = [["controller_effect_with_federation", "swarm-controller", "swarm-no-controller"]];
        if (faultCount === 1) definitions.push(
            ["federation_effect_without_controller", "swarm-no-controller", "local-no-controller"],
            ["controller_effect_without_federation", "local-controller", "local-no-controller"]
        );
        for (const [contrast, treatment, control] of definitions) {
            if (!arms.has(treatment) || !arms.has(control)) continue;
            for (const metric of metrics) seedContrasts.push({
                seed,
                faulty_workers: faultCount,
                contrast,
                metric,
                treatment,
                control,
                difference_treatment_minus_control: arms.get(treatment)[metric] - arms.get(control)[metric],
            });
        }
        if (faultCount === 1 && ["local-no-controller", "local-controller", "swarm-no-controller", "swarm-controller"].every(arm => arms.has(arm))) {
            for (const metric of metrics) seedContrasts.push({
                seed,
                faulty_workers: faultCount,
                contrast: "federation_x_controller_interaction",
                metric,
                treatment: "difference_of_differences",
                control: "",
                difference_treatment_minus_control:
                    (arms.get("swarm-controller")[metric] - arms.get("swarm-no-controller")[metric]) -
                    (arms.get("local-controller")[metric] - arms.get("local-no-controller")[metric]),
            });
        }
    }
    const aggregate = [];
    const groups = new Map();
    for (const row of seedContrasts) {
        const key = `${row.faulty_workers}|${row.contrast}|${row.metric}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row.difference_treatment_minus_control);
    }
    for (const [key, values] of groups) {
        const [faultCount, contrast, metric] = key.split("|");
        const [ciLow, ciHigh] = bootstrapMeanCi(values, key);
        aggregate.push({ faulty_workers: Number(faultCount), contrast, metric, n_paired_seeds: values.length, mean_difference: mean(values), median_difference: percentile(values, 0.5), sd_difference: sd(values), ci95_low: ciLow, ci95_high: ciHigh });
    }
    return { seedContrasts, aggregate };
}

async function main() {
    const summaryFiles = walk(inputDir).filter(file => /^scenario6_ablation_.+_seed[^\\/]+_summary\.json$/.test(path.basename(file)));
    console.log(`Scenario 6 ablation analysis preflight`);
    console.log(`  Input:      ${inputDir}`);
    console.log(`  Summaries:  ${summaryFiles.length}`);
    console.log(`  Output:     ${outputDir}`);
    if (!summaryFiles.length) throw new Error("No Scenario 6 ablation summary files found");
    if (!authorized) {
        console.log("Preflight passed. No derived files were written (add --run).");
        return;
    }
    const seedRows = [];
    for (const file of summaryFiles) seedRows.push(await loadSeedRow(file));
    seedRows.sort((a, b) => a.faulty_workers - b.faulty_workers || a.arm.localeCompare(b.arm) || Number(a.seed) - Number(b.seed));
    const aggregate = aggregateRows(seedRows);
    const contrasts = causalContrasts(seedRows);
    fs.mkdirSync(outputDir, { recursive: true });
    writeCsv(path.join(outputDir, "scenario6_ablation_seed_summary.csv"), seedRows);
    writeCsv(path.join(outputDir, "scenario6_ablation_aggregate_summary.csv"), aggregate);
    if (contrasts.seedContrasts.length) writeCsv(path.join(outputDir, "scenario6_ablation_seed_contrasts.csv"), contrasts.seedContrasts);
    if (contrasts.aggregate.length) writeCsv(path.join(outputDir, "scenario6_ablation_aggregate_contrasts.csv"), contrasts.aggregate);
    fs.writeFileSync(path.join(outputDir, "scenario6_ablation_summary.json"), JSON.stringify({ schemaVersion: 1, inputDir, seedRows, aggregate, contrasts: contrasts.aggregate }, null, 2));
    const cells = [...new Set(seedRows.map(row => `${row.arm}/fault-${row.faulty_workers}`))];
    console.log(`Analyzed ${seedRows.length} runs across ${cells.length} cells:`);
    for (const cell of cells) console.log(`  ${cell}: ${seedRows.filter(row => `${row.arm}/fault-${row.faulty_workers}` === cell).length} seed(s)`);
    console.log(`Derived evidence written to ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
