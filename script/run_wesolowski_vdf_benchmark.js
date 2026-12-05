const fs = require("fs");
const path = require("path");
const { keccak256, toUtf8Bytes } = require("ethers");
const {
    RSA_2048_MODULUS,
    evaluate,
    verify,
} = require("./lib/wesolowski-vdf");
const {
    atomicWriteJson,
    ensureFreshOutputDir,
    hardwareProfile,
    sha256File,
    summarize,
    writeCsv,
} = require("./lib/scenario3-benchmark");

const ROOT = path.resolve(__dirname, "..");
const CONTRACT_SOURCE = path.join(ROOT, "contracts", "WesolowskiVDFV2.sol");
const PROVENANCE = "CONTROLLED_LOCAL_WESOLOWSKI_VDF_AND_EVM_BENCHMARK";
const LIMITATIONS = [
    "This benchmark establishes sequential RSA-group work, not physical distance or network latency.",
    "Runtime is hardware-specific and the implementation is an unaudited engineering prototype.",
    "Local receipt gas is measured on the controlled Hardhat EVM, not on a public testnet.",
    "The intended deployment pattern is one verification per epoch, batch, challenge, or dispute; per-message verification is not claimed.",
    "ZK-TLS and Groth16/FedAvg are excluded and are not combined with this proof.",
];

function parseArgs(argv) {
    const options = {
        run: false,
        repetitions: 30,
        warmup: 3,
        vdfDelay: 65536,
        seed: "Charon2026-wesolowski-v2-optimized",
        runId: "scenario3-vdfv2-optimized-canonical-01",
        outputDir: null,
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === "--run") options.run = true;
        else if (arg === "--repetitions") options.repetitions = Number(argv[++i]);
        else if (arg === "--warmup") options.warmup = Number(argv[++i]);
        else if (arg === "--vdf-delay") options.vdfDelay = Number(argv[++i]);
        else if (arg === "--seed") options.seed = String(argv[++i]);
        else if (arg === "--run-id") options.runId = String(argv[++i]);
        else if (arg === "--output-dir") options.outputDir = String(argv[++i]);
        else throw new Error(`Unknown argument: ${arg}`);
    }
    if (!Number.isInteger(options.repetitions) || options.repetitions < 1) throw new Error("--repetitions must be a positive integer");
    if (!Number.isInteger(options.warmup) || options.warmup < 0) throw new Error("--warmup must be a non-negative integer");
    if (!Number.isSafeInteger(options.vdfDelay) || options.vdfDelay < 1 || options.vdfDelay > 10_000_000) {
        throw new Error("--vdf-delay must be an integer in [1, 10000000]");
    }
    if (!/^[A-Za-z0-9._-]+$/.test(options.runId)) throw new Error("--run-id contains unsupported characters");
    return options;
}

function millisecondsSince(start) {
    return Number(process.hrtime.bigint() - start) / 1e6;
}

function loadIsolatedHardhat(runId) {
    const runtimeRoot = path.join(ROOT, ".run", `hardhat-vdf-${runId}`);
    const appData = path.join(runtimeRoot, "AppData", "Roaming");
    const localAppData = path.join(runtimeRoot, "AppData", "Local");
    fs.mkdirSync(appData, { recursive: true });
    fs.mkdirSync(localAppData, { recursive: true });
    process.env.APPDATA = appData;
    process.env.LOCALAPPDATA = localAppData;
    return require("hardhat");
}

