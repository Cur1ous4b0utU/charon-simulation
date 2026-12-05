"use strict";

// Reconstructs the terminal clean federation transition from the persisted
// Phase-11 local tensors.  This is deliberately an audit, not training: it
// never samples an environment, changes an actor, or writes into Phase-11.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { aggregateFlat } = require("./lib/tensor-aggregation");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_SOURCE = path.join(ROOT, "evidence", "review-phase11-charon-federated-training",
    "intrinsic-four-final-charon-training-20seed-01", "algorithm-seed-7031");
const DEFAULT_OUTPUT = path.join(ROOT, "evidence", "intrinsic-four-exact-witness-audit",
    "intrinsic-four-phase11-terminal-witness-7031-01");

function hasFlag(flag) { return process.argv.includes(flag); }
function argValue(flag, fallback = null) {
    const index = process.argv.indexOf(flag);
    return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function sha256Float64(vector) {
    return sha256(Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength));
}
function compare(left, right) {
    if (left.length !== right.length) throw new Error("Comparison lengths differ");
    let equal = 0; let maximumAbsoluteDifference = 0; let sumAbsoluteDifference = 0;
    for (let i = 0; i < left.length; i++) {
        const difference = Math.abs(left[i] - right[i]);
        if (difference === 0) equal++;
        maximumAbsoluteDifference = Math.max(maximumAbsoluteDifference, difference);
        sumAbsoluteDifference += difference;
    }
    return { elements: left.length, exactEqualElements: equal, maximumAbsoluteDifference,
        meanAbsoluteDifference: sumAbsoluteDifference / left.length };
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function fail(message) { throw new Error(`INVALID_EXACT_WITNESS_PROVENANCE: ${message}`); }

function main() {
    const sourceDir = path.resolve(argValue("--source-dir", DEFAULT_SOURCE));
    const outputDir = path.resolve(argValue("--output-dir", DEFAULT_OUTPUT));
    const run = hasFlag("--run");
    const runId = argValue("--run-id", path.basename(outputDir));
    const frozen = readJson(path.join(sourceDir, "frozen-actor.json"));
    const metadata = readJson(path.join(sourceDir, "terminal-local-tensors.json"));
    const rawFile = path.join(sourceDir, "terminal-local-tensors.f64");
    const raw = fs.readFileSync(rawFile);

    if (frozen.algorithmSeed !== 7031) fail(`expected frozen seed 7031, received ${frozen.algorithmSeed}`);
    if (frozen.actionSemantics?.mappingId !== "intrinsic_four"
        || frozen.actionSemantics?.residualActionDimension !== 4) fail("source actor is not intrinsic-four");
    if (frozen.actorParameterCount !== 21000 || frozen.criticParameterCountEach !== 20609) {
        fail("source model shape is not 21,000 + 20,609 + 20,609");
    }
    if (frozen.modelSelection?.selectedFederationRound !== 20
        || frozen.modelSelection?.selectedFile !== "checkpoint-round-20-actor.json") {
        fail("selected actor is not the terminal round-20 checkpoint");
    }
    if (metadata.round !== 20 || metadata.rows !== 31 || metadata.columns !== 62218
        || metadata.anchorRow !== 0 || metadata.workerRowStart !== 1 || metadata.workerRows !== 30) {
        fail("terminal tensor matrix shape/roles do not match the frozen Phase-11 protocol");
    }
    if (metadata.actorParameters !== 21000 || metadata.criticParametersEach !== 20609) {
        fail("terminal tensor matrix module shape does not match frozen actor");
    }
    if (raw.length !== metadata.rows * metadata.columns * Float64Array.BYTES_PER_ELEMENT) {
        fail("terminal tensor file byte length does not match metadata");
    }
    if (sha256(raw) !== metadata.fileSha256) fail("terminal tensor file SHA-256 mismatch");

    const rows = [];
    for (let row = 0; row < metadata.rows; row++) {
        const offset = raw.byteOffset + row * metadata.columns * Float64Array.BYTES_PER_ELEMENT;
        const vector = new Float64Array(raw.buffer, offset, metadata.columns);
        if (sha256Float64(vector) !== metadata.rowSha256[row]) fail(`row ${row} SHA-256 mismatch`);
        rows.push(vector);
    }

    // This duplicates the final clean transition in train_v286_federated_sac:
    // the anchor is retained for provenance; rows 1..30 are aggregated with
    // the predeclared joint actor+Q1+Q2, ten-iteration Weiszfeld operator.
    const aggregate = aggregateFlat(rows.slice(metadata.workerRowStart), "geometric_median",
        { iterations: 10, tolerance: 1e-6 });
    const aggregateActor = aggregate.slice(0, frozen.actorParameterCount);
    const frozenActor = Float64Array.from(frozen.flatActor);
    const checkpoint = readJson(path.join(sourceDir, frozen.modelSelection.selectedFile));
    const checkpointActor = Float64Array.from(checkpoint.flatActor);
    const againstFrozen = compare(aggregateActor, frozenActor);
    const againstCheckpoint = compare(aggregateActor, checkpointActor);
    if (againstFrozen.exactEqualElements !== frozenActor.length
        || againstCheckpoint.exactEqualElements !== checkpointActor.length
        || sha256Float64(aggregateActor) !== frozen.actorSha256) {
        fail("reconstructed terminal aggregate does not exactly reproduce the selected actor");
    }

    const report = {
        schemaVersion: 1,
        audit: "intrinsic_four_phase11_exact_terminal_witness",
        runId,
        result: "EXACT_WITNESS_AVAILABLE",
        scope: "clean terminal round-20 joint actor+Q1+Q2 aggregation reconstruction; no retraining or retuning",
        source: {
            algorithmSeed: frozen.algorithmSeed,
            protocolVersion: frozen.protocolVersion,
            selectedRound: frozen.modelSelection.selectedFederationRound,
            selectedCheckpoint: frozen.modelSelection.selectedFile,
            terminalTensorFile: path.basename(rawFile),
            terminalTensorFileSha256: metadata.fileSha256,
            rows: metadata.rows,
            workerRows: metadata.workerRows,
            columns: metadata.columns,
            modules: metadata.modules,
            mappingId: frozen.actionSemantics.mappingId,
            actorSha256: frozen.actorSha256
        },
        reconstruction: {
            aggregationScope: "joint_actor_q1_q2",
            operator: "geometric_median",
            iterations: 10,
            tolerance: 1e-6,
            aggregateFullTensorSha256: sha256Float64(aggregate),
            aggregateActorSha256: sha256Float64(aggregateActor),
            actorVsFrozen: againstFrozen,
            actorVsSelectedCheckpoint: againstCheckpoint
        },
        interpretation: "The stored round-20 witness exactly reconstructs the frozen selected actor. It is eligible as the source witness for an architecture-consistency proof migration; it does not itself establish a public-chain proof or a formal equivalence to arbitrary float64 aggregation."
    };

    console.log("Intrinsic-four Phase-11 exact witness audit");
    console.log(`  Source:       ${sourceDir}`);
    console.log(`  Terminal:     ${metadata.workerRows} worker tensors + one retained anchor; ${metadata.columns} parameters`);
    console.log("  Aggregation:  joint actor+Q1+Q2, geometric median / 10 Weiszfeld iterations");
    console.log(`  Actor hash:   ${report.reconstruction.aggregateActorSha256}`);
    console.log(`  Match:        ${againstFrozen.exactEqualElements}/${againstFrozen.elements}; max abs=${againstFrozen.maximumAbsoluteDifference}`);
    console.log(`  Decision:     ${report.result}`);
    if (!run) {
        console.log("  Dry run only. Add --run to write an isolated provenance report.");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(path.join(outputDir, "exact-witness-provenance.json"), JSON.stringify(report, null, 2));
    console.log(`  Evidence:     ${outputDir}`);
}

main();
