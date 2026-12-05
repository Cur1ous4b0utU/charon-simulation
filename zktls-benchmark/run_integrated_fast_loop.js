#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const dotenv = require("dotenv");
const {
    Contract,
    ContractFactory,
    JsonRpcProvider,
    Wallet,
    getAddress,
} = require("ethers");
const { ReclaimClient } = require("@reclaimprotocol/zk-fetch");
const {
    hashProofClaimParams,
    transformForOnchain,
    verifyProof,
} = require("@reclaimprotocol/js-sdk");
const snarkjs = require("../node_modules/snarkjs");
const {
    computeChallengeBinding,
    computeStatementHash,
    makeMetricsWitness,
    statementNeedle,
} = require("../script/lib/integrated-fast-loop");
const { evaluate: evaluateVdf } = require("../script/lib/wesolowski-vdf");

const ROOT = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(ROOT, ".env"), quiet: true });

const CHAIN_ID = 84532;
const RECLAIM_ADDRESS = "0xF90085f5Fd1a3bEb8678623409b3811eCeC5f6A5";
const VDF_DELAY = 65536;
// Base Sepolia occasionally underestimates this state-dependent transaction
// at exactly the amount of gas it later consumes. Keep a deterministic ceiling
// so a challenge request cannot fail before proof generation begins.
const REQUEST_METRIC_UPDATE_GAS_LIMIT = 150_000n;
const TELEMETRY_CLOCK_SKEW_SECONDS = 30;
const RELAY_ID = `0x${crypto.createHash("sha256").update("charon-integrated-relay-1").digest("hex")}`;
const RECLAIM_ABI = [{
    inputs: [{
        components: [
            {
                components: [
                    { name: "provider", type: "string" },
                    { name: "parameters", type: "string" },
                    { name: "context", type: "string" },
                ],
                name: "claimInfo",
                type: "tuple",
            },
            {
                components: [
                    {
                        components: [
                            { name: "identifier", type: "bytes32" },
                            { name: "owner", type: "address" },
                            { name: "timestampS", type: "uint32" },
                            { name: "epoch", type: "uint32" },
                        ],
                        name: "claim",
                        type: "tuple",
                    },
                    { name: "signatures", type: "bytes[]" },
                ],
                name: "signedClaim",
                type: "tuple",
            },
        ],
        name: "proof",
        type: "tuple",
    }],
    name: "verifyProof",
    outputs: [],
    stateMutability: "view",
    type: "function",
}];
const ARTIFACT_PATHS = {
    registry: path.join(ROOT, "artifacts", "contracts", "NewRelayRegistry.sol", "NewRelayRegistry.json"),
    vdf: path.join(ROOT, "artifacts", "contracts", "WesolowskiVDFV2.sol", "WesolowskiVDFV2.json"),
    metricsVerifier: path.join(ROOT, "artifacts", "contracts", "MetricsAggregateVerifier.sol", "MetricsAggregateVerifier.json"),
    metricsWasm: path.join(ROOT, "build", "zkp", "metrics_aggregate_js", "metrics_aggregate.wasm"),
    metricsZkey: path.join(ROOT, "build", "zkp", "metrics_aggregate_final.zkey"),
    metricsVkey: path.join(ROOT, "build", "zkp", "metrics_aggregate_vkey.json"),
    metricsCircuit: path.join(ROOT, "circuits", "metrics_aggregate.circom"),
    vdfSource: path.join(ROOT, "contracts", "WesolowskiVDFV2.sol"),
};

