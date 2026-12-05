#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const { ethers } = require("ethers");
const seedrandom = require("seedrandom");
const snarkjs = require("snarkjs");
const { sanitizeRpcUrl, toCsv } = require("./lib/e2e-evidence");
const { atomicWriteJson, ensureFreshOutputDir, hardwareProfile, sha256File, summarize } = require("./lib/scenario3-benchmark");
const {
    ITERATIONS, MODEL_SIZE, NUM_BLOCKS, NUM_WORKERS, PROFILE,
    buildFraudProofCommitments, coordinateWitness, distanceWitness,
    fixedPointGeometricMedian, initialWitness, inverseWitness, makeSeededWorkerModels,
} = require("./lib/geometric-median-fraud-proof");

const ROOT = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(ROOT, ".env"), quiet: true });

const NETWORKS = Object.freeze({
    baseSepolia: { chainId: 84532, rpcEnv: "BASE_SEPOLIA_RPC_URL" },
});
const PROPOSAL_BOND_WEI = ethers.parseEther("0.01");
const ZERO_BLOCK_HASH = `0x${"0".repeat(64)}`;
const SPECS = Object.freeze(Object.fromEntries(Object.entries(PROFILE.circuits).map(
    ([kind, spec], challengeKind) => [kind, { ...spec, challengeKind }])));
const LEGACY_PROFILE_ID = "historical-geometric-median-fraud-proof-v1";
const REGISTRY_CONTRACT = PROFILE.registryContract || (PROFILE.profileId === "centered-five-geometric-median-fraud-proof-v1"
    ? "CenteredFiveGeometricMedianFraudProofRegistry" : "GeometricMedianFraudProofRegistry");

function resolveRepositoryPath(configured, fallback, label) {
    const resolved = path.resolve(ROOT, configured || fallback);
    const relative = path.relative(ROOT, resolved);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
        throw new Error(`${label} must remain inside the repository`);
    }
    return resolved;
}

const PROVING_ARTIFACT_DIR = resolveRepositoryPath(
    process.env.CHARON_GEOMETRIC_MEDIAN_PROVING_ARTIFACT_DIR,
    path.join("build", "zkp"),
    "CHARON_GEOMETRIC_MEDIAN_PROVING_ARTIFACT_DIR",
);
const CONTRACT_ARTIFACT_DIR = process.env.CHARON_GEOMETRIC_MEDIAN_CONTRACT_ARTIFACT_DIR
    ? resolveRepositoryPath(process.env.CHARON_GEOMETRIC_MEDIAN_CONTRACT_ARTIFACT_DIR, null,
        "CHARON_GEOMETRIC_MEDIAN_CONTRACT_ARTIFACT_DIR")
    : null;

function parseArgs(argv) {
    const options = {
        send: false,
        resume: false,
        inspectRun: false,
        finalizeRun: false,
        deployCurrent: false,
        count: 3,
        network: "baseSepolia",
        seed: "Charon2026-geometric-median-testnet",
        runId: "scenario3-geometric-median-testnet-01",
        outputDir: null,
    };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === "--send") options.send = true;
        else if (arg === "--resume") options.resume = true;
        else if (arg === "--inspect-run") options.inspectRun = true;
        else if (arg === "--finalize-run") options.finalizeRun = true;
        else if (arg === "--deploy-current") options.deployCurrent = true;
        else if (arg === "--count") options.count = Number(argv[++index]);
        else if (arg === "--network") options.network = String(argv[++index]);
        else if (arg === "--seed") options.seed = String(argv[++index]);
        else if (arg === "--run-id") options.runId = String(argv[++index]);
        else if (arg === "--output-dir") options.outputDir = String(argv[++index]);
        else throw new Error(`Unknown argument: ${arg}`);
    }
    if (!NETWORKS[options.network]) throw new Error(`Unsupported network: ${options.network}`);
    if (!Number.isInteger(options.count) || options.count < 1 || options.count > 10) {
        throw new Error("--count must be an integer in [1, 10]");
    }
    if (!/^[A-Za-z0-9._-]+$/.test(options.runId)) throw new Error("Invalid --run-id");
    if (options.deployCurrent && !options.send) throw new Error("--deploy-current requires --send");
    if (options.resume && !options.send) throw new Error("--resume requires --send");
    if (options.inspectRun && options.send) throw new Error("--inspect-run is read-only and cannot be combined with --send");
    if (options.finalizeRun && !options.send) throw new Error("--finalize-run requires --send");
    if (options.finalizeRun && (options.resume || options.deployCurrent || options.inspectRun)) {
        throw new Error("--finalize-run cannot be combined with --resume, --deploy-current, or --inspect-run");
    }
    return options;
}

function normalizePrivateKey(value) {
    if (!value) throw new Error("MY_PRIVATE_KEY is required with --send");
    return value.startsWith("0x") ? value : `0x${value}`;
}

function artifactPath(contract) {
    if (CONTRACT_ARTIFACT_DIR) return path.join(CONTRACT_ARTIFACT_DIR, `${contract}.json`);
    return path.join(ROOT, "artifacts", "contracts", `${contract}.sol`, `${contract}.json`);
}

function loadArtifact(contract) {
    const file = artifactPath(contract);
    if (!fs.existsSync(file)) throw new Error(`Missing Hardhat artifact: ${file}`);
    return { file, value: JSON.parse(fs.readFileSync(file, "utf8")) };
}

function circuitFiles(spec) {
    const base = PROVING_ARTIFACT_DIR;
    return {
        source: path.join(ROOT, PROFILE.circuitSourceDirectory, `${spec.circuit}.circom`),
        wasm: path.join(base, `${spec.circuit}_js`, `${spec.circuit}.wasm`),
        zkey: path.join(base, `${spec.circuit}_final.zkey`),
        vkey: path.join(base, `${spec.circuit}_vkey.json`),
        manifest: path.join(base, `${spec.circuit}_artifact_manifest.json`),
    };
}

function quantizeOffsetUint32(value, scale) {
    if (!Number.isFinite(value)) throw new Error("Exact source witness contains a non-finite value");
    const magnitude = Math.abs(value) * scale;
    if (!Number.isSafeInteger(Math.floor(magnitude))) {
        throw new Error("Exact source witness exceeds safe quantization range");
    }
    const signed = BigInt(Math.floor(magnitude + 0.5)) * (value < 0 ? -1n : 1n);
    const encoded = BigInt(2 ** 31) + signed;
    if (encoded < 0n || encoded > 0xffffffffn) {
        throw new Error("Exact source witness does not fit the circuit's offset-uint32 domain");
    }
    return Number(encoded);
}

