"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { mean, percentile } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const runId = String(argValue("run-id", "scenario1-v22-training-dynamics-development-01"));
const inputRoot = path.resolve(argValue("input-root", path.join(ROOT, "evidence", "training-dynamics-evaluation", runId)));
const outputDir = path.resolve(argValue("output-dir", path.join(inputRoot, "analysis")));
const topologies = String(argValue("topologies", "centralized,independent_local,fedavg_federated,median_federated")).split(",").filter(Boolean);
const repetitions = numericArg("bootstrap-repetitions", 10000);
const expectedTrainingSeeds = numericArg("expected-training-seeds", 20);
const expectedEvaluationSeeds = numericArg("expected-evaluation-seeds", 20);
const bootstrapSeed = String(argValue("bootstrap-seed", "Charon2026-training-dynamics-two-way-v1"));
const shouldRun = process.argv.includes("--run");
const disturbedCells = ["latency", "capacity", "reliability", "cost", "eligibility", "security"];
if (!Number.isInteger(repetitions) || repetitions < 1000) throw new RangeError("Bootstrap repetitions must be >= 1000");

function rngFor(label) {
    let state = crypto.createHash("sha256").update(`${bootstrapSeed}:${label}`).digest().readUInt32LE(0) || 1;
    return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 0x100000000; };
}
function ci(values) { return [percentile(values, .025), percentile(values, .975)]; }
function twoWayBootstrap(matrix, label) {
    const rng = rngFor(label); const estimates = []; const nr = matrix.length; const nc = matrix[0].length;
    for (let b = 0; b < repetitions; b++) {
        const rows = Array.from({ length: nr }, () => Math.floor(rng() * nr));
        const columns = Array.from({ length: nc }, () => Math.floor(rng() * nc)); let total = 0;
        for (const row of rows) for (const column of columns) total += matrix[row][column];
        estimates.push(total / (nr * nc));
    }
    return ci(estimates);
}
function csvEscape(value) { const text = String(value ?? ""); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; }
function writeCsv(file, rows) { const columns = Object.keys(rows[0]); fs.writeFileSync(file,
    [columns.join(","), ...rows.map(row => columns.map(key => csvEscape(row[key])).join(","))].join("\n") + "\n"); }
function sourceSeed(value) { return String(value).split(":")[0]; }
function matrixKey(train, evaluation, cell) { return `${train}|${evaluation}|${cell}`; }

function loadTopology(topology) {
    const file = path.join(inputRoot, topology, "scenario1_v22_cell_summary.json");
    if (!fs.existsSync(file)) throw new Error(`Missing ${file}`);
    const rows = JSON.parse(fs.readFileSync(file, "utf8"));
    const charon = rows.filter(row => row.policy === "charon");
    const oracle = rows.filter(row => row.policy === "constrained_oracle");
    const acheron = rows.filter(row => row.policy === "acheron");
    const trainSeeds = [...new Set(charon.map(row => sourceSeed(row.training_model_seed)))].sort((a,b) => Number(a)-Number(b));
    const evalSeeds = [...new Set(charon.map(row => String(row.evaluation_seed)))].sort((a,b) => Number(a)-Number(b));
    if (trainSeeds.length !== expectedTrainingSeeds || evalSeeds.length !== expectedEvaluationSeeds) {
        throw new Error(`${topology} is not a complete ${expectedTrainingSeeds} x ${expectedEvaluationSeeds} nested design`);
    }
    const collapsed = new Map();
    for (const row of charon) {
        const key = matrixKey(sourceSeed(row.training_model_seed), row.evaluation_seed, row.disturbance_cell);
        if (!collapsed.has(key)) collapsed.set(key, []); collapsed.get(key).push(row);
    }
    const oracleCollapsed = new Map();
    for (const row of oracle) {
        const key = matrixKey(sourceSeed(row.training_model_seed), row.evaluation_seed, row.disturbance_cell);
        if (!oracleCollapsed.has(key)) oracleCollapsed.set(key, []); oracleCollapsed.get(key).push(row);
    }
    const acheronLookup = new Map(acheron.map(row => [`${row.evaluation_seed}|${row.disturbance_cell}`, row]));
    return { topology, trainSeeds, evalSeeds, collapsed, oracleCollapsed, acheronLookup };
}
function collapsedMetric(map, key, metric) { const rows = map.get(key); return rows?.length ? mean(rows.map(row => Number(row[metric]))) : NaN; }

