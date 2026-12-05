#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Wallet, getBytes, keccak256, solidityPackedKeccak256, verifyMessage } = require("ethers");
const {
    decodeSignedInt64, encodeSignedInt64, validatePadding,
} = require("./lib/review-phase8-signed-arithmetic");
const {
    fixedPointGeometricMedianSigned, hashParts, merkleRoot, paddedVector, quantizeVector, vectorBlockRoot,
} = require("./lib/review-phase8-commitment-graph");
const { aggregateFlat } = require("./lib/tensor-aggregation");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase8-intrinsic-four-optimistic-verification-v1.json");
const argv = process.argv.slice(2);
const valueOf = flag => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
const run = argv.includes("--run"); const resume = argv.includes("--resume");
const configFile = path.resolve(ROOT, valueOf("--config") || DEFAULT_CONFIG);
const runId = valueOf("--run-id") || "intrinsic-four-optimistic-verification-audit-01";
const outputDir = path.join(ROOT, "evidence", "review-phase8-optimistic-verification", runId);

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function sha256File(file) { return sha256(fs.readFileSync(file)); }
function hex(buffer) { return `0x${Buffer.from(buffer).toString("hex")}`; }
function atomicJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true }); const temp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`); fs.renameSync(temp, file);
}
function readMatrix(file, metadata) {
    const buffer = fs.readFileSync(file);
    const expectedSha256 = metadata.sha256 ?? metadata.fileSha256;
    if (buffer.length !== metadata.rows * metadata.columns * 8 || sha256(buffer) !== expectedSha256) {
        throw new Error("Local tensor checkpoint integrity failure");
    }
    const copy = Uint8Array.from(buffer); const flat = new Float64Array(copy.buffer);
    return Array.from({ length: metadata.rows }, (_, row) =>
        Float64Array.from(flat.slice(row * metadata.columns, (row + 1) * metadata.columns)));
}
function readFloat64(file, count) {
    const buffer = fs.readFileSync(file); if (buffer.length !== count * 8) throw new Error(`Unexpected float64 size: ${file}`);
    const copy = Uint8Array.from(buffer); return Float64Array.from(new Float64Array(copy.buffer));
}
function deterministicWallet(index) {
    const privateKey = `0x${sha256(Buffer.from(`CHARON_PHASE8_AUDIT_WORKER_${index}`, "utf8"))}`;
    return new Wallet(privateKey);
}
function jsonArithmeticRows(rows) { return rows.map(row => [row.numerator, row.divisor, row.quotient, row.remainder,
    row.rounded, row.roundedField].join("|")); }

function validateConfig(config) {
    const a = config.architecture;
    if (![
        "review-phase8-intrinsic-four-optimistic-verification-v1",
        "intrinsic-four-phase11-exact-witness-proof-migration-v1",
    ].includes(config.protocolVersion)
        || a.controller !== "intrinsic-four" || a.actorParameters !== 21000
        || a.q1OnlineParameters !== 20609 || a.q2OnlineParameters !== 20609
        || a.liveParameters !== 62218 || a.blockCount !== 3889
        || a.allocatedSlots !== 62224 || a.paddingCoordinates !== 6
        || a.blockCount !== Math.ceil(a.liveParameters / a.blockSize)
        || a.allocatedSlots !== a.blockCount * a.blockSize) throw new Error("Invalid Phase-8 architecture predeclaration");
    if (config.arithmetic.signedWidthBits !== 64 || config.arithmetic.fixedPointScale !== 1e9
        || config.paddingPolicy.activeCountInLastBlock !== 10
        || config.paddingPolicy.indices.join(",") !== "62218,62219,62220,62221,62222,62223") {
        throw new Error("Invalid Phase-8 arithmetic/padding predeclaration");
    }
}

async function main() {
    const config = readJson(configFile); validateConfig(config); const a = config.architecture;
    const sourceDir = path.resolve(ROOT, config.sourceEvidence.phase5Run);
    const metadataFile = path.join(sourceDir, config.sourceEvidence.localTensorMetadata);
    const tensorFile = path.join(sourceDir, config.sourceEvidence.localTensorBinary);
    const metadata = readJson(metadataFile);
    const tensorSha256 = metadata.sha256 ?? metadata.fileSha256;
    const workerCount = metadata.workers ?? metadata.workerRows;
    if (tensorSha256 !== config.sourceEvidence.expectedTensorSha256 || sha256File(tensorFile) !== tensorSha256
        || metadata.rows !== 31 || metadata.columns !== a.liveParameters || workerCount !== 30
        || metadata.actorParameters !== a.actorParameters || metadata.criticParametersEach !== a.q1OnlineParameters) {
        throw new Error("Phase-8 frozen source mismatch");
    }
    let exactWitness = null;
    if (config.sourceEvidence.exactWitnessAudit) {
        const auditFile = path.resolve(ROOT, config.sourceEvidence.exactWitnessAudit.file);
        if (sha256File(auditFile) !== config.sourceEvidence.exactWitnessAudit.sha256) {
            throw new Error("Phase-11 exact-witness audit SHA-256 mismatch");
        }
        exactWitness = readJson(auditFile);
        if (exactWitness.result !== "EXACT_WITNESS_AVAILABLE"
            || exactWitness.source?.terminalTensorFileSha256 !== tensorSha256
            || exactWitness.source?.algorithmSeed !== config.sourceEvidence.diagnosticSeed
            || exactWitness.source?.actorSha256 !== config.sourceEvidence.expectedFrozenActorSha256
            || exactWitness.reconstruction?.aggregateActorSha256 !== config.sourceEvidence.expectedFrozenActorSha256
            || exactWitness.reconstruction?.actorVsFrozen?.maximumAbsoluteDifference !== 0) {
            throw new Error("Phase-11 exact-witness provenance gate failed");
        }
    }
    const circuitFile = path.join(outputDir, "circuit-agreement.json");
    const contractFile = path.join(outputDir, "contract-agreement.json");
    const completeFile = path.join(outputDir, "complete.json");
    console.log(`CHARON Phase-8 intrinsic-four optimistic-verification audit preflight for ${runId}`);
    console.log(`  Source:      ${config.sourceEvidence.sourceLabel ?? "frozen source"} seed ${config.sourceEvidence.diagnosticSeed}; ${workerCount} signed worker tensors`);
    console.log(`  Joint:       ${a.actorParameters} + ${a.q1OnlineParameters} + ${a.q2OnlineParameters} = ${a.liveParameters}`);
    console.log(`  Blocks:      ${a.blockCount} x ${a.blockSize} = ${a.allocatedSlots}; padding=${a.paddingCoordinates}`);
    console.log(`  Arithmetic:  signed int64 Q1e9; BN254 canonical residues; ties away from zero`);
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. No tensor was committed (add --run after circuit/contract agreement stages)."); return; }
    if (!fs.existsSync(circuitFile) || !fs.existsSync(contractFile)) {
        throw new Error("Run the Phase-8 circuit and contract agreement stages first");
    }
    if (fs.existsSync(completeFile)) {
        if (!resume) throw new Error(`Refusing to overwrite completed audit; add --resume: ${completeFile}`);
        const complete = readJson(completeFile);
        if (complete.decision !== "PHASE8_INTRINSIC_FOUR_OPTIMISTIC_VERIFICATION_AUDIT_PASS") {
            throw new Error("Existing Phase-8 completion gate is invalid");
        }
        console.log(`Phase-8 audit already complete; decision=${complete.decision}`); return;
    }
    const circuit = readJson(circuitFile); const contract = readJson(contractFile);
    if (!circuit.invalidWitnessRejected || !contract.overflowRejected || !contract.nonCanonicalRejected
        || circuit.vectorCount !== contract.vectorCount
        || JSON.stringify(jsonArithmeticRows(circuit.rows)) !== JSON.stringify(jsonArithmeticRows(contract.rows))) {
        throw new Error("BigInt/circuit/int256 agreement gate failed");
    }

    const rows = readMatrix(tensorFile, metadata); const workerFloats = rows.slice(1);
    const workerModels = [];
    let minimum = Infinity; let maximum = -Infinity;
    for (let worker = 0; worker < workerFloats.length; worker += 1) {
        for (const value of workerFloats[worker]) { if (!Number.isFinite(value)) throw new Error("Non-finite worker tensor");
            minimum = Math.min(minimum, value); maximum = Math.max(maximum, value); }
        workerModels.push(quantizeVector(workerFloats[worker], config.arithmetic.fixedPointScale));
        console.log(`  quantized worker ${worker + 1}/${workerFloats.length}`);
    }

    const membershipLeaves = []; const workerRoots = []; const signedWorkers = [];
    for (let worker = 0; worker < workerModels.length; worker += 1) {
        const wallet = deterministicWallet(worker); membershipLeaves.push(hashParts("membership", BigInt(worker), wallet.address));
        const root = vectorBlockRoot(paddedVector(workerModels[worker], a.allocatedSlots), {
            liveParameters: a.liveParameters, allocatedSlots: a.allocatedSlots,
            blockSize: a.blockSize, blockCount: a.blockCount, domain: `worker:${worker}` }).root;
        const signature = await wallet.signMessage(root); const recovered = verifyMessage(root, signature);
        if (recovered.toLowerCase() !== wallet.address.toLowerCase()) throw new Error(`Worker ${worker} signature failure`);
        workerRoots.push(root); signedWorkers.push({ worker, address: wallet.address, tensorRoot: hex(root), signature, recovered });
        console.log(`  committed/signed worker ${worker + 1}/${workerModels.length}`);
    }
    const membershipRoot = merkleRoot(membershipLeaves, 32, "membership");
    const workerRootLeaves = workerRoots.map((root, worker) => hashParts("signed-worker-root", BigInt(worker), root));
    const orderedWorkerTensorRoot = merkleRoot(workerRootLeaves, 32, "worker-tensors");
    const aggregationInputCommitment = hashParts("aggregation-input", membershipRoot, orderedWorkerTensorRoot,
        BigInt(a.liveParameters), BigInt(a.blockSize), BigInt(a.blockCount));

    const transcript = fixedPointGeometricMedianSigned(workerModels, { iterations: a.weiszfeldIterations,
        blockSize: a.blockSize, onIteration: (iteration, total) => console.log(`  fixed Weiszfeld iteration ${iteration}/${total}`) });
    const iterationRows = [];
    for (let iteration = 0; iteration < transcript.iterates.length; iteration += 1) {
        const iterateRoot = vectorBlockRoot(paddedVector(transcript.iterates[iteration], a.allocatedSlots), {
            liveParameters: a.liveParameters, allocatedSlots: a.allocatedSlots,
            blockSize: a.blockSize, blockCount: a.blockCount, domain: `iterate:${iteration}` }).root;
        const diagnostics = iteration === 0 ? null : transcript.iterationDiagnostics[iteration - 1];
        const commitment = hashParts("iteration-commitment", aggregationInputCommitment, BigInt(iteration), iterateRoot,
            diagnostics?.distanceRoot || Buffer.alloc(32), diagnostics?.inverseRoot || Buffer.alloc(32));
        iterationRows.push({ iteration, iterateRoot: hex(iterateRoot),
            distanceTraceRootsRoot: diagnostics ? hex(diagnostics.distanceRoot) : null,
            inverseWeightRoot: diagnostics ? hex(diagnostics.inverseRoot) : null,
            commitment: hex(commitment) });
    }

    const final = transcript.iterates.at(-1); const actor = final.slice(0, a.actorParameters);
    const actorBlocks = Math.ceil(a.actorParameters / a.blockSize); const actorSlots = actorBlocks * a.blockSize;
    const finalActorRoot = vectorBlockRoot(paddedVector(actor, actorSlots), { liveParameters: a.actorParameters,
        allocatedSlots: actorSlots, blockSize: a.blockSize, blockCount: actorBlocks, domain: "final-actor" }).root;
    const authorizedModel = solidityPackedKeccak256(["string", "bytes32", "uint256", "uint256", "uint256"],
        ["CHARON_INTRINSIC_FOUR_FIXED_ACTOR_V1", hex(finalActorRoot), a.actorParameters, 26, 4]);
    const actionHash = hex(hashParts("intrinsic-action", Buffer.concat([0n, 0n, 0n, 0n].map(value => {
        const b = Buffer.alloc(8); b.writeBigInt64BE(value); return b; }))));
    const weightHash = hex(hashParts("accepted-weights", "12,31.6,24.5,12,19.9"));
    const candidateRoot = hex(hashParts("candidate-root", "phase8-canonical-candidate-set"));
    const providerHash = hex(hashParts("selected-provider", "hyperlane"));
    const contextHash = hex(hashParts("routing-context", "chain-pair|epoch|nonce"));
    const routingBinding = solidityPackedKeccak256(
        ["string", "bytes32", "bytes32", "bytes32", "bytes32", "bytes32", "bytes32"],
        ["CHARON_INTRINSIC_FOUR_ROUTE_BINDING_V1", authorizedModel, actionHash, weightHash,
            candidateRoot, providerHash, contextHash]);

    const lastPadded = paddedVector(final, a.allocatedSlots); validatePadding(lastPadded, a.liveParameters, a.allocatedSlots);
    const originalLastBlock = iterationRows.at(-1).iterateRoot;
    const mutatedPadding = BigInt64Array.from(lastPadded); mutatedPadding[a.liveParameters] = 1n;
    let paddingMutationRejected = false;
    try { vectorBlockRoot(mutatedPadding, { liveParameters: a.liveParameters, allocatedSlots: a.allocatedSlots,
        blockSize: a.blockSize, blockCount: a.blockCount, domain: `iterate:${a.weiszfeldIterations}` }); }
    catch { paddingMutationRejected = true; }
    if (!paddingMutationRejected) throw new Error("Padding mutation was accepted");
    const liveDistance = (() => { let total = 0n; for (let i = 0; i < a.liveParameters; i++) {
        const delta = workerModels[0][i] - final[i]; total += delta * delta; } return total; })();
    const zeroPaddedDistance = (() => { let total = 0n; for (let i = 0; i < a.allocatedSlots; i++) {
        const left = i < a.liveParameters ? workerModels[0][i] : 0n; const delta = left - lastPadded[i]; total += delta * delta; }
        return total; })();
    if (liveDistance !== zeroPaddedDistance) throw new Error("Zero padding changed distance semantics");

    const floatActorFile = config.sourceEvidence.floatActorFile
        ? path.join(sourceDir, config.sourceEvidence.floatActorFile) : null;
    // The Phase-11 terminal source stores all final local vectors rather than
    // a duplicate aggregate file. Reconstruct it deterministically when that
    // is the declared source, then bind it to the exact-witness audit above.
    const floatActor = floatActorFile && fs.existsSync(floatActorFile)
        ? readFloat64(floatActorFile, a.actorParameters)
        : aggregateFlat(workerFloats, "geometric_median", { iterations: a.weiszfeldIterations, tolerance: 1e-6 })
            .slice(0, a.actorParameters);
    let squared = 0; let maxAbs = 0;
    for (let index = 0; index < a.actorParameters; index += 1) {
        const difference = Number(actor[index]) / config.arithmetic.fixedPointScale - floatActor[index];
        squared += difference * difference; maxAbs = Math.max(maxAbs, Math.abs(difference));
    }
    const rms = Math.sqrt(squared / a.actorParameters);

    // Check sample values are canonical in the field in both directions.
    for (const worker of [0, 7, 29]) for (const coordinate of [0, 1, a.liveParameters - 1]) {
        const value = workerModels[worker][coordinate];
        if (decodeSignedInt64(encodeSignedInt64(value)) !== value) throw new Error("Signed field round-trip failure");
    }
    const graph = {
        membership: { root: hex(membershipRoot), workers: signedWorkers.map(({ worker, address }) => ({ worker, address })) },
        signedWorkerTensors: { root: hex(orderedWorkerTensorRoot), workers: signedWorkers },
        aggregationInput: { commitment: hex(aggregationInputCommitment), liveParameters: a.liveParameters },
        iterations: iterationRows,
        finalAggregatedActor: { root: hex(finalActorRoot), parameters: a.actorParameters },
        authorizedModel: { hash: authorizedModel, architecture: "26->128->128->8; intrinsic action 4D" },
        routing: { binding: routingBinding, actionHash, weightHash, candidateRoot, providerHash, contextHash },
    };
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion,
        decision: "PHASE8_INTRINSIC_FOUR_OPTIMISTIC_VERIFICATION_AUDIT_PASS",
        architecture: { ...a }, source: { diagnosticSeed: config.sourceEvidence.diagnosticSeed, tensorSha256,
            ...(exactWitness ? { exactWitnessAuditSha256: config.sourceEvidence.exactWitnessAudit.sha256,
                exactFrozenActorSha256: config.sourceEvidence.expectedFrozenActorSha256 } : {}),
            floatMinimum: minimum, floatMaximum: maximum },
        arithmeticAgreement: { circuitVectors: circuit.vectorCount, contractVectors: contract.vectorCount,
            rowsIdentical: true, invalidCircuitWitnessRejected: circuit.invalidWitnessRejected,
            solidityOverflowRejected: contract.overflowRejected, solidityNonCanonicalRejected: contract.nonCanonicalRejected },
        padding: { coordinates: config.paddingPolicy.indices, activeInLastBlock: 10,
            paddingMutationRejected, distanceUnchanged: liveDistance === zeroPaddedDistance,
            aggregationExcluded: final.length === a.liveParameters, finalModelExcluded: actor.length === a.actorParameters,
            finalIterateRoot: originalLastBlock },
        floatFixedDiagnostic: { actorParameters: a.actorParameters, rmsDifference: rms, maximumAbsoluteDifference: maxAbs,
            interpretation: "deployment-profile quantization diagnostic; not bit-identical float64 equivalence" },
        commitmentGraphVerified: true, allWorkerSignaturesVerified: signedWorkers.length === 30,
        claimScope: config.claimScope };
    atomicJson(path.join(outputDir, "commitment-graph.json"), graph);
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(completeFile, { schemaVersion: 1, protocolVersion: config.protocolVersion,
        decision: gate.decision, gateSha256: sha256File(path.join(outputDir, "gate.json")),
        commitmentGraphSha256: sha256File(path.join(outputDir, "commitment-graph.json")) });
    console.log(`Phase-8 optimistic-verification audit written to ${outputDir}`);
    console.log(`  Signed workers: 30/30; arithmetic vectors: ${circuit.vectorCount}/${contract.vectorCount}`);
    console.log(`  Padding: ${a.paddingCoordinates} zero slots; mutation rejected=${paddingMutationRejected}`);
    console.log(`  Fixed-vs-float actor: RMS=${rms.toExponential(3)} max=${maxAbs.toExponential(3)}`);
    console.log(`  Decision: ${gate.decision}`);
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
