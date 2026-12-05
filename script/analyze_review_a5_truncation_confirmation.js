#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const seedrandom = require("seedrandom");
const { argValue, writeRunManifest } = require("./lib/experiment");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-a5-truncation-aware-attack-confirmation-v1.json");
const DECISION = "A5_TAWA_MULTI_SEED_CONFIRMATION_COMPLETE_RESULTS_REPORTABLE";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function mean(values) { return values.reduce((sum, value) => sum + Number(value), 0) / values.length; }
function percentile(sorted, probability) {
    const position = (sorted.length - 1) * probability; const low = Math.floor(position); const high = Math.ceil(position);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}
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
function interval(valuesBySeed, config, label, hierarchical) {
    const seeds = [...valuesBySeed.keys()].sort((a, b) => Number(a) - Number(b));
    const rng = seedrandom(`${config.analysis.bootstrapSeed}:${label}`); const estimates = [];
    for (let replicate = 0; replicate < config.analysis.bootstrapReplicates; replicate++) {
        const seedMeans = [];
        for (let draw = 0; draw < seeds.length; draw++) {
            const seed = seeds[Math.floor(rng() * seeds.length)]; const values = valuesBySeed.get(seed);
            if (hierarchical) {
                let sum = 0;
                for (let cell = 0; cell < values.length; cell++) sum += values[Math.floor(rng() * values.length)];
                seedMeans.push(sum / values.length);
            } else seedMeans.push(values[0]);
        }
        estimates.push(mean(seedMeans));
    }
    estimates.sort((a, b) => a - b);
    return { estimate: mean(seeds.map(seed => mean(valuesBySeed.get(seed)))),
        ci95_low: percentile(estimates, 0.025), ci95_high: percentile(estimates, 0.975),
        seeds: seeds.length, bootstrap_replicates: config.analysis.bootstrapReplicates };
}

function cellKey(row) { return `${row.replicate}|${row.relay_profile}|${row.schedule_family}|${row.workload_key}`; }

function validateGate(gate, config, seed) {
    if (gate.protocolVersion !== config.protocolVersion || gate.decision !== "A5_TAWA_HELD_SEED_COMPLETE_AWAIT_MULTI_SEED_ANALYSIS"
        || gate.runId !== `intrinsic-four-tawa-held-seed-${seed}`
        || gate.governance?.retrainingPerformed !== false
        || gate.governance?.sameMaliciousSubmissionsUsedAcrossIterationProfiles !== true) {
        throw new Error(`Invalid A5 held-seed gate ${seed}`);
    }
}

