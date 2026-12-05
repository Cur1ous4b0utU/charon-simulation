"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { argValue, numericArg } = require("./lib/experiment");
const { mean, percentile } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const heldoutRun = String(argValue("heldout-run", "scenario1-heldout-canonical-01"));
const inputDir = path.resolve(argValue("input-dir", path.join(ROOT, "evidence", "scenario1-heldout", heldoutRun)));
const outputDir = path.resolve(argValue("output-dir", path.join(inputDir, "lifecycle-sensitivity")));
const batchSize = numericArg("batch-size", 100);
const seed = String(argValue("seed", "Charon2026-lifecycle-sensitivity-v1"));
const zktlsFile = path.resolve(argValue("zktls-trials", path.join(ROOT, "evidence", "zktls", "reclaim-zktls-canonical-02", "trials.json")));
const zkmlFile = path.resolve(argValue("zkml-trials", path.join(ROOT, "evidence", "scenario3", "scenario3-crypto-vdfv2-canonical-01", "scenario3_trials.json")));
const vdfFile = path.resolve(argValue("vdf-trials", path.join(ROOT, "evidence", "scenario3", "scenario3-vdfv2-optimized-canonical-01", "vdf_trials.json")));
if (!Number.isInteger(batchSize) || batchSize <= 0) throw new RangeError("--batch-size must be a positive integer");

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function hashFile(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const columns = lines[0].split(",");
    return lines.slice(1).map(line => Object.fromEntries(line.split(",").map((value, index) => [columns[index], value])));
}
function csv(rows) {
    const columns = Object.keys(rows[0]);
    return columns.join(",") + "\n" + rows.map(row => columns.map(column => row[column]).join(",")).join("\n") + "\n";
}
function describe(values, prefix) {
    return {
        [`${prefix}_mean_ms`]: mean(values),
        [`${prefix}_median_ms`]: percentile(values, 0.5),
        [`${prefix}_p95_ms`]: percentile(values, 0.95),
    };
}

