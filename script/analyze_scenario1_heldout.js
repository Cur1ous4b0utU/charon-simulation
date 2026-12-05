"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { argValue, numericArg } = require("./lib/experiment");
const { mean, percentile } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const runId = String(argValue("run-id", "scenario1-heldout-canonical-01"));
const inputDir = path.resolve(argValue("input-dir", path.join(ROOT, "evidence", "scenario1-heldout", runId)));
const bootstrapSamples = numericArg("bootstrap-samples", 10000);
const permutationSamples = numericArg("permutation-samples", 100000);
const seed = String(argValue("seed", "Charon2026-scenario1-heldout-analysis-v1"));
if (!Number.isInteger(bootstrapSamples) || bootstrapSamples < 1000) throw new RangeError("--bootstrap-samples must be >= 1000");
if (!Number.isInteger(permutationSamples) || permutationSamples < 1000) throw new RangeError("--permutation-samples must be >= 1000");

function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const header = lines[0].split(",");
    return lines.slice(1).map(line => Object.fromEntries(line.split(",").map((value, i) => {
        if (value === "true") return [header[i], true];
        if (value === "false") return [header[i], false];
        const number = Number(value);
        return [header[i], value !== "" && Number.isFinite(number) ? number : value];
    })));
}

function csv(rows) {
    if (!rows.length) return "";
    const columns = Object.keys(rows[0]);
    return columns.join(",") + "\n" + rows.map(row => columns.map(column => row[column]).join(",")).join("\n") + "\n";
}

function groupBy(rows, keyFn) {
    const result = new Map();
    for (const row of rows) {
        const key = keyFn(row);
        if (!result.has(key)) result.set(key, []);
        result.get(key).push(row);
    }
    return result;
}

function bootstrapCi(differences, samples, rng) {
    const values = [];
    for (let sample = 0; sample < samples; sample++) {
        let total = 0;
        for (let i = 0; i < differences.length; i++) total += differences[Math.floor(rng() * differences.length)];
        values.push(total / differences.length);
    }
    return [percentile(values, 0.025), percentile(values, 0.975)];
}

function signFlipP(differences, samples, rng) {
    const observed = Math.abs(mean(differences));
    let extreme = 0;
    for (let sample = 0; sample < samples; sample++) {
        const statistic = Math.abs(mean(differences.map(value => rng() < 0.5 ? value : -value)));
        if (statistic >= observed - 1e-12) extreme++;
    }
    return (extreme + 1) / (samples + 1);
}

function addHolm(rows) {
    const families = groupBy(rows, row => `${row.offered_load_tps}|${row.metric}`);
    for (const family of families.values()) {
        const sorted = [...family].sort((a, b) => a.p_value_sign_flip - b.p_value_sign_flip);
        let prior = 0;
        for (let i = 0; i < sorted.length; i++) {
            const adjusted = Math.min(1, sorted[i].p_value_sign_flip * (sorted.length - i));
            sorted[i].p_value_holm = Math.max(prior, adjusted);
            prior = sorted[i].p_value_holm;
        }
    }
}

function main() {
    const summaryPath = path.join(inputDir, "scenario1_heldout_seed_summary.csv");
    if (!fs.existsSync(summaryPath)) throw new Error(`Missing held-out summary: ${summaryPath}`);
    const rows = parseCsv(summaryPath);
    const metrics = [
        ["mean_evaluation_utility", "higher"],
        ["median_e2e_ms", "lower"],
        ["p95_e2e_ms", "lower"],
        ["mean_cost_gwei", "lower"],
        ["success_rate", "higher"],
        ["mean_queue_wait_ms", "lower"],
    ];
    const policies = [...new Set(rows.map(row => row.policy))].filter(policy => policy !== "charon_frozen");
    const loads = [...new Set(rows.map(row => row.offered_load_tps))].sort((a, b) => a - b);
    const rng = seedrandom(seed);
    const comparisons = [];
    for (const load of loads) {
        const atLoad = rows.filter(row => row.offered_load_tps === load);
        const charon = new Map(atLoad.filter(row => row.policy === "charon_frozen").map(row => [String(row.seed), row]));
        for (const baseline of policies) {
            const baselineRows = new Map(atLoad.filter(row => row.policy === baseline).map(row => [String(row.seed), row]));
            const pairedSeeds = [...charon.keys()].filter(item => baselineRows.has(item)).sort((a, b) => Number(a) - Number(b));
            for (const [metric, preferred] of metrics) {
                const differences = pairedSeeds.map(item => Number(charon.get(item)[metric]) - Number(baselineRows.get(item)[metric]));
                const [low, high] = bootstrapCi(differences, bootstrapSamples, rng);
                comparisons.push({
                    offered_load_tps: load, baseline, metric, preferred_direction: preferred,
                    n_paired_seeds: differences.length, charon_minus_baseline_mean: mean(differences),
                    bootstrap_ci95_low: low, bootstrap_ci95_high: high,
                    p_value_sign_flip: signFlipP(differences, permutationSamples, rng),
                    charon_win_rate: mean(differences.map(value => preferred === "higher" ? Number(value > 0) : Number(value < 0))),
                    analysis_seed: seed, bootstrap_samples: bootstrapSamples, permutation_samples: permutationSamples,
                });
            }
        }
    }
    addHolm(comparisons);

    const aggregates = [];
    for (const [key, group] of groupBy(rows, row => `${row.offered_load_tps}|${row.policy}`)) {
        const [load, policy] = key.split("|");
        aggregates.push({
            offered_load_tps: Number(load), policy, n_seeds: group.length,
            mean_evaluation_utility: mean(group.map(row => row.mean_evaluation_utility)),
            mean_median_e2e_ms: mean(group.map(row => row.median_e2e_ms)),
            mean_p95_e2e_ms: mean(group.map(row => row.p95_e2e_ms)),
            mean_cost_gwei: mean(group.map(row => row.mean_cost_gwei)),
            mean_delivered_throughput_tps: mean(group.map(row => row.delivered_throughput_tps)),
            sustainable_seed_rate: mean(group.map(row => Number(row.sustainable_under_declared_criterion))),
        });
    }
    const capacities = policies.concat("charon_frozen").map(policy => {
        const candidates = aggregates.filter(row => row.policy === policy && row.sustainable_seed_rate >= 0.8);
        return {
            policy,
            maximum_tested_sustainable_load_tps: candidates.length ? Math.max(...candidates.map(row => row.offered_load_tps)) : "below_minimum_tested_load",
            criterion: "at least 80% of seeds satisfy the declared per-seed criterion",
        };
    });

    fs.writeFileSync(path.join(inputDir, "scenario1_heldout_policy_aggregate.csv"), csv(aggregates));
    fs.writeFileSync(path.join(inputDir, "scenario1_heldout_paired_comparisons.csv"), csv(comparisons));
    fs.writeFileSync(path.join(inputDir, "scenario1_load_capacity.csv"), csv(capacities));
    fs.writeFileSync(path.join(inputDir, "scenario1_heldout_analysis.json"), JSON.stringify({
        schemaVersion: 1, analysisSeed: seed, bootstrapSamples, permutationSamples,
        multiplicityCorrection: "Holm within each offered-load/metric family",
        primaryEndpoint: "mean_evaluation_utility", aggregates, comparisons, capacities,
    }, null, 2));
    console.log(`Held-out analysis written to ${inputDir}`);
    console.log(`Compared Charon with ${policies.length} baselines over ${loads.length} load level(s).`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
