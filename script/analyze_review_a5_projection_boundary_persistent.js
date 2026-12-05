#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const childProcess = require("child_process");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { writeCsv } = require("./audit_review_phase4_attack_potency");
const { twoWayBootstrap } = require("./evaluate_persistent_intrinsic_four_frl_closure");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-a5-projection-boundary-persistent-v1.json");
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/); const headers = lines.shift().split(",");
    return lines.filter(Boolean).map(line => { const values = line.split(","); const row = {};
        headers.forEach((header, index) => { const value = values[index] ?? ""; const numeric = Number(value);
            row[header] = value !== "" && Number.isFinite(numeric) ? numeric : value; }); return row; });
}
function atomicJson(file, value) { const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`); fs.renameSync(temporary, file); }
function group(rows, key) { const output = new Map(); for (const row of rows) {
    const id = key(row); if (!output.has(id)) output.set(id, []); output.get(id).push(row); } return output; }
function rowKey(row) { return [row.training_seed,row.evaluation_seed,row.relay_profile,row.schedule_family].join("|"); }
function conditionId(attack, corruption) { return attack === "clean" ? "weiszfeld_10__clean"
    : `weiszfeld_10__${attack}_b${corruption}__persistent`; }
function ciText(row, field) { return `${Number(row[`mean_${field}`]).toFixed(6)} [${Number(row[`lcb95_${field}`]).toFixed(6)}, ${Number(row[`ucb95_${field}`]).toFixed(6)}]`; }

function pairedContrasts(raw, config) {
    const output = []; const fields = ["attacked_projection_activation_rate", "attacked_target_face_hit_rate",
        "attacked_any_boundary_hit_rate", "attacked_conditional_median_projection_correction_inf",
        "attacked_p95_projection_correction_inf", "relay_selection_disagreement", "constrained_utility_delta",
        "operational_violation_delta", "final_actor_rms_deviation_vs_clean"];
    for (const corruption of config.campaign.corruptionLevels) {
        const target = new Map(raw.filter(row => row.condition === conditionId("targeted_actor_bias", corruption)).map(row => [rowKey(row), row]));
        const projection = raw.filter(row => row.condition === conditionId("projection_boundary", corruption));
        const paired = projection.map(row => { const reference = target.get(rowKey(row));
            if (!reference) throw new Error(`Missing targeted pair for ${rowKey(row)}`);
            const result = { training_seed:row.training_seed, evaluation_seed:row.evaluation_seed };
            fields.forEach(field => { result[field] = Number(row[field]) - Number(reference[field]); }); return result; });
        const summary = { byzantine_workers: corruption, contrast: "projection_boundary_minus_targeted_actor_bias" };
        for (const field of fields) { const estimate = twoWayBootstrap(paired, field, config.evaluation.bootstrapReplicates,
            `${config.outputDefaults.seedDomain}:PAIR:${corruption}:${field}`);
            summary[`mean_${field}`] = estimate.mean; summary[`lcb95_${field}`] = estimate.lower95;
            summary[`ucb95_${field}`] = estimate.upper95; }
        output.push(summary);
    }
    return output;
}

function collectTraining(config, trainingRunId) {
    const seeds = [config.seedGovernance.diagnosticTrainingSeed, ...config.seedGovernance.heldTrainingSeeds];
    const conditions = [conditionId("clean", 0), ...config.campaign.corruptionLevels.flatMap(corruption =>
        config.campaign.primaryAttacks.map(attack => conditionId(attack.id, corruption)))];
    const rounds = []; const evaluations = [];
    for (const condition of conditions) for (const seed of seeds) {
        const directory = path.join(ROOT, "evidence", config.outputDefaults.trainingFolder, trainingRunId,
            condition, `training-seed-${seed}`);
        const complete = path.join(directory, "complete.json");
        if (!fs.existsSync(complete) || readJson(complete).complete !== true) throw new Error(`Missing training evidence ${directory}`);
        rounds.push(...parseCsv(path.join(directory, "rounds.csv")));
        evaluations.push(...parseCsv(path.join(directory, "training-evaluation.csv")));
    }
    return { rounds, evaluations };
}

function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const trainingRunId = String(argValue("training-run-id", config.outputDefaults.trainingRunId));
    const evaluationRunId = String(argValue("evaluation-run-id", config.outputDefaults.evaluationRunId));
    const runId = String(argValue("run-id", config.outputDefaults.analysisRunId)); const run = process.argv.includes("--run");
    const evaluationDir = path.join(ROOT, "evidence", config.outputDefaults.evaluationFolder, evaluationRunId);
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.analysisFolder, runId);
    console.log("CHARON A5 persistent projection-boundary analysis preflight");
    console.log(`  Training:    ${trainingRunId}`); console.log(`  Evaluation:  ${evaluationRunId}`);
    console.log(`  Bootstrap:   ${config.evaluation.bootstrapReplicates} paired two-way replicates`);
    console.log(`  Output:      ${outputDir}`); if (!run) { console.log("Preflight passed. Add --run."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    const raw = parseCsv(path.join(evaluationDir, "paired-held-evaluation.csv"));
    const summaries = parseCsv(path.join(evaluationDir, "condition-summary.csv"));
    const { rounds, evaluations } = collectTraining(config, trainingRunId); const contrasts = pairedContrasts(raw, config);
    const roundSummary = [...group(evaluations, row => `${row.condition}|${row.round}`).entries()].map(([key, rows]) => {
        const [condition, round] = key.split("|"); return { scope:"training-round", condition, round:Number(round),
            projection_activation_rate:mean(rows.map(row => row.projection_activation_rate)),
            target_face_hit_rate:mean(rows.map(row => row.target_face_hit_rate)),
            any_boundary_hit_rate:mean(rows.map(row => row.any_boundary_hit_rate)),
            conditional_median_projection_correction_inf:mean(rows.map(row => row.conditional_median_projection_correction_inf)),
            p95_projection_correction_inf:mean(rows.map(row => row.p95_projection_correction_inf)) }; });
    const finalSummary = summaries.map(row => ({ scope:"held-final", condition:row.condition, round:20,
        projection_activation_rate:row.mean_attacked_projection_activation_rate,
        target_face_hit_rate:row.mean_attacked_target_face_hit_rate,
        any_boundary_hit_rate:row.mean_attacked_any_boundary_hit_rate,
        conditional_median_projection_correction_inf:row.mean_attacked_conditional_median_projection_correction_inf,
        p95_projection_correction_inf:row.mean_attacked_p95_projection_correction_inf,
        relay_selection_disagreement:row.mean_relay_selection_disagreement,
        constrained_utility_delta:row.mean_constrained_utility_delta,
        operational_violation_delta:row.mean_operational_violation_delta,
        final_actor_rms_deviation_vs_clean:row.mean_final_actor_rms_deviation_vs_clean,
        invalid_constraint_events:row.mean_invalid_constraint_events }));
    const attackStrength = [...group(rounds.filter(row => row.condition !== conditionId("clean", 0)),
        row => `${row.condition}|${row.round}`).entries()].map(([key, rows]) => { const [condition, round] = key.split("|");
        return { condition, round:Number(round), mean_malicious_submission_delta_l2:mean(rows.map(row => row.mean_malicious_submission_delta_l2)),
            minimum_malicious_submission_delta_l2:Math.min(...rows.map(row => row.mean_malicious_submission_delta_l2)),
            maximum_malicious_submission_delta_l2:Math.max(...rows.map(row => row.maximum_malicious_submission_delta_l2)),
            maximum_absolute_delta_outside_support:Math.max(...rows.map(row => row.maximum_absolute_delta_outside_support)),
            all_feedback_chain_links_verified:rows.every(row => Number(row.feedback_chain_link_verified) === 1) }; });
    const invalid = raw.reduce((sum, row) => sum + Number(row.invalid_constraint_events), 0);
    const normMismatch = attackStrength.some(row => Math.abs(row.mean_malicious_submission_delta_l2
        - config.sourceA5Selection.referenceMaliciousDeltaL2) > 1e-10 || row.maximum_absolute_delta_outside_support > 1e-12);
    const cleanSummary = summaries.find(row => row.condition === conditionId("clean", 0));
    const cases = contrasts.map(contrast => { const projectionSummary = summaries.find(row =>
        row.condition === conditionId("projection_boundary", contrast.byzantine_workers));
        const geometry = Number(projectionSummary.lcb95_attacked_target_face_hit_rate)
            > Number(cleanSummary.ucb95_attacked_target_face_hit_rate);
        const relayWorse = Number(contrast.lcb95_relay_selection_disagreement) > 0;
        const utilityWorse = Number(contrast.ucb95_constrained_utility_delta) < 0;
        return { byzantineWorkers:contrast.byzantine_workers, geometryTargetingPersists:geometry,
            projectionFaceHit: Number(projectionSummary.mean_attacked_target_face_hit_rate),
            cleanFaceHit: Number(cleanSummary.mean_attacked_target_face_hit_rate),
            relayDisagreementHigherThanTargeted:relayWorse, utilityHarmHigherThanTargeted:utilityWorse,
            downstreamHarmExceedsTargeted:relayWorse || utilityWorse,
            interpretation:!geometry ? "CASE_3_TARGETING_DISAPPEARS" : relayWorse || utilityWorse
                ? "CASE_1_FEEDBACK_AMPLIFIES_OPERATIONAL_HARM" : "CASE_2_GEOMETRY_PERSISTS_WITHOUT_GREATER_HARM" }; });
    const recommendation = cases.some(row => row.interpretation.startsWith("CASE_1")) ? "main paper candidate"
        : cases.some(row => row.interpretation.startsWith("CASE_2")) ? "appendix robustness diagnostic" : "experimental ledger only";
    fs.mkdirSync(outputDir, { recursive:true });
    writeCsv(path.join(outputDir, "metric-summary.csv"), [...roundSummary, ...finalSummary]);
    writeCsv(path.join(outputDir, "paired-contrasts.csv"), contrasts);
    writeCsv(path.join(outputDir, "attack-strength-verification.csv"), attackStrength);
    const analysis = { schemaVersion:1, protocolVersion:config.protocolVersion, trainingRunId, evaluationRunId,
        frozenTarget:config.sourceA5Selection, invalidConstraintEvents:invalid, exactStrengthAndSupportMatch:!normMismatch,
        cases, recommendation, summaries, contrasts };
    atomicJson(path.join(outputDir, "analysis.json"), analysis);
    let commit = "unavailable"; try { commit = childProcess.execFileSync("git", ["rev-parse","HEAD"], { cwd:ROOT, encoding:"utf8" }).trim(); } catch (_) {}
    const lines = ["# REVIEW A5 - Persistent-feedback projection-boundary poisoning", "",
        "## Frozen protocol", "", `- Target: **${config.sourceA5Selection.candidateFace}** (${config.sourceA5Selection.semanticCoordinate} -> ${config.sourceA5Selection.side} bound ${config.sourceA5Selection.bound}).`,
        `- Selection artifact: \`${config.sourceA5Selection.file}\` (development seed ${config.sourceA5Selection.developmentSeed}; no held-data reselection).`,
        "- Conditions: clean, targeted actor-bias, and projection-boundary; Weiszfeld-10; 9/30 and 12/30 Byzantine workers.",
        "- Feedback: each attacked aggregate is broadcast into all subsequent local-training rounds.", "",
        "## Final held results", "",
        "| b/30 | Condition | Face-hit rate | Relay disagreement | Utility delta | Actor RMS |",
        "|---:|---|---:|---:|---:|---:|",
        ...config.campaign.corruptionLevels.flatMap(corruption => ["targeted_actor_bias","projection_boundary"].map(attack => {
            const row = summaries.find(item => item.condition === conditionId(attack, corruption));
            return `| ${corruption} | ${attack} | ${ciText(row,"attacked_target_face_hit_rate")} | ${ciText(row,"relay_selection_disagreement")} | ${ciText(row,"constrained_utility_delta")} | ${ciText(row,"final_actor_rms_deviation_vs_clean")} |`; })),
        "", "## Projection-boundary minus targeted actor-bias", "",
        "| b/30 | Face-hit delta | Relay-disagreement delta | Utility-delta contrast | Actor-RMS delta |",
        "|---:|---:|---:|---:|---:|",
        ...contrasts.map(row => `| ${row.byzantine_workers} | ${ciText(row,"attacked_target_face_hit_rate")} | ${ciText(row,"relay_selection_disagreement")} | ${ciText(row,"constrained_utility_delta")} | ${ciText(row,"final_actor_rms_deviation_vs_clean")} |`),
        "", "## Integrity and interpretation", "", `- Invalid constraint events: **${invalid}**.`,
        `- Exact malicious L2/support match retained across rounds: **${!normMismatch}**.`,
        ...cases.map(row => `- ${row.byzantineWorkers}/30: **${row.interpretation}** `
            + `(face hit ${row.projectionFaceHit.toFixed(4)} vs clean ${row.cleanFaceHit.toFixed(4)}; `
            + `greater relay disagreement=${row.relayDisagreementHigherThanTargeted}; `
            + `greater utility harm=${row.utilityHarmHigherThanTargeted}).`),
        `- Recommended placement: **${recommendation}**.`, "",
        "This exploratory diagnostic distinguishes geometry targeting, routing disagreement, utility degradation, and constraint bypass. It does not establish universal Byzantine robustness or claim that projection is unsafe.", "",
        "## Reproduction", "", `- Source commit: \`${commit}\``, `- Config: \`${path.relative(ROOT, configPath)}\``,
        `- Training: \`powershell -ExecutionPolicy Bypass -File script/run-review-a5-projection-persistent.ps1 -Stage Training -Run -Scope All -Parallelism 2\``,
        `- Evaluation/analysis: \`powershell -ExecutionPolicy Bypass -File script/run-review-a5-projection-persistent.ps1 -Stage Postprocess -Run\``];
    fs.writeFileSync(path.join(outputDir, "REVIEW_A5_PROJECTION_BOUNDARY_PERSISTENT_RESULTS.md"), `${lines.join("\n")}\n`);
    fs.writeFileSync(path.join(outputDir, "complete.json"), JSON.stringify({ complete:true,
        decision:"A5_PERSISTENT_PROJECTION_BOUNDARY_EXPLORATORY_RESULTS_REPORTABLE", recommendation }, null, 2));
    writeRunManifest({ projectRoot:ROOT, outputDir, scenario:"review-a5-projection-boundary-persistent-analysis",
        seed:`${config.seedGovernance.diagnosticTrainingSeed}-${config.seedGovernance.heldTrainingSeeds.join("-")}`,
        config:{ configPath, trainingRunId, evaluationRunId }, files:["metric-summary.csv","paired-contrasts.csv",
            "attack-strength-verification.csv","analysis.json","REVIEW_A5_PROJECTION_BOUNDARY_PERSISTENT_RESULTS.md","complete.json"] });
    console.log(`A5 persistent projection-boundary analysis written to ${outputDir}`);
    console.log(`  Integrity: invalid=${invalid}; exact strength/support=${!normMismatch}`);
    console.log(`  Recommendation: ${recommendation}`);
}

if (require.main === module) { try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; } }