function loadTranscriptWorkerModels(seed) {
    const source = PROFILE.sourceEvidence;
    if (!source) return {
        workerModels: makeSeededWorkerModels(seed),
        provenance: { kind: "deterministic_seeded_diagnostic", seed: String(seed) },
    };
    if (source.kind !== "phase11_terminal_local_tensors_q1e9") {
        throw new Error(`Unsupported sourceEvidence.kind: ${source.kind}`);
    }
    const metadataFile = resolveRepositoryPath(source.metadata, null, "sourceEvidence.metadata");
    const tensorFile = resolveRepositoryPath(source.tensor, null, "sourceEvidence.tensor");
    const metadata = JSON.parse(fs.readFileSync(metadataFile, "utf8").replace(/^\uFEFF/, ""));
    const raw = fs.readFileSync(tensorFile);
    if (sha256File(tensorFile) !== source.tensorSha256 || metadata.fileSha256 !== source.tensorSha256) {
        throw new Error("Exact Phase-11 source tensor SHA-256 mismatch");
    }
    if (metadata.columns !== MODEL_SIZE || metadata.workerRows !== NUM_WORKERS
        || metadata.workerRowStart !== 1 || metadata.rows < metadata.workerRowStart + NUM_WORKERS
        || raw.length !== metadata.rows * metadata.columns * Float64Array.BYTES_PER_ELEMENT) {
        throw new Error("Exact Phase-11 source tensor shape does not match the proof profile");
    }
    const scale = Number(source.fixedPointScale);
    if (!Number.isSafeInteger(scale) || scale <= 0) throw new Error("Invalid source fixed-point scale");
    const workerModels = [];
    let minimumSigned = 0n;
    let maximumSigned = 0n;
    for (let worker = 0; worker < NUM_WORKERS; worker += 1) {
        const row = metadata.workerRowStart + worker;
        const byteOffset = raw.byteOffset + row * MODEL_SIZE * Float64Array.BYTES_PER_ELEMENT;
        const values = new Float64Array(raw.buffer, byteOffset, MODEL_SIZE);
        const model = new Uint32Array(MODEL_SIZE);
        for (let coordinate = 0; coordinate < MODEL_SIZE; coordinate += 1) {
            model[coordinate] = quantizeOffsetUint32(values[coordinate], scale);
            const signed = BigInt(model[coordinate]) - BigInt(2 ** 31);
            if (worker === 0 && coordinate === 0 || signed < minimumSigned) minimumSigned = signed;
            if (worker === 0 && coordinate === 0 || signed > maximumSigned) maximumSigned = signed;
        }
        workerModels.push(model);
    }
    return {
        workerModels,
        provenance: {
            kind: source.kind,
            metadata: path.relative(ROOT, metadataFile).replace(/\\/g, "/"),
            tensor: path.relative(ROOT, tensorFile).replace(/\\/g, "/"),
            tensorSha256: source.tensorSha256,
            algorithmSeed: source.algorithmSeed,
            selectedRound: source.selectedRound,
            fixedPointScale: scale,
            quantization: "nearest_ties_away_from_zero_then_offset_uint32",
            minimumSigned: minimumSigned.toString(),
            maximumSigned: maximumSigned.toString(),
        },
    };
}

function validateArtifacts() {
    const common = path.join(ROOT, "circuits", "geometric_median_common.circom");
    const runtimes = {};
    for (const [kind, spec] of Object.entries(SPECS)) {
        const files = circuitFiles(spec);
        for (const [name, file] of Object.entries(files)) if (!fs.existsSync(file)) {
            throw new Error(`Missing ${kind} ${name}: ${file}`);
        }
        const manifest = JSON.parse(fs.readFileSync(files.manifest, "utf8").replace(/^\uFEFF/, ""));
        if (manifest.circuit !== spec.circuit || manifest.modelSize !== MODEL_SIZE || manifest.numWorkers !== NUM_WORKERS) {
            throw new Error(`${kind} manifest does not target the current federation tensor`);
        }
        if (manifest.sourceSha256 !== sha256File(files.source)
            || manifest.sourceDependencies?.[0]?.sha256 !== sha256File(common)) {
            throw new Error(`${kind} proving artifacts are stale relative to circuit sources`);
        }
        const hardhat = loadArtifact(spec.contract);
        const expectedRuntimeHash = ethers.keccak256(hardhat.value.deployedBytecode);
        runtimes[kind] = { kind, spec, files, manifest, artifact: hardhat.value,
            artifactPath: hardhat.file, expectedRuntimeHash };
    }
    const registryArtifact = loadArtifact(REGISTRY_CONTRACT);
    return { runtimes, registry: { artifact: registryArtifact.value, artifactPath: registryArtifact.file } };
}

function deploymentFile(network, contract) {
    return PROFILE.profileId === LEGACY_PROFILE_ID
        ? path.join(ROOT, "deployments", network, `${contract}.json`)
        : path.join(ROOT, "deployments", network, PROFILE.profileId, `${contract}.json`);
}

function writeDeployment(network, contract, value) {
    const file = deploymentFile(network, contract);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    atomicWriteJson(file, value);
}

function readDeployment(network, contract) {
    const file = deploymentFile(network, contract);
    if (!fs.existsSync(file)) return { file, address: null, missing: true };
    const value = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    return { ...value, file, missing: !ethers.isAddress(value.address) };
}

async function inspectVerifierDeployment(provider, network, runtime) {
    const deployment = readDeployment(network, runtime.spec.contract);
    const code = deployment.address ? await provider.getCode(deployment.address) : "0x";
    const runtimeHash = code === "0x" ? null : ethers.keccak256(code);
    return { ...deployment, codePresent: code !== "0x", runtimeHash,
        currentArtifactMatch: runtimeHash === runtime.expectedRuntimeHash };
}

async function inspectRegistryDeployment(provider, network, verifierAddresses, registryRuntime) {
    const deployment = readDeployment(network, REGISTRY_CONTRACT);
    const code = deployment.address ? await provider.getCode(deployment.address) : "0x";
    const runtimeHash = code === "0x" ? null : ethers.keccak256(code);
    let verifierBindingsMatch = false;
    if (code !== "0x") {
        try {
            const registry = new ethers.Contract(deployment.address, registryRuntime.artifact.abi, provider);
            const actual = await Promise.all([
                registry.initialVerifier(), registry.distanceVerifier(), registry.inverseVerifier(), registry.coordinateVerifier(),
            ]);
            verifierBindingsMatch = actual.every((address, index) =>
                address.toLowerCase() === verifierAddresses[index]?.toLowerCase());
        } catch { verifierBindingsMatch = false; }
    }
    // The registry contains four immutable verifier addresses, so its deployed runtime
    // hash necessarily differs for every valid binding. Code presence plus exact getter
    // equality is the canonical artifact/binding check for this contract.
    return { ...deployment, codePresent: code !== "0x", runtimeHash, verifierBindingsMatch,
        currentArtifactMatch: code !== "0x" && verifierBindingsMatch };
}

