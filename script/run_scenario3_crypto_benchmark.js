const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const snarkjs = require("snarkjs");
const { keccak256, toUtf8Bytes } = require("ethers");
const {
    RSA_2048_MODULUS,
    evaluate: evaluateWesolowski,
    verify: verifyWesolowski,
} = require("./lib/wesolowski-vdf");
const {
    NUM_WORKERS,
    VECTOR_SIZE,
    atomicWriteJson,
    ensureFreshOutputDir,
    hardwareProfile,
    inputCommitment,
    makeFedAvgInput,
    parseArgs,
    sha256File,
    summarize,
    writeCsv,
} = require("./lib/scenario3-benchmark");

const ROOT = path.resolve(__dirname, "..");
const ARTIFACTS = {
    circuitSource: path.join(ROOT, "circuits", "zkml_fedavg.circom"),
    r1cs: path.join(ROOT, "build", "zkp", "zkml_fedavg.r1cs"),
    wasm: path.join(ROOT, "build", "zkp", "zkml_fedavg_js", "zkml_fedavg.wasm"),
    zkey: path.join(ROOT, "build", "zkp", "zkml_fedavg_final.zkey"),
    verificationKey: path.join(ROOT, "build", "zkp", "zkml_fedavg_vkey.json"),
    powersOfTau: path.join(ROOT, "build", "zkp", "pot19_final.ptau"),
    verifierSource: path.join(ROOT, "contracts", "ZKMLVerifier.sol"),
    wesolowskiVdfV2Source: path.join(ROOT, "contracts", "WesolowskiVDFV2.sol"),
};

const PROVENANCE = "CONTROLLED_LOCAL_CRYPTO_AND_EVM_BENCHMARK";
let hre;
const LIMITATIONS = [
    "The FedAvg circuit exposes only modelId. It does not bind the private weights to a public model commitment, so this is a real Groth16 performance prototype, not a complete fraud-proof construction.",
    "The RSA-2048 Wesolowski VDF v2 proves sequential squaring under an unknown-order-group assumption; measured runtime is hardware-specific and does not establish physical distance or network latency.",
    "Hash-to-prime uses a deterministic 16-base strong probable-prime test over a 255-bit challenge; this is an engineering prototype rather than an audited cryptographic library.",
    "ZK-TLS/Reclaim is not combined with the VDF or FedAvg circuit in one SNARK. No ZK-TLS gas value is produced by this runner.",
    "Gas receipts come from the controlled in-process Hardhat EVM, not a public testnet.",
];

function millisecondsSince(start) {
    return Number(process.hrtime.bigint() - start) / 1e6;
}

function maxRssMb() {
    return process.resourceUsage().maxRSS / 1024;
}

function artifactMetadata() {
    const vkey = JSON.parse(fs.readFileSync(ARTIFACTS.verificationKey, "utf8"));
    return {
        provingSystem: vkey.protocol,
        curve: vkey.curve,
        publicInputs: vkey.nPublic,
        constraints: 185023,
        wires: 228846,
        privateInputs: 53559,
        circuitParameters: { numWorkers: NUM_WORKERS, vectorSize: VECTOR_SIZE },
        trustedSetup: {
            phase1: "powersOfTau28_hez_final_19.ptau",
            phase2ContributionName: "Charon V2 Contribution",
            verificationRequiredForRun: true,
        },
        artifacts: Object.fromEntries(Object.entries(ARTIFACTS).map(([name, filePath]) => [name, {
            path: path.relative(ROOT, filePath).replace(/\\/g, "/"),
            bytes: fs.statSync(filePath).size,
            sha256: sha256File(filePath),
        }])),
        semanticStatus: "REAL_GROTH16_UNBOUND_FEDAVG_WITNESS_PROTOTYPE",
        wesolowskiVdfV2: {
            construction: "Wesolowski proof of y = x^(2^T) mod N",
            group: "RSA-2048 unknown-order group",
            modulusSource: "RSA-2048 Factoring Challenge number",
            modulusBits: RSA_2048_MODULUS.toString(2).length,
            inputMapping: "keccak256 domain-separated seed, squared modulo N",
            challenge: "Fiat-Shamir hash of domain, seed, T and y; deterministic next 255-bit probable prime",
            challengePrimalityTest: "strong probable prime, 16 fixed Miller-Rabin bases",
            proofEquation: "pi^l * x^(2^T mod l) mod N = y",
            semanticStatus: "COMPLETE_WESOLOWSKI_EQUATION_ENGINEERING_PROTOTYPE",
        },
        limitations: LIMITATIONS,
    };
}

