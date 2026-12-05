"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { argValue, numericArg } = require("./lib/experiment");

const ROOT = path.join(__dirname, "..");
const runId = String(argValue("run-id", "scenario4-paired-canonical-01"));
const inputDir = path.resolve(argValue("input-dir", path.join(ROOT, "evidence", "scenario4-paired", runId)));
const seeds = String(argValue("seeds", "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20"))
    .split(",").map(value => value.trim()).filter(Boolean);
const bootstrapSamples = numericArg("bootstrap-samples", 10000);
const permutationSamples = numericArg("permutation-samples", 100000);
const analysisSeed = String(argValue("analysis-seed", "Charon2026-scenario4-paired-analysis-v1"));

function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const header = lines.shift().split(",");
    return lines.filter(Boolean).map(line => Object.fromEntries(line.split(",").map((value, index) => [header[index], value])));
}

function csv(rows) {
    if (!rows.length) return "";
    const fields = Object.keys(rows[0]);
    return fields.join(",") + "\n" + rows.map(row => fields.map(field => row[field]).join(",")).join("\n") + "\n";
}

function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function quantile(values, p) {
    const ordered = [...values].sort((a, b) => a - b);
    const position = (ordered.length - 1) * p;
    const lower = Math.floor(position); const upper = Math.ceil(position);
    return lower === upper ? ordered[lower] : ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower);
}

function bootstrapMean(values, samples, rng) {
    const draws = new Array(samples);
    for (let sample = 0; sample < samples; sample++) {
        let total = 0;
        for (let i = 0; i < values.length; i++) total += values[Math.floor(rng() * values.length)];
        draws[sample] = total / values.length;
    }
    return [quantile(draws, 0.025), quantile(draws, 0.975)];
}

function signFlipP(values, samples, rng) {
    const observed = Math.abs(mean(values));
    let extreme = 0;
    for (let sample = 0; sample < samples; sample++) {
        let total = 0;
        for (const value of values) total += (rng() < 0.5 ? -value : value);
        if (Math.abs(total / values.length) >= observed - 1e-12) extreme++;
    }
    return (extreme + 1) / (samples + 1);
}

function numeric(row) {
    const converted = { ...row };
    for (const [key, value] of Object.entries(converted)) {
        if (["seed", "policy", "sustainable"].includes(key)) continue;
        converted[key] = Number(value);
        if (!Number.isFinite(converted[key])) throw new Error(`Non-finite ${key} in seed ${row.seed}`);
    }
    converted.sustainable = String(row.sustainable).toLowerCase() === "true";
    return converted;
}

function addHolmByMetric(rows) {
    for (const metric of [...new Set(rows.map(row => row.metric))]) {
        const family = rows.filter(row => row.metric === metric)
            .sort((a, b) => a.paired_sign_flip_p - b.paired_sign_flip_p);
        let previous = 0;
        family.forEach((row, index) => {
            row.p_value_holm = Math.max(previous,
                Math.min(1, row.paired_sign_flip_p * (family.length - index)));
            previous = row.p_value_holm;
        });
    }
}

