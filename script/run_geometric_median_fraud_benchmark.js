#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const snarkjs = require("snarkjs");
const {
    BLOCK_SIZE,
    ITERATIONS,
    MODEL_SIZE,
    NUM_BLOCKS,
    NUM_WORKERS,
    PROFILE,
    buildFraudProofCommitments,
    coordinateWitness,
    distanceWitness,
    fixedPointGeometricMedian,
    initialWitness,
    inverseWitness,
    makeSeededWorkerModels,
} = require("./lib/geometric-median-fraud-proof");
const {
    atomicWriteJson,
    bootstrapMeanCi,
    ensureFreshOutputDir,
    hardwareProfile,
    sha256File,
    summarize,
    writeCsv,
} = require("./lib/scenario3-benchmark");

const ROOT = path.resolve(__dirname, "..");
const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const SPECS = Object.freeze(PROFILE.circuits);
const REGISTRY_CONTRACT = PROFILE.profileId === "centered-five-geometric-median-fraud-proof-v1"
    ? "CenteredFiveGeometricMedianFraudProofRegistry" : "GeometricMedianFraudProofRegistry";

function artifactPaths(spec) {
    const base = path.join(ROOT, "build", "zkp");
    return {
        source: path.join(ROOT, PROFILE.circuitSourceDirectory || "circuits", `${spec.circuit}.circom`),
        r1cs: path.join(base, `${spec.circuit}.r1cs`),
        wasm: path.join(base, `${spec.circuit}_js`, `${spec.circuit}.wasm`),
        zkey: path.join(base, `${spec.circuit}_final.zkey`),
        vkey: path.join(base, `${spec.circuit}_vkey.json`),
        verifier: path.join(ROOT, "contracts", `${spec.contract}.sol`),
        manifest: path.join(base, `${spec.circuit}_artifact_manifest.json`),
    };
}

function parseArgs(argv) {
    const options = {
        run: false,
        repetitions: 30,
        warmup: 3,
        seed: "Charon2026-geometric-median-fraud-proof",
        runId: "scenario3-geometric-median-fraud-proof-canonical-01",
        outputDir: null,
    };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === "--run") options.run = true;
        else if (arg === "--repetitions") options.repetitions = Number(argv[++index]);
        else if (arg === "--warmup") options.warmup = Number(argv[++index]);
        else if (arg === "--seed") options.seed = String(argv[++index]);
        else if (arg === "--run-id") options.runId = String(argv[++index]);
        else if (arg === "--output-dir") options.outputDir = String(argv[++index]);
        else throw new Error(`Unknown argument: ${arg}`);
    }
    if (!Number.isInteger(options.repetitions) || options.repetitions < 1) throw new Error("--repetitions must be positive");
    if (!Number.isInteger(options.warmup) || options.warmup < 0) throw new Error("--warmup must be non-negative");
    if (!/^[A-Za-z0-9._-]+$/.test(options.runId)) throw new Error("Invalid --run-id");
    return options;
}

function validateArtifacts() {
    const result = {};
    for (const [kind, spec] of Object.entries(SPECS)) {
        const files = artifactPaths(spec);
        for (const [name, file] of Object.entries(files)) {
            if (!fs.existsSync(file)) throw new Error(`Missing ${kind} ${name}: ${file}`);
        }
        const manifest = JSON.parse(fs.readFileSync(files.manifest, "utf8").replace(/^\uFEFF/, ""));
        const profileMatches = PROFILE.profileId === "historical-geometric-median-fraud-proof-v1"
            ? (!manifest.profileId || manifest.profileId === PROFILE.profileId)
            : manifest.profileId === PROFILE.profileId;
        const extendedShapeMatches = PROFILE.profileId === "historical-geometric-median-fraud-proof-v1" || (
            manifest.numBlocks === NUM_BLOCKS && manifest.blockSize === BLOCK_SIZE
            && manifest.iterations === ITERATIONS && manifest.modelTreeDepth === PROFILE.modelTreeDepth
            && manifest.traceTreeDepth === PROFILE.traceTreeDepth
        );
        if (manifest.circuit !== spec.circuit || manifest.modelSize !== MODEL_SIZE || manifest.numWorkers !== NUM_WORKERS
            || !profileMatches || !extendedShapeMatches) {
            throw new Error(`${kind} artifact manifest does not target profile ${PROFILE.profileId} (${NUM_WORKERS} workers, ${MODEL_SIZE} parameters)`);
        }
        if (manifest.sourceSha256 !== sha256File(files.source)) {
            throw new Error(`${kind} artifacts are stale relative to ${path.basename(files.source)}`);
        }
        for (const dependency of manifest.sourceDependencies || []) {
            const dependencyFile = path.join(ROOT, dependency.path);
            if (!fs.existsSync(dependencyFile) || dependency.sha256 !== sha256File(dependencyFile)) {
                throw new Error(`${kind} artifacts are stale relative to ${dependency.path}`);
            }
        }
        for (const name of ["r1cs", "wasm", "zkey", "vkey", "verifier"]) {
            if (manifest.artifacts?.[name]?.sha256 !== sha256File(files[name])) {
                throw new Error(`${kind} ${name} hash does not match its manifest`);
            }
        }
        result[kind] = { spec, files, manifest };
    }
    return result;
}

