#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const snarkjs = require("snarkjs");
const {
    MODEL_SIZE,
    NUM_WORKERS,
    buildAggregationCommitments,
    makeChallengeWitness,
    makeSeededAggregationData,
} = require("./lib/robust-aggregation-proof");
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
let hre;
const ARTIFACTS = {
    circuit: path.join(ROOT, "circuits", "robust_aggregation.circom"),
    r1cs: path.join(ROOT, "build", "zkp", "robust_aggregation.r1cs"),
    wasm: path.join(ROOT, "build", "zkp", "robust_aggregation_js", "robust_aggregation.wasm"),
    zkey: path.join(ROOT, "build", "zkp", "robust_aggregation_final.zkey"),
    vkey: path.join(ROOT, "build", "zkp", "robust_aggregation_vkey.json"),
    verifier: path.join(ROOT, "contracts", "RobustAggregationVerifier.sol"),
    ptau: path.join(ROOT, "build", "zkp", "pot19_final.ptau"),
    manifest: path.join(ROOT, "build", "zkp", "robust_aggregation_artifact_manifest.json"),
};

function validateArtifactManifest() {
    const manifest = JSON.parse(fs.readFileSync(ARTIFACTS.manifest, "utf8").replace(/^\uFEFF/, ""));
    if (manifest.schemaVersion !== 1 || manifest.circuit !== "robust_aggregation") {
        throw new Error("Unsupported robust aggregation artifact manifest");
    }
    if (manifest.modelSize !== MODEL_SIZE || manifest.modelTreeDepth !== 13) {
        throw new Error(`Robust aggregation artifact manifest targets modelSize=${manifest.modelSize}; Protocol V2 requires ${MODEL_SIZE}`);
    }
    if (manifest.provingSystem !== "Groth16" || manifest.r1cs?.curve !== "bn128"
        || !Number.isInteger(manifest.r1cs?.constraints) || manifest.r1cs.constraints < 1) {
        throw new Error("Robust aggregation manifest is missing proving-system or R1CS metadata");
    }
    if (manifest.sourceSha256 !== sha256File(ARTIFACTS.circuit)) {
        throw new Error("Robust aggregation artifacts are stale relative to the circuit source; regenerate them with circuits/compile.js");
    }
    for (const name of ["r1cs", "wasm", "zkey", "vkey", "verifier"]) {
        if (manifest.artifacts?.[name]?.sha256 !== sha256File(ARTIFACTS[name])) {
            throw new Error(`Robust aggregation ${name} does not match its artifact manifest`);
        }
    }
    return manifest;
}

