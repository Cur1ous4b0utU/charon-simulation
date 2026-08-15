#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const seedrandom = require("seedrandom");
const { argValue, writeRunManifest } = require("./lib/experiment");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase6-gate-triage-v1.json");
const ACTOR_DECISION = "PHASE6_GATE_TRIAGE_ACTOR_COMPLETE_AWAIT_ANALYSIS";
const DECISION = "PHASE6_GATE_TRIAGE_COMPLETE_RESULTS_REPORTABLE";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function percentile(sorted, probability) {
    if (!sorted.length) return NaN;
    const position = (sorted.length - 1) * probability;
    const low = Math.floor(position); const high = Math.ceil(position);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}
function parseCsv(file) {
    const text = fs.readFileSync(file, "utf8").trim();
    if (!text) return [];
    const lines = text.split(/\r?\n/); const columns = lines.shift().split(",");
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
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temporary, file);
}
function workloadKey(row) { return `${row.schedule_family}|${row.relay_profile}|${row.ood_cell}`; }

function buildHierarchy(rows, variant, endpoint) {
    const output = new Map();
    for (const row of rows.filter(item => item.variant === variant)) {
        const actor = String(row.actor_seed); const seed = String(row.evaluation_seed);
        if (!output.has(actor)) output.set(actor, new Map());
        if (!output.get(actor).has(seed)) output.get(actor).set(seed, new Map());
        const key = workloadKey(row); const value = Number(row[endpoint]);
        if (!Number.isFinite(value) || output.get(actor).get(seed).has(key)) {
            throw new Error(`Invalid or duplicate ${endpoint}: ${actor}/${seed}/${variant}/${key}`);
        }
        output.get(actor).get(seed).set(key, value);
    }
    return output;
}

function pairedHierarchy(left, right) {
    const output = new Map();
    for (const [actor, seedMap] of left) {
        if (!right.has(actor)) throw new Error(`Missing paired actor ${actor}`);
        const pairedSeeds = new Map();
        for (const [seed, cells] of seedMap) {
            const other = right.get(actor).get(seed);
            if (!other || other.size !== cells.size) throw new Error(`Missing paired seed ${actor}/${seed}`);
            const pairedCells = new Map();
            for (const [key, value] of cells) {
                if (!other.has(key)) throw new Error(`Missing paired cell ${actor}/${seed}/${key}`);
                pairedCells.set(key, value - other.get(key));
            }
            pairedSeeds.set(seed, pairedCells);
        }
        output.set(actor, pairedSeeds);
    }
    return output;
}

function hierarchicalBootstrap(hierarchy, { replicates, seed: bootstrapSeed }, label) {
    const actors = [...hierarchy.keys()].sort((a, b) => Number(a) - Number(b));
    if (!actors.length) throw new Error(`Empty hierarchy for ${label}`);
    const rng = seedrandom(`${bootstrapSeed}:${label}`); const estimates = [];
    const actorObserved = actors.map(actor => mean([...hierarchy.get(actor).values()]
        .map(cells => mean([...cells.values()]))));
    for (let replicate = 0; replicate < replicates; replicate++) {
        const actorMeans = [];
        for (let a = 0; a < actors.length; a++) {
            const actor = actors[Math.floor(rng() * actors.length)];
            const seedEntries = [...hierarchy.get(actor).entries()]; const seedMeans = [];
            for (let s = 0; s < seedEntries.length; s++) {
                const [, cells] = seedEntries[Math.floor(rng() * seedEntries.length)];
                const values = [...cells.values()]; let sum = 0;
                for (let c = 0; c < values.length; c++) sum += values[Math.floor(rng() * values.length)];
                seedMeans.push(sum / values.length);
            }
            actorMeans.push(mean(seedMeans));
        }
        estimates.push(mean(actorMeans));
    }
    estimates.sort((a, b) => a - b);
    return { estimate: mean(actorObserved), ci95Low: percentile(estimates, 0.025),
        ci95High: percentile(estimates, 0.975), replicates };
}

function tailMean(values, fraction, lower) {
    const sorted = [...values].sort((a, b) => a - b);
    const count = Math.max(1, Math.ceil(sorted.length * fraction));
    return mean(lower ? sorted.slice(0, count) : sorted.slice(-count));
}

function buildTailHierarchy(rows, variant, endpoint, fraction, lower) {
    const base = buildHierarchy(rows, variant, endpoint); const output = new Map();
    for (const [actor, seedMap] of base) {
        const tails = new Map();
        for (const [seed, cells] of seedMap) {
            tails.set(seed, new Map([[`tail-${fraction}`, tailMean([...cells.values()], fraction, lower)]]));
        }
        output.set(actor, tails);
    }
    return output;
}