function proofForSolidity(proof) {
    return {
        pA: [proof.pi_a[0], proof.pi_a[1]],
        pB: [[proof.pi_b[0][1], proof.pi_b[0][0]], [proof.pi_b[1][1], proof.pi_b[1][0]]],
        pC: [proof.pi_c[0], proof.pi_c[1]],
    };
}

function startPeakRss() {
    let peak = process.memoryUsage().rss;
    const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50);
    timer.unref();
    return () => { clearInterval(timer); return Math.max(peak, process.memoryUsage().rss); };
}

async function proveAndVerify(kind, input, runtime, phase, index) {
    const stopMemory = startPeakRss();
    const started = process.hrtime.bigint();
    const result = await snarkjs.groth16.fullProve(input, runtime.files.wasm, runtime.files.zkey);
    const provingMs = Number(process.hrtime.bigint() - started) / 1e6;
    const peakRssBytes = stopMemory();
    const verifyStarted = process.hrtime.bigint();
    const offchainVerified = await snarkjs.groth16.verify(runtime.vkey, result.publicSignals, result.proof);
    const offchainVerificationMs = Number(process.hrtime.bigint() - verifyStarted) / 1e6;
    if (!offchainVerified) throw new Error(`${kind} off-chain verification failed`);
    const solidity = proofForSolidity(result.proof);
    const evmVerified = await runtime.contract.verifyProof.staticCall(
        solidity.pA, solidity.pB, solidity.pC, result.publicSignals,
    );
    if (!evmVerified) throw new Error(`${kind} local EVM verification returned false`);
    const tx = await runtime.signer.sendTransaction({
        to: await runtime.contract.getAddress(),
        data: runtime.contract.interface.encodeFunctionData("verifyProof", [
            solidity.pA, solidity.pB, solidity.pC, result.publicSignals,
        ]),
    });
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error(`${kind} local verification transaction reverted`);
    return {
        phase, index, proofType: kind, provingMs, offchainVerificationMs, peakRssBytes,
        localEvmGas: Number(receipt.gasUsed), transactionHash: receipt.hash,
        blockNumber: receipt.blockNumber, publicSignals: result.publicSignals,
        proof: result.proof,
    };
}

async function resolveThroughRegistry(runtime, kind, challenge, trial) {
    const kindIndex = { initial: 0, distance: 1, inverse: 2, coordinate: 3 }[kind];
    const challengeTx = await runtime.registry.connect(runtime.challenger).challenge(
        0, kindIndex, challenge.iteration, challenge.worker, challenge.block,
        challenge.coordinate, { value: runtime.bond },
    );
    const challengeReceipt = await challengeTx.wait();
    const solidity = proofForSolidity(trial.proof);
    const resolveTx = await runtime.registry.connect(runtime.signer).resolve(
        0, solidity.pA, solidity.pB, solidity.pC,
    );
    const resolveReceipt = await resolveTx.wait();
    const proposal = await runtime.registry.proposalSummary(0);
    if (proposal.status !== 1n) throw new Error(`${kind} registry response did not return proposal to PENDING`);
    return {
        registryChallengeGas: Number(challengeReceipt.gasUsed),
        registryResolutionGas: Number(resolveReceipt.gasUsed),
        registryChallengeTransactionHash: challengeReceipt.hash,
        registryResolutionTransactionHash: resolveReceipt.hash,
    };
}

