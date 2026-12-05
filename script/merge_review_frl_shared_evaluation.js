#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { argValue, writeRunManifest } = require("./lib/experiment");
const phase4 = require("./audit_review_phase4_attack_potency");
const training = require("./train_persistent_intrinsic_four_frl_closure");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-frl-baseline-persistent-closure-v1.json");
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function parseList(value) { return String(value || "").split(",").map(item => item.trim()).filter(Boolean); }
function combineCsv(files) {
    let header = null; const data = [];
    for (const file of files) {
        const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trimEnd().split(/\r?\n/);
        if (lines.length < 2) throw new Error(`Empty shard CSV: ${file}`);
        if (header === null) header = lines[0]; else if (lines[0] !== header) throw new Error(`CSV header mismatch: ${file}`);
        data.push(...lines.slice(1));
    }
    return `${header}\n${data.join("\n")}\n`;
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const base = loadProtocolConfig(path.resolve(ROOT, config.sourceBaseProtocol), ROOT); training.validate(config, base);
    const kind = String(argValue("kind", "persistent"));
    if (!["persistent", "byzpg"].includes(kind)) throw new Error("--kind must be persistent or byzpg");
    const shardRunIds = parseList(argValue("shard-run-ids", ""));
    if (!shardRunIds.length) throw new Error("Specify --shard-run-ids");
    const folder = kind === "persistent" ? config.outputDefaults.evaluationFolder : "review-frl-byzpg-port-evaluation";
    const defaultRunId = kind === "persistent" ? config.outputDefaults.evaluationRunId : "intrinsic-four-byzpg-port-held-gate-01";
    const runId = String(argValue("run-id", defaultRunId)); const outputDir = path.join(ROOT, "evidence", folder, runId);
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    const shardDirs = shardRunIds.map(id => path.join(ROOT, "evidence", folder, id));
    const gates = shardDirs.map(directory => {
        const completeFile = path.join(directory, "complete.json"); const gateFile = path.join(directory, "gate.json");
        if (!fs.existsSync(completeFile) || !fs.existsSync(gateFile) || readJson(completeFile).complete !== true) {
            throw new Error(`Incomplete evaluation shard: ${directory}`);
        }
        return readJson(gateFile);
    });
    const identifiers = gates.flatMap(gate => kind === "persistent" ? gate.conditions : gate.arms);
    if (new Set(identifiers).size !== identifiers.length) throw new Error("Duplicate conditions/arms across shards");
    const evaluationCells = config.seedGovernance.evaluationSeeds.length
        * base.environment.relayProfiles.length * base.environment.scheduleFamilies.length;
    let expectedIdentifiers; let expectedRows;
    if (kind === "persistent") {
        const conditions = training.buildConditions(config); expectedIdentifiers = conditions.map(row => row.id);
        const allTrainingSeeds = 1 + config.seedGovernance.heldTrainingSeeds.length;
        expectedRows = conditions.reduce((sum, condition) => sum + evaluationCells
            * ((condition.role === "primary_clean" || condition.role === "primary_corruption_sweep") ? allTrainingSeeds : 1), 0);
    } else {
        expectedIdentifiers = config.byzpgPort.variants.flatMap(variant =>
            config.byzpgPort.conditions.map(condition => `${variant.id}:${condition.id}`));
        expectedRows = expectedIdentifiers.length * config.byzpgPort.trainingSeeds.length * evaluationCells;
    }
    const actual = [...identifiers].sort(); const expected = [...expectedIdentifiers].sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${kind} shard coverage mismatch`);
    const completeRows = shardDirs.reduce((sum, directory) => sum + Number(readJson(path.join(directory, "complete.json")).rows), 0);
    if (completeRows !== expectedRows) throw new Error(`${kind} row count mismatch: ${completeRows} != ${expectedRows}`);
    const summaries = gates.flatMap(gate => gate.summaries);
    if (summaries.length !== expectedIdentifiers.length) throw new Error(`${kind} summary count mismatch`);
    fs.mkdirSync(outputDir, { recursive: true });
    const rawCsv = combineCsv(shardDirs.map(directory => path.join(directory, "paired-held-evaluation.csv")));
    fs.writeFileSync(path.join(outputDir, "paired-held-evaluation.csv"), rawCsv);
    phase4.writeCsv(path.join(outputDir, "condition-summary.csv"), summaries);
    const shared = { schemaVersion: 1, protocolVersion: config.protocolVersion, status: "merged-held-evaluation",
        kind, runId, shardRunIds, shardCount: shardRunIds.length, evaluationSeeds: config.seedGovernance.evaluationSeeds,
        commonWorkloadNamespace: `${config.outputDefaults.seedDomain}:HELD`, bootstrapReplicates: config.evaluation.bootstrapReplicates,
        validationFinalSeedsTouched: false, rows: completeRows, summaries };
    const gate = kind === "persistent" ? { ...shared, conditions: identifiers,
        trainingSeeds: [config.seedGovernance.diagnosticTrainingSeed, ...config.seedGovernance.heldTrainingSeeds],
        decision: "PERSISTENT_FRL_CLOSURE_RESULTS_REPORTABLE_WITH_NAMED_SCOPE_ONLY",
        claimBoundary: config.claims.allowed } : { ...shared, arms: identifiers, trainingSeeds: config.byzpgPort.trainingSeeds,
        exactByzpg: false, exactDecByzpg: false, authorValidated: false,
        decision: "BYZPG_FAITHFUL_CHARON_PORT_HELD_RESULTS_REPORTABLE_WITH_EXPLICIT_SCOPE",
        claimBoundary: "Faithful CHARON-domain algorithmic port only; not an exact or author-validated published comparator." };
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(gate, null, 2));
    fs.writeFileSync(path.join(outputDir, "complete.json"), JSON.stringify({ schemaVersion: 1, complete: true,
        kind, runId, rows: completeRows, summaries: summaries.length, decision: gate.decision }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: `review-frl-${kind}-merged-held-evaluation`,
        seed: `${gate.trainingSeeds.join("-")}|${gate.evaluationSeeds.join("-")}`,
        config: { configPath, shardRunIds, commonWorkloadNamespace: gate.commonWorkloadNamespace },
        files: ["paired-held-evaluation.csv", "condition-summary.csv", "gate.json", "complete.json"] });
    console.log(`${kind} held-evaluation merge written to ${outputDir}`);
    console.log(`  Rows: ${completeRows}; summaries: ${summaries.length}`);
    console.log(`  Decision: ${gate.decision}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
module.exports = { combineCsv };