function parseArgs(argv) {
    const options = {
        run: false,
        send: false,
        deployCurrent: false,
        count: 3,
        warmup: 0,
        runId: "scenario3-integrated-fast-loop-canonical-01",
        outputDir: null,
        timeoutSeconds: 900,
        registryAddress: process.env.INTEGRATED_REGISTRY_ADDRESS || null,
        reclaimAddress: process.env.RECLAIM_VERIFIER_ADDRESS || RECLAIM_ADDRESS,
    };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === "--run") options.run = true;
        else if (arg === "--send") { options.run = true; options.send = true; }
        else if (arg === "--deploy-current") options.deployCurrent = true;
        else if (arg === "--count") options.count = Number(argv[++index]);
        else if (arg === "--warmup") options.warmup = Number(argv[++index]);
        else if (arg === "--run-id") options.runId = String(argv[++index]);
        else if (arg === "--output-dir") options.outputDir = String(argv[++index]);
        else if (arg === "--timeout-seconds") options.timeoutSeconds = Number(argv[++index]);
        else if (arg === "--registry-address") options.registryAddress = String(argv[++index]);
        else if (arg === "--reclaim-address") options.reclaimAddress = String(argv[++index]);
        else throw new Error(`Unknown argument: ${arg}`);
    }
    if (!Number.isInteger(options.count) || options.count < 1) throw new Error("--count must be positive");
    if (!Number.isInteger(options.warmup) || options.warmup < 0) throw new Error("--warmup must be non-negative");
    if (!/^[A-Za-z0-9._-]+$/.test(options.runId)) throw new Error("Invalid --run-id");
    if (options.deployCurrent && !options.send) throw new Error("--deploy-current requires --send");
    return options;
}

function sha256File(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function writeJson(file, value) {
    const temporary = `${file}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temporary, file);
}

function ensureFresh(directory, runId) {
    if (fs.existsSync(directory)) {
        const pending = [directory];
        const files = [];
        while (pending.length) {
            const current = pending.pop();
            for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
                const target = path.join(current, entry.name);
                if (entry.isDirectory()) pending.push(target);
                else files.push(target);
            }
        }
        const completed = new Set(["summary.json", "trials.json"]);
        if (files.some((file) => completed.has(path.basename(file)))) {
            throw new Error(`Output directory contains completed evidence: ${directory}`);
        }
        const configPath = path.join(directory, "config.json");
        if (fs.existsSync(configPath)) {
            const previous = JSON.parse(fs.readFileSync(configPath, "utf8"));
            if (previous.runId !== runId) {
                throw new Error(`Partial output belongs to another run ID: ${previous.runId}`);
            }
            return true;
        }
        if (files.length) {
            throw new Error(`Output directory contains unrecognized partial files: ${directory}`);
        }
    }
    fs.mkdirSync(directory, { recursive: true });
    return false;
}

function artifact(file) {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed.abi || !parsed.bytecode || parsed.bytecode === "0x") {
        throw new Error(`Invalid Hardhat artifact: ${file}`);
    }
    return parsed;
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

function makeSamples(trialIndex) {
    return Array.from({ length: 8 }, (_, sample) => [
        2100 + trialIndex * 5 + sample,
        20 + (sample % 4),
        120 + trialIndex * 2 + sample,
        9950 - (sample % 3),
    ]);
}

function expectedClaimParams(url, statementHash) {
    return {
        url,
        method: "GET",
        body: "",
        responseMatches: [{ type: "contains", value: statementHash.slice(2).toLowerCase() }],
        responseRedactions: [],
    };
}

async function withTimeout(promise, seconds, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${seconds}s`)), seconds * 1000);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function deploy(factoryArtifact, signer) {
    const contract = await new ContractFactory(
        factoryArtifact.abi,
        factoryArtifact.bytecode,
        signer,
    ).deploy();
    const receipt = await contract.deploymentTransaction().wait(2);
    return { contract, receipt };
}

async function sendSetup(transactionPromise, confirmations = 2) {
    const transaction = await transactionPromise;
    return transaction.wait(confirmations);
}

