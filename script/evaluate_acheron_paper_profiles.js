"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, mean, percentile } = require("./lib/scenario1-frozen");
const { loadProtocolV2, assertRunAllowed } = require("./lib/protocol-v2");
const { buildAuditWorkload } = require("./lib/scenario1-v2-audit");
const { simulateTopKPolicy } = require("./lib/v23-feasibility");

const ROOT = path.join(__dirname, "..");
const evaluationSeeds = parseSeedList(argValue(
    "evaluation-seeds",
    "21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40"
)).map(Number);
const transactions = numericArg("transactions", 1000);
const repetitions = numericArg("bootstrap-repetitions", 10000);
const cells = String(argValue(
    "cells",
    "nominal,latency,capacity,reliability,cost,eligibility,security"
)).split(",").map(value => value.trim()).filter(Boolean);
const runId = String(argValue("run-id", "acheron-paper-profiles-development-01"));
const outputDir = path.resolve(argValue(
    "output-dir",
    path.join(ROOT, "evidence", "acheron-profiles", runId)
));
const charonFile = path.resolve(argValue(
    "charon-summary",
    path.join(ROOT, "evidence", "scenario1-v23-sac", "scenario1-sac-v231-development-01", "scenario1_sac_v231_cell_summary.json")
));
const shouldRun = process.argv.includes("--run");
const profileConfigFile = path.join(ROOT, "configs", "acheron-paper-routing-profiles.json");
const envConfigFile = path.join(ROOT, "configs", "protocol-v2.2-development-candidate.json");
const protocolFile = path.join(ROOT, "configs", "experiment-protocol-v2.3.json");
const profileConfig = JSON.parse(fs.readFileSync(profileConfigFile, "utf8").replace(/^\uFEFF/, ""));
const envConfig = JSON.parse(fs.readFileSync(envConfigFile, "utf8").replace(/^\uFEFF/, ""));
const { protocol } = loadProtocolV2(protocolFile);

function csvEscape(value) {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [
        columns.join(","),
        ...rows.map(row => columns.map(column => csvEscape(row[column])).join(",")),
    ].join("\n") + "\n");
}

function seededRng(label) {
    let state = crypto.createHash("sha256").update(label).digest().readUInt32LE(0) || 1;
    return () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state >>> 0) / 4294967296;
    };
}

function twoWayBootstrap(matrix, label) {
    const rng = seededRng(`acheron-paper-profiles:${label}`);
    const samples = [];
    for (let repetition = 0; repetition < repetitions; repetition++) {
        const modelIndices = matrix.map(() => Math.floor(rng() * matrix.length));
        const workloadIndices = matrix[0].map(() => Math.floor(rng() * matrix[0].length));
        let total = 0;
        for (const modelIndex of modelIndices) {
            for (const workloadIndex of workloadIndices) total += matrix[modelIndex][workloadIndex];
        }
        samples.push(total / (modelIndices.length * workloadIndices.length));
    }
    return [percentile(samples, 0.025), percentile(samples, 0.975)];
}

function validate() {
    if (!Number.isInteger(transactions) || transactions <= 0) throw new RangeError("transactions must be positive");
    if (!Number.isInteger(repetitions) || repetitions <= 0) throw new RangeError("bootstrap-repetitions must be positive");
    assertRunAllowed(protocol, evaluationSeeds, "development");
    if (evaluationSeeds.some(seed => seed < 21 || seed > 40)) {
        throw new Error("ACHERON profile audit permits development seeds 21--40 only");
    }
    if (profileConfig.objectiveOrder.join(",") !== "security,latency,cost,load,reliability") {
        throw new Error("ACHERON profile objective order does not match the simulator");
    }
    if (!Array.isArray(profileConfig.profiles) || profileConfig.profiles.length !== 3) {
        throw new Error("All two paper profiles and the development-tuned comparator are mandatory");
    }
    for (const profile of profileConfig.profiles) {
        if (!Array.isArray(profile.weights) || profile.weights.length !== 5
            || Math.abs(profile.weights.reduce((sum, value) => sum + value, 0) - 100) > 1e-8) {
            throw new Error(`Invalid weights for ${profile.key}`);
        }
    }
    for (const cell of cells) {
        if (cell !== "nominal" && !envConfig.disturbances[cell]) throw new Error(`Unknown cell ${cell}`);
    }
}

function evaluateProfiles() {
    const rows = [];
    for (const evaluationSeed of evaluationSeeds) {
        for (const cell of cells) {
            const workload = buildAuditWorkload(envConfig, evaluationSeed, transactions, cell);
            for (const profile of profileConfig.profiles) {
                const result = simulateTopKPolicy({
                    workload,
                    config: envConfig,
                    k: 1,
                    baseWeights: profile.weights,
                });
                rows.push({
                    policy: profile.key,
                    label: profile.label,
                    profile_kind: profile.kind,
                    evaluation_seed: evaluationSeed,
                    disturbance_cell: cell,
                    weights: profile.weights.join(";"),
                    n: result.requests,
                    mean_reward: result.meanReward,
                    success_rate: result.successRate,
                    failed_request_rate: result.failedRequestRate,
                    unserved_rate: result.unservedRate,
                    mean_e2e_ms: result.meanE2eLatencyMs,
                    p95_e2e_ms: result.p95E2eLatencyMs,
                    mean_cost_gwei: result.meanCostGwei,
                    relay_churn_rate: result.relayChurnRate,
                });
            }
        }
        console.log(`  Evaluation seed ${evaluationSeed}: complete`);
    }
    return rows;
}

