#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const snarkjs = require("snarkjs");
const {
    DOMAINS,
    MODEL_SIZE,
    MODEL_TREE_DEPTH,
    NUM_BLOCKS,
    NUM_WORKERS,
    OFFSET,
    TRACE_TREE_DEPTH,
    buildMerkleTree,
    distanceTrace,
    merklePath,
    poseidonContext,
} = require("./lib/geometric-median-fraud-proof");

const ROOT = path.resolve(__dirname, "..");
const ARTIFACT_DIR = path.join(ROOT, "build", "zkp", "geometric_median_distance_anchor_v2");
const WASM = path.join(ARTIFACT_DIR, "geometric_median_distance_js", "geometric_median_distance.wasm");
const ZKEY = path.join(ARTIFACT_DIR, "geometric_median_distance_final.zkey");
const VKEY = path.join(ARTIFACT_DIR, "geometric_median_distance_vkey.json");

function sha256(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function strings(values) {
    return values.map(String);
}

function vectorTree(values, domainTag, proofDomain, workerOrIteration, hash) {
    const leaves = new Array(2 ** MODEL_TREE_DEPTH);
    for (let coordinate = 0; coordinate < leaves.length; coordinate += 1) {
        const value = coordinate < MODEL_SIZE ? values[coordinate] : 0;
        leaves[coordinate] = hash([
            domainTag, proofDomain, BigInt(workerOrIteration), BigInt(coordinate), BigInt(value),
        ]);
    }
    return buildMerkleTree(leaves, MODEL_TREE_DEPTH, hash);
}

function traceTree(states, proofDomain, iteration, worker, hash, offset = 0n) {
    const leaves = new Array(2 ** TRACE_TREE_DEPTH);
    for (let state = 0; state < leaves.length; state += 1) {
        const value = state <= NUM_BLOCKS ? states[state] + offset : 0n;
        leaves[state] = hash([
            DOMAINS.distanceTrace, proofDomain, BigInt(iteration), BigInt(worker), BigInt(state), value,
        ]);
    }
    return buildMerkleTree(leaves, TRACE_TREE_DEPTH, hash);
}

function outerTree(realRoot, worker, proofDomain, iteration, domainTag, hash) {
    const leaves = new Array(32);
    for (let index = 0; index < leaves.length; index += 1) {
        leaves[index] = hash([
            domainTag, proofDomain, BigInt(iteration), BigInt(index), index === worker ? realRoot : 0n,
        ]);
    }
    return buildMerkleTree(leaves, 5, hash);
}

function workerOuterTree(realRoot, worker, proofDomain, hash) {
    const leaves = new Array(32);
    for (let index = 0; index < leaves.length; index += 1) {
        leaves[index] = hash([
            DOMAINS.workerRoot, proofDomain, BigInt(index), index === worker ? realRoot : 0n,
        ]);
    }
    return buildMerkleTree(leaves, 5, hash);
}

function parseArgs(argv) {
    const result = { runId: "geometric-median-distance-anchor-v2-audit-01" };
    for (let index = 0; index < argv.length; index += 1) {
        if (argv[index] === "--run-id") result.runId = String(argv[++index]);
        else throw new Error(`Unknown argument: ${argv[index]}`);
    }
    if (!/^[A-Za-z0-9._-]+$/.test(result.runId)) throw new Error("Invalid --run-id");
    return result;
}

function distanceInput(context, offset = 0n) {
    const { hash, proofDomain, worker, iteration, workerValues, iterateValues,
        workerTree, iterateTree, workerRootsTree, states } = context;
    const committedTraceTree = traceTree(states, proofDomain, iteration, worker, hash, offset);
    const distanceRootsTree = outerTree(
        committedTraceTree.root, worker, proofDomain, iteration, DOMAINS.distanceRoot, hash,
    );
    const workerBlock = [];
    const iterateBlock = [];
    const workerPaths = [];
    const iteratePaths = [];
    for (let coordinate = 0; coordinate < 16; coordinate += 1) {
        workerBlock.push(workerValues[coordinate]);
        iterateBlock.push(iterateValues[coordinate]);
        workerPaths.push(strings(merklePath(workerTree, coordinate).elements));
        iteratePaths.push(strings(merklePath(iterateTree, coordinate).elements));
    }
    return {
        proofDomain: String(proofDomain),
        workerModelRootsRoot: String(workerRootsTree.root),
        previousIterateRoot: String(iterateTree.root),
        distanceTraceRootsRoot: String(distanceRootsTree.root),
        iteration,
        challengedWorker: worker,
        challengedBlock: 0,
        workerEncodedValues: workerBlock,
        workerModelPaths: workerPaths,
        workerRootPath: strings(merklePath(workerRootsTree, worker).elements),
        previousEncodedValues: iterateBlock,
        previousIteratePaths: iteratePaths,
        priorAccumulator: String(offset),
        nextAccumulator: String(states[1] + offset),
        priorAccumulatorPath: strings(merklePath(committedTraceTree, 0).elements),
        nextAccumulatorPath: strings(merklePath(committedTraceTree, 1).elements),
        distanceTraceRoot: String(committedTraceTree.root),
        distanceTraceRootPath: strings(merklePath(distanceRootsTree, worker).elements),
    };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    for (const file of [WASM, ZKEY, VKEY]) if (!fs.existsSync(file)) throw new Error(`Missing anchored artifact: ${file}`);

    console.log("CHARON geometric-median distance-anchor soundness audit");
    console.log("  Positive: honest block-0 prefix transition must prove and verify");
    console.log("  Negative: globally offset prefix trace C=1 must be unsatisfiable");

    const { hash } = await poseidonContext();
    const proofDomain = 2718281828n;
    const worker = 0;
    const iteration = 0;
    const workerValues = new Uint32Array(MODEL_SIZE);
    const iterateValues = new Uint32Array(MODEL_SIZE);
    for (let coordinate = 0; coordinate < MODEL_SIZE; coordinate += 1) {
        workerValues[coordinate] = OFFSET + (coordinate % 101);
        iterateValues[coordinate] = OFFSET;
    }
    const workerTree = vectorTree(workerValues, DOMAINS.workerValue, proofDomain, worker, hash);
    const iterateTree = vectorTree(iterateValues, DOMAINS.iterateValue, proofDomain, iteration, hash);
    const workerRootsTree = workerOuterTree(workerTree.root, worker, proofDomain, hash);
    const states = distanceTrace(workerValues, iterateValues);
    const context = { hash, proofDomain, worker, iteration, workerValues, iterateValues,
        workerTree, iterateTree, workerRootsTree, states };
    const honest = distanceInput(context, 0n);
    const honestResult = await snarkjs.groth16.fullProve(honest, WASM, ZKEY);
    const vkey = JSON.parse(fs.readFileSync(VKEY, "utf8"));
    const honestVerified = await snarkjs.groth16.verify(vkey, honestResult.publicSignals, honestResult.proof);
    if (!honestVerified) throw new Error("Honest block-0 transition failed verification");

    const malicious = distanceInput(context, 1n);
    let offsetRejected = false;
    let rejectionMessage = null;
    try {
        await snarkjs.groth16.fullProve(malicious, WASM, ZKEY);
    } catch (error) {
        offsetRejected = true;
        rejectionMessage = String(error.message || error).slice(0, 500);
    }
    if (!offsetRejected) throw new Error("OFFSET_TRACE_ATTACK_ACCEPTED: block-0 prefix was not anchored to zero");

    const outputDir = path.join(ROOT, "evidence", "scenario3", options.runId);
    fs.mkdirSync(outputDir, { recursive: true });
    const report = {
        schemaVersion: 1,
        protocolVersion: "geometric-median-distance-anchor-v2",
        runId: options.runId,
        vectorSize: MODEL_SIZE,
        blockSize: 16,
        numBlocks: NUM_BLOCKS,
        anchorRule: "challengedBlock == 0 implies priorAccumulator == 0",
        honestBlockZeroProofVerified: honestVerified,
        offsetTraceAttack: { offset: "1", rejected: offsetRejected, rejectionMessage },
        artifacts: {
            wasmSha256: sha256(WASM),
            zkeySha256: sha256(ZKEY),
            vkeySha256: sha256(VKEY),
        },
        decision: "GEOMETRIC_MEDIAN_DISTANCE_PREFIX_ANCHOR_V2_PASS",
    };
    fs.writeFileSync(path.join(outputDir, "gate.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`Distance-anchor audit written to ${outputDir}`);
    console.log(`  Honest block-0 proof verified: ${honestVerified}`);
    console.log(`  Offset trace C=1 rejected: ${offsetRejected}`);
    console.log(`  Decision: ${report.decision}`);
}

main().catch((error) => {
    console.error(error.stack || error);
    process.exitCode = 1;
});
