#!/usr/bin/env node
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const seedrandom = require("seedrandom");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { hierarchicalBootstrap, pairedMaps, validateSeedGate } = require("./analyze_review_phase5_confirmation");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-c5-b7-g2-v1.json");
const DECISION = "C5_HELD_ATTACK_OPERATOR_MATRIX_COMPLETE";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/); const columns = lines.shift().split(",");
    return lines.filter(Boolean).map(line => Object.fromEntries(line.split(",").map((value, index) => [columns[index], value])));
}
function writeCsv(file, rows) {
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, `${columns.join(",")}\n${rows.map(row => columns.map(column => row[column]).join(",")).join("\n")}\n`);
}
function atomicJson(file, value) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`); fs.renameSync(temporary, file);
}
function cellKey(row) { return `${row.workload_key}|replicate=${row.replicate}`; }
function perSeedCell(rows, confirmation, attack, operator, b) {
    const selected = rows.filter(row => row.scope === confirmation.frozenCampaign.primaryScope
        && row.attack === attack && row.operator === operator && Number(row.byzantine_workers) === b);
    const grouped = new Map();
    for (const row of selected) {
        const seed = String(row.diagnostic_seed); if (!grouped.has(seed)) grouped.set(seed, new Map());
        const value = Number(row.relay_selection_disagreement);
        if (!Number.isFinite(value)) throw new Error(`Non-finite matrix value for ${attack}/${operator}`);
        grouped.get(seed).set(cellKey(row), value);
    }
    return new Map([...grouped].map(([seed, cells]) => [seed,
        [...cells].sort(([left], [right]) => left.localeCompare(right)).map(([, value]) => value)]));
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const confirmationPath = path.resolve(ROOT, config.confirmationConfig);
    if (sha256(confirmationPath) !== config.confirmationConfigSha256) throw new Error("C5 confirmation config hash changed");
    const confirmation = readJson(confirmationPath); const rows = [];
    for (const seed of confirmation.confirmationSeeds) {
        const directory = path.join(ROOT, "evidence", confirmation.output.folder,
            `${confirmation.output.seedRunIdPrefix}-${seed}`);
        validateSeedGate(readJson(path.join(directory, "gate.json")), seed, confirmation);
        rows.push(...parseCsv(path.join(directory, "policy-impact.csv")));
    }
    const bootstrap = { replicates: config.analysis.bootstrapReplicates };
    const maps = new Map(); const output = [];
    for (const attack of config.c5.attacks) for (const operator of config.c5.operators) {
        const key = `${attack}|${operator}`;
        const values = perSeedCell(rows, confirmation, attack, operator, config.c5.matrixCorruptionLevel);
        maps.set(key, values);
        const interval = hierarchicalBootstrap(values, { ...bootstrap, label: key, rngSeed: config.analysis.seed });
        const fedavg = operator === "fedavg" ? null : maps.get(`${attack}|fedavg`);
        const contrast = fedavg ? hierarchicalBootstrap(pairedMaps(values, fedavg), {
            ...bootstrap, label: `${key}:minus-fedavg`, rngSeed: config.analysis.seed }) : null;
        output.push({ attack, operator, byzantine_workers: config.c5.matrixCorruptionLevel,
            estimate: interval.estimate, ci95Low: interval.ci95Low, ci95High: interval.ci95High,
            contrast_vs_fedavg: contrast?.estimate ?? 0,
            contrast_ci95Low: contrast?.ci95Low ?? 0, contrast_ci95High: contrast?.ci95High ?? 0,
            paired_vs_fedavg: contrast ? (contrast.ci95High < 0 ? "LOWER" : contrast.ci95Low > 0 ? "HIGHER" : "INCONCLUSIVE") : "REFERENCE",
            bootstrap_replicates: config.analysis.bootstrapReplicates });
    }
    const outputDir = path.join(ROOT, "evidence", config.output.folder,
        String(argValue("run-id", config.output.runId)));
    console.log("CHARON C5/G2 held attack-operator matrix preflight");
    console.log(`  Seeds:       ${confirmation.confirmationSeeds.join(",")}; raw rows=${rows.length}`);
    console.log(`  Matrix:      ${config.c5.attacks.length} attacks x ${config.c5.operators.length} operators at ${config.c5.matrixCorruptionLevel}/30`);
    console.log(`  Bootstrap:   ${config.analysis.bootstrapReplicates} hierarchical paired replicates`);
    console.log(`  Output:      ${outputDir}`);
    if (!process.argv.includes("--run")) { console.log("Preflight passed. No output was written (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    writeCsv(path.join(outputDir, "attack-operator-b9.csv"), output);
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion,
        runId: path.basename(outputDir), diagnosticSeeds: confirmation.confirmationSeeds,
        pilotSeedExcluded: true, matrixAttacks: config.c5.attacks, matrixOperators: config.c5.operators,
        corruptionLevel: config.c5.matrixCorruptionLevel, bootstrapReplicates: config.analysis.bootstrapReplicates,
        validationSeedsTouched: false, finalSeedsTouched: false, decision: DECISION,
        interpretation: "A 3-by-7 held matrix is reported because the held Phase-5 protocol crossed three attacks with seven operators; no unmeasured 7-by-7 matrix is implied." };
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId: path.basename(outputDir), decision: DECISION, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-c5-g2-operator-matrix",
        seed: config.analysis.seed, config, files: ["attack-operator-b9.csv", "gate.json", "complete.json"] });
    console.log(`C5/G2 matrix evidence written to ${outputDir}`);
    console.log(`  Decision: ${DECISION}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

