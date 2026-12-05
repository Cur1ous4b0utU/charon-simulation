"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, mean } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const protocolV22 = process.argv.includes("--protocol-v2-2");
const tag = protocolV22 ? "v22" : "v21";
const protocolVersion = protocolV22 ? "2.2.0-pre-final-lock" : "2.1.0-pre-final-lock";
const expectedSchema = protocolV22 ? 4 : 3;
const expectedParameters = protocolV22 ? 5899 : 5509;
const actionDimension = protocolV22 ? 11 : 5;
const seeds = parseSeedList(argValue("training-seeds", "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20"));
const inputDir = path.resolve(argValue("input-dir", path.join(ROOT, "evidence", `scenario5-${tag}`, `scenario5-${tag}-training-reevaluation-01`)));
const outputDir = path.resolve(argValue("output-dir", path.join(inputDir, "analysis")));
const shouldRun = process.argv.includes("--run");

function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const columns = lines[0].split(",");
    return lines.slice(1).map(line => Object.fromEntries(columns.map((column, index) => [column, line.split(",")[index]])));
}
function sampleSd(values) {
    if (values.length < 2) return 0;
    const center = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1));
}
function summarize(values) {
    const average = mean(values); const half = values.length > 1 ? 2.093 * sampleSd(values) / Math.sqrt(values.length) : 0;
    return { mean: average, ci95Low: average - half, ci95High: average + half };
}
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Refusing to write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => row[column]).join(","))].join("\n") + "\n");
}

async function main() {
    const actionRows = []; const jsdRows = [];
    const missing = [];
    for (const seed of seeds) {
        const actionFile = path.join(inputDir, `scenario5_action_response_${tag}_seed${seed}.csv`);
        const jsdFile = path.join(inputDir, `scenario5_regime_jsd_${tag}_seed${seed}.csv`);
        const summaryFile = path.join(inputDir, `scenario5_summary_${tag}_seed${seed}.json`);
        for (const file of [actionFile, jsdFile, summaryFile]) if (!fs.existsSync(file)) missing.push(file);
        if (!missing.some(file => file.includes(`seed${seed}.`))) {
            const summary = JSON.parse(fs.readFileSync(summaryFile, "utf8").replace(/^\uFEFF/, ""));
            if (summary.schemaVersion !== expectedSchema || summary.protocolVersion !== protocolVersion
                || summary.stateSchema?.dimension !== 15 || summary.stateSchema?.parameterCount !== expectedParameters
                || summary.trainingCurriculum?.regimeLabelInObservation !== false) {
                throw new Error(`Invalid Scenario 5 ${tag} summary for seed ${seed}`);
            }
            actionRows.push(...parseCsv(actionFile).map(row => ({ ...row, seed: String(seed) })));
            jsdRows.push(...parseCsv(jsdFile).map(row => ({ ...row, seed: String(seed) })));
        }
    }
    console.log(`Scenario 5 ${tag} action-response analysis preflight`);
    console.log(`  Input:       ${inputDir}`);
    console.log(`  Seeds:       ${seeds.join(",")}`);
    console.log(`  Missing:     ${missing.length}`);
    console.log(`  Output:      ${outputDir}`);
    if (missing.length) throw new Error(`Incomplete ${tag} training evidence; first missing file: ${missing[0]}`);
    if (!shouldRun) { console.log("Preflight passed. No analysis was written (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const regimes = [...new Set(actionRows.map(row => row.regime_label))].sort();
    const actionSummary = [];
    const regimeSummary = [];
    for (const regime of regimes) {
        const rows = actionRows.filter(row => row.regime_label === regime);
        for (let action = 0; action < actionDimension; action++) {
            const values = rows.filter(row => Number(row.action) === action).map(row => Number(row.action_fraction));
            const stats = summarize(values);
            actionSummary.push({ regime_label: regime, action, training_seeds: values.length,
                mean_action_fraction: stats.mean, ci95_low: stats.ci95Low, ci95_high: stats.ci95High });
        }
        const onePerSeed = rows.filter(row => Number(row.action) === 0);
        const observedDelays = onePerSeed.filter(row => row.mean_observed_response_delay_requests !== "")
            .map(row => Number(row.mean_observed_response_delay_requests));
        regimeSummary.push({ regime_label: regime, training_seeds: onePerSeed.length,
            mean_action_entropy_nats: mean(onePerSeed.map(row => Number(row.action_entropy_nats))),
            mean_boundary_saturation_rate: mean(onePerSeed.map(row => Number(row.boundary_saturation_rate))),
            total_response_observed: onePerSeed.reduce((sum, row) => sum + Number(row.target_response_observed), 0),
            total_response_censored: onePerSeed.reduce((sum, row) => sum + Number(row.target_response_censored), 0),
            mean_observed_response_delay_requests: observedDelays.length ? mean(observedDelays) : "",
            mean_relay_churn_rate: mean(onePerSeed.map(row => Number(row.relay_churn_rate))) });
    }
    const pairs = [...new Set(jsdRows.map(row => `${row.regime_left}|${row.regime_right}`))].sort();
    const jsdSummary = pairs.map(pair => {
        const [left, right] = pair.split("|");
        const values = jsdRows.filter(row => row.regime_left === left && row.regime_right === right)
            .map(row => Number(row.jensen_shannon_divergence_nats)); const stats = summarize(values);
        return { regime_left: left, regime_right: right, training_seeds: values.length,
            mean_jsd_nats: stats.mean, ci95_low: stats.ci95Low, ci95_high: stats.ci95High };
    });
    writeCsv(path.join(outputDir, "action_distribution_summary.csv"), actionSummary);
    writeCsv(path.join(outputDir, "regime_diagnostics_summary.csv"), regimeSummary);
    writeCsv(path.join(outputDir, "regime_jsd_summary.csv"), jsdSummary);
    fs.writeFileSync(path.join(outputDir, "analysis.json"), JSON.stringify({ schemaVersion: 1,
        protocolVersion, independentUnit: "training_seed", seeds,
        recoveryRateAloneSupportsSelfHealing: false, actionSummary, regimeSummary, jsdSummary }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: `scenario5_${tag}_action_response_analysis`, seed: seeds.join("-"),
        config: { inputDir, trainingSeeds: seeds, independentUnit: "training_seed",
            recoveryRateAloneSupportsSelfHealing: false },
        files: ["action_distribution_summary.csv", "regime_diagnostics_summary.csv", "regime_jsd_summary.csv", "analysis.json"] });
    console.log(`Scenario 5 ${tag} diagnostics written to ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
