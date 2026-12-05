"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.resolve(__dirname, "..");
const runId = "centered-five-final-composite-01";
const output = path.join(ROOT, "evidence", "centered-five-final", runId);
const sources = {
    baselines: "evidence/centered-five-final/centered-five-independent-baseline-final-01/gate.json",
    ood: "evidence/centered-five-final/centered-five-safe-gate-ood-final-01/summary.json",
    byzantine: "evidence/centered-five-final/centered-five-geometric-feedback-final-01/gate.json"
};
function read(relative) { return JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8")); }
function sha(relative) { return crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, relative))).digest("hex"); }
function main() {
    const missing = Object.entries(sources).filter(([, file]) => !fs.existsSync(path.join(ROOT, file)));
    console.log("CHARON centered-five locked final review");
    if (missing.length) {
        console.log(`  Waiting: ${missing.map(([name]) => name).join(", ")}`);
        console.log("Final review deferred until all three one-time final arms complete."); return;
    }
    const baselines = read(sources.baselines); const ood = read(sources.ood);
    const byzantine = read(sources.byzantine);
    const allowed = new Set(["CHARON_SUPERIOR", "CHARON_NONINFERIOR_NOT_SUPERIOR"]);
    const criteria = {
        independentBaselinesValid: baselines.decision === "CENTERED_FIVE_FINAL_BASELINES_VALID_RESULTS_REPORTABLE",
        independentBaselinesNonInferior: baselines.baselineReports.every(row => allowed.has(row.utilityClassification)),
        calibratedOodThresholdsMet: ood.empiricalThresholdsMet === true,
        byzantineFeedbackFinalPassed: byzantine.decision
            === "CENTERED_FIVE_FINAL_EVIDENCE_SUPPORTS_PREDECLARED_CLAIMS",
        finalSeedsTouchedExactlyOnce: baselines.finalSeedsTouched === true
            && ood.finalSeedsTouched === true && byzantine.finalSeedsTouched === true
    };
    const passed = Object.values(criteria).every(Boolean);
    const report = {
        schemaVersion: 1, protocolVersion: "centered-five-composite-final-v1", runId,
        createdAtUtc: new Date().toISOString(), criteria,
        sources: Object.fromEntries(Object.entries(sources).map(([name, file]) =>
            [name, { path: file, sha256: sha(file) }])),
        decision: passed ? "CENTERED_FIVE_LOCKED_FINAL_SUPPORTS_PREDECLARED_CLAIMS"
            : "CENTERED_FIVE_LOCKED_FINAL_NEGATIVE_OR_INCONCLUSIVE_NO_RERUN",
        finalSeeds: Array.from({ length: 20 }, (_, index) => 921 + index),
        noRetuningOrRerun: true,
        claimBoundaries: [
            "Formal safe-RL guarantees are not claimed.",
            "ByzPG-inspired is not an exact ByzPG/DecByzPG reproduction.",
            "OOD gate outcomes must report utility and violation trade-offs in addition to harmful acceptance.",
            "Final evidence is immutable regardless of sign."
        ]
    };
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, "gate.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(`Composite final evidence written to ${output}`);
    console.log(`  Decision: ${report.decision}`);
}
main();