function numericSummary(rows, field, seed) {
    const values = rows.map((row) => row[field]);
    return { ...summarize(values), bootstrap95Mean: bootstrapMeanCi(values, 10000, seed) };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const outputDir = path.resolve(options.outputDir || path.join(ROOT, "evidence", "scenario3", options.runId));
    console.log(`Scenario 3 geometric-median fraud-proof preflight for ${options.runId}`);
    console.log(`  Profile:     ${PROFILE.profileId}`);
    console.log(`  Runtime aggregation: ${NUM_WORKERS}-worker geometric median over ${MODEL_SIZE.toLocaleString("en-US")} SAC parameters`);
    console.log("  Deployment proof: fixed-point optimistic trace with four challenge types");
    console.log(`  Joint vector: actor=${PROFILE.jointVector.actorParameters.toLocaleString("en-US")}, Q1=${PROFILE.jointVector.q1OnlineParameters.toLocaleString("en-US")}, Q2=${PROFILE.jointVector.q2OnlineParameters.toLocaleString("en-US")}`);
    console.log(`  Weiszfeld: ${ITERATIONS} iterations; distance blocks=${NUM_BLOCKS} x ${BLOCK_SIZE} coordinates`);
    console.log(`  Workload: ${options.warmup} warm-up + ${options.repetitions} measured challenge bundles (4 proofs/bundle)`);
    console.log("  Claim scope: challengeable fixed-point deployment profile under data availability");
    console.log("  Non-claim: not bit-identical proof of JavaScript float64 aggregation; not one monolithic SNARK");
    console.log(`  Output: ${outputDir}`);
    if (!options.run) {
        console.log("Preflight only. Compile artifacts, then add --run to generate evidence.");
        return;
    }

    const artifacts = validateArtifacts();
    ensureFreshOutputDir(outputDir);
    // Reuse the project-local compiler cache. A per-run APPDATA would make
    // Hardhat download solc again and would break offline reproducibility.
    const runtimeRoot = path.join(ROOT, ".run", "hardhat-vdf-development", "AppData");
    process.env.APPDATA = path.join(runtimeRoot, "Roaming");
    process.env.LOCALAPPDATA = path.join(runtimeRoot, "Local");
    fs.mkdirSync(process.env.APPDATA, { recursive: true });
    fs.mkdirSync(process.env.LOCALAPPDATA, { recursive: true });
    const hre = require("hardhat");
    const [signer, challenger] = await hre.ethers.getSigners();
    const runtime = {};
    for (const [kind, artifact] of Object.entries(artifacts)) {
        const contract = await (await hre.ethers.getContractFactory(artifact.spec.contract, signer)).deploy();
        await contract.waitForDeployment();
        const deploymentReceipt = await contract.deploymentTransaction().wait();
        runtime[kind] = {
            ...artifact,
            contract,
            signer,
            vkey: JSON.parse(fs.readFileSync(artifact.files.vkey, "utf8")),
            deployment: {
                address: await contract.getAddress(),
                transactionHash: deploymentReceipt.hash,
                gasUsed: Number(deploymentReceipt.gasUsed),
            },
        };
    }
        const registry = await (await hre.ethers.getContractFactory(REGISTRY_CONTRACT, signer)).deploy(
        await runtime.initial.contract.getAddress(),
        await runtime.distance.contract.getAddress(),
        await runtime.inverse.contract.getAddress(),
        await runtime.coordinate.contract.getAddress(),
    );
    await registry.waitForDeployment();
    const registryDeploymentReceipt = await registry.deploymentTransaction().wait();
    const bond = await registry.BOND();
    Object.assign(runtime, { registry, signer, challenger, bond });

    const proofDomain = await registry.proofDomainFor(signer.address, 0);
    console.log("Building fixed-point transcript and Poseidon commitments...");
    const preparationStarted = process.hrtime.bigint();
    const transcript = fixedPointGeometricMedian(makeSeededWorkerModels(options.seed));
    const commitments = await buildFraudProofCommitments(transcript, proofDomain);
    const preparationMs = Number(process.hrtime.bigint() - preparationStarted) / 1e6;
    const proposalTx = await registry.proposeTranscript(
        commitments.iterateTrees.map((tree) => tree.root),
        commitments.iterationCommitments.map((entry) => entry.distanceRootTree.root),
        commitments.iterationCommitments.map((entry) => entry.inverseTree.root),
        commitments.workerRootTree.root,
        `0x${commitments.digest}`,
        { value: bond },
    );
    const proposalReceipt = await proposalTx.wait();
    const config = {
        schemaVersion: 1,
        runId: options.runId,
        seed: options.seed,
        profileId: PROFILE.profileId,
        protocolVersion: PROFILE.protocolVersion,
        registryContract: REGISTRY_CONTRACT,
        runtimeAggregation: PROFILE.runtimeAggregation,
        proofAggregation: PROFILE.proofAggregation,
        quantization: "signed values encoded with +2^31; inverse-distance scale 2^64",
        numWorkers: NUM_WORKERS,
        modelSize: MODEL_SIZE,
        jointVector: PROFILE.jointVector,
        blockSize: BLOCK_SIZE,
        numBlocks: NUM_BLOCKS,
        modelTreeDepth: PROFILE.modelTreeDepth,
        traceTreeDepth: PROFILE.traceTreeDepth,
        iterations: ITERATIONS,
        workload: { warmup: options.warmup, measuredBundles: options.repetitions, proofsPerBundle: 4 },
        proofSemantics: "optimistic challengeable initialization/distance/inverse/coordinate trace",
        dataAvailabilityAssumption: "all committed worker tensors and intermediate trace data are available during the challenge window",
        excludedClaims: ["bit-identical float64 equivalence", "monolithic full aggregation SNARK", "proof of training-data correctness"],
        artifactManifests: Object.fromEntries(Object.entries(artifacts).map(([kind, value]) => [kind, value.manifest])),
    };
    atomicWriteJson(path.join(outputDir, "config.json"), config);
    atomicWriteJson(path.join(outputDir, "hardware.json"), hardwareProfile());
    atomicWriteJson(path.join(outputDir, "commitments.json"), {
        proofDomain: String(proofDomain),
        workerModelRootsRoot: String(commitments.workerRootTree.root),
        iterateRoots: commitments.iterateTrees.map((tree) => String(tree.root)),
        distanceTraceRootsRoots: commitments.iterationCommitments.map((entry) => String(entry.distanceRootTree.root)),
        inverseWeightRoots: commitments.iterationCommitments.map((entry) => String(entry.inverseTree.root)),
        transcriptDigestSha256: commitments.digest,
        preparationMs,
        registry: {
            address: await registry.getAddress(),
            deploymentTransactionHash: registryDeploymentReceipt.hash,
            deploymentGas: Number(registryDeploymentReceipt.gasUsed),
            proposalTransactionHash: proposalReceipt.hash,
            proposalGas: Number(proposalReceipt.gasUsed),
            bondWei: String(bond),
        },
    });

    const rng = seedrandom(`${options.seed}:challenges`);
    const trials = [];
    for (const phase of ["warmup", "measured"]) {
        const count = phase === "warmup" ? options.warmup : options.repetitions;
        for (let index = 1; index <= count; index += 1) {
            const iteration = Math.floor(rng() * ITERATIONS);
            const worker = Math.floor(rng() * NUM_WORKERS);
            const block = Math.floor(rng() * NUM_BLOCKS);
            const coordinate = Math.floor(rng() * MODEL_SIZE);
            console.log(`${phase} bundle ${index}/${count}: iter=${iteration} worker=${worker} block=${block} coordinate=${coordinate}`);
            for (const [kind, input, challenge] of [
                ["initial", initialWitness(commitments, coordinate), { iteration: 0, worker: 0, block: 0, coordinate }],
                ["distance", distanceWitness(commitments, iteration, worker, block), { iteration, worker, block, coordinate: 0 }],
                ["inverse", inverseWitness(commitments, iteration, worker), { iteration, worker, block: 0, coordinate: 0 }],
                ["coordinate", coordinateWitness(commitments, iteration, coordinate), { iteration, worker: 0, block: 0, coordinate }],
            ]) {
                const trial = await proveAndVerify(kind, input, runtime[kind], phase, index);
                const registryEvidence = await resolveThroughRegistry(runtime, kind, challenge, trial);
                trials.push({ ...trial, ...registryEvidence });
            }
        }
    }

    const measured = trials.filter((row) => row.phase === "measured");
    const byType = {};
    for (const kind of Object.keys(SPECS)) {
        const rows = measured.filter((row) => row.proofType === kind);
        byType[kind] = {
            proofs: rows.length,
            provingMs: numericSummary(rows, "provingMs", `${options.seed}:${kind}:prove`),
            offchainVerificationMs: numericSummary(rows, "offchainVerificationMs", `${options.seed}:${kind}:verify`),
            localEvmGas: numericSummary(rows, "localEvmGas", `${options.seed}:${kind}:gas`),
            registryChallengeGas: numericSummary(rows, "registryChallengeGas", `${options.seed}:${kind}:challenge-gas`),
            registryResolutionGas: numericSummary(rows, "registryResolutionGas", `${options.seed}:${kind}:resolve-gas`),
            peakRssBytes: numericSummary(rows, "peakRssBytes", `${options.seed}:${kind}:rss`),
            r1cs: artifacts[kind].manifest.r1cs,
            deployment: runtime[kind].deployment,
        };
    }
    const bundleRows = Array.from({ length: options.repetitions }, (_, offset) => {
        const rows = measured.filter((row) => row.index === offset + 1);
        return {
            index: offset + 1,
            provingMs: rows.reduce((sum, row) => sum + row.provingMs, 0),
            localEvmGas: rows.reduce((sum, row) => sum + row.localEvmGas, 0),
            registryChallengeGas: rows.reduce((sum, row) => sum + row.registryChallengeGas, 0),
            registryResolutionGas: rows.reduce((sum, row) => sum + row.registryResolutionGas, 0),
        };
    });
    const summary = {
        schemaVersion: 1,
        profileId: PROFILE.profileId,
        protocolVersion: PROFILE.protocolVersion,
        registryContract: REGISTRY_CONTRACT,
        modelSize: MODEL_SIZE,
        numBlocks: NUM_BLOCKS,
        measuredBundles: options.repetitions,
        measuredProofs: measured.length,
        verifiedProofs: measured.length,
        preparationMs,
        byType,
        bundle: {
            provingMs: numericSummary(bundleRows, "provingMs", `${options.seed}:bundle:prove`),
            localEvmGas: numericSummary(bundleRows, "localEvmGas", `${options.seed}:bundle:gas`),
            registryChallengeGas: numericSummary(bundleRows, "registryChallengeGas", `${options.seed}:bundle:challenge-gas`),
            registryResolutionGas: numericSummary(bundleRows, "registryResolutionGas", `${options.seed}:bundle:resolve-gas`),
        },
        interpretation: "Each row benchmarks one randomly challenged transition. Total transcript assurance is optimistic and depends on DA plus at least one honest challenger; bundle gas is diagnostic, not per-epoch mandatory gas.",
    };
    atomicWriteJson(path.join(outputDir, "trials.json"), trials.map(({ proof, ...row }) => row));
    writeCsv(path.join(outputDir, "trials.csv"), trials, [
        "phase", "index", "proofType", "provingMs", "offchainVerificationMs", "peakRssBytes",
        "localEvmGas", "registryChallengeGas", "registryResolutionGas", "transactionHash", "blockNumber",
    ]);
    atomicWriteJson(path.join(outputDir, "summary.json"), summary);
    console.log(`Scenario 3 evidence written to ${outputDir}`);
    console.log(`  Verified proofs: ${summary.verifiedProofs}/${summary.measuredProofs}`);
    for (const [kind, value] of Object.entries(byType)) {
        console.log(`  ${kind}: prove=${value.provingMs.mean.toFixed(1)}ms gas=${value.localEvmGas.mean.toFixed(0)}`);
    }
    console.log(`  Diagnostic four-challenge gas: ${summary.bundle.localEvmGas.mean.toFixed(0)}`);
    console.log(`  Diagnostic four-resolution registry gas: ${summary.bundle.registryResolutionGas.mean.toFixed(0)}`);
    process.exit(0);
}

main().catch((error) => {
    console.error(`Geometric-median fraud-proof benchmark failed: ${error.stack || error.message}`);
    process.exit(1);
});