function proofForSolidity(proof) {
    return {
        pA: [proof.pi_a[0], proof.pi_a[1]],
        pB: [[proof.pi_b[0][1], proof.pi_b[0][0]], [proof.pi_b[1][1], proof.pi_b[1][0]]],
        pC: [proof.pi_c[0], proof.pi_c[1]],
    };
}

function hashCalldata(calldata) {
    return crypto.createHash("sha256").update(Buffer.from(calldata.slice(2), "hex")).digest("hex");
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function isTransientRpcError(error) {
    const text = `${error?.code || ""} ${error?.shortMessage || ""} ${error?.message || ""}`.toLowerCase();
    return /timeout|network_error|server_error|socket|econnreset|econnrefused|429|502|503|504|missing response/.test(text);
}

async function withRpcRetry(label, operation, attempts = 6) {
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            return await operation();
        } catch (error) {
            lastError = error;
            if (!isTransientRpcError(error) || attempt === attempts) throw error;
            const waitMs = Math.min(15000, 1000 * (2 ** (attempt - 1)));
            console.log(`  RPC retry ${attempt}/${attempts - 1} for ${label} after ${error.code || "transient error"} (${waitMs}ms)`);
            await delay(waitMs);
        }
    }
    throw lastError;
}

async function waitForIndexedReceipt(provider, transactionHash, timeoutMs = 180000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const receipt = await provider.getTransactionReceipt(transactionHash);
            if (receipt && receipt.blockHash && receipt.blockHash !== ZERO_BLOCK_HASH) {
                const block = await provider.getBlock(receipt.blockNumber);
                if (block) return { receipt, block };
            }
        } catch (error) {
            if (!isTransientRpcError(error)) throw error;
        }
        await delay(2500);
    }
    throw new Error(`Timed out waiting for indexed receipt ${transactionHash}`);
}

async function waitForRuntimeCode(provider, address, timeoutMs = 180000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const code = await provider.getCode(address);
            if (code && code !== "0x") return code;
        } catch (error) {
            if (!isTransientRpcError(error)) throw error;
        }
        await delay(2500);
    }
    throw new Error(`Timed out waiting for deployed bytecode at ${address}`);
}

async function waitForProposalStatus(registry, proposalId, expectedStatus, timeoutMs = 180000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const proposal = await registry.proposalSummary(proposalId);
            if (proposal.status === expectedStatus) return proposal;
        } catch (error) {
            if (!isTransientRpcError(error)) throw error;
        }
        await delay(2500);
    }
    throw new Error(`Timed out waiting for proposal ${proposalId} status ${expectedStatus}`);
}

async function refreshStoredReceipt(record, provider) {
    const { receipt, block } = await waitForIndexedReceipt(provider, record.transactionHash);
    const rawReceipt = await withRpcRetry("raw stored receipt", () =>
        provider.send("eth_getTransactionReceipt", [record.transactionHash]));
    const gasPrice = receipt.gasPrice || 0n;
    const executionFee = receipt.gasUsed * gasPrice;
    const l1Fee = rawReceipt?.l1Fee ? BigInt(rawReceipt.l1Fee) : 0n;
    return {
        ...record,
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: new Date(Number(block.timestamp) * 1000).toISOString(),
        status: receipt.status,
        gasUsed: Number(receipt.gasUsed),
        effectiveGasPriceWei: gasPrice.toString(),
        executionFeeWei: executionFee.toString(),
        l1FeeWei: l1Fee.toString(),
        totalFeeWei: (executionFee + l1Fee).toString(),
        executionConfirmedByReceipt: receipt.status === 1,
    };
}

async function receiptRecord({ component, index, phase, receipt, provider, contractAddress, calldata,
    submittedAtUtc, validInputConfirmedByStaticCall = false }) {
    const indexed = await waitForIndexedReceipt(provider, receipt.hash);
    receipt = indexed.receipt;
    const block = indexed.block;
    const rawReceipt = await withRpcRetry("raw transaction receipt", () =>
        provider.send("eth_getTransactionReceipt", [receipt.hash]));
    const gasPrice = receipt.gasPrice || 0n;
    const executionFee = receipt.gasUsed * gasPrice;
    const l1Fee = rawReceipt?.l1Fee ? BigInt(rawReceipt.l1Fee) : 0n;
    return {
        component, index, phase, contractAddress, transactionHash: receipt.hash,
        blockNumber: receipt.blockNumber, blockHash: receipt.blockHash,
        blockTimestampUtc: new Date(Number(block.timestamp) * 1000).toISOString(),
        submittedAtUtc, confirmedAtUtc: new Date().toISOString(), status: receipt.status,
        gasUsed: Number(receipt.gasUsed), effectiveGasPriceWei: gasPrice.toString(),
        executionFeeWei: executionFee.toString(), l1FeeWei: l1Fee.toString(),
        totalFeeWei: (executionFee + l1Fee).toString(), calldataBytes: (calldata.length - 2) / 2,
        calldataSha256: hashCalldata(calldata), validInputConfirmedByStaticCall,
        executionConfirmedByReceipt: receipt.status === 1,
    };
}

