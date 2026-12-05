"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.resolve(__dirname, "..");
function arg(name, fallback) { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function readCsv(file) {
    const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/); const columns = parseCsvLine(lines.shift());
    return lines.map(line => { const values = parseCsvLine(line); return Object.fromEntries(columns.map((column, index) => [column, values[index]])); });
}
function parseCsvLine(line) {
    const values = []; let current = ""; let quoted = false;
    for (let i = 0; i < line.length; i++) {
        const character = line[i];
        if (character === '"' && quoted && line[i + 1] === '"') { current += '"'; i++; }
        else if (character === '"') quoted = !quoted;
        else if (character === "," && !quoted) { values.push(current); current = ""; }
        else current += character;
    }
    values.push(current); return values;
}
function numeric(row, key) { const value = Number(row[key]); if (!Number.isFinite(value)) throw new Error(`Non-numeric ${key}`); return value; }
function group(rows, key) { const map = new Map(); for (const row of rows) { const id = row[key]; if (!map.has(id)) map.set(id, []); map.get(id).push(row); } return map; }
function pairedVariantSummary(rows) {
    const pairingKey = row => `${row.diagnostic_seed}|${row.workload_key}`;
    const clean = new Map(rows.filter(row => row.candidate === "clean")
        .map(row => [pairingKey(row), numeric(row, "constrained_utility")]));
    return [...group(rows, "candidate")].map(([candidate, selected]) => ({ candidate, observations: selected.length,
        meanConstrainedUtility: mean(selected.map(row => numeric(row, "constrained_utility"))),
        meanDeltaVsJoint10: mean(selected.map(row => numeric(row, "constrained_utility") - clean.get(pairingKey(row)))) }));
}
function summarizeSafeGate(directory) {
    const decisions = readCsv(path.join(directory, "decision-calibration.csv"));
    const outcomes = readCsv(path.join(directory, "episode-outcomes.csv"));
    return [...group(decisions, "ood_cell")].map(([cell, rows]) => {
        const accepted = rows.filter(row => numeric(row, "accepted") === 1);
        const episodeRows = outcomes.filter(row => row.ood_cell === cell);
        return { oodCell: cell, decisions: rows.length, accepted: accepted.length,
            meanAbsoluteCalibrationError: mean(rows.map(row => numeric(row, "absolute_calibration_error"))),
            signAccuracy: mean(rows.map(row => numeric(row, "sign_correct"))),
            harmfulAcceptanceRate: mean(accepted.map(row => numeric(row, "realized_delta") < 0 ? 1 : 0)),
            materialHarmfulAcceptanceRate: mean(accepted.map(row => numeric(row, "materially_harmful_accepted"))),
            meanUtilityDeltaGateMinusNoGate: mean(episodeRows.map(row => numeric(row, "utility_delta_gate_minus_no_gate"))),
            meanViolationDeltaGateMinusNoGate: mean(episodeRows.map(row => numeric(row, "violation_delta_gate_minus_no_gate"))) };
    });
}
function main() {
    const safeDir = path.resolve(arg("safe-dir", path.join(ROOT, "evidence", "post-final-safe-gate-ood", "safe-gate-ood-calibration-canonical-01")));
    const calibratedSafeDir = path.resolve(arg("calibrated-safe-dir", path.join(ROOT, "evidence", "post-final-safe-gate-ood", "safe-gate-conformal-evaluation-canonical-01")));
    const attackDir = path.resolve(arg("attack-dir", path.join(ROOT, "evidence", "post-final-byzantine-aggregation", "normalized-low-norm-weiszfeld-canonical-01")));
    const actionSymmetryFile = path.resolve(arg("action-symmetry-file", path.join(ROOT, "evidence", "post-final-action-symmetry",
        "action-coordinate-symmetry-centered-five-canonical-01", "summary.json")));
    const centeredCentralizedGateFile = path.resolve(arg("centered-centralized-gate", path.join(ROOT, "evidence",
        "scenario1-centered-five", "centered-five-dagger-sac-gate-development-01", "gate.json")));
    const centeredAggregationGateFile = path.resolve(arg("centered-aggregation-gate", path.join(ROOT, "evidence",
        "post-final-centered-five-aggregation", "centered-five-aggregation-operator-pilot-01", "diagnostic-seed-701", "gate.json")));
    const centeredFederatedGateFile = path.resolve(arg("centered-federated-gate", path.join(ROOT, "evidence",
        "scenario1-centered-five-federated", "centered-five-coordinate-median-federated-gate-development-01", "gate.json")));
    const outputDir = path.resolve(arg("output-dir", path.join(ROOT, "evidence", "post-final-analysis")));
    if (!fs.existsSync(path.join(safeDir, "decision-calibration.csv"))) throw new Error(`Missing safe-gate evidence ${safeDir}`);
    if (!fs.existsSync(path.join(calibratedSafeDir, "decision-calibration.csv"))) throw new Error(`Missing calibrated safe-gate evidence ${calibratedSafeDir}`);
    if (!fs.existsSync(path.join(attackDir, "diagnostic-index.json"))) throw new Error(`Missing attack evidence ${attackDir}`);
    for (const file of [actionSymmetryFile, centeredCentralizedGateFile,
        centeredAggregationGateFile, centeredFederatedGateFile]) {
        if (!fs.existsSync(file)) throw new Error(`Missing centered-five closure evidence ${file}`);
    }
    const safeByCell = summarizeSafeGate(safeDir);
    const calibratedSafeByCell = summarizeSafeGate(calibratedSafeDir);
    const seedDirs = fs.readdirSync(attackDir, { withFileTypes: true }).filter(entry => entry.isDirectory()
        && entry.name.startsWith("diagnostic-seed-")).map(entry => path.join(attackDir, entry.name));
    const conditionRows = seedDirs.flatMap(directory => readCsv(path.join(directory, "condition-summary.csv")));
    const conditionByAttackFraction = [...group(conditionRows, "candidate")].map(([candidate, rows]) => ({ candidate,
        attack: rows[0].attack, byzantineWorkers: Number(rows[0].byzantine_workers), seeds: rows.length,
        meanUtilityDeltaVsClean: mean(rows.map(row => numeric(row, "paired_mean_utility_delta_vs_clean"))),
        minimumLcbVsClean: Math.min(...rows.map(row => numeric(row, "paired_lcb95_utility_delta_vs_clean"))),
        worstCellDeltaVsClean: Math.min(...rows.map(row => numeric(row, "minimum_cell_mean_utility_delta_vs_clean"))),
        meanParameterNrmse: mean(rows.map(row => numeric(row, "mean_parameter_nrmse_vs_clean"))) }));
    const weiszfeld = seedDirs.flatMap(directory => readCsv(path.join(directory, "weiszfeld-residuals.csv")));
    const residualByModule = [...group(weiszfeld, "module")].map(([module, rows]) => ({ module, observations: rows.length,
        meanIterations: mean(rows.map(row => numeric(row, "converged_iterations"))),
        convergenceRate: mean(rows.map(row => numeric(row, "converged"))),
        meanFinalMovement: mean(rows.map(row => numeric(row, "final_movement"))),
        meanFinalStationarity: mean(rows.map(row => numeric(row, "final_stationarity"))) }));
    const variants = seedDirs.flatMap(directory => readCsv(path.join(directory, "modulewise-aggregation-evaluations.csv")));
    const actionSymmetry = JSON.parse(fs.readFileSync(actionSymmetryFile, "utf8").replace(/^\uFEFF/, ""));
    const centeredCentralized = JSON.parse(fs.readFileSync(centeredCentralizedGateFile, "utf8").replace(/^\uFEFF/, ""));
    const centeredAggregation = JSON.parse(fs.readFileSync(centeredAggregationGateFile, "utf8").replace(/^\uFEFF/, ""));
    const centeredFederated = JSON.parse(fs.readFileSync(centeredFederatedGateFile, "utf8").replace(/^\uFEFF/, ""));
    if (actionSymmetry.decision !== "CURRENT_ACTION_LIFT_ASYMMETRIC_CENTERED_FIVE_PILOT_INDICATED"
        || centeredCentralized.decision !== "ADVANCE_TO_FEDERATED_DAGGER_CONSERVATIVE_SAC_REVIEW"
        || centeredAggregation.decision !== "STOP_AGGREGATION_OPERATOR_REDESIGN"
        || centeredFederated.decision !== "CENTERED_FIVE_COORDINATE_MEDIAN_FEDERATED_SAC_INFERIOR_STOP") {
        throw new Error("Centered-five closure evidence has an unexpected decision");
    }
    const passedFederatedCriteria = Object.values(centeredFederated.criteria).filter(Boolean).length;
    const totalFederatedCriteria = Object.keys(centeredFederated.criteria).length;
    const headroomThreshold = 0.6;
    const result = { schemaVersion: 1, status: "post-final-analysis-no-retuning", safeGateByOodCell: safeByCell,
        calibratedSafeGateByOodCell: calibratedSafeByCell,
        normalizedLowNormCorruptionSweep: conditionByAttackFraction,
        weiszfeldResidualByModule: residualByModule, aggregationVariantUtility: pairedVariantSummary(variants),
        centeredFiveDevelopmentClosure: {
            actionCoordinateGeometry: { decision: actionSymmetry.decision,
                dependentFifthPassed: actionSymmetry.basisSummary.find(row => row.basis === "dependent_fifth")?.all_cells_passed,
                centeredFivePassed: actionSymmetry.basisSummary.find(row => row.basis === "centered_five")?.all_cells_passed },
            centralizedGate: { decision: centeredCentralized.decision,
                sacMinusStatic: centeredCentralized.primaryBootstrapSacMinusStatic,
                sacMinusCausalMpc: centeredCentralized.secondaryBootstrapSacMinusCausalMpc,
                witnessHeadroomCaptured: centeredCentralized.headroomCaptured.ratio },
            aggregationOperatorGate: { decision: centeredAggregation.decision,
                selectedCandidate: centeredAggregation.selectedCandidate,
                retainedConservativeFallback: "coordinate_median" },
            federatedGate: { decision: centeredFederated.decision,
                passedCriteria: passedFederatedCriteria, totalCriteria: totalFederatedCriteria,
                sacMinusStatic: centeredFederated.primaryBootstrapSacMinusStatic,
                sacMinusCausalMpc: centeredFederated.secondaryBootstrapSacMinusCausalMpc,
                sacMinusCentralizedInitialization: centeredFederated.pairedBootstrapSacMinusCentralizedInitialization,
                witnessHeadroomCaptured: centeredFederated.headroomCaptured.ratio,
                predeclaredWitnessThreshold: headroomThreshold,
                witnessThresholdShortfall: headroomThreshold - centeredFederated.headroomCaptured.ratio,
                validationSeedsTouched: !centeredFederated.seedGovernance.validationSeedsUntouched,
                finalSeedsTouched: !centeredFederated.seedGovernance.finalSeedsUntouched },
            disposition: "Development near-miss retained without threshold relaxation; no validation, final evaluation, proof rebuild, or publication advancement."
        },
        interpretationGuardrail: "Post-final diagnostics characterize calibration, OOD behavior, attack sensitivity, and finite-step aggregation. They do not reopen or retune the locked final evaluation." };
    fs.mkdirSync(outputDir, { recursive: true });
    const summaryFile = path.join(outputDir, "post-final-summary.json");
    fs.writeFileSync(summaryFile, JSON.stringify(result, null, 2) + "\n");
    fs.writeFileSync(path.join(outputDir, "SHA256SUMS.json"), JSON.stringify({ files: [{
        path: "post-final-summary.json",
        sha256: crypto.createHash("sha256").update(fs.readFileSync(summaryFile)).digest("hex"),
    }] }, null, 2) + "\n");
    console.log(`Post-final analysis written to ${summaryFile}`);
}
main();