function intervalRow(rows, variant, endpoint, config) {
    return { variant, endpoint, ...hierarchicalBootstrap(buildHierarchy(rows, variant, endpoint),
        config.analysis.bootstrap, `variant:${variant}:${endpoint}`) };
}
function contrastRow(rows, left, right, endpoint, config, extra = {}) {
    const hierarchy = pairedHierarchy(buildHierarchy(rows, left, endpoint), buildHierarchy(rows, right, endpoint));
    return { left, right, contrast: `${left}_minus_${right}`, endpoint, ...extra,
        ...hierarchicalBootstrap(hierarchy, config.analysis.bootstrap, `contrast:${left}:${right}:${endpoint}`) };
}
function tailContrastRow(rows, left, right, endpoint, fraction, lower, config) {
    const leftMap = buildTailHierarchy(rows, left, endpoint, fraction, lower);
    const rightMap = buildTailHierarchy(rows, right, endpoint, fraction, lower);
    return { left, right, contrast: `${left}_minus_${right}`,
        endpoint: `${lower ? "lower" : "upper"}_tail_${Math.round(fraction * 100)}pct_${endpoint}`,
        fraction, ...hierarchicalBootstrap(pairedHierarchy(leftMap, rightMap), config.analysis.bootstrap,
            `tail:${left}:${right}:${endpoint}:${fraction}:${lower}`) };
}

function analyzeRows(rows, config) {
    const variants = config.variants.map(row => row.id);
    const endpoints = ["constrained_utility", "aggregate_operational_violation", "failure_rate",
        "unserved_rate", "rejection_rate", "harmful_acceptance_rate",
        "material_harmful_acceptance_rate", "beneficial_rejection_rate",
        "mean_accepted_movement_l1", "catastrophic_episode"];
    const summaries = variants.flatMap(variant => endpoints.map(endpoint => intervalRow(rows, variant, endpoint, config)));
    const pairs = [["current_gate", "no_gate"], ["explicit_hold", "current_gate"],
        ["explicit_hold", "no_gate"]];
    const contrasts = pairs.flatMap(([left, right]) => endpoints.map(endpoint => contrastRow(rows,
        left, right, endpoint, config, { nonInferiorityMargin: endpoint === "constrained_utility"
            ? config.analysis.meanUtilityNonInferiorityMargin : "" })));
    const tails = [];
    for (const [left, right] of pairs) for (const fraction of config.analysis.tailFractions) {
        tails.push(tailContrastRow(rows, left, right, "constrained_utility", fraction, true, config));
        tails.push(tailContrastRow(rows, left, right, "aggregate_operational_violation", fraction, false, config));
    }
    const find = (collection, pair, endpoint) => collection.find(row => row.contrast === pair && row.endpoint === endpoint);
    const currentPair = "current_gate_minus_no_gate";
    const currentUtility = find(contrasts, currentPair, "constrained_utility");
    const currentViolation = find(contrasts, currentPair, "aggregate_operational_violation");
    const currentCatastrophe = find(contrasts, currentPair, "catastrophic_episode");
    const currentLowerTails = tails.filter(row => row.contrast === currentPair && row.endpoint.includes("constrained_utility"));
    const currentUtilityNonInferior = currentUtility.ci95Low >= config.analysis.meanUtilityNonInferiorityMargin;
    const currentStrictRiskImprovement = currentViolation.ci95High < 0 || currentCatastrophe.ci95High < 0
        || currentLowerTails.some(row => row.ci95Low > 0);
    const currentGateNecessary = currentUtilityNonInferior && currentStrictRiskImprovement;
    const explicitPair = "explicit_hold_minus_current_gate";
    const explicitUtility = find(contrasts, explicitPair, "constrained_utility");
    const explicitViolation = find(contrasts, explicitPair, "aggregate_operational_violation");
    const explicitCatastrophe = find(contrasts, explicitPair, "catastrophic_episode");
    const explicitLowerTails = tails.filter(row => row.contrast === explicitPair && row.endpoint.includes("constrained_utility"));
    const explicitUtilityNonInferior = explicitUtility.ci95Low >= config.analysis.meanUtilityNonInferiorityMargin;
    const explicitNoWorseRisk = explicitViolation.ci95High <= 0 && explicitCatastrophe.ci95High <= 0;
    const explicitStrictImprovement = explicitUtility.ci95Low > 0 || explicitViolation.ci95High < 0
        || explicitCatastrophe.ci95High < 0 || explicitLowerTails.some(row => row.ci95Low > 0);
    const explicitHoldDominates = explicitUtilityNonInferior && explicitNoWorseRisk && explicitStrictImprovement;
    const conclusion = explicitHoldDominates ? "EXPLICIT_HOLD_DOMINATES_CURRENT_GATE"
        : currentGateNecessary ? "CURRENT_GATE_HAS_COMPENSATING_EMPIRICAL_RISK_BENEFIT"
            : "CURRENT_GATE_NOT_NECESSARY_NEGATIVE_ABLATION";
    return { summaries, contrasts, tails, triage: { currentUtilityNonInferior,
        currentStrictRiskImprovement, currentGateNecessary, explicitUtilityNonInferior,
        explicitNoWorseRisk, explicitStrictImprovement, explicitHoldDominates, conclusion } };
}

