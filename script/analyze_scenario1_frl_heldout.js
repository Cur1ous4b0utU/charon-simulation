"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { argValue, numericArg } = require("./lib/experiment");
const { mean, percentile } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const runId = String(argValue("run-id", "scenario1-frl-heldout-robust-v1"));
const inputDir = path.resolve(argValue("input-dir", path.join(ROOT, "evidence", "scenario1-heldout", runId)));
const bootstrapSamples = numericArg("bootstrap-samples", 10000);
const permutationSamples = numericArg("permutation-samples", 100000);
const analysisSeed = String(argValue("seed", "Charon2026-scenario1-frl-crossed-analysis-v1"));
if (!Number.isInteger(bootstrapSamples) || bootstrapSamples < 1000) throw new RangeError("--bootstrap-samples must be >= 1000");
if (!Number.isInteger(permutationSamples) || permutationSamples < 1000) throw new RangeError("--permutation-samples must be >= 1000");

function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const columns = lines[0].split(",");
    return lines.slice(1).map(line => Object.fromEntries(line.split(",").map((value, index) => {
        if (value === "true") return [columns[index], true];
        if (value === "false") return [columns[index], false];
        const number = Number(value);
        return [columns[index], value !== "" && Number.isFinite(number) ? number : value];
    })));
}
function csv(rows) {
    if (!rows.length) return "";
    const columns = Object.keys(rows[0]);
    return columns.join(",") + "\n" + rows.map(row => columns.map(column => row[column]).join(",")).join("\n") + "\n";
}
function signFlipP(values, samples, rng) {
    const observed = Math.abs(mean(values)); let extreme = 0;
    for (let sample = 0; sample < samples; sample++) {
        let total = 0;
        for (const value of values) total += rng() < 0.5 ? value : -value;
        if (Math.abs(total / values.length) >= observed - 1e-12) extreme++;
    }
    return (extreme + 1) / (samples + 1);
}
function crossedBootstrap(matrix, samples, rng) {
    const modelCount = matrix.length; const evaluationCount = matrix[0].length; const draws = [];
    for (let sample = 0; sample < samples; sample++) {
        let total = 0;
        for (let m = 0; m < modelCount; m++) {
            const sampledModel = Math.floor(rng() * modelCount);
            for (let e = 0; e < evaluationCount; e++) {
                const sampledEvaluation = Math.floor(rng() * evaluationCount);
                total += matrix[sampledModel][sampledEvaluation];
            }
        }
        draws.push(total / (modelCount * evaluationCount));
    }
    return [percentile(draws, 0.025), percentile(draws, 0.975)];
}
function addHolm(rows) {
    const families = new Map();
    for (const row of rows) {
        const key = `${row.offered_load_tps}|${row.metric}`;
        if (!families.has(key)) families.set(key, []);
        families.get(key).push(row);
    }
    for (const family of families.values()) {
        const ordered = [...family].sort((a, b) => a.p_value_training_seed_sign_flip - b.p_value_training_seed_sign_flip);
        let previous = 0;
        ordered.forEach((row, index) => {
            row.p_value_holm = Math.max(previous, Math.min(1, row.p_value_training_seed_sign_flip * (ordered.length - index)));
            previous = row.p_value_holm;
        });
    }
}