async function measureOne({ index, phase, seed, delay, signer, contract }) {
    const trialSeed = `${seed}:${phase}:${index}`;
    const seedBytes32 = keccak256(toUtf8Bytes(trialSeed));
    const result = evaluate(seedBytes32, delay);
    const verifyStart = process.hrtime.bigint();
    const offchainVerified = verify(seedBytes32, delay, result.output, result.proof);
    const offchainVerificationTimeMs = millisecondsSince(verifyStart);
    if (!offchainVerified) throw new Error(`Off-chain verification failed for ${phase} ${index}`);

    const localEvmVerified = await contract.verify.staticCall(seedBytes32, delay, result.outputHex, result.proofHex);
    if (!localEvmVerified) throw new Error(`Local EVM verification failed for ${phase} ${index}`);
    const data = contract.interface.encodeFunctionData("verify", [seedBytes32, delay, result.outputHex, result.proofHex]);
    const address = await contract.getAddress();
    const gasEstimate = await signer.estimateGas({ to: address, data });
    const tx = await signer.sendTransaction({ to: address, data });
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error(`Local EVM receipt failed for ${phase} ${index}`);

    return {
        trial: index,
        phase,
        seed: trialSeed,
        seedBytes32,
        construction: "WESOLOWSKI_RSA2048_V2_OPTIMIZED_VERIFIER",
        delay,
        evaluationTimeMs: result.evaluationTimeMs,
        proofGenerationTimeMs: result.proofGenerationTimeMs,
        offchainVerificationTimeMs,
        offchainVerified,
        localEvmVerified,
        hashToPrimeAttempts: result.hashToPrimeAttempts,
        challengePrimeHex: `0x${result.challengePrime.toString(16)}`,
        outputBytes: (result.outputHex.length - 2) / 2,
        proofBytes: (result.proofHex.length - 2) / 2,
        verifyCalldataBytes: (data.length - 2) / 2,
        gasEstimate: Number(gasEstimate),
        gasUsed: Number(receipt.gasUsed),
        transactionHash: receipt.hash,
        blockNumber: receipt.blockNumber,
    };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    if (!fs.existsSync(CONTRACT_SOURCE)) throw new Error(`Missing contract source: ${CONTRACT_SOURCE}`);
    const outputDir = path.resolve(options.outputDir || path.join(ROOT, "evidence", "scenario3", options.runId));
    console.log(`Wesolowski VDF benchmark preflight for ${options.runId}`);
    console.log(`  Construction: RSA-2048 Wesolowski, T=${options.vdfDelay}`);
    console.log(`  Workload:     ${options.warmup} warm-up + ${options.repetitions} measured proofs`);
    console.log(`  Output:       ${outputDir}`);
    console.log("  Claim scope:  sequential work only; no physical-latency claim");
    if (!options.run) {
        console.log("Preflight passed. No proof or transaction was generated (add --run).");
        return;
    }

    ensureFreshOutputDir(outputDir);
    const hre = loadIsolatedHardhat(options.runId);
    const [signer] = await hre.ethers.getSigners();
    const network = await hre.ethers.provider.getNetwork();
    const factory = await hre.ethers.getContractFactory("WesolowskiVDFV2");
    const contract = await factory.deploy();
    const deploymentReceipt = await contract.deploymentTransaction().wait();
    const deployment = {
        network: hre.network.name,
        chainId: Number(network.chainId),
        signer: signer.address,
        address: await contract.getAddress(),
        transactionHash: deploymentReceipt.hash,
        gasUsed: Number(deploymentReceipt.gasUsed),
    };
    const startedAtUtc = new Date().toISOString();
    atomicWriteJson(path.join(outputDir, "hardware_profile.json"), hardwareProfile());
    atomicWriteJson(path.join(outputDir, "cryptographic_implementation.json"), {
        construction: "Wesolowski proof of y = x^(2^T) mod N",
        group: "RSA-2048 unknown-order group",
        modulusSource: "RSA-2048 Factoring Challenge number",
        modulusBits: RSA_2048_MODULUS.toString(2).length,
        inputMapping: "keccak256 domain-separated seed, squared modulo N",
        challenge: "Fiat-Shamir 255-bit probable prime",
        verifierOptimization: "odd-modulus half-square identity using the EIP-198 modular-exponentiation precompile",
        contractSource: path.relative(ROOT, CONTRACT_SOURCE).replace(/\\/g, "/"),
        contractSourceSha256: sha256File(CONTRACT_SOURCE),
        limitations: LIMITATIONS,
    });
    atomicWriteJson(path.join(outputDir, "local_deployment.json"), deployment);

    const measured = [];
    const warmups = [];
    const checkpointPath = path.join(outputDir, "vdf_checkpoint.json");
    try {
        for (let i = 1; i <= options.warmup; i += 1) {
            console.log(`Warm-up ${i}/${options.warmup}...`);
            warmups.push(await measureOne({ index: i, phase: "warmup", seed: options.seed, delay: options.vdfDelay, signer, contract }));
        }
        for (let i = 1; i <= options.repetitions; i += 1) {
            console.log(`Measurement ${i}/${options.repetitions}...`);
            measured.push(await measureOne({ index: i, phase: "measurement", seed: options.seed, delay: options.vdfDelay, signer, contract }));
            atomicWriteJson(checkpointPath, { status: "RUNNING", runId: options.runId, completed: measured.length, expected: options.repetitions, measured });
        }
        const summary = {
            evaluationTimeMs: summarize(measured.map((row) => row.evaluationTimeMs)),
            proofGenerationTimeMs: summarize(measured.map((row) => row.proofGenerationTimeMs)),
            offchainVerificationTimeMs: summarize(measured.map((row) => row.offchainVerificationTimeMs)),
            hashToPrimeAttempts: summarize(measured.map((row) => row.hashToPrimeAttempts)),
            gasUsed: summarize(measured.map((row) => row.gasUsed)),
        };
        const manifest = {
            schemaVersion: 1,
            runId: options.runId,
            status: "COMPLETE",
            provenance: PROVENANCE,
            startedAtUtc,
            finishedAtUtc: new Date().toISOString(),
            configuration: options,
            completedMeasurements: measured.length,
            allProofsVerified: measured.every((row) => row.offchainVerified && row.localEvmVerified),
            deployment,
            summary,
            supersedesVdfComponentOfRun: "scenario3-crypto-vdfv2-canonical-01",
            limitations: LIMITATIONS,
        };
        atomicWriteJson(path.join(outputDir, "vdf_trials.json"), measured);
        atomicWriteJson(path.join(outputDir, "vdf_warmup.json"), warmups);
        writeCsv(path.join(outputDir, "vdf_trials.csv"), measured, Object.keys(measured[0]));
        atomicWriteJson(path.join(outputDir, "vdf_manifest.json"), manifest);
        atomicWriteJson(checkpointPath, { status: "COMPLETE", runId: options.runId, completed: measured.length, expected: options.repetitions });
        console.log(`VDF evidence written to ${outputDir}`);
        console.log(`  Proofs verified: ${measured.length}/${options.repetitions}`);
        console.log(`  Mean evaluation time: ${summary.evaluationTimeMs.mean.toFixed(1)} ms`);
        console.log(`  Mean proof generation time: ${summary.proofGenerationTimeMs.mean.toFixed(1)} ms`);
        console.log(`  Mean local receipt gas: ${summary.gasUsed.mean.toFixed(0)}`);
    } catch (error) {
        atomicWriteJson(checkpointPath, { status: "FAILED", runId: options.runId, completed: measured.length, expected: options.repetitions, error: error.message, measured });
        throw error;
    }
}

main().then(() => process.exit(0)).catch((error) => {
    console.error(`Wesolowski VDF benchmark failed: ${error.stack || error.message}`);
    process.exit(1);
});
