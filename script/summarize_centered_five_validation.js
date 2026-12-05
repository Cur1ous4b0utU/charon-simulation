"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const runId = "centered-five-validation-composite-01";
const output = path.join(ROOT, "evidence", "centered-five-validation", runId);
const sources = {
    baselines: "evidence/centered-five-validation/centered-five-independent-baseline-validation-01/gate.json",
    ood: "evidence/centered-five-validation/centered-five-safe-gate-ood-validation-01/summary.json",
    byzantine: "evidence/centered-five-validation/centered-five-geometric-feedback-validation-01/gate.json"
};
function read(relative) { return JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8")); }
function sha(relative) { return crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, relative))).digest("hex"); }

function main() {
    const missing = Object.entries(sources).filter(([, file]) => !fs.existsSync(path.join(ROOT, file)));
    console.log("CHARON centered-five composite validation review");
    if (missing.length) {
        console.log(`  Waiting: ${missing.map(([name]) => name).join(", ")}`);
        console.log("Composite review deferred until all three one-time validation arms complete.");
        return;
    }
    const baselines = read(sources.baselines); const ood = read(sources.ood);
    const byzantine = read(sources.byzantine);
    const allowedClassifications = new Set(["CHARON_SUPERIOR", "CHARON_NONINFERIOR_NOT_SUPERIOR"]);
    const criteria = {
        independentBaselinesValid: baselines.decision
            === "CENTERED_FIVE_VALIDATION_BASELINES_VALID_RESULTS_REPORTABLE",
        independentBaselinesNonInferior: baselines.baselineReports.every(row =>
            allowedClassifications.has(row.utilityClassification)),
        calibratedOodThresholdsMet: ood.empiricalThresholdsMet === true,
        byzantineFeedbackValidationPassed: byzantine.decision
            === "CENTERED_FIVE_VALIDATION_PASS_ADVANCE_TO_LOCKED_FINAL_REVIEW",
        validationSeedsTouched: baselines.validationSeedsTouched === true
            && ood.validationSeedsTouched === true && byzantine.validationSeedsTouched === true,
        finalSeedsUntouched: baselines.finalSeedsTouched === false
            && ood.finalSeedsTouched === false && byzantine.finalSeedsTouched === false
    };
    const passed = Object.values(criteria).every(Boolean);
    const report = {
        schemaVersion: 1,
        protocolVersion: "centered-five-composite-validation-v1",
        runId,
        createdAtUtc: new Date().toISOString(),
        criteria,
        sources: Object.fromEntries(Object.entries(sources).map(([name, file]) =>
            [name, { path: file, sha256: sha(file) }])),
        decision: passed
            ? "CENTERED_FIVE_VALIDATION_PASS_AUTHORIZE_LOCKED_FINAL_REVIEW"
            : "CENTERED_FIVE_VALIDATION_FAIL_FREEZE_NEGATIVE_RESULT_NO_RETUNING",
        validationSeeds: Array.from({ length: 20 }, (_, index) => 901 + index),
        finalSeeds: Array.from({ length: 20 }, (_, index) => 921 + index),
        noRetuningAfterValidation: true,
        claimBoundaries: [
            "Validation outcomes are frozen and may not be used to tune the architecture or thresholds.",
            "Formal safe-RL guarantees are not claimed.",
            "ByzPG-inspired is an engineering comparator, not an exact reproduction.",
            "Final seeds remain unavailable until a separate advancement review."
        ]
    };
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, "gate.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(`Composite validation evidence written to ${output}`);
    console.log(`  Decision: ${report.decision}`);
}
main();
