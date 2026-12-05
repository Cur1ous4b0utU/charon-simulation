#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { argValue } = require("./lib/experiment");

const ROOT = path.resolve(__dirname, "..");
const shouldRun = process.argv.includes("--run");
const inputDir = path.resolve(argValue("input-dir", path.join(ROOT, "evidence", "post-final-review-closure",
    "attribute-sensitivity-adaptive-baselines-canonical-01")));
const outputDir = path.resolve(argValue("output-dir", path.join(inputDir, "analysis")));
const EXPECTED_SEEDS = Array.from({ length: 20 }, (_, index) => 741 + index);
const BASELINES = ["retuned_static", "causal_mpc", "online_mirror_descent",
    "periodic_dao_delay_5", "event_dao_delay_5"];
const SECONDARY = ["p95E2eMs", "meanCostGwei", "successRate", "aggregateOperationalViolation",
    "meanLatencyViolation", "meanCostViolation", "meanLoadViolation",
    "meanReliabilityShortfall", "meanSecurityShortfall", "unservedRate"];

function mean(values) { return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length); }
function sampleSd(values) { if (values.length < 2) return 0; const center = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1)); }
function csv(file, rows) {
    if (!rows.length) return; const columns = Object.keys(rows[0]);
    const escape = value => { const text = String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function bootstrap(values, label, replicates = 10000) {
    const rng = seedrandom(`POST-FINAL-REVIEW-SEED-BOOTSTRAP:${label}:V1`); const estimates = [];
    for (let r = 0; r < replicates; r++) estimates.push(mean(values.map(() => values[Math.floor(rng() * values.length)])));
    estimates.sort((a, b) => a - b);
    return { mean: mean(values), low: estimates[Math.floor(replicates * 0.025)],
        high: estimates[Math.floor(replicates * 0.975)] };
}
function exactSignFlipP(values) {
    if (values.length > 22) throw new RangeError("Exact sign-flip test is limited to 22 seed clusters");
    const observed = Math.abs(mean(values)); const combinations = 2 ** values.length; let extreme = 0;
    for (let mask = 0; mask < combinations; mask++) {
        let sum = 0;
        for (let index = 0; index < values.length; index++) sum += ((mask >>> index) & 1 ? 1 : -1) * values[index];
        if (Math.abs(sum / values.length) >= observed - 1e-15) extreme++;
    }
    return extreme / combinations;
}
function holm(rows) {
    const sorted = rows.map((row, index) => ({ row, index })).sort((a, b) => a.row.p_value - b.row.p_value);
    let previous = 0;
    for (let rank = 0; rank < sorted.length; rank++) {
        const adjusted = Math.min(1, (sorted.length - rank) * sorted[rank].row.p_value);
        previous = Math.max(previous, adjusted); sorted[rank].row.holm_adjusted_p = previous;
    }
    return rows;
}
function loadRows() {
    const rows = []; const missing = [];
    for (const seed of EXPECTED_SEEDS) {
        const file = path.join(inputDir, `seed-${seed}.json`);
        if (!fs.existsSync(file)) { missing.push(seed); continue; }
        const saved = JSON.parse(fs.readFileSync(file, "utf8"));
        if (saved.environmentSeed !== seed || !Array.isArray(saved.rows)) throw new Error(`Malformed checkpoint ${file}`);
        rows.push(...saved.rows);
    }
    return { rows, missing };
}
function seedMeans(rows, profile, policy, metric) {
    return EXPECTED_SEEDS.map(seed => {
        const selected = rows.filter(row => row.environment_seed === seed && row.objective_profile === profile
            && row.policy === policy);
        if (!selected.length) throw new Error(`Missing ${profile}/${policy}/${metric}/seed-${seed}`);
        return mean(selected.map(row => Number(row[metric])));
    });
}
function pairedSeedDeltas(rows, profile, baseline, metric) {
    const charon = seedMeans(rows, profile, "CHARON", metric);
    const comparator = seedMeans(rows, profile, baseline, metric);
    return charon.map((value, index) => value - comparator[index]);
}

function main() {
    const loaded = loadRows();
    console.log("CHARON post-final statistical analysis preflight");
    console.log(`  Input:       ${inputDir}`);
    console.log(`  Checkpoints: ${EXPECTED_SEEDS.length - loaded.missing.length}/20`);
    console.log("  Unit:        independent environment seed; six schedule/profile cells and five actors averaged within seed");
    console.log("  Primary:     reference-profile constrained utility, exact paired sign-flip, Holm family=5");
    console.log("  Secondary:   seed-cluster bootstrap intervals; descriptive/exploratory, no uncorrected significance claim");
    console.log(`  Output:      ${outputDir}`);
    if (loaded.missing.length) throw new Error(`Closure campaign is incomplete; missing seeds ${loaded.missing.join(",")}`);
    if (!shouldRun) { console.log("Preflight passed. No analysis was written (add --run)."); return; }
    fs.mkdirSync(outputDir, { recursive: true });
    const primary = holm(BASELINES.map(baseline => {
        const values = pairedSeedDeltas(loaded.rows, "reference", baseline, "constrainedUtility");
        const interval = bootstrap(values, `primary:${baseline}`); const sd = sampleSd(values);
        return { comparator: baseline, environment_seeds: values.length, mean_delta: interval.mean,
            ci95_low: interval.low, ci95_high: interval.high, paired_sd: sd,
            paired_standardized_effect_dz: sd > 0 ? interval.mean / sd : 0,
            p_value: exactSignFlipP(values), holm_adjusted_p: null };
    }));
    const secondary = [];
    for (const baseline of BASELINES) for (const metric of SECONDARY) {
        const values = pairedSeedDeltas(loaded.rows, "reference", baseline, metric);
        const interval = bootstrap(values, `secondary:${baseline}:${metric}`);
        secondary.push({ comparator: baseline, metric, environment_seeds: values.length,
            mean_delta: interval.mean, ci95_low: interval.low, ci95_high: interval.high,
            inference: "exploratory_seed_cluster_bootstrap_no_multiplicity_claim" });
    }
    const profiles = [...new Set(loaded.rows.map(row => row.objective_profile))]; const sensitivity = [];
    for (const profile of profiles) for (const baseline of BASELINES) {
        const values = pairedSeedDeltas(loaded.rows, profile, baseline, "constrainedUtility");
        const interval = bootstrap(values, `sensitivity:${profile}:${baseline}`);
        sensitivity.push({ objective_profile: profile, comparator: baseline,
            environment_seeds: values.length, mean_delta: interval.mean,
            ci95_low: interval.low, ci95_high: interval.high,
            inference: profile === "reference" ? "primary_family_reported_separately" : "exploratory_sensitivity" });
    }
    const report = { schemaVersion: 1, status: "post-final-review-closure-statistical-analysis",
        analysisUnit: "environment seed; actor and schedule/profile observations averaged within seed",
        independenceBoundary: "The five frozen actors and six cells within one environment seed are crossed repeated observations, not independent samples.",
        primaryFamily: { endpoint: "reference constrained utility", hypotheses: BASELINES.length,
            test: "two-sided exact paired sign-flip over 20 environment-seed deltas",
            multiplicity: "Holm family-wise adjustment", rows: primary },
        secondaryEndpointPolicy: "Bootstrap intervals are descriptive; no uncorrected significance claim is authorized.",
        objectiveSensitivityPolicy: "Non-reference objective profiles are exploratory robustness analyses.",
        secondary, objectiveSensitivity: sensitivity, lockedFinalEvidenceModified: false };
    csv(path.join(outputDir, "primary-comparisons.csv"), primary);
    csv(path.join(outputDir, "secondary-endpoints.csv"), secondary);
    csv(path.join(outputDir, "objective-sensitivity.csv"), sensitivity);
    fs.writeFileSync(path.join(outputDir, "statistical-analysis.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(`Statistical analysis written to ${outputDir}`);
    for (const row of primary) console.log(`  CHARON - ${row.comparator}: ${row.mean_delta.toFixed(6)} `
        + `[${row.ci95_low.toFixed(6)}, ${row.ci95_high.toFixed(6)}], Holm p=${row.holm_adjusted_p.toFixed(6)}`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