async function deployContract(wallet, provider, artifact, args, component) {
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, wallet);
    const contract = await factory.deploy(...args);
    const submitted = contract.deploymentTransaction();
    await submitted.wait();
    const indexed = await waitForIndexedReceipt(provider, submitted.hash);
    const receipt = indexed.receipt;
    if (!receipt || receipt.status !== 1) throw new Error(`${component} deployment failed`);
    const address = await contract.getAddress();
    const code = await waitForRuntimeCode(provider, address);
    const block = indexed.block;
    const rawReceipt = await withRpcRetry("raw deployment receipt", () =>
        provider.send("eth_getTransactionReceipt", [receipt.hash]));
    const gasPrice = receipt.gasPrice || 0n;
    const executionFee = receipt.gasUsed * gasPrice;
    const l1Fee = rawReceipt?.l1Fee ? BigInt(rawReceipt.l1Fee) : 0n;
    return { contract, record: { component, contractAddress: address, transactionHash: receipt.hash,
        blockNumber: receipt.blockNumber, blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        status: receipt.status, gasUsed: Number(receipt.gasUsed), effectiveGasPriceWei: gasPrice.toString(),
        executionFeeWei: executionFee.toString(), l1FeeWei: l1Fee.toString(),
        totalFeeWei: (executionFee + l1Fee).toString(), runtimeBytecodeHash: ethers.keccak256(code) } };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const networkConfig = NETWORKS[options.network];
    const rpcUrl = process.env[networkConfig.rpcEnv];
    if (!rpcUrl) throw new Error(`${networkConfig.rpcEnv} is missing`);
    const provider = new ethers.JsonRpcProvider(rpcUrl);
    const network = await provider.getNetwork();
    if (Number(network.chainId) !== networkConfig.chainId) {
        throw new Error(`Expected chain ${networkConfig.chainId}, received ${network.chainId}`);
    }
    const artifacts = validateArtifacts();
    // Validate and quantize the immutable source before any optional deployment.
    // This prevents a paid deployment from preceding discovery of stale or
    // malformed source-tensor provenance.
    const loadedSource = loadTranscriptWorkerModels(options.seed);
    const verifierInspections = {};
    for (const [kind, runtime] of Object.entries(artifacts.runtimes)) {
        verifierInspections[kind] = await inspectVerifierDeployment(provider, options.network, runtime);
    }
    const verifierAddresses = Object.keys(SPECS).map(kind => verifierInspections[kind].address);
    const registryInspection = await inspectRegistryDeployment(
        provider, options.network, verifierAddresses, artifacts.registry,
    );
    const configuredWallet = process.env.MY_PRIVATE_KEY
        ? new ethers.Wallet(normalizePrivateKey(process.env.MY_PRIVATE_KEY), provider) : null;
    const balance = configuredWallet ? await provider.getBalance(configuredWallet.address) : null;
    const outputDir = path.resolve(options.outputDir || path.join(ROOT, "evidence", "scenario3", options.runId));
    const preflight = {
        schemaVersion: 1, capturedAtUtc: new Date().toISOString(), runId: options.runId,
        profileId: PROFILE.profileId, protocolVersion: PROFILE.protocolVersion,
        registryContract: REGISTRY_CONTRACT,
        network: options.network, chainId: Number(network.chainId), rpcProvider: sanitizeRpcUrl(rpcUrl),
        signer: configuredWallet?.address || null, signerBalanceWei: balance?.toString() || null,
        proposalBondWei: PROPOSAL_BOND_WEI.toString(),
        countPerChallengeType: options.count, deployCurrentArtifacts: options.deployCurrent,
        verifierDeployments: verifierInspections, registryDeployment: registryInspection,
        modelSize: MODEL_SIZE, numWorkers: NUM_WORKERS, iterations: ITERATIONS,
        provingArtifactDirectory: path.relative(ROOT, PROVING_ARTIFACT_DIR).replace(/\\/g, "/"),
        contractArtifactDirectory: CONTRACT_ARTIFACT_DIR
            ? path.relative(ROOT, CONTRACT_ARTIFACT_DIR).replace(/\\/g, "/") : "artifacts/contracts",
        transcriptSource: loadedSource.provenance,
        limitations: [
            "Public-testnet evidence measures deployment and receipt gas, not throughput or blockchain-independent latency.",
            "The proof targets the deterministic fixed-point deployment profile, not bit-identical JavaScript float64 aggregation.",
            "Soundness assumes data availability and at least one honest challenger during the challenge window.",
            "The configured signer acts as both proposer and test challenger; this validates contract execution but is not an adversarial economic experiment.",
            "The local phase-2 contributions are development trusted setups, not a production multi-party ceremony.",
        ],
    };
    console.log(`Geometric-median testnet preflight for ${options.runId}`);
    console.log(`  Profile:  ${PROFILE.profileId}`);
    console.log(`  Network:  ${options.network} (${network.chainId})`);
    console.log(`  RPC:      ${preflight.rpcProvider}`);
    for (const kind of Object.keys(SPECS)) {
        const item = verifierInspections[kind];
        console.log(`  ${kind.padEnd(10)} ${item.address || "not deployed"} (current artifact: ${item.currentArtifactMatch})`);
    }
    console.log(`  registry   ${registryInspection.address || "not deployed"} (current bindings: ${registryInspection.currentArtifactMatch})`);
    console.log(`  Signer:    ${configuredWallet ? `${configuredWallet.address} (${ethers.formatEther(balance)} ETH)` : "not configured"}`);
    console.log(`  Bond:      ${ethers.formatEther(PROPOSAL_BOND_WEI)} ETH retained until the transcript is finalized`);
    console.log(`  Workload:  ${options.count} valid challenge-resolution receipt chain(s) per proof type`);
    console.log(`  Source:    ${loadedSource.provenance.kind}`);
    if (loadedSource.provenance.tensorSha256) {
        console.log(`  Tensor:    ${loadedSource.provenance.tensorSha256}`);
        console.log(`  Q1e9:      signed [${loadedSource.provenance.minimumSigned}, ${loadedSource.provenance.maximumSigned}] -> offset uint32`);
    }
    if (options.inspectRun) {
        if (!registryInspection.currentArtifactMatch) throw new Error("Cannot inspect run without the current registry deployment");
        const checkpointPath = path.join(outputDir, "checkpoint.json");
        const commitmentsPath = path.join(outputDir, "commitments.json");
        if (!fs.existsSync(checkpointPath) || !fs.existsSync(commitmentsPath)) {
            throw new Error(`Cannot inspect incomplete local evidence metadata at ${outputDir}`);
        }
        const checkpoint = JSON.parse(fs.readFileSync(checkpointPath, "utf8").replace(/^\uFEFF/, ""));
        const commitments = JSON.parse(fs.readFileSync(commitmentsPath, "utf8").replace(/^\uFEFF/, ""));
        const registry = new ethers.Contract(registryInspection.address, artifacts.registry.artifact.abi, provider);
        const proposal = await registry.proposalSummary(BigInt(commitments.proposalId));
        const labels = ["NONE", "PENDING", "CHALLENGED", "FINALIZED", "CANCELLED"];
        const unresolved = (checkpoint.records || []).filter(record => record.phase === "challenge"
            && !(checkpoint.records || []).some(candidate => candidate.phase === "resolution"
                && candidate.index === record.index
                && candidate.component === record.component.replace("_challenge", "_resolution")));
        console.log(`  Proposal:  ${commitments.proposalId} status=${labels[Number(proposal.status)] || proposal.status}`);
        console.log(`  Checkpoint:${checkpoint.status}; proofs=${checkpoint.completedProofs || 0}/${checkpoint.expectedProofs || options.count * 4}`);
        for (const record of unresolved) {
            const receipt = await provider.getTransactionReceipt(record.transactionHash);
            console.log(`  Unresolved: ${record.component} #${record.index} tx=${record.transactionHash}`);
            console.log(`              receiptStatus=${receipt?.status ?? "missing"} blockHash=${receipt?.blockHash || "missing"}`);
        }
        console.log("Inspection complete. No transaction was sent.");
        return;
    }
    if (options.finalizeRun) {
        if (!registryInspection.currentArtifactMatch) throw new Error("Cannot finalize without the exact anchor-v2 registry deployment");
        const commitmentsPath = path.join(outputDir, "commitments.json");
        const manifestPath = path.join(outputDir, "manifest.json");
        const receiptsPath = path.join(outputDir, "transaction_receipts.json");
        if (!fs.existsSync(commitmentsPath) || !fs.existsSync(manifestPath) || !fs.existsSync(receiptsPath)) {
            throw new Error(`Cannot finalize incomplete canonical evidence at ${outputDir}`);
        }
        if (!configuredWallet) throw new Error("MY_PRIVATE_KEY is required to finalize the proposal");
        const commitments = JSON.parse(fs.readFileSync(commitmentsPath, "utf8").replace(/^\uFEFF/, ""));
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""));
        if (manifest.runId !== options.runId || manifest.status !== "COMPLETE") {
            throw new Error("Finalization metadata does not match a complete canonical run");
        }
        const proposalId = BigInt(commitments.proposalId);
        const registry = new ethers.Contract(registryInspection.address, artifacts.registry.artifact.abi, configuredWallet);
        const proposal = await registry.proposalSummary(proposalId);
        const labels = ["NONE", "PENDING", "CHALLENGED", "FINALIZED", "CANCELLED"];
        if (proposal.proposer.toLowerCase() !== configuredWallet.address.toLowerCase()) {
            throw new Error("Configured signer is not the proposal owner");
        }
        if (proposal.status === 3n) {
            console.log(`Proposal ${proposalId} is already FINALIZED. No transaction was sent.`);
            return;
        }
        if (proposal.status !== 1n) throw new Error(`Proposal cannot finalize from status ${labels[Number(proposal.status)] || proposal.status}`);
        const challengePeriod = await registry.CHALLENGE_PERIOD();
        const deadline = BigInt(proposal.proposedAt) + BigInt(challengePeriod);
        const latest = await provider.getBlock("latest");
        console.log(`  Proposal:  ${proposalId} status=PENDING`);
        console.log(`  Eligible:  ${new Date(Number(deadline) * 1000).toISOString()} (strictly after this EVM timestamp)`);
        if (BigInt(latest.timestamp) <= deadline) {
            console.log("Challenge window is still open. No transaction was sent.");
            return;
        }
        const data = registry.interface.encodeFunctionData("finalize", [proposalId]);
        await registry.finalize.staticCall(proposalId);
        const submittedAtUtc = new Date().toISOString();
        const tx = await registry.finalize(proposalId);
        const indexed = await waitForIndexedReceipt(provider, tx.hash);
        const record = await receiptRecord({ component: "transcript_finalization", index: 0,
            phase: "finalization", receipt: indexed.receipt, provider,
            contractAddress: registryInspection.address, calldata: data, submittedAtUtc,
            validInputConfirmedByStaticCall: true });
        const records = JSON.parse(fs.readFileSync(receiptsPath, "utf8").replace(/^\uFEFF/, ""));
        records.push(record);
        atomicWriteJson(receiptsPath, records);
        fs.writeFileSync(path.join(outputDir, "transaction_receipts.csv"), toCsv(records, Object.keys(records[0])));
        atomicWriteJson(path.join(outputDir, "finalization_receipt.json"), record);
        manifest.proposalBondState = "RETURNED_FINALIZED";
        manifest.finalizedAtUtc = record.confirmedAtUtc;
        manifest.finalizationGas = record.gasUsed;
        manifest.finalizationCalldataBytes = record.calldataBytes;
        manifest.finalizationTransactionHash = record.transactionHash;
        atomicWriteJson(manifestPath, manifest);
        console.log(`Proposal ${proposalId} finalized: tx=${record.transactionHash}`);
        console.log(`  Gas: ${record.gasUsed}; calldata=${record.calldataBytes} bytes; bond returned`);
        return;
    }
    if (!options.send) {
        const current = Object.values(verifierInspections).every(item => item.currentArtifactMatch)
            && registryInspection.currentArtifactMatch;
        if (!current) console.log("Preflight finding: deploy/rebind current contracts with --send --deploy-current and a fresh run ID.");
        console.log("Preflight passed. No transcript was built and no paid transaction was sent.");
        return;
    }

    const wallet = configuredWallet || new ethers.Wallet(normalizePrivateKey(process.env.MY_PRIVATE_KEY), provider);
    const balanceBefore = await provider.getBalance(wallet.address);
    if (!options.resume && balanceBefore <= PROPOSAL_BOND_WEI) {
        throw new Error(`Signer requires more than ${ethers.formatEther(PROPOSAL_BOND_WEI)} ETH for the retained proposal bond plus gas`);
    }
    if (options.resume && balanceBefore === 0n) throw new Error("Resume signer has no gas balance");
    const allCurrent = Object.values(verifierInspections).every(item => item.currentArtifactMatch)
        && registryInspection.currentArtifactMatch;
    if (!allCurrent && !options.deployCurrent) {
        throw new Error("Current testnet deployments are missing/stale. Use --deploy-current with a fresh run ID.");
    }
    const checkpointPath = path.join(outputDir, "checkpoint.json");
    let resumeCheckpoint = null;
    let originalPreflight = null;
    if (options.resume) {
        if (!fs.existsSync(checkpointPath)) throw new Error(`Cannot resume: missing ${checkpointPath}`);
        resumeCheckpoint = JSON.parse(fs.readFileSync(checkpointPath, "utf8").replace(/^\uFEFF/, ""));
        if (!["FAILED", "RUNNING"].includes(resumeCheckpoint.status)) {
            throw new Error(`Cannot resume checkpoint with status ${resumeCheckpoint.status}`);
        }
        const originalPreflightPath = path.join(outputDir, "preflight.json");
        if (!fs.existsSync(originalPreflightPath)) throw new Error("Cannot resume without preflight.json");
        originalPreflight = JSON.parse(fs.readFileSync(originalPreflightPath, "utf8").replace(/^\uFEFF/, ""));
        if (originalPreflight.runId !== options.runId || originalPreflight.chainId !== Number(network.chainId)
            || originalPreflight.signer.toLowerCase() !== wallet.address.toLowerCase()) {
            throw new Error("Resume metadata does not match run ID, chain, or signer");
        }
        console.log(`Resuming failed run: ${resumeCheckpoint.completedProofs || 0}/${options.count * 4} proof(s) checkpointed`);
    } else {
        ensureFreshOutputDir(outputDir);
        atomicWriteJson(path.join(outputDir, "preflight.json"), {
            ...preflight, signer: wallet.address, signerBalanceBeforeWei: balanceBefore.toString(),
        });
        atomicWriteJson(path.join(outputDir, "hardware.json"), hardwareProfile());
    }
    const deployments = options.resume ? [...(resumeCheckpoint.deployments || [])] : [];
    const records = options.resume ? [...(resumeCheckpoint.records || [])] : [];
    const proofRecords = options.resume ? [...(resumeCheckpoint.proofRecords || [])] : [];
    const startedAtUtc = options.resume ? originalPreflight.capturedAtUtc : new Date().toISOString();
    const accountingBalanceBefore = options.resume
        ? BigInt(originalPreflight.signerBalanceBeforeWei)
        : balanceBefore;
    let activeProposalId = null;
    try {
        const verifierContracts = {};
        for (const [kind, runtime] of Object.entries(artifacts.runtimes)) {
            const existing = verifierInspections[kind];
            let address = existing.address;
            if (!existing.currentArtifactMatch) {
                console.log(`Deploying current ${runtime.spec.contract}...`);
                const deployed = await deployContract(wallet, provider, runtime.artifact, [], `${kind}_verifier_deployment`);
                verifierContracts[kind] = deployed.contract;
                deployments.push(deployed.record);
                address = await deployed.contract.getAddress();
                if (deployed.record.runtimeBytecodeHash !== runtime.expectedRuntimeHash) {
                    throw new Error(`${kind} deployed runtime does not match the artifact`);
                }
                writeDeployment(options.network, runtime.spec.contract, {
                    address, deploymentTransactionHash: deployed.record.transactionHash,
                    blockNumber: deployed.record.blockNumber, runtimeBytecodeHash: deployed.record.runtimeBytecodeHash,
                    sourceRunId: options.runId, updatedAtUtc: new Date().toISOString(),
                });
            } else {
                verifierContracts[kind] = new ethers.Contract(address, runtime.artifact.abi, wallet);
            }
        }
        const deployedVerifierAddresses = Object.keys(SPECS).map(kind => verifierContracts[kind].target);
        let registry;
        const canReuseRegistry = registryInspection.currentArtifactMatch
            && deployedVerifierAddresses.every((address, index) => address.toLowerCase() === verifierAddresses[index].toLowerCase());
        if (!canReuseRegistry) {
            console.log(`Deploying current ${REGISTRY_CONTRACT}...`);
            const deployed = await deployContract(wallet, provider, artifacts.registry.artifact,
                deployedVerifierAddresses, "geometric_median_registry_deployment");
            registry = deployed.contract;
            deployments.push(deployed.record);
            writeDeployment(options.network, REGISTRY_CONTRACT, {
                address: await registry.getAddress(), deploymentTransactionHash: deployed.record.transactionHash,
                blockNumber: deployed.record.blockNumber, runtimeBytecodeHash: deployed.record.runtimeBytecodeHash,
                verifierAddresses: deployedVerifierAddresses, sourceRunId: options.runId,
                updatedAtUtc: new Date().toISOString(),
            });
        } else {
            registry = new ethers.Contract(registryInspection.address, artifacts.registry.artifact.abi, wallet);
        }
        await waitForRuntimeCode(provider, await registry.getAddress());
        const onchainBond = await withRpcRetry("registry BOND", () => registry.BOND());
        if (onchainBond !== PROPOSAL_BOND_WEI) {
            throw new Error(`Registry bond ${onchainBond} does not match collector expectation ${PROPOSAL_BOND_WEI}`);
        }
        atomicWriteJson(path.join(outputDir, "deployment_receipts.json"), deployments);

        let proposalId;
        let proofDomain;
        let resumeProposal = null;
        const savedCommitmentsPath = path.join(outputDir, "commitments.json");
        const resumeHasCommitments = options.resume && fs.existsSync(savedCommitmentsPath);
        if (resumeHasCommitments) {
            const savedCommitments = JSON.parse(fs.readFileSync(savedCommitmentsPath, "utf8").replace(/^\uFEFF/, ""));
            proposalId = BigInt(savedCommitments.proposalId);
            resumeProposal = await withRpcRetry("resume proposal status", () =>
                registry.proposalSummary(proposalId));
            if (resumeProposal.proposer.toLowerCase() !== wallet.address.toLowerCase()
                || ![1n, 2n].includes(resumeProposal.status)) {
                throw new Error(`Resume requires a signer-owned PENDING or CHALLENGED proposal; status=${resumeProposal.status}`);
            }
            if (resumeProposal.status === 1n && balanceBefore <= onchainBond) {
                throw new Error(`PENDING resume requires more than ${ethers.formatEther(onchainBond)} ETH for the next challenge bond plus gas`);
            }
            proofDomain = resumeProposal.proofDomain;
        } else {
            proposalId = await registry.proposalCount();
            proofDomain = await registry.proofDomainFor(wallet.address, proposalId);
        }
        activeProposalId = proposalId;
        console.log(`Building testnet-bound transcript for proposal ${proposalId}${resumeHasCommitments
            ? " (resume validation)" : options.resume ? " (deployment-only recovery)" : ""}...`);
        const preparationStarted = process.hrtime.bigint();
        const transcript = fixedPointGeometricMedian(loadedSource.workerModels);
        const commitments = await buildFraudProofCommitments(transcript, proofDomain);
        const preparationMs = Number(process.hrtime.bigint() - preparationStarted) / 1e6;
        const commitmentRecord = {
            proposalId: String(proposalId), proofDomain: String(proofDomain),
            workerModelRootsRoot: String(commitments.workerRootTree.root),
            iterateRoots: commitments.iterateTrees.map(tree => String(tree.root)),
            distanceTraceRootsRoots: commitments.iterationCommitments.map(entry => String(entry.distanceRootTree.root)),
            inverseWeightRoots: commitments.iterationCommitments.map(entry => String(entry.inverseTree.root)),
            dataAvailabilityCommitment: `0x${commitments.digest}`, preparationMs,
        };
        if (resumeHasCommitments) {
            const saved = JSON.parse(fs.readFileSync(path.join(outputDir, "commitments.json"), "utf8").replace(/^\uFEFF/, ""));
            for (const field of ["proposalId", "proofDomain", "workerModelRootsRoot", "dataAvailabilityCommitment"]) {
                if (String(saved[field]) !== String(commitmentRecord[field])) throw new Error(`Resume commitment mismatch: ${field}`);
            }
            for (const field of ["iterateRoots", "distanceTraceRootsRoots", "inverseWeightRoots"]) {
                if (JSON.stringify(saved[field]) !== JSON.stringify(commitmentRecord[field])) {
                    throw new Error(`Resume commitment mismatch: ${field}`);
                }
            }
            if (String(resumeProposal.workerModelRootsRoot) !== commitmentRecord.workerModelRootsRoot
                || String(resumeProposal.finalIterateRoot) !== commitmentRecord.iterateRoots[ITERATIONS]
                || resumeProposal.dataAvailabilityCommitment.toLowerCase()
                    !== commitmentRecord.dataAvailabilityCommitment.toLowerCase()) {
                throw new Error("Rebuilt resume commitments do not match the on-chain proposal summary");
            }
        } else {
            const proposalData = registry.interface.encodeFunctionData("proposeTranscript", [
                commitments.iterateTrees.map(tree => tree.root),
                commitments.iterationCommitments.map(entry => entry.distanceRootTree.root),
                commitments.iterationCommitments.map(entry => entry.inverseTree.root),
                commitments.workerRootTree.root, `0x${commitments.digest}`,
            ]);
            const proposalSubmittedAtUtc = new Date().toISOString();
            await registry.proposeTranscript.staticCall(
                commitments.iterateTrees.map(tree => tree.root),
                commitments.iterationCommitments.map(entry => entry.distanceRootTree.root),
                commitments.iterationCommitments.map(entry => entry.inverseTree.root),
                commitments.workerRootTree.root, `0x${commitments.digest}`, { value: onchainBond },
            );
            const proposalTx = await registry.proposeTranscript(
                commitments.iterateTrees.map(tree => tree.root),
                commitments.iterationCommitments.map(entry => entry.distanceRootTree.root),
                commitments.iterationCommitments.map(entry => entry.inverseTree.root),
                commitments.workerRootTree.root, `0x${commitments.digest}`, { value: onchainBond },
            );
            const proposalReceipt = (await waitForIndexedReceipt(provider, proposalTx.hash)).receipt;
            records.push(await receiptRecord({ component: "transcript_proposal", index: 0, phase: "proposal",
                receipt: proposalReceipt, provider, contractAddress: await registry.getAddress(),
                calldata: proposalData, submittedAtUtc: proposalSubmittedAtUtc,
                validInputConfirmedByStaticCall: true }));
            atomicWriteJson(path.join(outputDir, "commitments.json"), commitmentRecord);
        }

        const rng = seedrandom(`${options.seed}:testnet-challenges`);
        for (let index = 1; index <= options.count; index += 1) {
            const iteration = Math.floor(rng() * ITERATIONS);
            const worker = Math.floor(rng() * NUM_WORKERS);
            const block = Math.floor(rng() * NUM_BLOCKS);
            const coordinate = Math.floor(rng() * MODEL_SIZE);
            for (const [kind, input, challenge] of [
                ["initial", initialWitness(commitments, coordinate), { iteration: 0, worker: 0, block: 0, coordinate }],
                ["distance", distanceWitness(commitments, iteration, worker, block), { iteration, worker, block, coordinate: 0 }],
                ["inverse", inverseWitness(commitments, iteration, worker), { iteration, worker, block: 0, coordinate: 0 }],
                ["coordinate", coordinateWitness(commitments, iteration, coordinate), { iteration, worker: 0, block: 0, coordinate }],
            ]) {
                if (proofRecords.some(record => record.index === index && record.kind === kind)) {
                    console.log(`${kind} proof ${index}/${options.count}: already checkpointed`);
                    continue;
                }
                console.log(`Generating ${kind} proof ${index}/${options.count}...`);
                const runtime = artifacts.runtimes[kind];
                const proofStarted = process.hrtime.bigint();
                const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, runtime.files.wasm, runtime.files.zkey);
                const proofGenerationMs = Number(process.hrtime.bigint() - proofStarted) / 1e6;
                const vkey = JSON.parse(fs.readFileSync(runtime.files.vkey, "utf8"));
                if (!await snarkjs.groth16.verify(vkey, publicSignals, proof)) {
                    throw new Error(`${kind} off-chain verification failed at repetition ${index}`);
                }
                const solidity = proofForSolidity(proof);
                const deployedVerifierAccepted = await withRpcRetry(`${kind} deployed verifier static call`, () =>
                    verifierContracts[kind].verifyProof.staticCall(
                        solidity.pA, solidity.pB, solidity.pC, publicSignals,
                    ));
                if (!deployedVerifierAccepted) throw new Error(`${kind} deployed verifier rejected valid proof ${index}`);

                const challengeArgs = [proposalId, runtime.spec.challengeKind, challenge.iteration,
                    challenge.worker, challenge.block, challenge.coordinate];
                const challengeData = registry.interface.encodeFunctionData("challenge", challengeArgs);
                const existingChallenge = records.find(record =>
                    record.component === `${kind}_challenge` && record.index === index);
                const existingResolution = records.find(record =>
                    record.component === `${kind}_resolution` && record.index === index);
                let challengeReceiptHash;
                const beforeChallenge = await withRpcRetry("pre-challenge proposal status", () =>
                    registry.proposalSummary(proposalId));
                if (beforeChallenge.status === 2n) {
                    if (!existingChallenge || existingResolution) {
                        throw new Error(`Proposal is CHALLENGED but checkpoint does not identify unresolved ${kind} proof ${index}`);
                    }
                    challengeReceiptHash = existingChallenge.transactionHash;
                    existingChallenge.validInputConfirmedByStaticCall = false;
                    existingChallenge.executionConfirmedByReceipt = existingChallenge.status === 1;
                    console.log(`Recovering checkpointed ${kind} challenge ${index}/${options.count}: ${challengeReceiptHash}`);
                } else if (beforeChallenge.status === 1n) {
                    if (existingChallenge && !existingResolution) {
                        throw new Error(`Checkpoint has unresolved ${kind} challenge ${index}, but proposal is PENDING`);
                    }
                    const challengeSubmittedAtUtc = new Date().toISOString();
                    const challengeTx = await registry.challenge(...challengeArgs, {
                        value: onchainBond, gasLimit: 300000n,
                    });
                    const challengeReceipt = (await waitForIndexedReceipt(provider, challengeTx.hash)).receipt;
                    challengeReceiptHash = challengeReceipt.hash;
                    records.push(await receiptRecord({ component: `${kind}_challenge`, index, phase: "challenge",
                        receipt: challengeReceipt, provider, contractAddress: await registry.getAddress(),
                        calldata: challengeData, submittedAtUtc: challengeSubmittedAtUtc }));
                    await waitForProposalStatus(registry, proposalId, 2n);
                } else {
                    throw new Error(`Cannot challenge proposal in status ${beforeChallenge.status}`);
                }

                const resolveArgs = [proposalId, solidity.pA, solidity.pB, solidity.pC];
                await withRpcRetry(`${kind} resolution static call`, () =>
                    registry.resolve.staticCall(...resolveArgs));
                const resolveData = registry.interface.encodeFunctionData("resolve", resolveArgs);
                const resolveSubmittedAtUtc = new Date().toISOString();
                const resolveTx = await registry.resolve(...resolveArgs);
                const resolveReceipt = (await waitForIndexedReceipt(provider, resolveTx.hash)).receipt;
                records.push(await receiptRecord({ component: `${kind}_resolution`, index, phase: "resolution",
                    receipt: resolveReceipt, provider, contractAddress: await registry.getAddress(),
                    calldata: resolveData, submittedAtUtc: resolveSubmittedAtUtc,
                    validInputConfirmedByStaticCall: true }));
                await waitForProposalStatus(registry, proposalId, 1n);
                proofRecords.push({ index, kind, iteration, worker, block, coordinate, proofGenerationMs,
                    publicSignals, proof, solidityProof: solidity, resolveCalldata: resolveData,
                    resolveCalldataSha256: hashCalldata(resolveData),
                    verifierAddress: verifierContracts[kind].target,
                    registryAddress: await registry.getAddress(),
                    offchainVerified: true, deployedVerifierStaticCall: true,
                    challengeTransactionHash: challengeReceiptHash, resolutionTransactionHash: resolveReceipt.hash });
                atomicWriteJson(checkpointPath, { status: "RUNNING", proposalId: String(proposalId),
                    completedProofs: proofRecords.length, expectedProofs: options.count * 4,
                    deployments, records, proofRecords });
            }
        }

        for (let deploymentIndex = 0; deploymentIndex < deployments.length; deploymentIndex += 1) {
            deployments[deploymentIndex] = await refreshStoredReceipt(deployments[deploymentIndex], provider);
            const code = await waitForRuntimeCode(provider, deployments[deploymentIndex].contractAddress);
            deployments[deploymentIndex].runtimeBytecodeHash = ethers.keccak256(code);
        }
        for (let recordIndex = 0; recordIndex < records.length; recordIndex += 1) {
            records[recordIndex] = await refreshStoredReceipt(records[recordIndex], provider);
        }
        const balanceAfter = await withRpcRetry("final signer balance", () =>
            provider.getBalance(wallet.address));
        const totalFeeWei = [...deployments, ...records]
            .reduce((sum, row) => sum + BigInt(row.totalFeeWei), 0n);
        const signerBalanceDeltaWei = accountingBalanceBefore - balanceAfter;
        const accountingResidualWei = balanceAfter + totalFeeWei + PROPOSAL_BOND_WEI - accountingBalanceBefore;
        const resolutionGas = Object.fromEntries(Object.keys(SPECS).map(kind => [kind, summarize(records
            .filter(row => row.component === `${kind}_resolution`).map(row => row.gasUsed))]));
        const challengeGas = Object.fromEntries(Object.keys(SPECS).map(kind => [kind, summarize(records
            .filter(row => row.component === `${kind}_challenge`).map(row => row.gasUsed))]));
        const manifest = {
            schemaVersion: 1, runId: options.runId, status: "COMPLETE",
            profileId: PROFILE.profileId, protocolVersion: PROFILE.protocolVersion,
            registryContract: REGISTRY_CONTRACT,
            jointVector: PROFILE.jointVector, modelSize: MODEL_SIZE, numBlocks: NUM_BLOCKS,
            provenance: "OBSERVED_BASE_SEPOLIA_GEOMETRIC_MEDIAN_CHALLENGE_RESOLUTION_RECEIPTS",
            startedAtUtc, finishedAtUtc: new Date().toISOString(), network: options.network,
            chainId: Number(network.chainId), rpcProvider: sanitizeRpcUrl(rpcUrl), signer: wallet.address,
            signerRoles: ["proposer", "test challenger"], signerBalanceBeforeWei: accountingBalanceBefore.toString(),
            signerBalanceAfterWei: balanceAfter.toString(), signerBalanceDeltaWei: signerBalanceDeltaWei.toString(),
            proposalBondWei: PROPOSAL_BOND_WEI.toString(), proposalBondState: "RETAINED_PENDING_FINALIZATION",
            totalObservedFeeWei: totalFeeWei.toString(), accountingResidualWei: accountingResidualWei.toString(),
            resumed: options.resume, proposalId: String(proposalId),
            contractAddresses: { ...Object.fromEntries(Object.keys(SPECS).map(kind =>
                [kind, verifierContracts[kind].target])), registry: await registry.getAddress() },
            preparationMs, transcriptSource: loadedSource.provenance,
            countPerChallengeType: options.count, verifiedProofs: proofRecords.length,
            expectedProofs: options.count * 4, transactionReceipts: records.length,
            deploymentTransactions: deployments.length, deployments, challengeGas, resolutionGas,
            limitations: preflight.limitations,
        };
        atomicWriteJson(path.join(outputDir, "proof_records.json"), proofRecords);
        atomicWriteJson(path.join(outputDir, "transaction_receipts.json"), records);
        fs.writeFileSync(path.join(outputDir, "transaction_receipts.csv"), toCsv(records, Object.keys(records[0])));
        atomicWriteJson(path.join(outputDir, "manifest.json"), manifest);
        atomicWriteJson(checkpointPath, { status: "COMPLETE", proposalId: String(proposalId),
            completedProofs: proofRecords.length, expectedProofs: options.count * 4,
            completedTransactions: records.length });
        console.log(`Geometric-median testnet evidence written to ${outputDir}`);
        console.log(`  Verified challenge-resolution chains: ${proofRecords.length}/${options.count * 4}`);
        for (const kind of Object.keys(SPECS)) {
            console.log(`  ${kind}: resolution gas mean=${resolutionGas[kind].mean.toFixed(0)}`);
        }
    } catch (error) {
        atomicWriteJson(checkpointPath, { status: "FAILED", proposalId: activeProposalId === null ? null : String(activeProposalId),
            completedProofs: proofRecords.length,
            expectedProofs: options.count * 4, completedTransactions: records.length,
            completedDeployments: deployments.length, error: error.message, deployments, records, proofRecords });
        throw error;
    }
}

main().catch(error => {
    console.error(`Geometric-median testnet collector failed: ${error.stack || error.message}`);
    process.exitCode = 1;
});