function main() {
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite existing output directory: ${outputDir}`);
    const isMeasured = row => row.phase === "measurement" || row.phase === "measured";
    const zktls = readJson(zktlsFile).filter(isMeasured);
    const zkml = readJson(zkmlFile).filter(isMeasured);
    const vdf = readJson(vdfFile).filter(isMeasured);
    if (!zktls.length || !zkml.length || !vdf.length) throw new Error("One or more empirical component datasets are empty");
    const rawFiles = fs.readdirSync(inputDir).filter(name =>
        /^scenario1_heldout_seed(?!_summary)[^.]+\.csv$/.test(name) ||
        /^scenario1_frl_heldout_eval_seed[^.]+\.csv$/.test(name));
    if (!rawFiles.length) throw new Error(`No held-out raw files found in ${inputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const rng = seedrandom(seed);
    const summaries = []; const batchRows = [];
    for (const rawFile of rawFiles) {
        const rows = parseCsv(path.join(inputDir, rawFile)).filter(row =>
            row.policy_key === "charon_frozen" || row.policy_key === "charon_frl_frozen");
        const groups = new Map();
        for (const row of rows) {
            const load = row.offered_load_tps || "nominal";
            const groupKey = `${row.training_model_seed || "centralized"}|${row.evaluation_seed || row.seed}|${load}`;
            if (!groups.has(groupKey)) groups.set(groupKey, []);
            groups.get(groupKey).push(row);
        }
        for (const [groupKey, loadRows] of groups) {
            const [trainingModelSeed, evaluationSeed, load] = groupKey.split("|");
            loadRows.sort((a, b) => Number(a.step) - Number(b.step));
            const route = []; const asyncSerialFreshness = []; const asyncParallelFreshness = [];
            const synchronousBatchSerial = []; const synchronousBatchParallel = []; const perMessageSerial = [];
            for (let start = 0; start < loadRows.length; start += batchSize) {
                const batch = loadRows.slice(start, start + batchSize);
                const z = zktls[Math.floor(rng() * zktls.length)];
                const g = zkml[Math.floor(rng() * zkml.length)];
                const v = vdf[Math.floor(rng() * vdf.length)];
                const zktlsMs = Number(z.generationMs) + Number(z.offchainVerificationMs);
                const zkmlMs = Number(g.provingTimeMs) + Number(g.offchainVerificationTimeMs);
                const vdfMs = Number(v.evaluationTimeMs) + Number(v.proofGenerationTimeMs) + Number(v.offchainVerificationTimeMs);
                const serialPipelineMs = zktlsMs + zkmlMs + vdfMs;
                const parallelPipelineMs = Math.max(zktlsMs, zkmlMs, vdfMs);
                const batchCloseMs = Math.max(...batch.map(row => Number(row.completion_time_ms)));
                batchRows.push({
                    training_model_seed: trainingModelSeed, evaluation_seed: evaluationSeed, offered_load_tps: load,
                    batch_index: Math.floor(start / batchSize) + 1, batch_transactions: batch.length,
                    zktls_ms: zktlsMs, groth16_ms: zkmlMs, wesolowski_vdf_ms: vdfMs,
                    serial_pipeline_ms: serialPipelineMs, parallel_pipeline_ms: parallelPipelineMs,
                });
                for (const row of batch) {
                    const routeMs = Number(row.e2e_latency_ms);
                    route.push(routeMs);
                    asyncSerialFreshness.push(serialPipelineMs);
                    asyncParallelFreshness.push(parallelPipelineMs);
                    synchronousBatchSerial.push(batchCloseMs - Number(row.arrival_time_ms) + serialPipelineMs);
                    synchronousBatchParallel.push(batchCloseMs - Number(row.arrival_time_ms) + parallelPipelineMs);
                    perMessageSerial.push(routeMs + serialPipelineMs);
                }
            }
            summaries.push({
                training_model_seed: trainingModelSeed, evaluation_seed: evaluationSeed,
                offered_load_tps: load, transactions: loadRows.length, batch_size: batchSize,
                ...describe(route, "route_only"),
                ...describe(asyncSerialFreshness, "async_serial_evidence_freshness"),
                ...describe(asyncParallelFreshness, "async_parallel_evidence_freshness"),
                ...describe(synchronousBatchSerial, "synchronous_batch_serial_finality"),
                ...describe(synchronousBatchParallel, "synchronous_batch_parallel_finality"),
                ...describe(perMessageSerial, "counterfactual_per_message_serial"),
            });
        }
    }
    fs.writeFileSync(path.join(outputDir, "lifecycle_batch_samples.csv"), csv(batchRows));
    fs.writeFileSync(path.join(outputDir, "lifecycle_seed_summary.csv"), csv(summaries));
    const manifest = {
        schemaVersion: 1,
        provenance: "EMPIRICAL_COMPONENT_RESAMPLING_OVER_SYNTHETIC_HELDOUT_ROUTES",
        createdAtUtc: new Date().toISOString(), seed, batchSize,
        inputs: {
            heldoutDirectory: inputDir,
            zktls: { file: zktlsFile, sha256: hashFile(zktlsFile), measuredTrials: zktls.length },
            groth16: { file: zkmlFile, sha256: hashFile(zkmlFile), measuredTrials: zkml.length },
            vdf: { file: vdfFile, sha256: hashFile(vdfFile), measuredTrials: vdf.length },
        },
        interpretations: {
            routeOnly: "Neural policy frozen; no proof lifecycle added to the routing critical path.",
            async: "Route uses the latest verified epoch. Component pipeline determines evidence freshness, not per-message route latency.",
            synchronousBatch: "Counterfactual transaction waits for its batch to close and for separate component pipelines; serial and ideal-parallel bounds are both reported.",
            perMessage: "Stress-test counterfactual that reruns every component per message; not the proposed deployment model.",
        },
        limitations: [
            "This is a sensitivity analysis, not a measured integrated Charon fast loop.",
            "Groth16, Wesolowski VDF and Reclaim zkFetch remain separate proofs and are not one combined SNARK.",
            "No LayerZero or zkBridge lifecycle number is invented; their rows remain routing abstractions unless separately measured under matched confirmation assumptions.",
            "The VDF establishes sequential work, not physical network latency or geographic distance.",
        ],
    };
    fs.writeFileSync(path.join(outputDir, "lifecycle_manifest.json"), JSON.stringify(manifest, null, 2));
    console.log(`Scenario 1 lifecycle sensitivity written to ${outputDir}`);
    console.log(`Processed ${summaries.length} seed/load groups using separate measured ZK-TLS, Groth16 and VDF components.`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
