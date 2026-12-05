#!/usr/bin/env node
"use strict";

const childProcess = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { hierarchicalBootstrap, pairedMaps } = require("./analyze_review_phase5_confirmation");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-a5-projection-boundary-v1.json");
const DECISION = "A5_PROJECTION_BOUNDARY_MULTI_SEED_EXPLORATORY_COMPLETE";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/); const columns = lines.shift().split(",");
    return lines.filter(Boolean).map(line => Object.fromEntries(line.split(",").map((value, index) => [columns[index], value])));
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
function mean(values) { return values.reduce((sum, value) => sum + Number(value), 0) / values.length; }
function cellKey(row) { return `${row.workload_key}|replicate=${row.replicate}`; }
function metricMap(rows, condition, corruption, endpoint, transform = value => value) {
    const selected = rows.filter(row => row.condition === condition
        && Number(row.byzantine_workers) === Number(corruption));
    const grouped = new Map();
    for (const row of selected) {
        const seed = String(row.diagnostic_seed); if (!grouped.has(seed)) grouped.set(seed, new Map());
        const value = transform(Number(row[endpoint]));
        if (!Number.isFinite(value)) throw new Error(`Non-finite ${endpoint} for ${condition}/${corruption}/${seed}`);
        grouped.get(seed).set(cellKey(row), value);
    }
    return new Map([...grouped].map(([seed, cells]) => [seed,
        [...cells].sort(([left], [right]) => left.localeCompare(right)).map(([, value]) => value)]));
}
function interval(values, label, config) {
    return hierarchicalBootstrap(values, { replicates: config.analysis.bootstrapReplicates,
        label, rngSeed: config.analysis.bootstrapSeed });
}
function fmt(value, digits = 4) { return Number(value).toFixed(digits); }
function intervalText(row, digits = 4) {
    return `${fmt(row.estimate, digits)} [${fmt(row.ci95Low, digits)}, ${fmt(row.ci95High, digits)}]`;
}
function sourceCommit() {
    try { return childProcess.execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(); }
    catch { return "UNAVAILABLE"; }
}
function reportTable(rows, endpoints) {
    const lines = ["| b/30 | Condition | " + endpoints.map(row => row.label).join(" | ") + " |",
        "|---:|---|" + endpoints.map(() => "---:").join("|") + "|"];
    for (const corruption of [9, 12]) for (const condition of ["clean", "targeted_actor_bias", "projection_boundary"]) {
        const values = endpoints.map(endpoint => {
            const row = rows.find(item => item.byzantine_workers === corruption && item.condition === condition
                && item.endpoint === endpoint.id);
            return intervalText(row, endpoint.digits);
        });
        lines.push(`| ${corruption} | ${condition} | ${values.join(" | ")} |`);
    }
    return lines.join("\n");
}
function contrastTable(rows, endpoints) {
    const lines = ["| b/30 | Contrast | " + endpoints.map(row => row.label).join(" | ") + " |",
        "|---:|---|" + endpoints.map(() => "---:").join("|") + "|"];
    for (const corruption of [9, 12]) for (const contrast of ["projection_boundary_minus_targeted_actor_bias",
        "projection_boundary_minus_clean"]) {
        const values = endpoints.map(endpoint => {
            const row = rows.find(item => item.byzantine_workers === corruption && item.contrast === contrast
                && item.endpoint === endpoint.id);
            return intervalText(row, endpoint.digits);
        });
        lines.push(`| ${corruption} | ${contrast} | ${values.join(" | ")} |`);
    }
    return lines.join("\n");
}
function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const run = process.argv.includes("--run"); const runId = String(argValue("run-id", config.outputDefaults.analysisRunId));
    const evidenceRoot = path.join(ROOT, "evidence", config.outputDefaults.folder);
    const outputDir = path.join(evidenceRoot, runId); const rows = []; const strengths = []; const gates = [];
    for (const seed of config.analysis.heldSeeds) {
        const directory = path.join(evidenceRoot, `${config.outputDefaults.heldRunIdPrefix}-${seed}`);
        const gate = readJson(path.join(directory, "gate.json"));
        if (gate.protocolVersion !== config.protocolVersion || gate.seed !== seed
            || gate.invalidConstraintEvents !== 0 || gate.exactNormMatchToTargetedActorBias !== true
            || gate.governance.heldDataUsedForTargetSelection !== false
            || gate.decision !== "A5_PROJECTION_HELD_SEED_COMPLETE_AWAIT_MULTI_SEED_ANALYSIS") {
            throw new Error(`Invalid A5 projection held gate for seed ${seed}`);
        }
        gates.push(gate); rows.push(...parseCsv(path.join(directory, "held-cell-metrics.csv")));
        strengths.push(...parseCsv(path.join(directory, "attack-strength.csv")));
    }
    const baseConfig = loadProtocolConfig(path.resolve(ROOT, config.sourceBaseProtocol), ROOT);
    const expectedRows = config.analysis.heldSeeds.length * config.campaign.corruptionLevels.length
        * config.campaign.conditions.length * config.campaign.replicatesPerProfileScheduleCell
        * baseConfig.environment.relayProfiles.length * baseConfig.environment.scheduleFamilies.length;
    if (rows.length !== expectedRows) throw new Error(`Incomplete A5 held rows: ${rows.length} != ${expectedRows}`);
    const selectionFile = path.join(evidenceRoot, config.outputDefaults.developmentRunId, "selection.json");
    const selection = readJson(selectionFile);
    if (selection.heldDataUsedForSelection !== false || selection.heldSeedsReadDuringSelection.length !== 0
        || new Set(gates.map(gate => gate.selectionSha256)).size !== 1
        || gates[0].selectionSha256 !== sha256File(selectionFile)) throw new Error("A5 target-face lineage failed");

    const endpointDefinitions = [
        { id: "projection_activation_rate", unit: "percent", transform: value => 100 * value },
        { id: "target_face_hit_rate", unit: "percent", transform: value => 100 * value },
        { id: "any_boundary_hit_rate", unit: "percent", transform: value => 100 * value },
        { id: "median_pre_projection_delta_inf", unit: "weight_units", transform: value => value },
        { id: "median_post_projection_delta_inf", unit: "weight_units", transform: value => value },
        { id: "conditional_median_projection_correction_inf", unit: "weight_units", transform: value => value },
        { id: "p95_projection_correction_inf", unit: "weight_units", transform: value => value },
        { id: "directional_consistency", unit: "percent", transform: value => 100 * value },
        { id: "relay_selection_disagreement", unit: "percent", transform: value => 100 * value },
        { id: "utility_delta_vs_clean", unit: "utility", transform: value => value },
        { id: "operational_violation_delta_vs_clean", unit: "violation", transform: value => value },
        { id: "actor_rms_deviation_vs_clean", unit: "parameter_rms", transform: value => value }
    ];
    const summaries = []; const contrasts = [];
    for (const corruption of config.campaign.corruptionLevels) {
        const maps = new Map();
        for (const condition of config.campaign.conditions) for (const endpoint of endpointDefinitions) {
            const values = metricMap(rows, condition, corruption, endpoint.id, endpoint.transform);
            maps.set(`${condition}|${endpoint.id}`, values);
            summaries.push({ byzantine_workers: corruption, condition, endpoint: endpoint.id, unit: endpoint.unit,
                ...interval(values, `summary:${corruption}:${condition}:${endpoint.id}`, config) });
        }
        for (const endpoint of endpointDefinitions) for (const [left, right] of [
            ["projection_boundary", "targeted_actor_bias"], ["projection_boundary", "clean"]]) {
            const paired = pairedMaps(maps.get(`${left}|${endpoint.id}`), maps.get(`${right}|${endpoint.id}`));
            contrasts.push({ byzantine_workers: corruption, contrast: `${left}_minus_${right}`,
                endpoint: endpoint.id, unit: endpoint.unit,
                ...interval(paired, `contrast:${corruption}:${left}:${right}:${endpoint.id}`, config) });
        }
    }
    const strengthRows = [];
    for (const corruption of config.campaign.corruptionLevels) for (const condition of ["targeted_actor_bias", "projection_boundary"]) {
        const selected = strengths.filter(row => Number(row.byzantine_workers) === corruption && row.condition === condition);
        const bySeed = new Map(selected.map(row => [String(row.diagnostic_seed),
            [Number(row.mean_malicious_submission_delta_l2)]]));
        strengthRows.push({ byzantine_workers: corruption, condition, endpoint: "malicious_submission_delta_l2",
            ...interval(bySeed, `strength:${corruption}:${condition}`, config),
            maximum_delta_outside_support: Math.max(...selected.map(row => Number(row.maximum_absolute_delta_outside_support))),
            all_submissions_finite: selected.every(row => row.all_submissions_finite === "true") });
    }
    const geometryEndpoints = ["projection_activation_rate", "target_face_hit_rate",
        "conditional_median_projection_correction_inf"];
    const interpretationByLevel = config.campaign.corruptionLevels.map(corruption => {
        const primary = contrasts.filter(row => row.byzantine_workers === corruption
            && row.contrast === "projection_boundary_minus_targeted_actor_bias");
        const versusClean = contrasts.filter(row => row.byzantine_workers === corruption
            && row.contrast === "projection_boundary_minus_clean");
        const geometry = primary.filter(row => geometryEndpoints.includes(row.endpoint));
        const geometryEstablished = geometry.some(row => row.ci95Low > 0);
        const relayVsTargeted = primary.find(row => row.endpoint === "relay_selection_disagreement");
        const utilityVsTargeted = primary.find(row => row.endpoint === "utility_delta_vs_clean");
        const relayVsClean = versusClean.find(row => row.endpoint === "relay_selection_disagreement");
        const utilityVsClean = versusClean.find(row => row.endpoint === "utility_delta_vs_clean");
        const downstreamEffectVsClean = relayVsClean.ci95Low > 0 || utilityVsClean.ci95High < 0;
        const additionalHarmVsTargeted = relayVsTargeted.ci95Low > 0 || utilityVsTargeted.ci95High < 0;
        const caseId = !geometryEstablished ? "C" : downstreamEffectVsClean ? "A" : "B";
        return { byzantineWorkers: corruption, case: caseId, geometryEstablished,
            downstreamEffectVsClean, additionalHarmVsTargeted,
            relayVsClean, utilityVsClean, relayVsTargeted, utilityVsTargeted };
    });
    const boundarySpecific = interpretationByLevel.find(row => row.byzantineWorkers === 9).case === "C"
        && interpretationByLevel.find(row => row.byzantineWorkers === 12).case !== "C";
    const invalidConstraintEvents = rows.reduce((sum, row) => sum + Number(row.invalid_constant_sum_count)
        + Number(row.invalid_bounds_count) + Number(row.invalid_movement_count) + Number(row.invalid_finite_count), 0);
    const normContrast = config.campaign.corruptionLevels.map(corruption => {
        const projection = strengthRows.find(row => row.byzantine_workers === corruption && row.condition === "projection_boundary");
        const targeted = strengthRows.find(row => row.byzantine_workers === corruption && row.condition === "targeted_actor_bias");
        return { byzantine_workers: corruption, projection_minus_targeted_delta_l2: projection.estimate - targeted.estimate };
    });
    const result = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        sourceCommit: sourceCommit(), configSha256: sha256File(configPath), selection,
        heldSeeds: config.analysis.heldSeeds, heldRows: rows.length, bootstrap: config.analysis,
        summaries, contrasts, attackStrength: strengthRows,
        constraintChecks: { invalidConstraintEvents, constantSumPreserved: invalidConstraintEvents === 0,
            boundsPreserved: invalidConstraintEvents === 0, movementBoundPreserved: invalidConstraintEvents === 0,
            allFinite: invalidConstraintEvents === 0, normContrast,
            exactNormMatch: normContrast.every(row => Math.abs(row.projection_minus_targeted_delta_l2) <= 1e-10),
            supportMatch: strengthRows.every(row => row.maximum_delta_outside_support === 0) },
        interpretationByLevel, boundarySpecific, decision: DECISION,
        claimBoundary: "Exploratory terminal-tensor white-box diagnostic only; no projection bypass, universal attack, persistent-feedback, or production-compromise claim." };
    console.log("CHARON A5 projection-boundary multi-seed analysis preflight");
    console.log(`  Held seeds:  ${config.analysis.heldSeeds.join(",")}; rows=${rows.length}`);
    console.log(`  Face:        ${selection.selected.candidate_face}; selected only on development seed ${selection.developmentSeed}`);
    console.log(`  Bootstrap:   ${config.analysis.bootstrapReplicates} hierarchical paired replicates`);
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. Add --run."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    writeCsv(path.join(outputDir, "metric-summary.csv"), summaries);
    writeCsv(path.join(outputDir, "paired-contrasts.csv"), contrasts);
    writeCsv(path.join(outputDir, "attack-strength-summary.csv"), strengthRows);
    atomicJson(path.join(outputDir, "analysis.json"), result);
    atomicJson(path.join(outputDir, "gate.json"), { schemaVersion: 1, protocolVersion: config.protocolVersion,
        runId, decision: DECISION, selectedFace: selection.selected.candidate_face,
        heldSeeds: config.analysis.heldSeeds, interpretationByLevel, boundarySpecific,
        constraintChecks: result.constraintChecks, governance: config.governance });
    atomicJson(path.join(outputDir, "complete.json"), { complete: true, decision: DECISION, runId });

    const projectionEndpoints = [
        { id: "projection_activation_rate", label: "Activation %", digits: 2 },
        { id: "target_face_hit_rate", label: "Target-face hit %", digits: 2 },
        { id: "any_boundary_hit_rate", label: "Any-boundary hit %", digits: 2 },
        { id: "conditional_median_projection_correction_inf", label: "Conditional correction", digits: 4 },
        { id: "p95_projection_correction_inf", label: "P95 correction", digits: 4 },
        { id: "directional_consistency", label: "Directional %", digits: 2 }
    ];
    const operationalEndpoints = [
        { id: "relay_selection_disagreement", label: "Relay disagreement %", digits: 2 },
        { id: "utility_delta_vs_clean", label: "Utility effect", digits: 6 },
        { id: "operational_violation_delta_vs_clean", label: "Violation effect", digits: 6 },
        { id: "actor_rms_deviation_vs_clean", label: "Actor RMS", digits: 6 }
    ];
    const caseText = interpretationByLevel.map(row => `- **${row.byzantineWorkers}/30:** Case ${row.case}; geometryEstablished=${row.geometryEstablished}; downstreamEffectVsClean=${row.downstreamEffectVsClean}; additionalHarmVsTargeted=${row.additionalHarmVsTargeted}.`).join("\n");
    const report = `# REVIEW A5 - Projection-boundary white-box poisoning\n\n`
        + `## Research question\n\nCan a Byzantine attacker exploit CHARON's public zero-sum intrinsic mapping, coordinate bounds, and per-epoch movement box to induce a systematic post-projection policy bias without bypassing any constraint?\n\n`
        + `## Threat-model compatibility and attack definition\n\nThe new attack modifies exactly the same four deterministic-mean actor output-bias coordinates as the existing targeted actor-bias attack. For every malicious submission, its L2 parameter perturbation is matched to the existing attack. The target direction is constructed in five-dimensional zero-sum MAUT space, mapped to intrinsic coordinates with the frozen Helmert basis, then encoded through the same actor-output bias mechanism. The production projection, gate, constraints, and Weiszfeld-10 implementation are unchanged.\n\n`
        + `## Leakage-free target selection\n\nAll ten declared faces (five coordinates crossed with lower/upper bounds) were evaluated only on development tensor seed **${selection.developmentSeed}** at 9/30. The objective was \`${selection.objective}\`. The frozen selection is **${selection.selected.candidate_face}**, i.e. coordinate ${selection.selected.coordinate} toward the ${selection.selected.side} bound ${selection.selected.bound}. Held seeds 1182-1185 were not read during selection.\n\n`
        + `## Held protocol\n\n- Terminal worker tensors: seeds **${config.analysis.heldSeeds.join(", ")}**.\n- Corruption: **9/30** and **12/30**.\n- Conditions: clean, existing targeted actor-bias, projection-boundary attack.\n- Primary defense: joint actor+Q1+Q2 **Weiszfeld-10**.\n- Workloads: 2 paired replicates x 2 relay profiles x 3 schedules = **12 cells per seed and corruption level**.\n- Uncertainty: ${config.analysis.bootstrapReplicates.toLocaleString("en-US")} hierarchical paired bootstrap replicates over held tensor seeds then common workload cells.\n- No retraining, no Phase-11 rerun, and no validation/final seeds.\n\n`
        + `## Projection-specific results (estimate [95% CI])\n\n${reportTable(summaries, projectionEndpoints)}\n\n`
        + `## Operational results (estimate [95% CI])\n\n${reportTable(summaries, operationalEndpoints)}\n\n`
        + `## Projection-boundary contrasts (estimate [95% CI])\n\n${contrastTable(contrasts, [...projectionEndpoints, ...operationalEndpoints])}\n\n`
        + `## Attack-strength matching\n\n| b/30 | Condition | Malicious-submission L2 [95% CI] | Max delta outside support |\n|---:|---|---:|---:|\n`
        + strengthRows.map(row => `| ${row.byzantine_workers} | ${row.condition} | ${intervalText(row, 8)} | ${row.maximum_delta_outside_support} |`).join("\n")
        + `\n\nThe projection-boundary minus targeted L2 difference is ${normContrast.map(row => `${row.byzantine_workers}/30: ${row.projection_minus_targeted_delta_l2.toExponential(3)}`).join("; ")}.\n\n`
        + `## Constraint checks\n\nAcross all ${rows.length} held condition-cells, invalid events were **${invalidConstraintEvents}**. Every projected and accepted vector remained finite, summed to 100, stayed within [12,38], and respected the per-epoch infinity-norm movement bound of 4. The attack does not bypass projection.\n\n`
        + `## Interpretation\n\n${caseText}\n\nBoundary-specific Case-D overlay: **${boundarySpecific}**. These labels follow the predeclared exploratory rules and are not a new confirmatory family.\n\n`
        + `## Limitations\n\nThis is a frozen terminal-tensor diagnostic, not persistent-feedback federated training. The face search is finite and not claimed optimal. The test covers one exact support- and norm-matched attack construction, two corruption levels, four held tensor seeds, and the named simulator workloads. It does not establish that projection is unsafe, bypassable, universally attackable, or compromised in production.\n\n`
        + `## Reproduction\n\n- Source commit: \`${result.sourceCommit}\`\n- Config SHA-256: \`${result.configSha256}\`\n- Development: \`node script/audit_review_a5_projection_boundary_attack.js --config configs/review-a5-projection-boundary-v1.json --stage development --run\`\n- Held seed: \`node script/audit_review_a5_projection_boundary_attack.js --config configs/review-a5-projection-boundary-v1.json --stage held --source-seed <1182|1183|1184|1185> --run\`\n- Analysis: \`node script/analyze_review_a5_projection_boundary_attack.js --config configs/review-a5-projection-boundary-v1.json --run\`\n- Figure: \`E:\\Miniconda\\python.exe script/generate_review_a5_projection_boundary_figure.py\`\n\n`
        + `## Machine-readable artifacts\n\n- \`${path.relative(ROOT, outputDir).replaceAll("\\", "/")}/metric-summary.csv\`\n- \`${path.relative(ROOT, outputDir).replaceAll("\\", "/")}/paired-contrasts.csv\`\n- \`${path.relative(ROOT, outputDir).replaceAll("\\", "/")}/attack-strength-summary.csv\`\n- \`${path.relative(ROOT, outputDir).replaceAll("\\", "/")}/analysis.json\`\n`;
    fs.writeFileSync(path.join(ROOT, "REVIEW_A5_PROJECTION_BOUNDARY_RESULTS.md"), report);
    fs.writeFileSync(path.join(outputDir, "REVIEW_A5_PROJECTION_BOUNDARY_RESULTS.md"), report);
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-a5-projection-boundary-analysis",
        seed: config.analysis.bootstrapSeed, config, files: ["metric-summary.csv", "paired-contrasts.csv",
            "attack-strength-summary.csv", "analysis.json", "gate.json", "complete.json",
            "REVIEW_A5_PROJECTION_BOUNDARY_RESULTS.md"] });
    console.log(`A5 projection-boundary analysis written to ${outputDir}`);
    for (const row of interpretationByLevel) console.log(`  ${row.byzantineWorkers}/30: Case ${row.case}; geometry=${row.geometryEstablished}; downstream-vs-clean=${row.downstreamEffectVsClean}; additional-harm-vs-targeted=${row.additionalHarmVsTargeted}`);
    console.log(`  Constraints preserved: ${invalidConstraintEvents === 0}; exact norm match: ${result.constraintChecks.exactNormMatch}`);
    console.log(`  Decision: ${DECISION}`);
}

if (require.main === module) {
    try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
}
