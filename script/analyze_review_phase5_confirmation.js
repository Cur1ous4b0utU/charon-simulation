#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const seedrandom = require("seedrandom");
const { argValue, writeRunManifest } = require("./lib/experiment");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs",
    "review-phase5-robust-aggregation-confirmation-v1.json");
const DECISION = "PHASE5_MULTI_SEED_CONFIRMATION_COMPLETE_RESULTS_REPORTABLE";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function mean(values) { return values.reduce((sum, value) => sum + Number(value), 0) / values.length; }
function percentile(sorted, probability) {
    if (!sorted.length) return NaN;
    const index = (sorted.length - 1) * probability; const low = Math.floor(index); const high = Math.ceil(index);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (index - low);
}
function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/); const columns = lines.shift().split(",");
    return lines.filter(Boolean).map(line => Object.fromEntries(line.split(",")
        .map((value, index) => [columns[index], value])));
}
function writeCsv(file, rows) {
    if (!rows.length) { fs.writeFileSync(file, ""); return; }
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, `${columns.join(",")}\n${rows.map(row => columns.map(column => row[column]).join(",")).join("\n")}\n`);
}
function atomicJson(file, value) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`); fs.renameSync(temporary, file);
}
function cellKey(row) { return `${row.workload_key}|replicate=${row.replicate}`; }
function endpointKey(row) { return `${row.attack}|b=${row.byzantine_workers}|${cellKey(row)}`; }

function hierarchicalBootstrap(seedCellValues, { replicates, label, rngSeed }) {
    const seedIds = [...seedCellValues.keys()].sort((a, b) => Number(a) - Number(b));
    if (!seedIds.length) throw new Error(`No bootstrap seeds for ${label}`);
    const rng = seedrandom(`${rngSeed}:${label}`); const estimates = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        const seedMeans = [];
        for (let draw = 0; draw < seedIds.length; draw++) {
            const seed = seedIds[Math.floor(rng() * seedIds.length)];
            const values = seedCellValues.get(seed); let sum = 0;
            for (let cell = 0; cell < values.length; cell++) sum += values[Math.floor(rng() * values.length)];
            seedMeans.push(sum / values.length);
        }
        estimates.push(mean(seedMeans));
    }
    estimates.sort((a, b) => a - b);
    const observed = mean(seedIds.map(seed => mean(seedCellValues.get(seed))));
    return { estimate: observed, ci95Low: percentile(estimates, 0.025),
        ci95High: percentile(estimates, 0.975), replicates };
}

function perSeedCellMacro(rows, operator, endpoint, config, transform = value => value) {
    const levels = new Set(config.frozenCampaign.confirmatoryCorruptionLevels.map(String));
    const attacks = new Set(config.frozenCampaign.attacks);
    const selected = rows.filter(row => row.scope === config.frozenCampaign.primaryScope
        && row.operator === operator && attacks.has(row.attack) && levels.has(row.byzantine_workers));
    const grouped = new Map();
    for (const row of selected) {
        const key = `${row.diagnostic_seed}|${cellKey(row)}`;
        if (!grouped.has(key)) grouped.set(key, []);
        const raw = Number(row[endpoint]); const value = transform(raw);
        if (!Number.isFinite(raw) || !Number.isFinite(value)) throw new Error(`Non-finite ${endpoint} in ${key}`);
        grouped.get(key).push(value);
    }
    const output = new Map();
    for (const [key, values] of grouped) {
        if (values.length !== attacks.size * levels.size) throw new Error(`Incomplete macro cell ${key}`);
        const seed = key.split("|")[0]; if (!output.has(seed)) output.set(seed, []);
        output.get(seed).push(mean(values));
    }
    return output;
}

function pairedMaps(left, right) {
    const output = new Map();
    for (const [seed, values] of left) {
        const other = right.get(seed); if (!other || other.length !== values.length) throw new Error(`Unpaired seed ${seed}`);
        output.set(seed, values.map((value, index) => value - other[index]));
    }
    return output;
}

function cleanUtilityMap(rows, operator, config) {
    const selected = rows.filter(row => row.scope === config.frozenCampaign.primaryScope
        && row.operator === operator && row.attack === "clean" && row.byzantine_workers === "0");
    const output = new Map();
    for (const row of selected) {
        if (!output.has(row.diagnostic_seed)) output.set(row.diagnostic_seed, []);
        output.get(row.diagnostic_seed).push(Number(row.constrained_utility));
    }
    return output;
}

function validateSeedGate(gate, seed, config) {
    if (gate.protocolVersion !== config.protocolVersion || gate.status !== "held-seed-confirmation"
        || gate.smoke !== false || gate.seedGovernance?.diagnosticSeed !== seed
        || gate.decision !== "PHASE5_HELD_SEED_COMPLETE_AWAIT_MULTI_SEED_ANALYSIS"
        || gate.seedGovernance?.validationSeedsTouched !== false
        || gate.seedGovernance?.finalSeedsTouched !== false
        || gate.primaryScope?.id !== config.frozenCampaign.primaryScope) {
        throw new Error(`Invalid held-seed Phase-5 gate for seed ${seed}`);
    }
}

function analyzeRows(rows, config) {
    const bootstrap = config.analysis.bootstrap;
    const candidates = [config.candidateRoles.canonicalCandidate,
        config.candidateRoles.strongChallenger, config.candidateRoles.undefendedControl];
    const relayMaps = new Map(config.frozenCampaign.operators.map(operator => [operator,
        perSeedCellMacro(rows, operator, "relay_selection_disagreement", config)]));
    const operatorRows = config.frozenCampaign.operators.map(operator => ({ operator,
        ...hierarchicalBootstrap(relayMaps.get(operator), { ...bootstrap,
            label: `relay:${operator}`, rngSeed: bootstrap.seed }) }));
    const contrasts = [];
    const pairs = [[candidates[0], candidates[1]], [candidates[0], candidates[2]],
        [candidates[1], candidates[2]]];
    for (const [left, right] of pairs) contrasts.push({ endpoint: "macro_relay_disagreement",
        contrast: `${left}_minus_${right}`, lowerIsBetter: true,
        ...hierarchicalBootstrap(pairedMaps(relayMaps.get(left), relayMaps.get(right)),
            { ...bootstrap, label: `relay:${left}:${right}`, rngSeed: bootstrap.seed }) });
    const fedavgClean = cleanUtilityMap(rows, candidates[2], config);
    const cleanRows = [candidates[0], candidates[1]].map(operator => {
        const interval = hierarchicalBootstrap(pairedMaps(cleanUtilityMap(rows, operator, config), fedavgClean),
            { ...bootstrap, label: `clean:${operator}:fedavg`, rngSeed: bootstrap.seed });
        return { endpoint: "clean_constrained_utility", contrast: `${operator}_minus_fedavg`,
            margin: config.analysis.cleanNonInferiorityMargin, ...interval,
            nonInferior: interval.ci95Low >= config.analysis.cleanNonInferiorityMargin };
    });
    const secondaryDefinitions = [
        ["mean_policy_action_rms_deviation", "mean_policy_action_rms_deviation", value => value],
        ["mean_accepted_weight_l1_deviation", "mean_accepted_weight_l1_deviation", value => value],
        ["absolute_constrained_utility_delta_vs_clean", "utility_delta_vs_clean", Math.abs],
        ["aggregate_operational_violation_delta_vs_clean", "operational_violation_delta_vs_clean", value => value],
        ["failure_rate_delta_vs_clean", "failure_rate_delta_vs_clean", value => value]
    ];
    const secondaryRows = [];
    for (const operator of config.frozenCampaign.operators) for (const [reportedEndpoint, field, transform] of secondaryDefinitions) {
        const values = perSeedCellMacro(rows, operator, field, config, transform);
        secondaryRows.push({ operator, endpoint: reportedEndpoint,
            ...hierarchicalBootstrap(values, { ...bootstrap,
                label: `secondary:${operator}:${reportedEndpoint}`, rngSeed: bootstrap.seed }) });
    }
    const candidate = contrasts[0];
    const candidateConclusion = candidate.ci95High < 0 ? "WEISZFELD_SUPERIOR"
        : candidate.ci95Low > 0 ? "MULTI_KRUM_SUPERIOR" : "CANDIDATE_DIFFERENCE_INCONCLUSIVE";
    return { operatorRows, contrasts, cleanRows, secondaryRows, candidateConclusion };
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const run = process.argv.includes("--run"); const resume = process.argv.includes("--resume");
    const runId = String(argValue("run-id", config.output.summaryRunId));
    const inputRoot = path.join(ROOT, "evidence", config.output.folder);
    const outputDir = path.join(inputRoot, runId); const rows = [];
    for (const seed of config.confirmationSeeds) {
        const seedDir = path.join(inputRoot, `${config.output.seedRunIdPrefix}-${seed}`);
        const gateFile = path.join(seedDir, "gate.json"); const csvFile = path.join(seedDir, "policy-impact.csv");
        if (!fs.existsSync(gateFile) || !fs.existsSync(csvFile)) throw new Error(`Held seed ${seed} is incomplete`);
        validateSeedGate(readJson(gateFile), seed, config); rows.push(...parseCsv(csvFile));
    }
    const expectedSeeds = new Set(config.confirmationSeeds.map(String));
    if (new Set(rows.map(row => row.diagnostic_seed)).size !== expectedSeeds.size
        || rows.some(row => !expectedSeeds.has(row.diagnostic_seed))) throw new Error("Confirmation CSV seed firewall failed");
    const analysis = analyzeRows(rows, config);
    console.log("CHARON Phase-5 held-seed confirmation analysis preflight");
    console.log(`  Seeds:       ${config.confirmationSeeds.join(",")}; rows=${rows.length}`);
    console.log(`  Primary:     ${config.analysis.primaryEndpoint}; b=${config.frozenCampaign.confirmatoryCorruptionLevels.join(",")}`);
    console.log(`  Bootstrap:   ${config.analysis.bootstrap.replicates} hierarchical paired replicates`);
    console.log(`  Candidates:  ${config.candidateRoles.canonicalCandidate} vs ${config.candidateRoles.strongChallenger}`);
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. No analysis was written (add --run)."); return; }
    if (fs.existsSync(path.join(outputDir, "complete.json")) && resume) {
        const complete = readJson(path.join(outputDir, "complete.json"));
        if (complete.decision !== DECISION) throw new Error("Existing confirmation analysis is invalid");
        console.log(`Confirmation analysis already complete: ${outputDir}`); return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    writeCsv(path.join(outputDir, "operator-primary-relay.csv"), analysis.operatorRows);
    writeCsv(path.join(outputDir, "paired-contrasts.csv"), [...analysis.contrasts, ...analysis.cleanRows]);
    writeCsv(path.join(outputDir, "secondary-endpoints.csv"), analysis.secondaryRows);
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        status: "held-seed-multiseed-confirmation", predeclarationCommit: "22ab146",
        diagnosticSeeds: config.confirmationSeeds, pilotSeedExcludedFromInference: true,
        validationSeedsTouched: false, finalSeedsTouched: false,
        primaryScope: config.frozenCampaign.primaryScope,
        confirmatoryCorruptionLevels: config.frozenCampaign.confirmatoryCorruptionLevels,
        boundaryDiagnosticLevels: config.frozenCampaign.boundaryDiagnosticLevels,
        analysis, decision: DECISION,
        interpretation: analysis.candidateConclusion === "CANDIDATE_DIFFERENCE_INCONCLUSIVE"
            ? "The candidate difference is inconclusive. Weiszfeld may be retained for continuity, not claimed superior."
            : "The predeclared candidate contrast is separated on the primary endpoint; review clean retention before selection." };
    atomicJson(path.join(outputDir, "analysis.json"), { schemaVersion: 1, config, rows: rows.length, ...analysis });
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId, decision: DECISION, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-phase5-robust-aggregation-confirmation",
        seed: config.analysis.bootstrap.seed, config, files: ["operator-primary-relay.csv", "paired-contrasts.csv",
            "secondary-endpoints.csv", "analysis.json", "gate.json", "complete.json"] });
    console.log(`Phase-5 held-seed confirmation analysis written to ${outputDir}`);
    for (const row of analysis.operatorRows) console.log(`  ${row.operator}: relay=${row.estimate.toFixed(6)} [${row.ci95Low.toFixed(6)}, ${row.ci95High.toFixed(6)}]`);
    const contrast = analysis.contrasts[0];
    console.log(`  Weiszfeld - Multi-Krum: ${contrast.estimate.toFixed(6)} [${contrast.ci95Low.toFixed(6)}, ${contrast.ci95High.toFixed(6)}]`);
    console.log(`  Candidate conclusion: ${analysis.candidateConclusion}`);
    console.log(`  Decision: ${DECISION}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { hierarchicalBootstrap, perSeedCellMacro, pairedMaps, analyzeRows, validateSeedGate };