function analyze(config) {
    const root = path.join(ROOT, "evidence", config.outputDefaults.folder);
    const actorMaps = new Map(); const relayMaps = new Map(); const utilityMaps = new Map(); const selections = [];
    for (const seed of config.analysis.heldSeeds) {
        const dir = path.join(root, `${config.outputDefaults.runId}-${seed}`);
        validateGate(readJson(path.join(dir, "gate.json")), config, seed);
        const contrasts = parseCsv(path.join(dir, "truncation-contrasts.csv"));
        const selection = readJson(path.join(dir, "search-selection.json"));
        selections.push(...selection.selections.map(row => ({ seed, ...row })));
        const policy = parseCsv(path.join(dir, "policy-impact.csv"));
        for (const corruption of config.analysis.primaryCorruptionLevels) {
            const key = String(corruption); if (!actorMaps.has(key)) actorMaps.set(key, new Map());
            if (!relayMaps.has(key)) relayMaps.set(key, new Map()); if (!utilityMaps.has(key)) utilityMaps.set(key, new Map());
            const contrast = contrasts.find(row => row.attack === config.analysis.primaryAttack
                && row.byzantine_workers === key);
            actorMaps.get(key).set(String(seed), [Number(contrast.actor_rms_truncation_gap)]);
            const rows = policy.filter(row => row.attack === config.analysis.primaryAttack && row.byzantine_workers === key);
            const ten = new Map(rows.filter(row => row.iteration_profile === "weiszfeld_10").map(row => [cellKey(row), row]));
            const converged = new Map(rows.filter(row => row.iteration_profile === "weiszfeld_converged").map(row => [cellKey(row), row]));
            if (ten.size !== 12 || converged.size !== 12) throw new Error(`Incomplete A5 held cells for seed ${seed}, b=${key}`);
            const relay = []; const utility = [];
            for (const [cell, left] of ten) {
                const right = converged.get(cell); if (!right) throw new Error(`Unpaired A5 cell ${cell}`);
                relay.push(Number(left.relay_selection_disagreement) - Number(right.relay_selection_disagreement));
                utility.push(Math.abs(Number(left.utility_delta_vs_clean)) - Math.abs(Number(right.utility_delta_vs_clean)));
            }
            relayMaps.get(key).set(String(seed), relay); utilityMaps.get(key).set(String(seed), utility);
        }
    }
    const rows = [];
    for (const corruption of config.analysis.primaryCorruptionLevels.map(String)) {
        rows.push({ byzantine_workers: Number(corruption), endpoint: "actor_rms_truncation_gap",
            ...interval(actorMaps.get(corruption), config, `actor:b${corruption}`, false) });
        rows.push({ byzantine_workers: Number(corruption), endpoint: "relay_disagreement_reduction",
            ...interval(relayMaps.get(corruption), config, `relay:b${corruption}`, true) });
        rows.push({ byzantine_workers: Number(corruption), endpoint: "absolute_utility_effect_reduction",
            ...interval(utilityMaps.get(corruption), config, `utility:b${corruption}`, true) });
    }
    const actor12 = rows.find(row => row.byzantine_workers === 12 && row.endpoint === "actor_rms_truncation_gap");
    const relay12 = rows.find(row => row.byzantine_workers === 12 && row.endpoint === "relay_disagreement_reduction");
    const conclusion = actor12.ci95_low > 0 && relay12.ci95_low > 0
        ? "TAWA_FIXED10_TRUNCATION_EFFECT_CONFIRMED_AT_12_OF_30"
        : "TAWA_FIXED10_TRUNCATION_EFFECT_NOT_SEPARATED_AT_12_OF_30";
    return { rows, selections, conclusion };
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const run = process.argv.includes("--run"); const runId = argValue("run-id", "intrinsic-four-tawa-multiseed-confirmation-01");
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
    const analysis = analyze(config);
    console.log("CHARON A5 TAWA held-seed confirmation analysis preflight");
    console.log(`  Seeds:       ${config.analysis.heldSeeds.join(",")}; development seed 1181 excluded`);
    console.log(`  Corruption:  ${config.analysis.primaryCorruptionLevels.join(",")}/30`);
    console.log(`  Bootstrap:   ${config.analysis.bootstrapReplicates} hierarchical paired replicates`);
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. Add --run."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    writeCsv(path.join(outputDir, "primary-contrasts.csv"), analysis.rows);
    writeCsv(path.join(outputDir, "selected-attacks.csv"), analysis.selections);
    atomicJson(path.join(outputDir, "analysis.json"), { schemaVersion: 1, config, ...analysis });
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        heldSeeds: config.analysis.heldSeeds, developmentSeedExcluded: true,
        analysis: analysis.rows, conclusion: analysis.conclusion, decision: DECISION,
        governance: { retrainingPerformed: false, phase11Rerun: false,
            heldUtilityUsedDuringAttackSearch: false, sameMaliciousSubmissionsAcrossIterationProfiles: true },
        claimBoundary: config.claimBoundary };
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId, decision: DECISION, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-a5-tawa-multiseed-confirmation",
        seed: config.analysis.bootstrapSeed, config, files: ["primary-contrasts.csv", "selected-attacks.csv",
            "analysis.json", "gate.json", "complete.json"] });
    console.log(`A5 held-seed confirmation written to ${outputDir}`);
    for (const row of analysis.rows) console.log(`  b=${row.byzantine_workers} ${row.endpoint}: ${row.estimate.toFixed(6)} [${row.ci95_low.toFixed(6)}, ${row.ci95_high.toFixed(6)}]`);
    console.log(`  Conclusion: ${analysis.conclusion}`); console.log(`  Decision:   ${DECISION}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { interval, analyze, validateGate };
