"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { mean, percentile } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const protocolV22 = process.argv.includes("--protocol-v2-2");
const inputDir = path.resolve(argValue("input-dir", path.join(ROOT, "evidence", "scenario1-v2", "scenario1-v2-development-nominal-01")));
const outputDir = path.resolve(argValue("output-dir", path.join(inputDir, "analysis")));
const repetitions = numericArg("bootstrap-repetitions", 10000);
const bootstrapSeed = String(argValue("bootstrap-seed", "Charon2026-scenario1-v2-two-way-v1"));
const shouldRun = process.argv.includes("--run");
if (!Number.isInteger(repetitions) || repetitions < 1000) throw new RangeError("--bootstrap-repetitions must be an integer >= 1000");

function rngFor(label) {
    let state = crypto.createHash("sha256").update(`${bootstrapSeed}:${label}`).digest().readUInt32LE(0) || 1;
    return () => {
        state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
        return (state >>> 0) / 0x100000000;
    };
}

function sampleSd(values) {
    if (values.length < 2) return 0;
    const center = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1));
}

function ci(values) { return [percentile(values, 0.025), percentile(values, 0.975)]; }

function oneWayBootstrap(values, label) {
    const rng = rngFor(label); const estimates = [];
    for (let b = 0; b < repetitions; b++) {
        let total = 0;
        for (let i = 0; i < values.length; i++) total += values[Math.floor(rng() * values.length)];
        estimates.push(total / values.length);
    }
    return ci(estimates);
}