function parseArgs(argv) {
    const options = {
        run: false,
        repetitions: 30,
        warmup: 3,
        seed: "Charon2026-robust-aggregation",
        runId: "scenario3-robust-aggregation-canonical-01",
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
    if (!Number.isInteger(options.repetitions) || options.repetitions < 1) {
        throw new Error("--repetitions must be a positive integer");
    }
    if (!Number.isInteger(options.warmup) || options.warmup < 0) {
        throw new Error("--warmup must be a non-negative integer");
    }
    if (!/^[A-Za-z0-9._-]+$/.test(options.runId)) throw new Error("Invalid --run-id");
    return options;
}

function proofForSolidity(proof) {
    return {
        pA: [proof.pi_a[0], proof.pi_a[1]],
        pB: [
            [proof.pi_b[0][1], proof.pi_b[0][0]],
            [proof.pi_b[1][1], proof.pi_b[1][0]],
        ],
        pC: [proof.pi_c[0], proof.pi_c[1]],
    };
}

function samplePeakRss() {
    let peak = process.memoryUsage().rss;
    const timer = setInterval(() => {
        peak = Math.max(peak, process.memoryUsage().rss);
    }, 50);
    timer.unref();
    return () => {
        clearInterval(timer);
        return Math.max(peak, process.memoryUsage().rss);
    };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const runtimeRoot = path.join(ROOT, ".run", `hardhat-robust-${options.runId}`, "AppData");
    process.env.APPDATA = path.join(runtimeRoot, "Roaming");
    process.env.LOCALAPPDATA = path.join(runtimeRoot, "Local");
    fs.mkdirSync(process.env.APPDATA, { recursive: true });
    fs.mkdirSync(process.env.LOCALAPPDATA, { recursive: true });
    hre = require("hardhat");
    for (const [name, file] of Object.entries(ARTIFACTS)) {
        if (!fs.existsSync(file)) throw new Error(`Missing ${name} artifact: ${file}`);
    }
    const artifactManifest = validateArtifactManifest();
    const outputDir = path.resolve(options.outputDir || path.join(ROOT, "evidence", "scenario3", options.runId));
    console.log(`Robust aggregation benchmark preflight for ${options.runId}`);
    console.log(`  Aggregation: 30-client coordinate-wise median`);
    console.log(`  DQN model:   ${MODEL_SIZE} committed coordinates; one challenged coordinate per proof`);
    console.log(`  MAUT:        all 30 x 5 worker values verified per proof`);
    console.log(`  Workload:    ${options.warmup} warm-up + ${options.repetitions} measured proofs`);
    console.log(`  Output:      ${outputDir}`);
    if (!options.run) {
        console.log("Preflight passed. Add --run to generate proofs.");
        return;
    }

    ensureFreshOutputDir(outputDir);
    const config = {
        schemaVersion: 2,
        protocolVersion: "2.0.0-pre-final-lock",
        runId: options.runId,
        seed: options.seed,
        numWorkers: NUM_WORKERS,
        modelSize: MODEL_SIZE,
        artifactManifest,
        aggregation: "coordinate_wise_median",
        proofSemantics: "commitment-bound optimistic coordinate fraud proof plus complete 5-objective MAUT proof",
        dataAvailabilityAssumption: "committed worker/global model data are available to an honest challenger",
        workload: { warmup: options.warmup, measured: options.repetitions },
        artifacts: Object.fromEntries(Object.entries(ARTIFACTS).map(([name, file]) => [
            name, { path: path.relative(ROOT, file), sha256: sha256File(file) },
        ])),
    };
    atomicWriteJson(path.join(outputDir, "config.json"), config);
    atomicWriteJson(path.join(outputDir, "hardware.json"), hardwareProfile());

    const [signer] = await hre.ethers.getSigners();
    const verifier = await (await hre.ethers.getContractFactory("RobustAggregationVerifier", signer)).deploy();
    await verifier.waitForDeployment();
    const deploymentReceipt = await verifier.deploymentTransaction().wait();

    const proofDomain = BigInt(hre.ethers.keccak256(hre.ethers.toUtf8Bytes(
        `${options.seed}:${await verifier.getAddress()}`,
    ))) % 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

    console.log("Building full-model Poseidon commitments...");
    const commitmentStarted = process.hrtime.bigint();
    const data = makeSeededAggregationData(options.seed);
    const commitments = await buildAggregationCommitments(data, proofDomain);
    const commitmentMs = Number(process.hrtime.bigint() - commitmentStarted) / 1e6;
    atomicWriteJson(path.join(outputDir, "commitments.json"), {
        proofDomain: proofDomain.toString(),
        workerModelRootsRoot: commitments.workerModelRootsRoot.toString(),
        globalModelRoot: commitments.globalModelRoot.toString(),
        workerMautCommitment: commitments.workerMautCommitment.toString(),
        proposedMautWeights: commitments.proposedMautWeights,
        digestSha256: commitments.commitmentDigestSha256,
        constructionMs: commitmentMs,
    });

    const verificationKey = JSON.parse(fs.readFileSync(ARTIFACTS.vkey, "utf8"));
    const rng = seedrandom(`${options.seed}:coordinates`);
    const trials = [];
    for (const phase of ["warmup", "measured"]) {
        const count = phase === "warmup" ? options.warmup : options.repetitions;
        for (let index = 1; index <= count; index += 1) {
            const coordinate = Math.floor(rng() * MODEL_SIZE);
            console.log(`${phase} proof ${index}/${count}, coordinate ${coordinate}...`);
            const input = makeChallengeWitness(commitments, coordinate);
            const stopMemory = samplePeakRss();
            const started = process.hrtime.bigint();
            const { proof, publicSignals } = await snarkjs.groth16.fullProve(
                input, ARTIFACTS.wasm, ARTIFACTS.zkey,
            );
            const provingMs = Number(process.hrtime.bigint() - started) / 1e6;
            const peakRssBytes = stopMemory();

            const verifyStarted = process.hrtime.bigint();
            const offchainVerified = await snarkjs.groth16.verify(verificationKey, publicSignals, proof);
            const offchainVerificationMs = Number(process.hrtime.bigint() - verifyStarted) / 1e6;
            if (!offchainVerified) throw new Error(`Off-chain verification failed at ${phase}/${index}`);
            const solidity = proofForSolidity(proof);
            const evmVerified = await verifier.verifyProof.staticCall(
                solidity.pA, solidity.pB, solidity.pC, publicSignals,
            );
            if (!evmVerified) throw new Error(`Local EVM verifier returned false at ${phase}/${index}`);
            const calldata = verifier.interface.encodeFunctionData("verifyProof", [
                solidity.pA, solidity.pB, solidity.pC, publicSignals,
            ]);
            const tx = await signer.sendTransaction({ to: await verifier.getAddress(), data: calldata });
            const receipt = await tx.wait();
            if (receipt.status !== 1) throw new Error(`Local EVM verification failed at ${phase}/${index}`);

            trials.push({
                phase,
                index,
                coordinate,
                provingMs,
                offchainVerificationMs,
                peakRssBytes,
                localEvmGas: Number(receipt.gasUsed),
                transactionHash: receipt.hash,
                blockNumber: receipt.blockNumber,
                publicSignals,
            });
        }
    }

    // A proof must not verify against a different committed global root.
    const measured = trials.filter((trial) => trial.phase === "measured");
    const negativeSource = measured[0];
    const negativeSignals = [...negativeSource.publicSignals];
    negativeSignals[2] = (BigInt(negativeSignals[2]) + 1n).toString();
    const negativeProofInput = makeChallengeWitness(commitments, negativeSource.coordinate);
    const negativeProof = await snarkjs.groth16.fullProve(negativeProofInput, ARTIFACTS.wasm, ARTIFACTS.zkey);
    const negativeAccepted = await snarkjs.groth16.verify(
        verificationKey, negativeSignals, negativeProof.proof,
    );
    if (negativeAccepted) throw new Error("Tampered global root unexpectedly verified");

    const numericSummary = (field) => {
        const values = measured.map((trial) => trial[field]);
        const summary = summarize(values);
        summary.bootstrap95Mean = bootstrapMeanCi(values, 10000, `${options.seed}:${field}`);
        return summary;
    };
    const summary = {
        schemaVersion: 2,
        protocolVersion: "2.0.0-pre-final-lock",
        modelSize: MODEL_SIZE,
        r1cs: artifactManifest.r1cs,
        measuredProofs: measured.length,
        verifiedProofs: measured.length,
        fullModelCommitmentConstructionMs: commitmentMs,
        provingMs: numericSummary("provingMs"),
        offchainVerificationMs: numericSummary("offchainVerificationMs"),
        peakRssBytes: numericSummary("peakRssBytes"),
        localEvmGas: numericSummary("localEvmGas"),
        negativeGlobalRootBindingTest: { accepted: negativeAccepted, passed: !negativeAccepted },
        verifierDeployment: {
            address: await verifier.getAddress(),
            transactionHash: deploymentReceipt.hash,
            gasUsed: Number(deploymentReceipt.gasUsed),
        },
    };
    atomicWriteJson(path.join(outputDir, "trials.json"), trials);
    writeCsv(path.join(outputDir, "trials.csv"), trials, [
        "phase", "index", "coordinate", "provingMs", "offchainVerificationMs",
        "peakRssBytes", "localEvmGas", "transactionHash", "blockNumber",
    ]);
    atomicWriteJson(path.join(outputDir, "summary.json"), summary);
    console.log(`Evidence written to ${outputDir}`);
    console.log(`  Verified: ${summary.verifiedProofs}/${options.repetitions}`);
    console.log(`  Mean proving time: ${summary.provingMs.mean.toFixed(1)}ms`);
    console.log(`  Mean local EVM gas: ${summary.localEvmGas.mean.toFixed(0)}`);
    process.exit(0);
}

main().catch((error) => {
    console.error(`Robust aggregation benchmark failed: ${error.stack || error.message}`);
    process.exit(1);
});