function main() {
    const datasets = topologies.map(loadTopology);
    console.log("CHARON training-dynamics nested-analysis preflight");
    console.log(`  Input:       ${inputRoot}`);
    console.log(`  Topologies:  ${topologies.join(",")}`);
    console.log(`  Bootstrap:   ${repetitions} two-way cluster repetitions`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Gate:        overall post-shift delta CI>0 and >=4/6 disturbed-cell CIs>0");
    if (!shouldRun) { console.log("Preflight passed. No analysis was written (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const effects = []; const matrices = new Map();
    for (const data of datasets) {
        for (const cell of ["nominal", ...disturbedCells]) {
            const rewardDelta = data.trainSeeds.map(train => data.evalSeeds.map(evaluation => {
                const key = matrixKey(train, evaluation, cell);
                const adaptive = collapsedMetric(data.collapsed, key, "post_shift_return");
                const baseline = Number(data.acheronLookup.get(`${evaluation}|${cell}`)?.post_shift_return);
                return adaptive - baseline;
            }));
            const oracleRegret = data.trainSeeds.map(train => data.evalSeeds.map(evaluation => {
                const key = matrixKey(train, evaluation, cell);
                return collapsedMetric(data.oracleCollapsed, key, "post_shift_return")
                    - collapsedMetric(data.collapsed, key, "post_shift_return");
            }));
            if ([...rewardDelta.flat(), ...oracleRegret.flat()].some(value => !Number.isFinite(value))) throw new Error(`Incomplete ${data.topology}/${cell}`);
            matrices.set(`${data.topology}:${cell}`, rewardDelta);
            const rewardCi = twoWayBootstrap(rewardDelta, `${data.topology}:${cell}:acheron`);
            const regretCi = twoWayBootstrap(oracleRegret, `${data.topology}:${cell}:oracle`);
            effects.push({ topology: data.topology, disturbance_cell: cell, nested_training_seeds: expectedTrainingSeeds,
                evaluation_seeds: expectedEvaluationSeeds, local_workers_collapsed_within_training_seed: data.collapsed.values().next().value.length,
                mean_post_shift_return_delta_vs_acheron: mean(rewardDelta.flat()), delta_ci95_low: rewardCi[0], delta_ci95_high: rewardCi[1],
                mean_post_shift_oracle_regret: mean(oracleRegret.flat()), regret_ci95_low: regretCi[0], regret_ci95_high: regretCi[1],
                ci_method: "paired_two_way_cluster_bootstrap_training_seed_x_evaluation_seed" });
        }
        const overall = data.trainSeeds.map((_, i) => data.evalSeeds.map((__, j) => mean(disturbedCells.map(cell => matrices.get(`${data.topology}:${cell}`)[i][j]))));
        matrices.set(`${data.topology}:overall`, overall); const overallCi = twoWayBootstrap(overall, `${data.topology}:overall:acheron`);
        effects.push({ topology: data.topology, disturbance_cell: "OVERALL_DISTURBED", nested_training_seeds: expectedTrainingSeeds,
            evaluation_seeds: expectedEvaluationSeeds, local_workers_collapsed_within_training_seed: data.collapsed.values().next().value.length,
            mean_post_shift_return_delta_vs_acheron: mean(overall.flat()), delta_ci95_low: overallCi[0], delta_ci95_high: overallCi[1],
            mean_post_shift_oracle_regret: "", regret_ci95_low: "", regret_ci95_high: "",
            ci_method: "paired_two_way_cluster_bootstrap_training_seed_x_evaluation_seed" });
    }
    const topologyGate = topologies.map(topology => {
        const cells = effects.filter(row => row.topology === topology && disturbedCells.includes(row.disturbance_cell));
        const overall = effects.find(row => row.topology === topology && row.disturbance_cell === "OVERALL_DISTURBED");
        const positiveCells = cells.filter(row => row.delta_ci95_low > 0).length;
        return { topology, overallDelta: overall.mean_post_shift_return_delta_vs_acheron,
            overallCi95Low: overall.delta_ci95_low, overallCi95High: overall.delta_ci95_high,
            disturbedCellsWithPositiveLowerBound: positiveCells,
            learnableCeilingGatePassed: overall.delta_ci95_low > 0 && positiveCells >= 4 };
    });
    const centralizedOrLocalLearnable = topologyGate.filter(row => ["centralized","independent_local"].includes(row.topology))
        .some(row => row.learnableCeilingGatePassed);
    const federatedPass = topologyGate.filter(row => ["fedavg_federated","median_federated"].includes(row.topology))
        .some(row => row.learnableCeilingGatePassed);
    const gate = { schemaVersion: 1, status: "development-diagnostic-not-final-evidence",
        rule: "overall disturbed post-shift delta lower CI > 0 and at least four of six disturbed-cell lower CIs > 0",
        topologyGate, decision: centralizedOrLocalLearnable
            ? federatedPass ? "EXISTING_FEDERATED_TOPOLOGY_LEARNABLE_REVIEW_EFFECT_SIZE"
                : "FEDERATION_BOTTLENECK_DESIGN_V23"
            : "CURRENT_STATE_ACTION_REWARD_NOT_BROADLY_LEARNABLE_REDESIGN_OR_NARROW_CLAIM",
        validationSeedsUntouched: true, finalSeedsUntouched: true };
    writeCsv(path.join(outputDir, "topology_post_shift_effects.csv"), effects);
    fs.writeFileSync(path.join(outputDir, "advancement_gate.json"), JSON.stringify(gate, null, 2));
    fs.writeFileSync(path.join(outputDir, "analysis.json"), JSON.stringify({ schemaVersion: 1, bootstrapSeed,
        bootstrapRepetitions: repetitions, effects, gate }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v22_training_dynamics_nested_analysis", seed: bootstrapSeed,
        config: { runId, inputRoot, topologies, bootstrapSeed, bootstrapRepetitions: repetitions,
            nestedLocalWorkers: true, validationSeedsUntouched: true, finalSeedsUntouched: true },
        files: ["topology_post_shift_effects.csv", "advancement_gate.json", "analysis.json"] });
    console.log(`Decision: ${gate.decision}`);
    for (const row of topologyGate) console.log(`  ${row.topology}: overall=${row.overallDelta.toFixed(4)} [${row.overallCi95Low.toFixed(4)},${row.overallCi95High.toFixed(4)}], positive cells=${row.disturbedCellsWithPositiveLowerBound}/6`);
    console.log(`Analysis written to ${outputDir}`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