function validateActorGate(gate, actor, config) {
    if (gate.protocolVersion !== config.protocolVersion || gate.status !== "frozen-actor-gate-triage"
        || gate.actorSeed !== actor.seed || gate.actorSha256 !== actor.sha256
        || gate.decision !== ACTOR_DECISION || gate.validationSeedsTouched !== false
        || gate.finalSeedsTouched !== false) throw new Error(`Invalid Phase-6 actor gate ${actor.seed}`);
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const run = process.argv.includes("--run"); const resume = process.argv.includes("--resume");
    const runId = String(argValue("run-id", config.output.summaryRunId));
    const inputRoot = path.join(ROOT, "evidence", config.output.folder); const rows = [];
    for (const actor of config.frozenActors) {
        const actorDir = path.join(inputRoot, `${config.output.actorRunIdPrefix}-${actor.seed}`);
        const gateFile = path.join(actorDir, "gate.json"); const rowsFile = path.join(actorDir, "episode-outcomes.csv");
        if (!fs.existsSync(gateFile) || !fs.existsSync(rowsFile)) throw new Error(`Phase-6 actor ${actor.seed} is incomplete`);
        validateActorGate(readJson(gateFile), actor, config); rows.push(...parseCsv(rowsFile));
    }
    const expected = config.frozenActors.length * config.campaign.evaluationSeeds.length
        * config.campaign.scheduleFamilies.length * config.campaign.relayProfiles.length
        * config.campaign.oodCells.length * config.variants.length;
    if (rows.length !== expected) throw new Error(`Phase-6 row count ${rows.length} != ${expected}`);
    const analysis = analyzeRows(rows, config); const outputDir = path.join(inputRoot, runId);
    console.log("CHARON Phase-6 empirical gate-triage analysis preflight");
    console.log(`  Actors:      ${config.frozenActors.map(row => row.seed).join(",")}`);
    console.log(`  Rows:        ${rows.length}; bootstrap=${config.analysis.bootstrap.replicates}`);
    console.log(`  Variants:    ${config.variants.map(row => row.id).join(",")}`);
    console.log(`  Conclusion:  ${analysis.triage.conclusion}`);
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. No analysis was written (add --run)."); return; }
    if (fs.existsSync(path.join(outputDir, "complete.json")) && resume) {
        const complete = readJson(path.join(outputDir, "complete.json"));
        if (complete.decision !== DECISION) throw new Error("Existing Phase-6 summary is invalid");
        console.log(`Phase-6 summary already complete: ${outputDir}`); return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    writeCsv(path.join(outputDir, "variant-endpoints.csv"), analysis.summaries);
    writeCsv(path.join(outputDir, "paired-contrasts.csv"), analysis.contrasts);
    writeCsv(path.join(outputDir, "paired-tail-contrasts.csv"), analysis.tails);
    atomicJson(path.join(outputDir, "analysis.json"), { schemaVersion: 1, config, rows: rows.length, ...analysis });
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        status: "multiactor-empirical-gate-triage", predeclarationCommit: "d73dbd8",
        actorSeeds: config.frozenActors.map(row => row.seed), evaluationSeeds: config.campaign.evaluationSeeds,
        validationSeedsTouched: false, finalSeedsTouched: false, formalSafetyGuarantee: false,
        analysis, decision: DECISION };
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId, decision: DECISION, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-phase6-gate-triage-summary",
        seed: config.analysis.bootstrap.seed, config, files: ["variant-endpoints.csv", "paired-contrasts.csv",
            "paired-tail-contrasts.csv", "analysis.json", "gate.json", "complete.json"] });
    console.log(`Phase-6 gate-triage evidence written to ${outputDir}`);
    for (const variant of config.variants.map(row => row.id)) {
        const utility = analysis.summaries.find(row => row.variant === variant && row.endpoint === "constrained_utility");
        const violation = analysis.summaries.find(row => row.variant === variant && row.endpoint === "aggregate_operational_violation");
        console.log(`  ${variant}: utility=${utility.estimate.toFixed(6)}; violation=${violation.estimate.toFixed(6)}`);
    }
    console.log(`  Conclusion: ${analysis.triage.conclusion}`);
    console.log(`  Decision:   ${DECISION}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { buildHierarchy, pairedHierarchy, hierarchicalBootstrap, tailMean,
    buildTailHierarchy, analyzeRows, validateActorGate };