function twoWayBootstrap(matrix, label) {
    const rows = matrix.length; const columns = matrix[0].length; const rng = rngFor(label); const estimates = [];
    for (let b = 0; b < repetitions; b++) {
        const sampledRows = Array.from({ length: rows }, () => Math.floor(rng() * rows));
        const sampledColumns = Array.from({ length: columns }, () => Math.floor(rng() * columns));
        let total = 0;
        for (const row of sampledRows) for (const column of sampledColumns) total += matrix[row][column];
        estimates.push(total / (rows * columns));
    }
    return ci(estimates);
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

function key(model, workload) { return `${model}:${workload}`; }

function restrictedMeanRecoveryTime(observations) {
    if (!observations.length) return null;
    const times = [...new Set(observations.map(row => row.time))].sort((a, b) => a - b);
    const tau = Math.max(...times); let survival = 1; let previous = 0; let area = 0;
    for (const time of times) {
        area += survival * (time - previous);
        const atRisk = observations.filter(row => row.time >= time).length;
        const events = observations.filter(row => row.time === time && row.event).length;
        if (atRisk) survival *= 1 - events / atRisk;
        previous = time;
    }
    return area;
}

function analyzeCell(rows, disturbanceCell) {
    const policies = [...new Set(rows.map(row => row.policy))].sort();
    const modelSeeds = [...new Set(rows.filter(row => row.policy === "charon").map(row => Number(row.training_model_seed)))].sort((a, b) => a - b);
    const workloadSeeds = [...new Set(rows.map(row => Number(row.evaluation_seed)))].sort((a, b) => a - b);
    if (modelSeeds.length !== 20 || workloadSeeds.length !== 20) throw new Error("Expected a complete 20 x 20 crossed Scenario 1 V2 design");
    const adaptive = new Set(["charon", "constrained_oracle"]);
    const byPolicy = new Map(policies.map(policy => [policy, rows.filter(row => row.policy === policy)]));
    const policySummary = [];
    for (const policy of policies) {
        const group = byPolicy.get(policy);
        const metrics = ["mean_reward", "success_rate", "unserved_rate", "median_e2e_ms", "p95_e2e_ms", "mean_queue_wait_ms", "throughput_ratio"];
        const result = { disturbance_cell: disturbanceCell, policy,
            crossed_models: adaptive.has(policy) ? modelSeeds.length : 0, workload_seeds: workloadSeeds.length };
        for (const metric of metrics) result[metric] = mean(group.map(row => Number(row[metric])));
        if (adaptive.has(policy)) {
            const lookup = new Map(group.map(row => [key(Number(row.training_model_seed), Number(row.evaluation_seed)), Number(row.mean_reward)]));
            const matrix = modelSeeds.map(model => workloadSeeds.map(workload => lookup.get(key(model, workload))));
            if (matrix.flat().some(value => !Number.isFinite(value))) throw new Error(`Incomplete matrix for ${policy}`);
            [result.mean_reward_ci95_low, result.mean_reward_ci95_high] = twoWayBootstrap(matrix, `policy:${disturbanceCell}:${policy}`);
            result.ci_method = "two_way_cluster_bootstrap_training_model_x_workload_seed";
        } else {
            const values = workloadSeeds.map(workload => Number(group.find(row => Number(row.evaluation_seed) === workload).mean_reward));
            [result.mean_reward_ci95_low, result.mean_reward_ci95_high] = oneWayBootstrap(values, `policy:${disturbanceCell}:${policy}`);
            result.ci_method = "one_way_cluster_bootstrap_workload_seed";
        }
        policySummary.push(result);
    }

    const charonRows = byPolicy.get("charon");
    const charonLookup = new Map(charonRows.map(row => [key(Number(row.training_model_seed), Number(row.evaluation_seed)), Number(row.mean_reward)]));
    const comparisons = [];
    for (const comparator of policies.filter(policy => policy !== "charon")) {
        const group = byPolicy.get(comparator); const comparatorAdaptive = adaptive.has(comparator);
        const adaptiveLookup = comparatorAdaptive
            ? new Map(group.map(row => [key(Number(row.training_model_seed), Number(row.evaluation_seed)), Number(row.mean_reward)])) : null;
        const staticLookup = comparatorAdaptive ? null
            : new Map(group.map(row => [Number(row.evaluation_seed), Number(row.mean_reward)]));
        const matrix = modelSeeds.map(model => workloadSeeds.map(workload => charonLookup.get(key(model, workload))
            - (comparatorAdaptive ? adaptiveLookup.get(key(model, workload)) : staticLookup.get(workload))));
        if (matrix.flat().some(value => !Number.isFinite(value))) throw new Error(`Incomplete paired matrix for ${comparator}`);
        const flat = matrix.flat(); const interval = twoWayBootstrap(matrix, `delta:${disturbanceCell}:${comparator}`);
        comparisons.push({ disturbance_cell: disturbanceCell, comparison: `charon_minus_${comparator}`, training_models: modelSeeds.length,
            workload_seeds: workloadSeeds.length, crossed_cells: flat.length, mean_reward_delta: mean(flat),
            ci95_low: interval[0], ci95_high: interval[1], cell_win_rate: mean(flat.map(value => Number(value > 0))),
            ci_method: "paired_two_way_cluster_bootstrap_training_model_x_workload_seed" });
    }

    const modelSummary = modelSeeds.map(model => {
        const group = charonRows.filter(row => Number(row.training_model_seed) === model);
        return { disturbance_cell: disturbanceCell, training_model_seed: model, workload_seeds: group.length,
            mean_reward: mean(group.map(row => Number(row.mean_reward))),
            success_rate: mean(group.map(row => Number(row.success_rate))),
            median_e2e_ms: mean(group.map(row => Number(row.median_e2e_ms))),
            p95_e2e_ms: mean(group.map(row => Number(row.p95_e2e_ms))) };
    });
    const modelRewards = modelSummary.map(row => row.mean_reward);
    const diagnostics = { disturbance_cell: disturbanceCell, charon_model_mean_reward_min: Math.min(...modelRewards),
        charon_model_mean_reward_max: Math.max(...modelRewards), charon_model_mean_reward_sd: sampleSd(modelRewards) };
    const recoverySummary = [];
    if (disturbanceCell !== "nominal" && byPolicy.has("constrained_oracle")) {
        const oracleRows = byPolicy.get("constrained_oracle");
        const oraclePost = new Map(oracleRows.map(row => [key(Number(row.training_model_seed), Number(row.evaluation_seed)), Number(row.post_shift_return)]));
        const charonPost = new Map(charonRows.map(row => [key(Number(row.training_model_seed), Number(row.evaluation_seed)), Number(row.post_shift_return)]));
        const regretMatrix = modelSeeds.map(model => workloadSeeds.map(workload => oraclePost.get(key(model, workload)) - charonPost.get(key(model, workload))));
        if (regretMatrix.flat().some(value => !Number.isFinite(value))) throw new Error(`Incomplete post-shift regret matrix for ${disturbanceCell}`);
        const regretInterval = twoWayBootstrap(regretMatrix, `post-shift-regret:${disturbanceCell}`);
        const degraded = charonRows.filter(row => Number(row.degradation_detected) === 1);
        const observations = degraded.map(row => ({ time: Number(row.recovery_time_censored), event: Number(row.recovered) === 1 }));
        recoverySummary.push({ disturbance_cell: disturbanceCell, crossed_cells: charonRows.length,
            no_degradation: charonRows.filter(row => row.recovery_status === "NOT_REQUIRED").length,
            degradation_detected: degraded.length,
            recovered: degraded.filter(row => row.recovery_status === "RECOVERED").length,
            right_censored: degraded.filter(row => row.recovery_status === "CENSORED").length,
            conditional_recovery_rate: degraded.length ? mean(degraded.map(row => Number(row.recovered))) : null,
            restricted_mean_recovery_requests: restrictedMeanRecoveryTime(observations),
            mean_post_shift_oracle_minus_charon_return: mean(regretMatrix.flat()),
            post_shift_regret_ci95_low: regretInterval[0], post_shift_regret_ci95_high: regretInterval[1],
            ci_method: "paired_two_way_cluster_bootstrap_training_model_x_workload_seed" });
    }
    return { policySummary, comparisons, modelSummary, diagnostics, recoverySummary };
}

function analyze(rows) {
    const cells = [...new Set(rows.map(row => row.disturbance_cell))].sort();
    const analyses = cells.map(cell => analyzeCell(rows.filter(row => row.disturbance_cell === cell), cell));
    return {
        policySummary: analyses.flatMap(row => row.policySummary),
        comparisons: analyses.flatMap(row => row.comparisons),
        modelSummary: analyses.flatMap(row => row.modelSummary),
        diagnostics: analyses.map(row => row.diagnostics),
        recoverySummary: analyses.flatMap(row => row.recoverySummary),
    };
}

async function main() {
    const inputFile = path.join(inputDir, protocolV22 ? "scenario1_v22_cell_summary.json" : "scenario1_v2_cell_summary.json");
    if (!fs.existsSync(inputFile)) throw new Error(`Missing ${inputFile}`);
    const rows = JSON.parse(fs.readFileSync(inputFile, "utf8").replace(/^\uFEFF/, ""));
    console.log("Scenario 1 V2 crossed-analysis preflight");
    console.log(`  Input:       ${inputFile}`);
    console.log(`  Rows:        ${rows.length}`);
    console.log(`  Bootstrap:   ${repetitions} deterministic repetitions`);
    console.log(`  Output:      ${outputDir}`);
    if (!shouldRun) { console.log("Preflight passed. No analysis was written (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const result = analyze(rows);
    writeCsv(path.join(outputDir, "policy_summary.csv"), result.policySummary);
    writeCsv(path.join(outputDir, "paired_charon_effects.csv"), result.comparisons);
    writeCsv(path.join(outputDir, "charon_model_summary.csv"), result.modelSummary);
    if (result.recoverySummary.length) writeCsv(path.join(outputDir, "recovery_summary.csv"), result.recoverySummary);
    fs.writeFileSync(path.join(outputDir, "analysis.json"), JSON.stringify({ schemaVersion: 1,
        estimator: "aggregate mean with deterministic two-way cluster bootstrap for crossed policies",
        bootstrapSeed, bootstrapRepetitions: repetitions, ...result }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: protocolV22 ? "scenario1_v22_crossed_analysis" : "scenario1_v2_crossed_analysis", seed: bootstrapSeed,
        config: { inputDir, bootstrapSeed, bootstrapRepetitions: repetitions,
            independentClusters: ["training_model_seed", "evaluation_workload_seed"] },
        files: ["policy_summary.csv", "paired_charon_effects.csv", "charon_model_summary.csv",
            ...(result.recoverySummary.length ? ["recovery_summary.csv"] : []), "analysis.json"] });
    console.log("Policy ranking by mean reward:");
    for (const row of [...result.policySummary].sort((a, b) => b.mean_reward - a.mean_reward)) {
        console.log(`  ${row.disturbance_cell}/${row.policy}: ${row.mean_reward.toFixed(6)} [${row.mean_reward_ci95_low.toFixed(6)}, ${row.mean_reward_ci95_high.toFixed(6)}]`);
    }
    console.log("Paired CHARON effects:");
    for (const row of result.comparisons) console.log(`  ${row.disturbance_cell}/${row.comparison}: ${row.mean_reward_delta.toFixed(6)} [${row.ci95_low.toFixed(6)}, ${row.ci95_high.toFixed(6)}]`);
    if (result.recoverySummary.length) {
        console.log("Post-shift recovery endpoints:");
        for (const row of result.recoverySummary) console.log(`  ${row.disturbance_cell}: regret=${row.mean_post_shift_oracle_minus_charon_return.toFixed(3)}, recovered=${row.recovered}/${row.degradation_detected}, RMRT=${row.restricted_mean_recovery_requests.toFixed(2)}`);
    }
    console.log(`Analysis written to ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