function main() {
    const rows = [];
    let referenceConfig = null;
    for (const seed of seeds) {
        const file = path.join(inputDir, `scenario4_paired_summary_seed${seed}.csv`);
        const manifestFile = path.join(inputDir, `scenario4-paired-${runId.replace(/^scenario4-paired-/, "")}-seed${seed}_manifest.json`);
        if (!fs.existsSync(file)) throw new Error(`Missing Scenario 4 paired summary: ${file}`);
        const seedRows = parseCsv(file).map(numeric);
        const policies = [...new Set(seedRows.map(row => row.policy))].sort();
        if (policies.join(",") !== "dual_loop,single_loop") throw new Error(`Seed ${seed} lacks paired policies`);
        const loads = [...new Set(seedRows.map(row => row.offered_load_tps))];
        for (const load of loads) {
            const pair = seedRows.filter(row => row.offered_load_tps === load);
            if (pair.length !== 2 || new Set(pair.map(row => row.transactions)).size !== 1
                || new Set(pair.map(row => row.actual_offered_tps)).size !== 1) {
                throw new Error(`Seed ${seed}, load ${load} is not a common-trace pair`);
            }
        }
        const discoveredManifest = fs.existsSync(manifestFile) ? manifestFile
            : fs.readdirSync(inputDir).map(name => path.join(inputDir, name)).find(filePath => filePath.endsWith(`seed${seed}_manifest.json`));
        if (!discoveredManifest) throw new Error(`Missing Scenario 4 paired manifest for seed ${seed}`);
        const manifest = JSON.parse(fs.readFileSync(discoveredManifest, "utf8").replace(/^\uFEFF/, ""));
        if (manifest.config.commonRandomNumbers !== true || manifest.provenance !== "SYNTHETIC_PAIRED_DISCRETE_EVENT") {
            throw new Error(`Invalid pairing provenance in ${discoveredManifest}`);
        }
        const comparableConfig = {
            durationMs: manifest.config.durationMs,
            aggregationPeriodMs: manifest.config.aggregationPeriodMs,
            aggregationDelayMinMs: manifest.config.aggregationDelayMinMs,
            aggregationDelayMaxMs: manifest.config.aggregationDelayMaxMs,
            dispatchServiceMs: manifest.config.dispatchServiceMs,
            deadlineMs: manifest.config.deadlineMs,
            minThroughputRatio: manifest.config.minThroughputRatio,
            minDeadlineSuccessRate: manifest.config.minDeadlineSuccessRate,
            offeredLoads: manifest.config.offeredLoads,
        };
        if (referenceConfig === null) referenceConfig = comparableConfig;
        else if (JSON.stringify(referenceConfig) !== JSON.stringify(comparableConfig)) {
            throw new Error(`Scenario 4 paired configuration mismatch in ${discoveredManifest}`);
        }
        rows.push(...seedRows);
    }
    const loads = [...new Set(rows.map(row => row.offered_load_tps))].sort((a, b) => a - b);
    const rng = seedrandom(analysisSeed);
    const aggregate = [];
    for (const load of loads) {
        for (const policy of ["dual_loop", "single_loop"]) {
            const group = rows.filter(row => row.offered_load_tps === load && row.policy === policy);
            if (group.length !== seeds.length) throw new Error(`Incomplete aggregate ${load}/${policy}`);
            const throughput = group.map(row => row.delivered_throughput_tps);
            const p95 = group.map(row => row.p95_e2e_ms);
            const queue = group.map(row => row.max_controller_queue_depth);
            const throughputCi = bootstrapMean(throughput, bootstrapSamples, rng);
            const p95Ci = bootstrapMean(p95, bootstrapSamples, rng);
            const queueCi = bootstrapMean(queue, bootstrapSamples, rng);
            aggregate.push({
                offered_load_tps: load, policy, n_seeds: group.length,
                mean_actual_offered_tps: mean(group.map(row => row.actual_offered_tps)),
                mean_delivered_throughput_tps: mean(throughput),
                throughput_ci95_low: throughputCi[0], throughput_ci95_high: throughputCi[1],
                mean_throughput_ratio: mean(group.map(row => row.throughput_ratio)),
                mean_median_e2e_ms: mean(group.map(row => row.median_e2e_ms)),
                mean_p95_e2e_ms: mean(p95), p95_ci95_low: p95Ci[0], p95_ci95_high: p95Ci[1],
                mean_p99_e2e_ms: mean(group.map(row => row.p99_e2e_ms)),
                mean_max_controller_queue_depth: mean(queue),
                queue_ci95_low: queueCi[0], queue_ci95_high: queueCi[1],
                mean_backlog_at_window_end: mean(group.map(row => row.backlog_at_window_end)),
                mean_deadline_success_rate: mean(group.map(row => row.deadline_success_rate)),
                sustainable_seed_rate: mean(group.map(row => Number(row.sustainable))),
            });
        }
    }
    const metricSpecs = [
        ["delivered_throughput_tps", "higher"], ["p95_e2e_ms", "lower"],
        ["max_controller_queue_depth", "lower"], ["backlog_at_window_end", "lower"],
        ["deadline_success_rate", "higher"],
    ];
    const effects = [];
    for (const load of loads) {
        const dual = new Map(rows.filter(row => row.offered_load_tps === load && row.policy === "dual_loop").map(row => [row.seed, row]));
        const single = new Map(rows.filter(row => row.offered_load_tps === load && row.policy === "single_loop").map(row => [row.seed, row]));
        for (const [metric, preferred] of metricSpecs) {
            const differences = seeds.map(seed => dual.get(seed)[metric] - single.get(seed)[metric]);
            const ci = bootstrapMean(differences, bootstrapSamples, rng);
            effects.push({
                offered_load_tps: load, metric, preferred_direction: preferred, n_pairs: seeds.length,
                dual_minus_single_mean: mean(differences), paired_bootstrap_ci95_low: ci[0], paired_bootstrap_ci95_high: ci[1],
                paired_sign_flip_p: signFlipP(differences, permutationSamples, rng),
                dual_win_rate: mean(differences.map(value => preferred === "higher" ? Number(value > 0) : Number(value < 0))),
            });
        }
    }
    addHolmByMetric(effects);
    const capacity = ["dual_loop", "single_loop"].map(policy => {
        const candidates = aggregate.filter(row => row.policy === policy && row.sustainable_seed_rate >= 0.8);
        return {
            policy,
            maximum_tested_sustainable_load_tps: candidates.length
                ? Math.max(...candidates.map(row => row.offered_load_tps)) : "below_minimum_tested_load",
            criterion: `at least 80% of paired seeds satisfy throughput ratio >= ${referenceConfig.minThroughputRatio}, p95 <= ${referenceConfig.deadlineMs} ms, and deadline success >= ${referenceConfig.minDeadlineSuccessRate}`,
        };
    });
    fs.writeFileSync(path.join(inputDir, "scenario4_paired_aggregate.csv"), csv(aggregate));
    fs.writeFileSync(path.join(inputDir, "scenario4_paired_effects.csv"), csv(effects));
    fs.writeFileSync(path.join(inputDir, "scenario4_paired_capacity.csv"), csv(capacity));
    fs.writeFileSync(path.join(inputDir, "scenario4_paired_analysis.json"), JSON.stringify({
        schemaVersion: 1, runId, analysisSeed, bootstrapSamples, permutationSamples,
        design: "paired common-random-number discrete-event comparison",
        provenance: "SYNTHETIC_PAIRED_DISCRETE_EVENT",
        limitation: "Aggregation windows are sensitivity parameters, not measured FedAvg or proof latency.",
        seeds, loads, experimentConfig: referenceConfig, aggregate, effects, capacity,
    }, null, 2));
    console.log(`Scenario 4 paired analysis written to ${inputDir}`);
    for (const row of capacity) console.log(`  ${row.policy}: maximum tested sustainable load = ${row.maximum_tested_sustainable_load_tps} tx/s`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
