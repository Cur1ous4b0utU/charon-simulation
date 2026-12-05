#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const snarkjs = require("snarkjs");

const ROOT = path.resolve(__dirname, "..");
process.env.CHARON_GEOMETRIC_MEDIAN_FRAUD_PROFILE = path.join(ROOT,
    "configs", "intrinsic-four-geometric-median-distance-anchor-v2.json");
const {
    MODEL_SIZE, NUM_WORKERS, buildFraudProofCommitments, coordinateWitness,
    distanceWitness, fixedPointGeometricMedian, initialWitness, inverseWitness,
} = require("./lib/geometric-median-fraud-proof");
const { quantizeQ1e9 } = require("./lib/review-phase8-signed-arithmetic");

const CANONICAL = path.join(ROOT, "evidence", "scenario3",
    "intrinsic-four-geometric-median-anchor-v2-testnet-canonical-01");
const ARTIFACTS = path.join(ROOT, "build", "zkp", "geometric_median_distance_anchor_v2");
const DEFAULT_OUTPUT = path.join(ROOT, "evidence", "scenario3",
    "intrinsic-four-geometric-median-anchor-v2-local-memory-profile-01");
const KINDS = ["initial", "distance", "inverse", "coordinate"];

function arg(flag, fallback) { const index = process.argv.indexOf(flag); return index >= 0 ? process.argv[index + 1] : fallback; }
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function startPeakRss() {
    let peak = process.memoryUsage().rss;
    const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 25);
    timer.unref();
    return () => { clearInterval(timer); return Math.max(peak, process.memoryUsage().rss); };
}
function loadWorkers() {
    const config = readJson(process.env.CHARON_GEOMETRIC_MEDIAN_FRAUD_PROFILE);
    const metadata = readJson(path.join(ROOT, config.sourceEvidence.metadata));
    const raw = fs.readFileSync(path.join(ROOT, config.sourceEvidence.tensor));
    const workers = [];
    for (let worker = 0; worker < NUM_WORKERS; worker += 1) {
        const row = metadata.workerRowStart + worker;
        const offset = raw.byteOffset + row * MODEL_SIZE * 8;
        const source = new Float64Array(raw.buffer, offset, MODEL_SIZE);
        const encoded = new Uint32Array(MODEL_SIZE);
        for (let coordinate = 0; coordinate < MODEL_SIZE; coordinate += 1) {
            const signed = quantizeQ1e9(source[coordinate], config.sourceEvidence.fixedPointScale);
            const value = 2147483648n + signed;
            if (value < 0n || value > 0xffffffffn) throw new Error("Q1e9 value outside offset-uint32 range");
            encoded[coordinate] = Number(value);
        }
        workers.push(encoded);
    }
    return workers;
}

async function main() {
    const run = process.argv.includes("--run");
    const outputDir = path.resolve(arg("--output-dir", DEFAULT_OUTPUT));
    for (const kind of KINDS) {
        for (const suffix of [`geometric_median_${kind}_js/geometric_median_${kind}.wasm`,
            `geometric_median_${kind}_final.zkey`, `geometric_median_${kind}_vkey.json`]) {
            if (!fs.existsSync(path.join(ARTIFACTS, suffix))) throw new Error(`Missing ${suffix}`);
        }
    }
    const canonical = readJson(path.join(CANONICAL, "manifest.json"));
    if (canonical.status !== "COMPLETE" || canonical.verifiedProofs !== 12) throw new Error("Canonical public evidence is incomplete");
    console.log("Intrinsic-four anchor-v2 local memory profiler");
    console.log(`  Source: ${canonical.transcriptSource.tensorSha256}`);
    console.log(`  Work: exact transcript reconstruction + one proof per challenge class`);
    console.log(`  Network transactions: none`);
    if (!run) { console.log("Preflight passed. Add --run to execute the memory profile."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const stopPreparationRss = startPeakRss();
    const preparationStart = process.hrtime.bigint();
    const workers = loadWorkers();
    const transcript = fixedPointGeometricMedian(workers);
    const savedCommitments = readJson(path.join(CANONICAL, "commitments.json"));
    const commitments = await buildFraudProofCommitments(transcript, BigInt(savedCommitments.proofDomain));
    const preparationMs = Number(process.hrtime.bigint() - preparationStart) / 1e6;
    const preparationPeakRssBytes = stopPreparationRss();
    if (String(commitments.workerRootTree.root) !== savedCommitments.workerModelRootsRoot
        || String(commitments.iterateTrees[10].root) !== savedCommitments.iterateRoots[10]) {
        throw new Error("Locally reconstructed commitments differ from the canonical public proposal");
    }

    const publicProofs = readJson(path.join(CANONICAL, "proof_records.json"));
    const profiles = [];
    for (const kind of KINDS) {
        const selected = publicProofs.find(row => row.kind === kind && row.index === 1);
        const input = kind === "initial" ? initialWitness(commitments, selected.coordinate)
            : kind === "distance" ? distanceWitness(commitments, selected.iteration, selected.worker, selected.block)
                : kind === "inverse" ? inverseWitness(commitments, selected.iteration, selected.worker)
                    : coordinateWitness(commitments, selected.iteration, selected.coordinate);
        console.log(`  Profiling ${kind} proof...`);
        const stopRss = startPeakRss();
        const started = process.hrtime.bigint();
        const circuit = `geometric_median_${kind}`;
        const result = await snarkjs.groth16.fullProve(input,
            path.join(ARTIFACTS, `${circuit}_js`, `${circuit}.wasm`),
            path.join(ARTIFACTS, `${circuit}_final.zkey`));
        const provingMs = Number(process.hrtime.bigint() - started) / 1e6;
        const peakRssBytes = stopRss();
        const verified = await snarkjs.groth16.verify(readJson(path.join(ARTIFACTS, `${circuit}_vkey.json`)),
            result.publicSignals, result.proof);
        if (!verified) throw new Error(`${kind} local profiling proof failed verification`);
        profiles.push({ kind, provingMs, peakRssBytes, verified, publicSignals: result.publicSignals.length });
        console.log(`    prove=${provingMs.toFixed(1)}ms peakRSS=${(peakRssBytes / 1024 / 1024 / 1024).toFixed(3)}GiB`);
    }
    const report = {
        schemaVersion: 1,
        report: "intrinsic_four_anchor_v2_local_peak_rss",
        sourcePublicRun: canonical.runId,
        sourceTensorSha256: canonical.transcriptSource.tensorSha256,
        semantics: "Local no-transaction process RSS sampled every 25 ms while retaining the exact reconstructed transcript and commitments.",
        preparationMs, preparationPeakRssBytes, profiles,
        decision: profiles.every(row => row.verified) ? "ANCHOR_V2_LOCAL_MEMORY_PROFILE_COMPLETE" : "FAIL",
    };
    fs.writeFileSync(path.join(outputDir, "memory_profile.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(`Memory profile written to ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