function compareWithCharon(profileRows) {
    if (!fs.existsSync(charonFile)) return { available: false, reason: `Missing ${charonFile}`, rows: [] };
    const allCharonRows = JSON.parse(fs.readFileSync(charonFile, "utf8").replace(/^\uFEFF/, ""));
    const charonRows = allCharonRows.filter(row => row.policy === "charon_sac"
        && evaluationSeeds.includes(Number(row.evaluation_seed))
        && cells.includes(row.disturbance_cell));
    const models = [...new Set(charonRows.map(row => Number(row.training_model_seed)))].sort((a, b) => a - b);
    const expected = models.length * evaluationSeeds.length * cells.length;
    if (!models.length || charonRows.length !== expected) {
        return { available: false, reason: `CHARON summary is not a complete crossed subset (${charonRows.length}/${expected})`, rows: [] };
    }
    const key = (model, seed, cell) => `${model}:${seed}:${cell}`;
    const charonLookup = new Map(charonRows.map(row => [key(Number(row.training_model_seed), Number(row.evaluation_seed), row.disturbance_cell), row]));
    const profileLookup = new Map(profileRows.map(row => [`${row.policy}:${row.evaluation_seed}:${row.disturbance_cell}`, row]));
    const comparisons = [];
    for (const profile of profileConfig.profiles) {
        for (const cell of cells) {
            const matrix = models.map(model => evaluationSeeds.map(seed => {
                const charon = charonLookup.get(key(model, seed, cell));
                const baseline = profileLookup.get(`${profile.key}:${seed}:${cell}`);
                return Number(charon.mean_reward) - Number(baseline.mean_reward);
            }));
            const flat = matrix.flat();
            const interval = twoWayBootstrap(matrix, `${profile.key}:${cell}`);
            comparisons.push({
                disturbance_cell: cell,
                comparator: profile.key,
                comparator_label: profile.label,
                crossed_cells: flat.length,
                mean_reward_delta_charon_minus_acheron: mean(flat),
                ci95_low: interval[0],
                ci95_high: interval[1],
                charon_cell_win_rate: mean(flat.map(value => Number(value > 0))),
            });
        }
    }
    return { available: true, models, rows: comparisons };
}

function main() {
    validate();
    console.log(`ACHERON paper-profile development audit for ${runId}`);
    console.log(`  Profiles:   ${profileConfig.profiles.map(profile => profile.key).join(", ")}`);
    console.log(`  Seeds:      ${evaluationSeeds.join(",")}`);
    console.log(`  Cells:      ${cells.join(",")}`);
    console.log(`  Workload:   ${transactions} requests/cell/seed`);
    console.log(`  Scope:      ${profileConfig.scope}`);
    console.log(`  Output:     ${outputDir}`);
    console.log("  Governance: development seeds only; all profiles are mandatory; final/validation untouched");
    if (!shouldRun) {
        console.log("Preflight passed. No simulation was run (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const rows = evaluateProfiles();
    const comparison = compareWithCharon(rows);
    const profileSummary = profileConfig.profiles.map(profile => {
        const selected = rows.filter(row => row.policy === profile.key);
        return {
            policy: profile.key,
            label: profile.label,
            runs: selected.length,
            mean_reward: mean(selected.map(row => row.mean_reward)),
            mean_failed_request_rate: mean(selected.map(row => row.failed_request_rate)),
            mean_p95_e2e_ms: mean(selected.map(row => row.p95_e2e_ms)),
            mean_cost_gwei: mean(selected.map(row => row.mean_cost_gwei)),
        };
    });
    writeCsv(path.join(outputDir, "acheron_profile_runs.csv"), rows);
    writeCsv(path.join(outputDir, "acheron_profile_summary.csv"), profileSummary);
    if (comparison.available) writeCsv(path.join(outputDir, "charon_vs_acheron_profiles.csv"), comparison.rows);
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify({
        schemaVersion: 1,
        scope: profileConfig.scope,
        source: profileConfig.source,
        limitations: profileConfig.limitations,
        profileSummary,
        comparison,
        validationSeedsTouched: false,
        finalSeedsTouched: false,
    }, null, 2));
    const files = ["acheron_profile_runs.csv", "acheron_profile_summary.csv", "audit.json"];
    if (comparison.available) files.push("charon_vs_acheron_profiles.csv");
    writeRunManifest({
        projectRoot: ROOT,
        outputDir,
        scenario: "acheron_paper_profile_development_audit",
        seed: evaluationSeeds.join("-"),
        config: {
            runId,
            role: "development",
            evaluationSeeds,
            transactions,
            cells,
            bootstrapRepetitions: repetitions,
            profileConfigFile,
            charonFile,
            comparisonAvailable: comparison.available,
            baselineScope: profileConfig.scope,
            retryFallbackImplemented: false,
            validationSeedsTouched: false,
            finalSeedsTouched: false,
        },
        files,
    });
    for (const summary of profileSummary) {
        console.log(`  ${summary.policy}: reward=${summary.mean_reward.toFixed(6)}, failure=${summary.mean_failed_request_rate.toFixed(4)}, p95=${summary.mean_p95_e2e_ms.toFixed(1)}ms`);
    }
    if (comparison.available) {
        for (const profile of profileConfig.profiles) {
            const selected = comparison.rows.filter(row => row.comparator === profile.key);
            console.log(`  CHARON - ${profile.key}: mean cell delta=${mean(selected.map(row => row.mean_reward_delta_charon_minus_acheron)).toFixed(6)}`);
        }
    } else {
        console.log(`  CHARON comparison unavailable: ${comparison.reason}`);
    }
    console.log(`ACHERON profile evidence written to ${outputDir}`);
}

try {
    main();
} catch (error) {
    console.error(error.stack || error.message);
    process.exitCode = 1;
}
