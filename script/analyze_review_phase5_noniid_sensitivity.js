#!/usr/bin/env node
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { hierarchicalBootstrap, perSeedCellMacro, pairedMaps, validateSeedGate }
    = require("./analyze_review_phase5_confirmation");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase5-noniid-sensitivity-v1.json");
const DECISION = "PHASE5_NONIID_SENSITIVITY_COMPLETE_RESULTS_REPORTABLE";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/); const columns = lines.shift().split(",");
    return lines.filter(Boolean).map(line => Object.fromEntries(line.split(",")
        .map((value, index) => [columns[index], value])));
}
function writeCsv(file, rows) {
    if (!rows.length) { fs.writeFileSync(file, ""); return; }
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, `${columns.join(",")}\n${rows.map(row =>
        columns.map(column => row[column]).join(",")).join("\n")}\n`);
}
function atomicJson(file, value) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`); fs.renameSync(temporary, file);
}
function cellKey(row) { return `${row.workload_key}|replicate=${row.replicate}`; }

function cleanUtilityMap(rows, operator, config) {
    const output = new Map();
    for (const row of rows.filter(row => row.scope === config.frozenCampaign.primaryScope
        && row.operator === operator && row.attack === "clean" && row.byzantine_workers === "0")) {
        if (!output.has(row.diagnostic_seed)) output.set(row.diagnostic_seed, new Map());
        output.get(row.diagnostic_seed).set(cellKey(row), Number(row.constrained_utility));
    }
    return new Map([...output].map(([seed, cells]) => [seed,
        [...cells].sort(([left], [right]) => left.localeCompare(right)).map(([, value]) => value)]));
}

function validateNonIidSeedGate(gate, seed, severity, config) {
    if (gate.protocolVersion !== config.protocolVersion
        || gate.status !== `noniid-${severity}-paired-sensitivity`
        || gate.smoke !== false || gate.seedGovernance?.diagnosticSeed !== seed
        || gate.nonIidRegime?.id !== severity
        || gate.decision !== "PHASE5_NONIID_SEVERITY_SEED_COMPLETE_AWAIT_ANALYSIS"
        || gate.seedGovernance?.validationSeedsTouched !== false
        || gate.seedGovernance?.finalSeedsTouched !== false) {
        throw new Error(`Invalid ${severity} Non-IID gate for seed ${seed}`);
    }
}

function analyze(regimeRows, config) {
    const bootstrap = config.analysis.bootstrap;
    const operators = config.frozenCampaign.analyzedOperators;
    const relayMaps = new Map(); const regimeOperatorRows = [];
    for (const regime of config.regimes.map(row => row.id)) for (const operator of operators) {
        const key = `${regime}|${operator}`;
        const values = perSeedCellMacro(regimeRows.get(regime), operator,
            "relay_selection_disagreement", config);
        relayMaps.set(key, values);
        regimeOperatorRows.push({ regime, operator,
            ...hierarchicalBootstrap(values, { ...bootstrap,
                label: `relay:${regime}:${operator}`, rngSeed: bootstrap.seed }) });
    }

    const regimeContrasts = [];
    for (const operator of operators) for (const severity of ["low", "high"]) {
        regimeContrasts.push({ operator, endpoint: "macro_relay_disagreement",
            contrast: `${severity}_minus_current`, lowerIsBetter: true,
            ...hierarchicalBootstrap(pairedMaps(relayMaps.get(`${severity}|${operator}`),
                relayMaps.get(`current|${operator}`)), { ...bootstrap,
                label: `relay:${operator}:${severity}:current`, rngSeed: bootstrap.seed }) });
    }

    const operatorContrasts = [];
    const cleanRetention = [];
    for (const regime of ["low", "current", "high"]) {
        const fedavgRelay = relayMaps.get(`${regime}|fedavg`);
        const fedavgClean = cleanUtilityMap(regimeRows.get(regime), "fedavg", config);
        for (const operator of ["weiszfeld_10", "multi_krum"]) {
            const relay = hierarchicalBootstrap(pairedMaps(relayMaps.get(`${regime}|${operator}`), fedavgRelay),
                { ...bootstrap, label: `relay:${regime}:${operator}:fedavg`, rngSeed: bootstrap.seed });
            operatorContrasts.push({ regime, endpoint: "macro_relay_disagreement",
                contrast: `${operator}_minus_fedavg`, lowerIsBetter: true, ...relay,
                robustImprovement: relay.ci95High < 0 });
            const clean = hierarchicalBootstrap(pairedMaps(
                cleanUtilityMap(regimeRows.get(regime), operator, config), fedavgClean),
            { ...bootstrap, label: `clean:${regime}:${operator}:fedavg`, rngSeed: bootstrap.seed });
            cleanRetention.push({ regime, endpoint: "clean_constrained_utility",
                contrast: `${operator}_minus_fedavg`, margin: config.analysis.cleanNonInferiorityMargin,
                ...clean, nonInferior: clean.ci95Low >= config.analysis.cleanNonInferiorityMargin });
        }
    }
    const persistence = operatorContrasts.filter(row => row.contrast === "weiszfeld_10_minus_fedavg")
        .every(row => row.robustImprovement)
        && cleanRetention.filter(row => row.contrast === "weiszfeld_10_minus_fedavg")
            .every(row => row.nonInferior);
    return { regimeOperatorRows, regimeContrasts, operatorContrasts, cleanRetention,
        continuityConclusion: persistence ? "WEISZFELD_ROBUSTNESS_PERSISTS_ACROSS_EVALUATED_NONIID_RANGE"
            : "WEISZFELD_NONIID_SENSITIVITY_MIXED_LIMIT_CLAIM" };
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const run = process.argv.includes("--run"); const resume = process.argv.includes("--resume");
    const runId = String(argValue("run-id", config.output.summaryRunId));
    const confirmationConfigPath = path.resolve(ROOT, config.sourceConfirmationConfig);
    if (sha256File(path.resolve(ROOT, config.sourcePhase5Config)) !== config.sourcePhase5ConfigSha256
        || sha256File(confirmationConfigPath) !== config.sourceConfirmationConfigSha256
        || sha256File(path.resolve(ROOT, config.sourceConfirmationGate)) !== config.sourceConfirmationGateSha256) {
        throw new Error("Non-IID analysis predecessor hash changed");
    }
    const confirmationConfig = readJson(confirmationConfigPath);
    const regimeRows = new Map();
    const currentRows = [];
    for (const seed of config.diagnosticSeeds) {
        const directory = path.join(ROOT, "evidence", confirmationConfig.output.folder,
            `${confirmationConfig.output.seedRunIdPrefix}-${seed}`);
        validateSeedGate(readJson(path.join(directory, "gate.json")), seed, confirmationConfig);
        currentRows.push(...parseCsv(path.join(directory, "policy-impact.csv")));
    }
    regimeRows.set("current", currentRows);
    for (const severity of config.executedRegimes) {
        const rows = [];
        for (const seed of config.diagnosticSeeds) {
            const directory = path.join(ROOT, "evidence", config.output.folder,
                `${config.output.seedRunIdPrefix}-${severity}-seed-${seed}`);
            validateNonIidSeedGate(readJson(path.join(directory, "gate.json")), seed, severity, config);
            rows.push(...parseCsv(path.join(directory, "policy-impact.csv")));
        }
        regimeRows.set(severity, rows);
    }
    const expectedSeeds = config.diagnosticSeeds.map(String).sort().join("|");
    for (const [regime, rows] of regimeRows) {
        if ([...new Set(rows.map(row => row.diagnostic_seed))].sort().join("|") !== expectedSeeds) {
            throw new Error(`Non-IID seed firewall failed for ${regime}`);
        }
    }
    const analysis = analyze(regimeRows, config);
    const outputDir = path.join(ROOT, "evidence", config.output.folder, runId);
    console.log("CHARON Phase-5 low/current/high Non-IID sensitivity analysis preflight");
    console.log(`  Seeds:       ${config.diagnosticSeeds.join(",")}; paired across three regimes`);
    console.log(`  Regimes:     ${config.regimes.map(row => `${row.id}=${row.privateRounds.length}/20 private`).join("; ")}`);
    console.log(`  Primary:     ${config.analysis.primaryEndpoint}; b=${config.frozenCampaign.confirmatoryCorruptionLevels.join(",")}`);
    console.log(`  Bootstrap:   ${config.analysis.bootstrap.replicates} hierarchical paired replicates`);
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. No analysis was written (add --run)."); return; }
    if (fs.existsSync(path.join(outputDir, "complete.json")) && resume) {
        const complete = readJson(path.join(outputDir, "complete.json"));
        if (complete.decision !== DECISION) throw new Error("Existing Non-IID analysis is invalid");
        console.log(`Non-IID analysis already complete: ${outputDir}`); return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    writeCsv(path.join(outputDir, "regime-operator-primary-relay.csv"), analysis.regimeOperatorRows);
    writeCsv(path.join(outputDir, "regime-contrasts.csv"), analysis.regimeContrasts);
    writeCsv(path.join(outputDir, "operator-contrasts.csv"), analysis.operatorContrasts);
    writeCsv(path.join(outputDir, "clean-retention.csv"), analysis.cleanRetention);
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        status: "paired-noniid-multiseed-sensitivity", predeclarationCommit: "43c22a9",
        diagnosticSeeds: config.diagnosticSeeds, regimes: config.regimes,
        validationSeedsTouched: false, finalSeedsTouched: false,
        analysis, decision: DECISION,
        interpretation: "Non-IID sensitivity is descriptive over the predeclared low/current/high schedule. Weiszfeld remains canonical for proof continuity, not post-hoc operator superiority." };
    atomicJson(path.join(outputDir, "analysis.json"), { schemaVersion: 1, config,
        rowCounts: Object.fromEntries([...regimeRows].map(([key, rows]) => [key, rows.length])), ...analysis });
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId,
        decision: DECISION, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-phase5-noniid-sensitivity",
        seed: config.analysis.bootstrap.seed, config, files: ["regime-operator-primary-relay.csv",
            "regime-contrasts.csv", "operator-contrasts.csv", "clean-retention.csv",
            "analysis.json", "gate.json", "complete.json"] });
    console.log(`Phase-5 Non-IID sensitivity analysis written to ${outputDir}`);
    for (const row of analysis.regimeOperatorRows) console.log(
        `  ${row.regime}/${row.operator}: relay=${row.estimate.toFixed(6)} [${row.ci95Low.toFixed(6)}, ${row.ci95High.toFixed(6)}]`);
    console.log(`  Conclusion: ${analysis.continuityConclusion}`);
    console.log(`  Decision:   ${DECISION}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { cleanUtilityMap, validateNonIidSeedGate, analyze };