function verifyRequiredFiles() {
    const missing = Object.values(ARTIFACTS).filter((filePath) => !fs.existsSync(filePath));
    if (missing.length) throw new Error(`Missing cryptographic artifacts:\n${missing.join("\n")}`);
}

function loadIsolatedHardhat(runId) {
    const runtimeRoot = path.join(ROOT, ".run", `hardhat-scenario3-${runId}`);
    const appData = path.join(runtimeRoot, "AppData", "Roaming");
    const localAppData = path.join(runtimeRoot, "AppData", "Local");
    fs.mkdirSync(appData, { recursive: true });
    fs.mkdirSync(localAppData, { recursive: true });
    process.env.APPDATA = appData;
    process.env.LOCALAPPDATA = localAppData;
    return require("hardhat");
}

function verifyZkey() {
    const executable = process.platform === "win32" ? "npx.cmd" : "npx";
    const args = ["snarkjs", "zkey", "verify", ARTIFACTS.r1cs, ARTIFACTS.powersOfTau, ARTIFACTS.zkey];
    const result = spawnSync(executable, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    const log = `${result.stdout || ""}${result.stderr || ""}`;
    if (result.error) throw result.error;
    if (result.status !== 0 || !/ZKey Ok!/i.test(log)) {
        throw new Error(`ZKey verification failed (exit ${result.status}):\n${log}`);
    }
    return log;
}

function solidityArguments(proof, publicSignals) {
    return snarkjs.groth16.exportSolidityCallData(proof, publicSignals).then((callData) => {
        const parsed = JSON.parse(`[${callData}]`);
        return { pA: parsed[0], pB: parsed[1], pC: parsed[2], publicSignals: parsed[3] };
    });
}

async function deployMeasured(factory) {
    const contract = await factory.deploy();
    const receipt = await contract.deploymentTransaction().wait();
    return { contract, receipt };
}

async function measureOne({ index, phase, seed, modelId, signer, zkml, vdf, vdfDelay, verificationKey }) {
    const trialSeed = `${seed}:${phase}:${index}`;
    const input = makeFedAvgInput(trialSeed, modelId);
    const commitment = inputCommitment(input);
    const rssBeforeMb = process.memoryUsage().rss / 1024 / 1024;
    const cpuBefore = process.cpuUsage();
    const proveStart = process.hrtime.bigint();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, ARTIFACTS.wasm, ARTIFACTS.zkey);
    const provingTimeMs = millisecondsSince(proveStart);
    const cpu = process.cpuUsage(cpuBefore);
    const verifyStart = process.hrtime.bigint();
    const offchainVerified = await snarkjs.groth16.verify(verificationKey, publicSignals, proof);
    const offchainVerificationTimeMs = millisecondsSince(verifyStart);
    if (!offchainVerified) throw new Error(`Off-chain proof verification failed for ${phase} ${index}`);

    const args = await solidityArguments(proof, publicSignals);
    const zkmlData = zkml.interface.encodeFunctionData("verifyProof", [args.pA, args.pB, args.pC, args.publicSignals]);
    const onchainVerified = await zkml.verifyProof.staticCall(args.pA, args.pB, args.pC, args.publicSignals);
    if (!onchainVerified) throw new Error(`Local EVM proof verification returned false for ${phase} ${index}`);
    const zkmlGasEstimate = await signer.estimateGas({ to: await zkml.getAddress(), data: zkmlData });
    const zkmlTx = await signer.sendTransaction({ to: await zkml.getAddress(), data: zkmlData });
    const zkmlReceipt = await zkmlTx.wait();
    if (zkmlReceipt.status !== 1) throw new Error(`ZKML receipt failed for ${phase} ${index}`);

    const vdfSeed = keccak256(toUtf8Bytes(`${trialSeed}:wesolowski-v2`));
    const vdfResult = evaluateWesolowski(vdfSeed, vdfDelay);
    const vdfOffchainStart = process.hrtime.bigint();
    const vdfOffchainVerified = verifyWesolowski(vdfSeed, vdfDelay, vdfResult.output, vdfResult.proof);
    const vdfOffchainVerificationTimeMs = millisecondsSince(vdfOffchainStart);
    if (!vdfOffchainVerified) throw new Error(`Off-chain Wesolowski verification failed for ${phase} ${index}`);
    const vdfLocalEvmVerified = await vdf.verify.staticCall(vdfSeed, vdfDelay, vdfResult.outputHex, vdfResult.proofHex);
    if (!vdfLocalEvmVerified) throw new Error(`Local EVM Wesolowski verification returned false for ${phase} ${index}`);
    const vdfData = vdf.interface.encodeFunctionData("verify", [vdfSeed, vdfDelay, vdfResult.outputHex, vdfResult.proofHex]);
    const vdfGasEstimate = await signer.estimateGas({ to: await vdf.getAddress(), data: vdfData });
    const vdfTx = await signer.sendTransaction({ to: await vdf.getAddress(), data: vdfData });
    const vdfReceipt = await vdfTx.wait();
    if (vdfReceipt.status !== 1) throw new Error(`Wesolowski VDF receipt failed for ${phase} ${index}`);

    return {
        trial: index,
        phase,
        seed: trialSeed,
        modelId,
        inputCommitmentSha256: commitment,
        provingTimeMs,
        offchainVerificationTimeMs,
        offchainVerified,
        localEvmVerified: onchainVerified,
        proofPointBytes: 256,
        publicSignalBytes: args.publicSignals.length * 32,
        verifyCalldataBytes: (zkmlData.length - 2) / 2,
        rssBeforeMb,
        rssAfterMb: process.memoryUsage().rss / 1024 / 1024,
        processMaxRssMb: maxRssMb(),
        userCpuTimeMs: cpu.user / 1000,
        systemCpuTimeMs: cpu.system / 1000,
        zkmlGasEstimate: Number(zkmlGasEstimate),
        zkmlGasUsed: Number(zkmlReceipt.gasUsed),
        zkmlTxHash: zkmlReceipt.hash,
        zkmlBlockNumber: zkmlReceipt.blockNumber,
        vdfConstruction: "WESOLOWSKI_RSA2048_V2",
        vdfSeed,
        vdfDelay,
        vdfEvaluationTimeMs: vdfResult.evaluationTimeMs,
        vdfProofGenerationTimeMs: vdfResult.proofGenerationTimeMs,
        vdfOffchainVerificationTimeMs,
        vdfOffchainVerified,
        vdfLocalEvmVerified,
        vdfHashToPrimeAttempts: vdfResult.hashToPrimeAttempts,
        vdfChallengePrimeHex: `0x${vdfResult.challengePrime.toString(16)}`,
        vdfOutputBytes: (vdfResult.outputHex.length - 2) / 2,
        vdfProofBytes: (vdfResult.proofHex.length - 2) / 2,
        vdfVerifyCalldataBytes: (vdfData.length - 2) / 2,
        vdfGasEstimate: Number(vdfGasEstimate),
        vdfGasUsed: Number(vdfReceipt.gasUsed),
        vdfTxHash: vdfReceipt.hash,
        vdfBlockNumber: vdfReceipt.blockNumber,
    };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    verifyRequiredFiles();
    const outputDir = path.resolve(options.outputDir || path.join(ROOT, "evidence", "scenario3", options.runId));
    const cryptoInfo = artifactMetadata();

    console.log(`Scenario 3 cryptographic benchmark preflight for ${options.runId}`);
    console.log(`  Circuit:     Groth16/${cryptoInfo.curve}, ${cryptoInfo.constraints} constraints`);
    console.log(`  Workload:    ${options.warmup} warm-up + ${options.repetitions} measured proofs`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Semantics:   real proof benchmark; FedAvg witness is not bound to a public model commitment");
    console.log(`  VDF scope:   RSA-2048 Wesolowski proof, T=${options.vdfDelay}; sequential work, not physical latency`);
    console.log("  ZK-TLS:      excluded; not combined in this SNARK");
    if (!options.run) {
        console.log("Preflight passed. No proof or transaction was generated (add --run). ");
        return;
    }

    ensureFreshOutputDir(outputDir);
    hre = loadIsolatedHardhat(options.runId);
    const startedAtUtc = new Date().toISOString();
    const hardware = hardwareProfile();
    atomicWriteJson(path.join(outputDir, "hardware_profile.json"), hardware);
    atomicWriteJson(path.join(outputDir, "cryptographic_implementation.json"), cryptoInfo);
    console.log("Verifying R1CS, Powers of Tau, and final zkey...");
    const zkeyLog = verifyZkey();
    fs.writeFileSync(path.join(outputDir, "zkey_verification.log"), zkeyLog);

    const [signer] = await hre.ethers.getSigners();
    const network = await hre.ethers.provider.getNetwork();
    const zkmlDeployment = await deployMeasured(await hre.ethers.getContractFactory("ZKMLVerifier"));
    const vdfDeployment = await deployMeasured(await hre.ethers.getContractFactory("WesolowskiVDFV2"));
    const verificationKey = JSON.parse(fs.readFileSync(ARTIFACTS.verificationKey, "utf8"));
    const deployment = {
        network: hre.network.name,
        chainId: Number(network.chainId),
        signer: signer.address,
        zkmlVerifier: { address: await zkmlDeployment.contract.getAddress(), transactionHash: zkmlDeployment.receipt.hash, gasUsed: Number(zkmlDeployment.receipt.gasUsed) },
        wesolowskiVdfVerifierV2: { address: await vdfDeployment.contract.getAddress(), transactionHash: vdfDeployment.receipt.hash, gasUsed: Number(vdfDeployment.receipt.gasUsed) },
    };
    atomicWriteJson(path.join(outputDir, "local_deployment.json"), deployment);

    const measured = [];
    const warmups = [];
    const checkpointPath = path.join(outputDir, "scenario3_checkpoint.json");
    try {
        for (let i = 1; i <= options.warmup; i += 1) {
            console.log(`Warm-up ${i}/${options.warmup}...`);
            warmups.push(await measureOne({ index: i, phase: "warmup", seed: options.seed, modelId: 1000000 + i, signer, zkml: zkmlDeployment.contract, vdf: vdfDeployment.contract, vdfDelay: options.vdfDelay, verificationKey }));
        }
        for (let i = 1; i <= options.repetitions; i += 1) {
            console.log(`Measurement ${i}/${options.repetitions}...`);
            measured.push(await measureOne({ index: i, phase: "measurement", seed: options.seed, modelId: i, signer, zkml: zkmlDeployment.contract, vdf: vdfDeployment.contract, vdfDelay: options.vdfDelay, verificationKey }));
            atomicWriteJson(checkpointPath, { status: "RUNNING", runId: options.runId, completed: measured.length, expected: options.repetitions, measured });
        }

        const summary = {
            provingTimeMs: summarize(measured.map((row) => row.provingTimeMs)),
            offchainVerificationTimeMs: summarize(measured.map((row) => row.offchainVerificationTimeMs)),
            processMaxRssMb: summarize(measured.map((row) => row.processMaxRssMb)),
            zkmlGasUsed: summarize(measured.map((row) => row.zkmlGasUsed)),
            vdfEvaluationTimeMs: summarize(measured.map((row) => row.vdfEvaluationTimeMs)),
            vdfProofGenerationTimeMs: summarize(measured.map((row) => row.vdfProofGenerationTimeMs)),
            vdfOffchainVerificationTimeMs: summarize(measured.map((row) => row.vdfOffchainVerificationTimeMs)),
            vdfGasUsed: summarize(measured.map((row) => row.vdfGasUsed)),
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
            allProofsVerified: measured.every((row) => row.offchainVerified && row.localEvmVerified && row.vdfOffchainVerified && row.vdfLocalEvmVerified),
            deployment,
            summary,
            limitations: LIMITATIONS,
        };
        atomicWriteJson(path.join(outputDir, "scenario3_trials.json"), measured);
        atomicWriteJson(path.join(outputDir, "scenario3_warmup.json"), warmups);
        writeCsv(path.join(outputDir, "scenario3_trials.csv"), measured, Object.keys(measured[0]));
        atomicWriteJson(path.join(outputDir, "scenario3_manifest.json"), manifest);
        atomicWriteJson(checkpointPath, { status: "COMPLETE", runId: options.runId, completed: measured.length, expected: options.repetitions });
        console.log(`Scenario 3 evidence written to ${outputDir}`);
        console.log(`  Proofs verified: ${measured.length}/${options.repetitions}`);
        console.log(`  Mean proving time: ${summary.provingTimeMs.mean.toFixed(1)} ms`);
        console.log(`  Mean ZKML local receipt gas: ${summary.zkmlGasUsed.mean.toFixed(0)}`);
        console.log(`  Mean VDF evaluation time: ${summary.vdfEvaluationTimeMs.mean.toFixed(1)} ms`);
        console.log(`  Mean Wesolowski VDF local receipt gas: ${summary.vdfGasUsed.mean.toFixed(0)}`);
    } catch (error) {
        atomicWriteJson(checkpointPath, { status: "FAILED", runId: options.runId, completed: measured.length, expected: options.repetitions, error: error.message, measured });
        throw error;
    }
}

main().then(() => process.exit(0)).catch((error) => {
    console.error(`Scenario 3 benchmark failed: ${error.stack || error.message}`);
    process.exit(1);
});
