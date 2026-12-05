"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.resolve(__dirname, "..");
const RUN_ID = "centered-five-final-freeze-03";
const OUTPUT = path.join(ROOT, "evidence", "centered-five-final-freeze", RUN_ID);
function read(relative) { return JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/^\uFEFF/, "")); }
function sha(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function record(relative) {
    const file = path.join(ROOT, relative); if (!fs.existsSync(file)) throw new Error(`Missing final-freeze input ${relative}`);
    return { path: relative.replace(/\\/g, "/"), sha256: sha(file), bytes: fs.statSync(file).size };
}
function main() {
    const compositePath = "evidence/centered-five-validation/centered-five-validation-composite-01/gate.json";
    const baselinePath = "evidence/centered-five-validation/centered-five-independent-baseline-validation-01/gate.json";
    const oodPath = "evidence/centered-five-validation/centered-five-safe-gate-ood-validation-01/summary.json";
    const byzantinePath = "evidence/centered-five-validation/centered-five-geometric-feedback-validation-01/gate.json";
    const composite = read(compositePath); const baseline = read(baselinePath);
    const ood = read(oodPath); const byzantine = read(byzantinePath);
    if (composite.decision !== "CENTERED_FIVE_VALIDATION_PASS_AUTHORIZE_LOCKED_FINAL_REVIEW"
        || baseline.decision !== "CENTERED_FIVE_VALIDATION_BASELINES_VALID_RESULTS_REPORTABLE"
        || ood.decision !== "POST_FINAL_CALIBRATED_GATE_MEETS_EMPIRICAL_THRESHOLDS"
        || byzantine.decision !== "CENTERED_FIVE_VALIDATION_PASS_ADVANCE_TO_LOCKED_FINAL_REVIEW"
        || baseline.finalSeedsTouched !== false || ood.finalSeedsTouched !== false
        || byzantine.finalSeedsTouched !== false) {
        throw new Error("Validation chain does not authorize a locked final evaluation");
    }
    const inputs = [
        "evidence/centered-five-validation-freeze/centered-five-validation-freeze-01/freeze.json",
        compositePath, baselinePath, oodPath, byzantinePath,
        "configs/centered-five-independent-baseline-validation-v1.json",
        "configs/centered-five-safe-gate-ood-validation-v1.json",
        "configs/centered-five-geometric-feedback-validation-v1.json",
        "script/evaluate_centered_five_independent_baselines.js",
        "script/audit_post_final_safe_gate_ood.js",
        "script/evaluate_v291_feedback_byzantine.js",
        "script/run-centered-five-final.ps1",
        "script/summarize_centered_five_final.js"
    ];
    const report = {
        schemaVersion: 1,
        protocolVersion: "centered-five-final-freeze-v1",
        runId: RUN_ID,
        createdAtUtc: new Date().toISOString(),
        validationSeeds: Array.from({ length: 20 }, (_, index) => 901 + index),
        finalSeeds: Array.from({ length: 20 }, (_, index) => 921 + index),
        architectureAndThresholdsFrozen: true,
        validationOutcomesFrozen: true,
        noRetuningOrModelSelectionAfterValidation: true,
        frozenFiles: inputs.map(record),
        decision: "CENTERED_FIVE_FINAL_FREEZE_AUTHORIZE_ONE_TIME_FINAL_EVALUATION",
        claimBoundaries: composite.claimBoundaries
    };
    fs.mkdirSync(OUTPUT, { recursive: true });
    const target = path.join(OUTPUT, "freeze.json");
    if (fs.existsSync(target)) throw new Error(`Final freeze already exists and is immutable: ${target}`);
    fs.writeFileSync(target, JSON.stringify(report, null, 2) + "\n");
    fs.writeFileSync(path.join(OUTPUT, "SHA256SUMS.json"), JSON.stringify({
        files: [{ path: "freeze.json", sha256: sha(target) }]
    }, null, 2) + "\n");
    console.log(`Centered-five final freeze written to ${OUTPUT}`);
    console.log(`  Frozen files: ${report.frozenFiles.length}`);
    console.log(`  Decision: ${report.decision}`);
}
main();