function main() {
    const source = path.join(inputDir, "scenario1_frl_heldout_cell_summary.csv");
    if (!fs.existsSync(source)) throw new Error(`Missing FRL held-out cell summary: ${source}`);
    const rows = parseCsv(source);
    const models = [...new Set(rows.filter(row => row.policy === "charon_frl_frozen").map(row => String(row.training_model_seed)))].sort((a, b) => Number(a) - Number(b));
    const evaluationSeeds = [...new Set(rows.map(row => String(row.evaluation_seed)))].sort((a, b) => Number(a) - Number(b));
    const baselines = [...new Set(rows.map(row => row.policy))].filter(policy => policy !== "charon_frl_frozen");
    const loads = [...new Set(rows.map(row => row.offered_load_tps))].sort((a, b) => a - b);
    if (models.length < 2 || evaluationSeeds.length < 2) throw new Error("Crossed analysis requires at least two training models and two evaluation seeds");
    const rng = seedrandom(analysisSeed);
    const metrics = [
        ["mean_evaluation_utility", "higher"], ["median_e2e_ms", "lower"],
        ["p95_e2e_ms", "lower"], ["mean_cost_gwei", "lower"],
        ["success_rate", "higher"], ["mean_queue_wait_ms", "lower"],
    ];
    const comparisons = [];
    for (const load of loads) {
        const atLoad = rows.filter(row => row.offered_load_tps === load);
        const charon = new Map(atLoad.filter(row => row.policy === "charon_frl_frozen")
            .map(row => [`${row.training_model_seed}|${row.evaluation_seed}`, row]));
        for (const baseline of baselines) {
            const baselineMap = new Map(atLoad.filter(row => row.policy === baseline).map(row => [String(row.evaluation_seed), row]));
            for (const [metric, preferred] of metrics) {
                const matrix = models.map(model => evaluationSeeds.map(evaluationSeed => {
                    const charonRow = charon.get(`${model}|${evaluationSeed}`);
                    const baselineRow = baselineMap.get(evaluationSeed);
                    if (!charonRow || !baselineRow) throw new Error(`Incomplete crossed cell ${model}/${evaluationSeed}/${baseline}/${metric}`);
                    return Number(charonRow[metric]) - Number(baselineRow[metric]);
                }));
                const trainingEffects = matrix.map(row => mean(row));
                const evaluationEffects = evaluationSeeds.map((_, index) => mean(matrix.map(row => row[index])));
                const flattened = matrix.flat(); const [low, high] = crossedBootstrap(matrix, bootstrapSamples, rng);
                comparisons.push({
                    offered_load_tps: load, baseline, metric, preferred_direction: preferred,
                    n_training_models: models.length, n_evaluation_seeds: evaluationSeeds.length,
                    crossed_cells: flattened.length, charon_minus_baseline_mean: mean(flattened),
                    crossed_bootstrap_ci95_low: low, crossed_bootstrap_ci95_high: high,
                    p_value_training_seed_sign_flip: signFlipP(trainingEffects, permutationSamples, rng),
                    p_value_evaluation_seed_sign_flip: signFlipP(evaluationEffects, permutationSamples, rng),
                    cell_win_rate: mean(flattened.map(value => preferred === "higher" ? Number(value > 0) : Number(value < 0))),
                });
            }
        }
    }
    addHolm(comparisons);

    const aggregates = [];
    for (const load of loads) {
        const atLoad = rows.filter(row => row.offered_load_tps === load);
        for (const policy of ["charon_frl_frozen", ...baselines]) {
            const group = atLoad.filter(row => row.policy === policy);
            aggregates.push({
                offered_load_tps: load, policy,
                n_training_models: policy === "charon_frl_frozen" ? models.length : 0,
                n_evaluation_seeds: evaluationSeeds.length, observations: group.length,
                mean_evaluation_utility: mean(group.map(row => row.mean_evaluation_utility)),
                mean_median_e2e_ms: mean(group.map(row => row.median_e2e_ms)),
                mean_p95_e2e_ms: mean(group.map(row => row.p95_e2e_ms)),
                mean_cost_gwei: mean(group.map(row => row.mean_cost_gwei)),
                mean_delivered_throughput_tps: mean(group.map(row => row.delivered_throughput_tps)),
                sustainable_cell_rate: mean(group.map(row => Number(row.sustainable_under_declared_criterion))),
            });
        }
    }
    const capacities = ["charon_frl_frozen", ...baselines].map(policy => {
        const candidates = aggregates.filter(row => row.policy === policy && row.sustainable_cell_rate >= 0.8);
        return { policy, maximum_tested_sustainable_load_tps: candidates.length ? Math.max(...candidates.map(row => row.offered_load_tps)) : "below_minimum_tested_load",
            criterion: "at least 80% of crossed model/workload cells (Charon) or workload seeds (baseline) satisfy per-cell criterion" };
    });
    fs.writeFileSync(path.join(inputDir, "scenario1_frl_policy_aggregate.csv"), csv(aggregates));
    fs.writeFileSync(path.join(inputDir, "scenario1_frl_paired_comparisons.csv"), csv(comparisons));
    fs.writeFileSync(path.join(inputDir, "scenario1_frl_load_capacity.csv"), csv(capacities));
    fs.writeFileSync(path.join(inputDir, "scenario1_frl_heldout_analysis.json"), JSON.stringify({
        schemaVersion: 1, analysisSeed, bootstrapSamples, permutationSamples,
        design: "crossed training-model seed by held-out workload seed",
        independenceWarning: "The crossed cells are not treated as 400 independent repetitions. Training and evaluation axes are resampled separately.",
        primaryEndpoint: "mean_evaluation_utility", multiplicityCorrection: "Holm within offered-load/metric families using training-seed sign-flip p-values",
        trainingModels: models, evaluationSeeds, aggregates, comparisons, capacities,
    }, null, 2));
    console.log(`Scenario 1 FRL crossed analysis written to ${inputDir}`);
    console.log(`Design: ${models.length} training models x ${evaluationSeeds.length} held-out workload seeds.`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
