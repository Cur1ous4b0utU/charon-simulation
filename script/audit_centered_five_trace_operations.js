"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

function argValue(name, fallback) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256(buffer) { return crypto.createHash("sha256").update(buffer).digest(); }
function stats(values) {
    const ordered = [...values].sort((a, b) => a - b);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.length > 1
        ? values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1) : 0;
    const percentile = (p) => ordered[Math.min(ordered.length - 1, Math.floor(p * ordered.length))];
    return { count: values.length, mean, median: percentile(0.5), p95: percentile(0.95),
        min: ordered[0], max: ordered[ordered.length - 1], sampleStandardDeviation: Math.sqrt(variance) };
}

function calculateLayout(profile, encoding) {
    const workers = Number(profile.numWorkers); const iterations = Number(profile.iterations);
    const modelSize = Number(profile.jointVector.modelSize); const blocks = Number(profile.numBlocks);
    const sections = [
        ["worker_models", workers * modelSize * encoding.coordinateBytes],
        ["iterates", (iterations + 1) * modelSize * encoding.coordinateBytes],
        ["distance_accumulator_traces", iterations * workers * (blocks + 1) * encoding.distanceAccumulatorBytes],
        ["distances", iterations * workers * encoding.distanceBytes],
        ["inverse_weights", iterations * workers * encoding.inverseWeightBytes],
        ["commitment_roots", (workers + (iterations + 1) + 2 * iterations) * encoding.commitmentBytes],
    ];
    let offset = 0;
    const mapped = sections.map(([name, bytes]) => { const row = { name, offset, bytes }; offset += bytes; return row; });
    const chunks = Math.ceil(offset / encoding.chunkBytes);
    const treeDepth = Math.ceil(Math.log2(Math.max(1, chunks)));
    return { sections: mapped, totalBytes: offset, chunkBytes: encoding.chunkBytes, chunks, treeDepth,
        singleChunkWitnessBytes: encoding.chunkBytes + treeDepth * encoding.commitmentBytes + 32 };
}

function deterministicChunk(seed, index, length) {
    const output = Buffer.allocUnsafe(length); let cursor = 0; let counter = 0;
    while (cursor < length) {
        const digest = crypto.createHash("sha256").update(`${seed}:${index}:${counter}`).digest();
        digest.copy(output, cursor, 0, Math.min(digest.length, length - cursor));
        cursor += digest.length; counter += 1;
    }
    return output;
}
function merkleLayers(leaves) {
    const layers = [leaves];
    while (layers[layers.length - 1].length > 1) {
        const prior = layers[layers.length - 1]; const next = [];
        for (let index = 0; index < prior.length; index += 2) {
            next.push(sha256(Buffer.concat([prior[index], prior[index + 1] ?? prior[index]])));
        }
        layers.push(next);
    }
    return layers;
}
function merkleProof(layers, leafIndex) {
    const proof = []; let index = leafIndex;
    for (let level = 0; level < layers.length - 1; level += 1) {
        const sibling = index ^ 1;
        proof.push(layers[level][sibling] ?? layers[level][index]); index = Math.floor(index / 2);
    }
    return proof;
}
function verifyProof(leaf, leafIndex, proof, root) {
    let hash = leaf; let index = leafIndex;
    for (const sibling of proof) {
        hash = sha256(index % 2 === 0 ? Buffer.concat([hash, sibling]) : Buffer.concat([sibling, hash]));
        index = Math.floor(index / 2);
    }
    return hash.equals(root);
}