async function deployStack({ signer, reclaimAddress }) {
    const vdfDeployment = await deploy(artifact(ARTIFACT_PATHS.vdf), signer);
    const metricsDeployment = await deploy(artifact(ARTIFACT_PATHS.metricsVerifier), signer);
    const registryArtifact = artifact(ARTIFACT_PATHS.registry);
    const registry = await new ContractFactory(
        registryArtifact.abi,
        registryArtifact.bytecode,
        signer,
    ).deploy(
        signer.address,
        signer.address,
        signer.address,
        signer.address,
        signer.address,
    );
    const registryReceipt = await registry.deploymentTransaction().wait(2);
    const setupReceipts = [];
    setupReceipts.push(await sendSetup(registry.setVdfVerifierV2(
        await vdfDeployment.contract.getAddress(),
        { gasLimit: 150000 },
    )));
    setupReceipts.push(await sendSetup(registry.setIntegratedVerifiers(
        reclaimAddress,
        await metricsDeployment.contract.getAddress(),
        { gasLimit: 180000 },
    )));
    setupReceipts.push(await sendSetup(registry.setWatchtowerStatus(
        signer.address,
        true,
        { gasLimit: 120000 },
    )));
    setupReceipts.push(await sendSetup(registry.registerRelay(
        RELAY_ID,
        signer.address,
        "https://postman-echo.com/get",
        1n,
        { gasLimit: 350000 },
    )));
    setupReceipts.push(await sendSetup(registry.activateRelay(
        RELAY_ID,
        { gasLimit: 350000 },
    )));
    return {
        registry,
        vdf: vdfDeployment.contract,
        metricsVerifier: metricsDeployment.contract,
        receipts: {
            resumedExistingDeployment: false,
            registryDeployment: registryReceipt,
            vdfDeployment: vdfDeployment.receipt,
            metricsVerifierDeployment: metricsDeployment.receipt,
            setup: setupReceipts,
        },
    };
}

async function assertCurrentRuntime(provider, address, artifactPath, label) {
    const deployed = (await provider.getCode(address)).toLowerCase();
    const expected = artifact(artifactPath).deployedBytecode.toLowerCase();
    if (deployed === "0x") throw new Error(`${label} has no deployed bytecode: ${address}`);
    if (deployed !== expected) throw new Error(`${label} does not match the current artifact: ${address}`);
}

async function resumeStack({ provider, signer, registryAddress, reclaimAddress }) {
    const registryArtifact = artifact(ARTIFACT_PATHS.registry);
    const registry = new Contract(getAddress(registryAddress), registryArtifact.abi, signer);
    await assertCurrentRuntime(provider, await registry.getAddress(), ARTIFACT_PATHS.registry, "Registry");
    if (getAddress(await registry.acheronDAO()) !== getAddress(signer.address)) {
        throw new Error("Signer is not the DAO of the existing registry");
    }
    if (!await registry.isWatchtower(signer.address)) {
        throw new Error("Signer is not an authorized Watchtower in the existing registry");
    }

    const configuredReclaim = getAddress(await registry.reclaimVerifier());
    if (configuredReclaim !== getAddress(reclaimAddress)) {
        throw new Error(`Existing registry uses unexpected Reclaim verifier: ${configuredReclaim}`);
    }
    const vdfAddress = getAddress(await registry.vdfVerifierV2());
    const metricsAddress = getAddress(await registry.integratedMetricsVerifier());
    await assertCurrentRuntime(provider, vdfAddress, ARTIFACT_PATHS.vdf, "Wesolowski verifier");
    await assertCurrentRuntime(provider, metricsAddress, ARTIFACT_PATHS.metricsVerifier, "Metrics verifier");

    const relay = await registry.getRelay(RELAY_ID);
    if (relay.operator === "0x0000000000000000000000000000000000000000") {
        throw new Error("Existing registry does not contain the canonical integrated relay");
    }
    const setupReceipts = [];
    if (!relay.active) {
        console.log("Resuming setup: activating the already registered relay...");
        setupReceipts.push(await sendSetup(registry.activateRelay(
            RELAY_ID,
            { gasLimit: 350000 },
        )));
    }
    if (!(await registry.getRelay(RELAY_ID)).active) {
        throw new Error("Canonical integrated relay is still inactive after setup resume");
    }
    return {
        registry,
        vdf: new Contract(vdfAddress, artifact(ARTIFACT_PATHS.vdf).abi, signer),
        metricsVerifier: new Contract(
            metricsAddress,
            artifact(ARTIFACT_PATHS.metricsVerifier).abi,
            signer,
        ),
        receipts: {
            resumedExistingDeployment: true,
            registryDeployment: null,
            vdfDeployment: null,
            metricsVerifierDeployment: null,
            setup: setupReceipts,
        },
    };
}

async function runTrial({
    options,
    index,
    phase,
    provider,
    signer,
    registry,
    reclaimClient,
    metricsVerificationKey,
    proofsDir,
}) {
    const requestReceipt = await (await registry.requestMetricUpdate(RELAY_ID, {
        gasLimit: REQUEST_METRIC_UPDATE_GAS_LIMIT,
    })).wait(2);
    if (requestReceipt.status !== 1) throw new Error("Metric challenge request transaction failed");

    // Read the state at the receipt's block. A load-balanced public RPC can
    // briefly serve an older "latest" state even after wait() returns, which
    // previously produced an all-zero challenge and therefore a statement
    // that could never match the registry's active challenge.
    const rawChallenge = await registry.pendingChallenges.staticCall(
        signer.address,
        { blockTag: requestReceipt.blockNumber },
    );
    const challenge = {
        targetRelayId: rawChallenge.targetRelayId,
        nonce: rawChallenge.nonce,
        timestamp: rawChallenge.timestamp,
        epoch: rawChallenge.epoch,
        exists: rawChallenge.exists,
    };
    if (
        !challenge.exists ||
        challenge.targetRelayId.toLowerCase() !== RELAY_ID.toLowerCase() ||
        challenge.nonce === 0n ||
        challenge.epoch === 0n
    ) {
        throw new Error(
            `RPC returned an invalid challenge at confirmed block ${requestReceipt.blockNumber}: ` +
            `exists=${challenge.exists}, relay=${challenge.targetRelayId}, ` +
            `nonce=${challenge.nonce}, epoch=${challenge.epoch}`,
        );
    }
    const challengeEvent = requestReceipt.logs
        .map((log) => {
            try { return registry.interface.parseLog(log); } catch { return null; }
        })
        .find((event) => event?.name === "ChallengeRequested");
    if (
        !challengeEvent ||
        challengeEvent.args.watchtower.toLowerCase() !== signer.address.toLowerCase() ||
        challengeEvent.args.relayId.toLowerCase() !== challenge.targetRelayId.toLowerCase() ||
        challengeEvent.args.nonce !== challenge.nonce ||
        challengeEvent.args.timestamp !== challenge.timestamp
    ) {
        throw new Error("Confirmed ChallengeRequested event does not match pending challenge state");
    }
    const network = await provider.getNetwork();
    const challengeBinding = computeChallengeBinding({
        chainId: Number(network.chainId),
        registryAddress: await registry.getAddress(),
        watchtower: signer.address,
        relayId: challenge.targetRelayId,
        nonce: challenge.nonce,
        epoch: challenge.epoch,
    });
    const onchainBinding = await registry.computeChallengeBinding(signer.address, challenge);
    if (onchainBinding.toLowerCase() !== challengeBinding.toLowerCase()) {
        throw new Error("JavaScript/Solidity challenge binding mismatch");
    }

    const samples = makeSamples(index);
    const metricsWitness = await makeMetricsWitness({
        challengeBinding,
        relayId: challenge.targetRelayId,
        epoch: Number(challenge.epoch),
        samples,
        salt: BigInt(index + (phase === "warmup" ? 1_000_000 : 0)),
    });
    const statementHash = computeStatementHash({
        challengeBinding,
        latency: metricsWitness.reported.latency,
        load: metricsWitness.reported.load,
        cost: metricsWitness.reported.cost,
        successRate: metricsWitness.reported.successRate,
        sampleCommitment: metricsWitness.sampleCommitment,
    });
    const onchainStatement = await registry.computeIntegratedStatementHash(
        challengeBinding,
        metricsWitness.reported.latency,
        metricsWitness.reported.load,
        metricsWitness.reported.cost,
        metricsWitness.reported.successRate,
        metricsWitness.sampleCommitment,
    );
    if (onchainStatement.toLowerCase() !== statementHash.toLowerCase()) {
        throw new Error("JavaScript/Solidity statement hash mismatch");
    }

    const needle = statementNeedle(statementHash);
    const url = `https://postman-echo.com/get?statementHash=${needle}`;
    const params = expectedClaimParams(url, statementHash);
    const requestHeaders = {
        accept: "application/json",
        "user-agent": "charon-integrated-fast-loop/1.0",
    };
    const context = {
        contextAddress: signer.address,
        contextMessage: `charon-fast-loop:${needle}:${signer.address.toLowerCase().slice(2)}`,
    };
    const generationStart = process.hrtime.bigint();
    const reclaimProof = await withTimeout(reclaimClient.zkFetch(
        url,
        {
            method: "GET",
            headers: requestHeaders,
            context,
            useTee: false,
            zkEngine: "stwo",
        },
        {
            responseMatches: params.responseMatches,
            responseRedactions: [],
        },
        3,
        5000,
    ), options.timeoutSeconds, "Reclaim zkFetch");
    const reclaimGenerationMs = Number(process.hrtime.bigint() - generationStart) / 1e6;

    const expectedHashes = hashProofClaimParams(params);
    const reclaimVerificationStart = process.hrtime.bigint();
    const reclaimVerification = await verifyProof(reclaimProof, {
        hashes: [{ value: expectedHashes, required: true, multiple: false }],
    });
    const reclaimOffchainVerificationMs =
        Number(process.hrtime.bigint() - reclaimVerificationStart) / 1e6;
    if (!reclaimVerification.isVerified) throw new Error("Reclaim proof failed off-chain verification");
    if (!reclaimProof.claimData.parameters.toLowerCase().includes(needle) ||
        !reclaimProof.claimData.context.toLowerCase().includes(needle)) {
        throw new Error("Reclaim proof is not bound to the integrated statement");
    }
    const proofFile = path.join(proofsDir, `${phase}_${String(index).padStart(3, "0")}_reclaim.json`);
    fs.writeFileSync(proofFile, `${JSON.stringify(reclaimProof, null, 2)}\n`);
    const transformedReclaim = transformForOnchain(reclaimProof);
    const transformedClaim = transformedReclaim.signedClaim.claim;
    const watchtowerNeedle = signer.address.toLowerCase().slice(2);
    if (!reclaimProof.claimData.context.toLowerCase().includes(watchtowerNeedle)) {
        throw new Error("Reclaim context is not bound to the Charon Watchtower address");
    }
    const latestBlock = await provider.getBlock("latest");
    const claimTimestamp = Number(transformedClaim.timestampS);
    if (
        claimTimestamp + TELEMETRY_CLOCK_SKEW_SECONDS < Number(challenge.timestamp) ||
        claimTimestamp > Number(latestBlock.timestamp) + TELEMETRY_CLOCK_SKEW_SECONDS
    ) {
        throw new Error(
            `Reclaim timestamp outside registry window: claim=${claimTimestamp}, ` +
            `challenge=${challenge.timestamp}, latest=${latestBlock.timestamp}`,
        );
    }
    const officialReclaim = new Contract(
        getAddress(options.reclaimAddress),
        RECLAIM_ABI,
        provider,
    );
    try {
        await officialReclaim.verifyProof.staticCall(transformedReclaim);
    } catch (error) {
        throw new Error(
            `Official Reclaim verifier rejected proof before registry composition: ` +
            `${error.shortMessage || error.message}; data=${error.data || "none"}`,
        );
    }

    const metricsProofStart = process.hrtime.bigint();
    const metricsProof = await snarkjs.groth16.fullProve(
        metricsWitness.input,
        ARTIFACT_PATHS.metricsWasm,
        ARTIFACT_PATHS.metricsZkey,
    );
    const metricsProvingMs = Number(process.hrtime.bigint() - metricsProofStart) / 1e6;
    const metricsVerified = await snarkjs.groth16.verify(
        metricsVerificationKey,
        metricsProof.publicSignals,
        metricsProof.proof,
    );
    if (!metricsVerified) throw new Error("Metrics Groth16 proof failed off-chain verification");

    const vdf = evaluateVdf(statementHash, VDF_DELAY);
    const solidityProof = proofForSolidity(metricsProof.proof);
    const args = [
        metricsWitness.reported.latency,
        metricsWitness.reported.load,
        metricsWitness.reported.cost,
        metricsWitness.reported.successRate,
        metricsWitness.sampleCommitment,
        vdf.outputHex,
        vdf.proofHex,
        transformedReclaim,
        solidityProof.pA,
        solidityProof.pB,
        solidityProof.pC,
    ];
    const activeChallenge = await registry.pendingChallenges(signer.address);
    if (
        !activeChallenge.exists ||
        activeChallenge.targetRelayId.toLowerCase() !== challenge.targetRelayId.toLowerCase() ||
        activeChallenge.nonce !== challenge.nonce ||
        activeChallenge.epoch !== challenge.epoch
    ) {
        throw new Error("Active challenge changed while integrated proofs were being generated");
    }
    await registry.submitIntegratedMetrics.staticCall(...args);
    const estimatedGas = await registry.submitIntegratedMetrics.estimateGas(...args);
    const submitReceipt = await (await registry.submitIntegratedMetrics(...args, {
        gasLimit: estimatedGas * 12n / 10n,
    })).wait();
    if (submitReceipt.status !== 1) throw new Error("Integrated Fast Loop transaction failed");
    const rawSubmitReceipt = await provider.send(
        "eth_getTransactionReceipt",
        [submitReceipt.hash],
    );
    const effectiveGasPrice = BigInt(rawSubmitReceipt.effectiveGasPrice || "0x0");
    const l1Fee = BigInt(rawSubmitReceipt.l1Fee || "0x0");
    const executionFee = submitReceipt.gasUsed * effectiveGasPrice;

    return {
        phase,
        index,
        challengeEpoch: Number(challenge.epoch),
        challengeNonce: challenge.nonce.toString(),
        challengeBinding,
        statementHash,
        reclaimIdentifier: reclaimProof.claimData.identifier,
        reclaimGenerationMs,
        reclaimOffchainVerificationMs,
        metricsProvingMs,
        metricsPublicSignals: metricsProof.publicSignals,
        vdfEvaluationMs: vdf.evaluationTimeMs,
        vdfProofGenerationMs: vdf.proofGenerationTimeMs,
        estimatedGas: Number(estimatedGas),
        gasUsed: Number(submitReceipt.gasUsed),
        effectiveGasPriceWei: effectiveGasPrice.toString(),
        executionFeeWei: executionFee.toString(),
        l1FeeWei: l1Fee.toString(),
        totalFeeWei: (executionFee + l1Fee).toString(),
        requestTransactionHash: requestReceipt.hash,
        requestBlockNumber: requestReceipt.blockNumber,
        requestBlockHash: requestReceipt.blockHash,
        requestGasLimit: Number(REQUEST_METRIC_UPDATE_GAS_LIMIT),
        requestGasUsed: Number(requestReceipt.gasUsed),
        totalOnchainGasUsed: Number(requestReceipt.gasUsed + submitReceipt.gasUsed),
        submitTransactionHash: submitReceipt.hash,
        submitBlockNumber: submitReceipt.blockNumber,
        submitBlockHash: submitReceipt.blockHash,
        endpointUrl: url,
        proofFile: path.relative(ROOT, proofFile).replace(/\\/g, "/"),
        sampleCommitment: metricsWitness.sampleCommitment,
        metrics: metricsWitness.reported,
    };
}