function main() {
    const configFile = path.resolve(argValue("config", path.join(ROOT, "configs",
        "post-final-centered-five-trace-operations-v1.json")));
    const config = readJson(configFile); const profileFile = path.resolve(ROOT, config.fraudProofProfile);
    const profile = readJson(profileFile); const local = readJson(path.resolve(ROOT, config.localBenchmark));
    const publicEvidence = readJson(path.resolve(ROOT, config.publicTestnetEvidence));
    const runId = argValue("run-id", config.outputDefaults.runId);
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
    const layout = calculateLayout(profile, config.serialization);
    if (profile.jointVector.modelSize !== 62732 || local.verifiedProofs !== local.measuredProofs
        || publicEvidence.verifiedProofs !== publicEvidence.expectedProofs
        || publicEvidence.profileId !== profile.profileId) throw new Error("Centered-five trace source integrity check failed");
    console.log(`CHARON centered-five trace/DA operations preflight for ${runId}`);
    console.log(`  Layout: ${layout.totalBytes.toLocaleString()} bytes; ${layout.chunks} x ${layout.chunkBytes}-byte chunks`);
    console.log(`  Sources: ${local.verifiedProofs}/${local.measuredProofs} local proofs; ${publicEvidence.verifiedProofs}/${publicEvidence.expectedProofs} public chains`);
    console.log("  Scope: local DA-layout I/O plus observed public gas; no DA-provider or economic-equilibrium claim");
    if (!process.argv.includes("--run")) { console.log("Preflight passed. Add --run to materialize and measure."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const payload = path.join(outputDir, "canonical-da-layout.bin"); const handle = fs.openSync(payload, "w");
    const leaves = []; let zeroBytes = 0; const buildStart = process.hrtime.bigint();
    try {
        for (let index = 0; index < layout.chunks; index += 1) {
            const length = Math.min(layout.chunkBytes, layout.totalBytes - index * layout.chunkBytes);
            const chunk = deterministicChunk(`${profile.profileId}:DA-V1`, index, length);
            for (const value of chunk) zeroBytes += Number(value === 0);
            fs.writeSync(handle, chunk); leaves.push(sha256(chunk));
        }
    } finally { fs.closeSync(handle); }
    const materializationMs = Number(process.hrtime.bigint() - buildStart) / 1e6;
    const layers = merkleLayers(leaves); const root = layers[layers.length - 1][0];
    const fd = fs.openSync(payload, "r"); const retrievalRows = [];
    try {
        for (let sample = 0; sample < config.serialization.retrievalSamples; sample += 1) {
            const selector = crypto.createHash("sha256").update(`${runId}:sample:${sample}`).digest().readUInt32BE(0);
            const byteOffset = selector % layout.totalBytes; const localizationStart = process.hrtime.bigint();
            const section = layout.sections.find(item => byteOffset >= item.offset
                && byteOffset < item.offset + item.bytes);
            const chunkIndex = Math.floor(byteOffset / layout.chunkBytes);
            const offsetWithinChunk = byteOffset - chunkIndex * layout.chunkBytes;
            const localizationMs = Number(process.hrtime.bigint() - localizationStart) / 1e6;
            const length = Math.min(layout.chunkBytes, layout.totalBytes - chunkIndex * layout.chunkBytes);
            const buffer = Buffer.allocUnsafe(length); const start = process.hrtime.bigint();
            fs.readSync(fd, buffer, 0, length, chunkIndex * layout.chunkBytes);
            const proof = merkleProof(layers, chunkIndex); const valid = verifyProof(sha256(buffer), chunkIndex, proof, root);
            const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
            if (!valid) throw new Error("DA chunk Merkle proof failed");
            retrievalRows.push({ sample, section: section.name, byteOffset, chunkIndex, offsetWithinChunk,
                localizationMs, chunkBytes: length, proofBytes: proof.length * 32,
                witnessBytes: length + proof.length * 32 + 32, retrievalAndVerificationMs: elapsedMs });
        }
    } finally { fs.closeSync(fd); }
    const nonzeroBytes = layout.totalBytes - zeroBytes;
    const gasTypes = ["initial", "distance", "inverse", "coordinate"];
    const observed = gasTypes.map(type => ({ type, challengeGasMean: publicEvidence.challengeGas[type].mean,
        resolutionGasMean: publicEvidence.resolutionGas[type].mean,
        lifecycleGasMean: publicEvidence.challengeGas[type].mean + publicEvidence.resolutionGas[type].mean }));
    const report = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        generatedAt: new Date().toISOString(), profile: { profileId: profile.profileId,
            modelSize: profile.jointVector.modelSize, numBlocks: profile.numBlocks,
            workers: profile.numWorkers, iterations: profile.iterations },
        sourceEvidence: { localBenchmark: config.localBenchmark, localVerifiedProofs: local.verifiedProofs,
            publicTestnetEvidence: config.publicTestnetEvidence, publicVerifiedChains: publicEvidence.verifiedProofs },
        canonicalSerialization: { ...layout, encoding: config.serialization,
            materializationMs, chunkMerkleRootSha256: root.toString("hex"), materializedContent:
            "deterministic byte-layout surrogate with the exact declared field sizes; not the discarded private witness values" },
        retrieval: { samples: retrievalRows.length,
            challengeLocalizationMs: stats(retrievalRows.map(row => row.localizationMs)),
            retrievalAndVerificationMs: stats(retrievalRows.map(row => row.retrievalAndVerificationMs)),
            witnessBytes: stats(retrievalRows.map(row => row.witnessBytes)), allProofsVerified: true },
        publicationCostBounds: { rawCalldataGasLowerBoundAllZero: layout.totalBytes * 4,
            rawCalldataGasUpperBoundAllNonzero: layout.totalBytes * 16,
            deterministicLayoutSurrogateGas: zeroBytes * 4 + nonzeroBytes * 16,
            estimatedEip4844Blobs: Math.ceil(layout.totalBytes / 131072),
            status: "analytical byte/gas accounting only; no public DA-provider publication was sent" },
        challengerEconomics: { observedBaseSepoliaGas: observed,
            proposalBondWei: publicEvidence.proposalBondWei,
            proposalBondState: publicEvidence.proposalBondState,
            configuredSignerRoles: publicEvidence.signerRoles,
            economicCalibrationEstablished: false },
        limitations: [config.claimBoundary.notMeasured,
            "The retrieval benchmark measures local filesystem chunk access and SHA-256 authentication, not network retrieval.",
            "The same funded signer played proposer and test challenger in the cited public run."],
        decision: "CENTERED_FIVE_TRACE_OPERATIONS_REPORTED_WITH_DA_AND_ECONOMIC_LIMITATIONS" };
    fs.unlinkSync(payload);
    fs.writeFileSync(path.join(outputDir, "trace-operations.json"), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(outputDir, "retrieval-samples.csv"),
        [Object.keys(retrievalRows[0]).join(","), ...retrievalRows.map(row => Object.values(row).join(","))].join("\n"));
    console.log(`Trace/DA operations evidence written to ${outputDir}`);
    console.log(`  Canonical layout: ${(layout.totalBytes / 1048576).toFixed(3)} MiB; chunks=${layout.chunks}; root=${root.toString("hex").slice(0, 16)}...`);
    console.log(`  Localization p95: ${report.retrieval.challengeLocalizationMs.p95.toFixed(6)} ms; retrieval+verify p95: ${report.retrieval.retrievalAndVerificationMs.p95.toFixed(3)} ms`);
    console.log(`  Decision: ${report.decision}`);
}

if (require.main === module) main();
module.exports = { calculateLayout, deterministicChunk, merkleLayers, merkleProof, verifyProof, stats };