function summarize(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const percentile = (p) => {
        const position = (sorted.length - 1) * p;
        const lower = Math.floor(position);
        const upper = Math.ceil(position);
        return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
    };
    return { count: values.length, mean, median: percentile(0.5), p95: percentile(0.95), min: sorted[0], max: sorted.at(-1) };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    for (const file of Object.values(ARTIFACT_PATHS)) if (!fs.existsSync(file)) throw new Error(`Missing artifact: ${file}`);
    if (!process.env.BASE_SEPOLIA_RPC_URL) throw new Error("Missing BASE_SEPOLIA_RPC_URL");
    if (!process.env.MY_PRIVATE_KEY) throw new Error("Missing MY_PRIVATE_KEY");
    if (!process.env.RECLAIM_ID || !process.env.RECLAIM_SECRET) {
        throw new Error("Missing RECLAIM_ID or RECLAIM_SECRET");
    }

    const provider = new JsonRpcProvider(process.env.BASE_SEPOLIA_RPC_URL);
    const signer = new Wallet(process.env.MY_PRIVATE_KEY, provider);
    const network = await provider.getNetwork();
    if (Number(network.chainId) !== CHAIN_ID) throw new Error(`Expected Base Sepolia ${CHAIN_ID}`);
    const reclaimAddress = getAddress(options.reclaimAddress);
    if (await provider.getCode(reclaimAddress) === "0x") throw new Error("Reclaim verifier has no bytecode");
    const balance = await provider.getBalance(signer.address);

    console.log(`Integrated Fast Loop preflight for ${options.runId}`);
    console.log(`  Chain:      Base Sepolia ${network.chainId}`);
    console.log(`  Signer:     ${signer.address} (${balance} wei)`);
    console.log(`  Reclaim:    ${reclaimAddress}`);
    console.log(`  Workload:   ${options.warmup} warm-up + ${options.count} measured atomic submissions`);
    console.log(`  Deployment: ${options.deployCurrent ? "deploy current artifacts" : options.registryAddress || "not configured"}`);
    if (!options.run) {
        console.log("Preflight passed. No proof or transaction was generated (add --send --deploy-current).");
        return;
    }
    if (!options.send) throw new Error("Integrated public-testnet evidence requires --send");

    const outputDir = path.resolve(options.outputDir || path.join(ROOT, "evidence", "scenario3", options.runId));
    const resumedPartialOutput = ensureFresh(outputDir, options.runId);
    const proofsDir = path.join(outputDir, "proofs");
    fs.mkdirSync(proofsDir, { recursive: true });

    let stack;
    if (options.deployCurrent) {
        console.log("Deploying current integrated Fast Loop contracts...");
        stack = await deployStack({ signer, reclaimAddress });
    } else {
        if (!options.registryAddress) throw new Error("Use --registry-address or --deploy-current");
        console.log(`Resuming current integrated Fast Loop registry ${options.registryAddress}...`);
        stack = await resumeStack({
            provider,
            signer,
            registryAddress: options.registryAddress,
            reclaimAddress,
        });
    }

    const registry = stack.registry;
    const reclaimClient = new ReclaimClient(
        process.env.RECLAIM_ID,
        process.env.RECLAIM_SECRET,
        false,
    );
    const metricsVerificationKey = JSON.parse(fs.readFileSync(ARTIFACT_PATHS.metricsVkey, "utf8"));
    const config = {
        schemaVersion: 1,
        runId: options.runId,
        chainId: Number(network.chainId),
        signer: signer.address,
        registryAddress: await registry.getAddress(),
        reclaimVerifierAddress: reclaimAddress,
        vdfVerifierAddress: await stack.vdf.getAddress(),
        metricsVerifierAddress: await stack.metricsVerifier.getAddress(),
        vdf: { construction: "RSA-2048 Wesolowski", delay: VDF_DELAY },
        metricsCircuit: { samples: 8, metrics: ["load", "cost", "latency", "successRate"] },
        proofComposition: "atomic multi-proof verification bound to one statement hash; not a combined SNARK",
        workload: { warmup: options.warmup, measured: options.count },
        gasAccounting: {
            requestGasUsed: "requestMetricUpdate transaction",
            integratedGasUsed: "submitIntegratedMetrics transaction only",
            totalOnchainGasUsed: "requestMetricUpdate plus submitIntegratedMetrics",
        },
        transactionGasLimits: {
            requestMetricUpdate: Number(REQUEST_METRIC_UPDATE_GAS_LIMIT),
            submitIntegratedMetrics: "120% of eth_estimateGas",
        },
        artifacts: Object.fromEntries(Object.entries(ARTIFACT_PATHS).map(([name, file]) => [
            name, { path: path.relative(ROOT, file).replace(/\\/g, "/"), sha256: sha256File(file) },
        ])),
    };
    if (!resumedPartialOutput) writeJson(path.join(outputDir, "config.json"), config);
    if (!resumedPartialOutput) writeJson(path.join(outputDir, "hardware.json"), {
        capturedAtUtc: new Date().toISOString(),
        node: process.version,
        platform: process.platform,
        cpu: os.cpus()[0]?.model,
        logicalCpus: os.cpus().length,
        memoryBytes: os.totalmem(),
    });
    if (stack.receipts && !fs.existsSync(path.join(outputDir, "deployment_receipts.json"))) {
        const serializeReceipt = (receipt) => receipt ? ({
            transactionHash: receipt.hash,
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed.toString(),
        }) : null;
        writeJson(path.join(outputDir, "deployment_receipts.json"), {
            resumedExistingDeployment: stack.receipts.resumedExistingDeployment,
            registry: serializeReceipt(stack.receipts.registryDeployment),
            vdf: serializeReceipt(stack.receipts.vdfDeployment),
            metricsVerifier: serializeReceipt(stack.receipts.metricsVerifierDeployment),
            setup: stack.receipts.setup.map(serializeReceipt),
        });
    }

    const checkpointPath = path.join(outputDir, "trials.checkpoint.json");
    let trials = [];
    if (fs.existsSync(checkpointPath)) {
        const checkpoint = JSON.parse(fs.readFileSync(checkpointPath, "utf8"));
        if (
            checkpoint.runId !== options.runId ||
            !Array.isArray(checkpoint.trials)
        ) {
            throw new Error(`Invalid trial checkpoint: ${checkpointPath}`);
        }
        trials = checkpoint.trials;
        console.log(`Resuming ${trials.length} checkpointed integrated trial(s)...`);
    }
    for (const phase of ["warmup", "measured"]) {
        const count = phase === "warmup" ? options.warmup : options.count;
        for (let index = 1; index <= count; index += 1) {
            if (trials.some((trial) => trial.phase === phase && trial.index === index)) {
                console.log(`${phase} integrated proof ${index}/${count}: already checkpointed`);
                continue;
            }
            console.log(`${phase} integrated proof ${index}/${count}...`);
            const trial = await runTrial({
                options,
                index,
                phase,
                provider,
                signer,
                registry,
                reclaimClient,
                metricsVerificationKey,
                proofsDir,
            });
            trials.push(trial);
            writeJson(checkpointPath, {
                schemaVersion: 1,
                runId: options.runId,
                updatedAtUtc: new Date().toISOString(),
                trials,
            });
        }
    }
    trials.sort((left, right) => {
        const phaseOrder = { warmup: 0, measured: 1 };
        return phaseOrder[left.phase] - phaseOrder[right.phase] || left.index - right.index;
    });
    const measured = trials.filter((trial) => trial.phase === "measured");
    const summary = {
        schemaVersion: 1,
        completedMeasured: measured.length,
        reclaimGenerationMs: summarize(measured.map((trial) => trial.reclaimGenerationMs)),
        metricsProvingMs: summarize(measured.map((trial) => trial.metricsProvingMs)),
        vdfEvaluationMs: summarize(measured.map((trial) => trial.vdfEvaluationMs)),
        vdfProofGenerationMs: summarize(measured.map((trial) => trial.vdfProofGenerationMs)),
        requestGasUsed: summarize(measured.map((trial) => trial.requestGasUsed)),
        integratedGasUsed: summarize(measured.map((trial) => trial.gasUsed)),
        totalOnchainGasUsed: summarize(measured.map((trial) => trial.totalOnchainGasUsed)),
        statementBindingValidated: measured.every((trial) => trial.statementHash && trial.challengeBinding),
    };
    writeJson(path.join(outputDir, "trials.json"), trials);
    writeJson(path.join(outputDir, "summary.json"), summary);
    if (fs.existsSync(checkpointPath)) fs.unlinkSync(checkpointPath);
    console.log(`Integrated evidence written to ${outputDir}`);
    console.log(`  Complete measured submissions: ${measured.length}/${options.count}`);
    console.log(`  Mean atomic submission gas: ${summary.integratedGasUsed.mean.toFixed(0)}`);
    console.log(`  Mean total on-chain gas per telemetry epoch: ${summary.totalOnchainGasUsed.mean.toFixed(0)}`);
}

main().then(
    () => process.exit(0),
    (error) => {
        console.error(`Integrated Fast Loop failed: ${error.stack || error.message}`);
        process.exit(1);
    },
);
