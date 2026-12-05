#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { performance } = require("perf_hooks");
const dotenv = require("dotenv");
const { Interface, JsonRpcProvider, Wallet, getAddress } = require("ethers");
const { ReclaimClient } = require("@reclaimprotocol/zk-fetch");
const {
    hashProofClaimParams,
    transformForOnchain,
    verifyProof,
} = require("@reclaimprotocol/js-sdk");
const {
    DEFAULT_CHAIN_ID,
    atomicWriteJson,
    buildExpectedClaimParams,
    ensureFreshOutputDir,
    hardwareProfile,
    parseArgs,
    sha256File,
    summarize,
    validateProofShapeAndBinding,
    writeCsv,
} = require("./lib/benchmark");

const PROJECT_ROOT = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(PROJECT_ROOT, ".env"), quiet: true });

const RECLAIM_ABI = [{
    inputs: [{
        components: [
            {
                components: [
                    { internalType: "string", name: "provider", type: "string" },
                    { internalType: "string", name: "parameters", type: "string" },
                    { internalType: "string", name: "context", type: "string" },
                ],
                internalType: "struct Reclaim.ClaimInfo",
                name: "claimInfo",
                type: "tuple",
            },
            {
                components: [
                    {
                        components: [
                            { internalType: "bytes32", name: "identifier", type: "bytes32" },
                            { internalType: "address", name: "owner", type: "address" },
                            { internalType: "uint32", name: "timestampS", type: "uint32" },
                            { internalType: "uint32", name: "epoch", type: "uint32" },
                        ],
                        internalType: "struct Reclaim.CompleteClaimData",
                        name: "claim",
                        type: "tuple",
                    },
                    { internalType: "bytes[]", name: "signatures", type: "bytes[]" },
                ],
                internalType: "struct Reclaim.SignedClaim",
                name: "signedClaim",
                type: "tuple",
            },
        ],
        internalType: "struct Reclaim.Proof",
        name: "proof",
        type: "tuple",
    }],
    name: "verifyProof",
    outputs: [],
    stateMutability: "view",
    type: "function",
}];

function readPackageVersion(packageName) {
    const entry = require.resolve(packageName);
    let current = path.dirname(entry);
    while (current !== path.dirname(current)) {
        const candidate = path.join(current, "package.json");
        if (fs.existsSync(candidate)) {
            const metadata = JSON.parse(fs.readFileSync(candidate, "utf8"));
            if (typeof metadata.version === "string" && metadata.version) return metadata.version;
        }
        current = path.dirname(current);
    }
    throw new Error(`Cannot locate package.json for ${packageName}`);
}

function withTimeout(promise, timeoutMs, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function hrMilliseconds(start) {
    return Number(process.hrtime.bigint() - start) / 1e6;
}

function memorySampler() {
    let peakRssBytes = process.memoryUsage().rss;
    const timer = setInterval(() => {
        peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
    }, 100);
    timer.unref();
    return {
        stop() {
            clearInterval(timer);
            peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
            return peakRssBytes;
        },
    };
}

function matchesEndpointBody(body, type, value) {
    return type === "contains" ? body.includes(value) : new RegExp(value).test(body);
}

async function endpointPreflight(options) {
    const response = await withTimeout(fetch(options.url, {
        method: "GET",
        headers: { accept: "application/json", "user-agent": "charon-zktls-benchmark/1.0" },
    }), Math.min(options.timeoutSeconds * 1000, 30000), "HTTPS endpoint preflight");
    if (!response.ok) throw new Error(`Endpoint preflight returned HTTP ${response.status}`);
    const body = await response.text();
    if (!matchesEndpointBody(body, options.matchType, options.matchValue)) {
        throw new Error("Endpoint response does not satisfy --match-type/--match-value");
    }
    return { status: response.status, responseBytes: Buffer.byteLength(body) };
}

async function chainPreflight(options, contextAddress) {
    const rpcUrl = process.env.BASE_SEPOLIA_RPC_URL;
    if (!rpcUrl) throw new Error("Missing BASE_SEPOLIA_RPC_URL in the parent .env");
    const provider = new JsonRpcProvider(rpcUrl);
    const network = await withTimeout(provider.getNetwork(), 30000, "Base Sepolia RPC preflight");
    if (Number(network.chainId) !== DEFAULT_CHAIN_ID) {
        throw new Error(`Expected Base Sepolia chain ${DEFAULT_CHAIN_ID}, received ${network.chainId}`);
    }
    const address = getAddress(options.reclaimAddress);
    const code = await withTimeout(provider.getCode(address), 30000, "Reclaim verifier bytecode lookup");
    if (code === "0x") throw new Error(`No deployed bytecode at Reclaim verifier ${address}`);
    return {
        provider,
        address,
        contextAddress,
        chainId: Number(network.chainId),
        bytecodeBytes: (code.length - 2) / 2,
    };
}

function assertCredentials() {
    const applicationId = process.env.RECLAIM_ID;
    const applicationSecret = process.env.RECLAIM_SECRET;
    if (!applicationId) throw new Error("Missing RECLAIM_ID in the parent .env");
    if (!applicationSecret) throw new Error("Missing RECLAIM_SECRET in the parent .env");
    return { applicationId, applicationSecret };
}

function resolveContextAddress() {
    const privateKey = process.env.MY_PRIVATE_KEY;
    if (privateKey) return new Wallet(privateKey).address;
    return "0x0000000000000000000000000000000000000001";
}

function outputDirectory(options) {
    return path.resolve(options.outputDir || path.join(PROJECT_ROOT, "evidence", "zktls", options.runId));
}

function publicConfiguration(options, outputDir, packages, endpoint, chain) {
    return {
        schemaVersion: 1,
        runId: options.runId,
        outputDir,
        requestedAtUtc: new Date().toISOString(),
        mode: "RECLAIM_ZKFETCH_NON_TEE",
        zkEngine: options.engine,
        applicationIdPresent: true,
        applicationSecretPresent: true,
        applicationSecretsPersisted: false,
        endpoint: {
            url: options.url,
            method: "GET",
            matchType: options.matchType,
            matchValue: options.matchValue,
            preflightHttpStatus: endpoint.status,
            preflightResponseBytes: endpoint.responseBytes,
        },
        workload: { warmup: options.warmup, measured: options.count, retries: options.retries },
        packages,
        onchain: {
            chainId: chain.chainId,
            verifierAddress: chain.address,
            verifierBytecodeBytes: chain.bytecodeBytes,
            transactionSubmissionAuthorized: options.send,
            semantics: "Reclaim signed-claim/witness-attestation verification; not direct STWO/SNARK circuit verification",
        },
        measurementScope: {
            generationMs: "wall-clock zkFetch request including network, attestor protocol, and proof generation",
            offchainVerificationMs: "Reclaim JS SDK witness-signature plus strict HTTP claim-content validation",
            onchainGas: "Reclaim verifier signed-claim/witness-attestation transaction gas",
            excludedClaim: "No combined VDF + ZK-TLS SNARK and no direct on-chain STWO verifier claim",
        },
    };
}

async function runOne({ options, client, expectedParams, contextAddress, chain, iface, index, phase, proofsDir }) {
    const context = {
        contextAddress,
        contextMessage: `charon-zktls:${options.runId}:${phase}:${index}`,
    };
    const publicOptions = {
        method: "GET",
        headers: { accept: "application/json", "user-agent": "charon-zktls-benchmark/1.0" },
        context,
        useTee: false,
        zkEngine: options.engine,
    };
    const secretOptions = {
        responseMatches: [{ type: options.matchType, value: options.matchValue }],
        responseRedactions: [],
    };

    const memory = memorySampler();
    const generationStart = process.hrtime.bigint();
    let proof;
    try {
        proof = await withTimeout(
            client.zkFetch(options.url, publicOptions, secretOptions, options.retries, options.retryIntervalMs),
            options.timeoutSeconds * 1000,
            `zkFetch ${phase} ${index}`,
        );
    } catch (error) {
        memory.stop();
        throw error;
    }
    const generationMs = hrMilliseconds(generationStart);
    const peakRssBytes = memory.stop();
    validateProofShapeAndBinding(proof, expectedParams, context);

    const expectedHashes = hashProofClaimParams(expectedParams);
    const verificationStart = process.hrtime.bigint();
    const verification = await withTimeout(verifyProof(proof, {
        hashes: [{ value: expectedHashes, required: true, multiple: false }],
    }), options.timeoutSeconds * 1000, `off-chain verification ${phase} ${index}`);
    const offchainVerificationMs = hrMilliseconds(verificationStart);
    if (!verification.isVerified) {
        throw new Error(`Reclaim off-chain verification failed: ${verification.error?.message || "unknown error"}`);
    }

    const transformed = transformForOnchain(proof);
    const calldata = iface.encodeFunctionData("verifyProof", [transformed]);
    await withTimeout(chain.provider.call({ to: chain.address, data: calldata }), 60000, "on-chain static verification");
    const estimatedGas = await withTimeout(chain.provider.estimateGas({
        from: contextAddress,
        to: chain.address,
        data: calldata,
    }), 60000, "on-chain gas estimate");

    let transactionHash = null;
    let blockNumber = null;
    let gasUsed = null;
    let effectiveGasPrice = null;
    let l1Fee = null;
    if (options.send) {
        if (!process.env.MY_PRIVATE_KEY) throw new Error("--send requires MY_PRIVATE_KEY in the parent .env");
        const signer = new Wallet(process.env.MY_PRIVATE_KEY, chain.provider);
        if (signer.address.toLowerCase() !== contextAddress.toLowerCase()) {
            throw new Error("Internal signer/context address mismatch");
        }
        const tx = await signer.sendTransaction({ to: chain.address, data: calldata });
        const receipt = await withTimeout(tx.wait(), options.timeoutSeconds * 1000, "on-chain transaction receipt");
        if (!receipt || receipt.status !== 1) throw new Error(`On-chain verification transaction failed: ${tx.hash}`);
        const rawReceipt = await chain.provider.send("eth_getTransactionReceipt", [tx.hash]);
        transactionHash = tx.hash;
        blockNumber = receipt.blockNumber;
        gasUsed = receipt.gasUsed.toString();
        effectiveGasPrice = (receipt.gasPrice || 0n).toString();
        l1Fee = rawReceipt?.l1Fee ? BigInt(rawReceipt.l1Fee).toString() : null;
    }

    const proofFile = path.join(proofsDir, `${phase}_${String(index).padStart(3, "0")}.json`);
    fs.writeFileSync(proofFile, `${JSON.stringify(proof, null, 2)}\n`);
    return {
        phase,
        index,
        completedAtUtc: new Date().toISOString(),
        proofIdentifier: proof.claimData.identifier,
        witnessCount: proof.witnesses?.length || 0,
        signatureCount: proof.signatures.length,
        proofJsonBytes: fs.statSync(proofFile).size,
        proofSha256: sha256File(proofFile),
        generationMs,
        offchainVerificationMs,
        peakRssBytes,
        onchainStaticVerification: true,
        onchainEstimatedGas: estimatedGas.toString(),
        transactionHash,
        blockNumber,
        gasUsed,
        effectiveGasPrice,
        l1Fee,
    };
}

function makeSummary(trials) {
    const measured = trials.filter((trial) => trial.phase === "measured");
    return {
        measuredProofs: measured.length,
        allProofs: trials.length,
        generationMs: summarize(measured.map((trial) => trial.generationMs)),
        offchainVerificationMs: summarize(measured.map((trial) => trial.offchainVerificationMs)),
        proofJsonBytes: summarize(measured.map((trial) => trial.proofJsonBytes)),
        peakRssBytes: summarize(measured.map((trial) => trial.peakRssBytes)),
        onchainEstimatedGas: summarize(measured.map((trial) => Number(trial.onchainEstimatedGas))),
        onchainGasUsed: summarize(measured.filter((trial) => trial.gasUsed).map((trial) => Number(trial.gasUsed))),
    };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const nodeMajor = Number(process.versions.node.split(".")[0]);
    if (nodeMajor < 22) throw new Error(`This benchmark requires Node >=22; current runtime is ${process.version}`);

    const credentials = assertCredentials();
    const contextAddress = resolveContextAddress();
    const packages = {
        zkFetch: readPackageVersion("@reclaimprotocol/zk-fetch"),
        reclaimJsSdk: readPackageVersion("@reclaimprotocol/js-sdk"),
        ethers: readPackageVersion("ethers"),
    };
    const endpoint = await endpointPreflight(options);
    const chain = await chainPreflight(options, contextAddress);
    const outputDir = outputDirectory(options);
    const config = publicConfiguration(options, outputDir, packages, endpoint, chain);

    console.log(`Reclaim zkFetch preflight for ${options.runId}`);
    console.log(`  Endpoint: ${options.url}`);
    console.log(`  Mode:     non-TEE ${options.engine}`);
    console.log(`  Runtime:  ${process.version}; zk-fetch ${packages.zkFetch}`);
    console.log(`  Chain:    Base Sepolia ${chain.chainId}`);
    console.log(`  Verifier: ${chain.address} (${chain.bytecodeBytes} byte runtime)`);
    console.log(`  Workload: warm-up=${options.warmup}, measured=${options.count}`);
    if (!options.run) {
        console.log("Preflight passed. No proof was requested and no transaction was sent (add --run). ");
        return;
    }

    ensureFreshOutputDir(outputDir);
    const proofsDir = path.join(outputDir, "proofs");
    fs.mkdirSync(proofsDir);
    atomicWriteJson(path.join(outputDir, "config.json"), config);
    atomicWriteJson(path.join(outputDir, "hardware.json"), hardwareProfile());

    const checkpointPath = path.join(outputDir, "checkpoint.json");
    const trials = [];
    const checkpoint = {
        runId: options.runId,
        status: "running",
        startedAtUtc: new Date().toISOString(),
        completedTrials: 0,
        error: null,
    };
    atomicWriteJson(checkpointPath, checkpoint);

    const client = new ReclaimClient(credentials.applicationId, credentials.applicationSecret, false);
    const expectedParams = buildExpectedClaimParams(options);
    const iface = new Interface(RECLAIM_ABI);
    try {
        for (const phase of ["warmup", "measured"]) {
            const total = phase === "warmup" ? options.warmup : options.count;
            for (let index = 1; index <= total; index += 1) {
                console.log(`${phase} proof ${index}/${total}: requesting Reclaim zkFetch proof...`);
                const trial = await runOne({
                    options, client, expectedParams, contextAddress, chain, iface, index, phase, proofsDir,
                });
                trials.push(trial);
                checkpoint.completedTrials = trials.length;
                atomicWriteJson(checkpointPath, checkpoint);
                console.log(`  generated=${trial.generationMs.toFixed(1)}ms verify=${trial.offchainVerificationMs.toFixed(1)}ms estimate=${trial.onchainEstimatedGas} gas`);
            }
        }

        const columns = [
            "phase", "index", "completedAtUtc", "proofIdentifier", "witnessCount", "signatureCount",
            "proofJsonBytes", "proofSha256", "generationMs", "offchainVerificationMs", "peakRssBytes",
            "onchainStaticVerification", "onchainEstimatedGas", "transactionHash", "blockNumber", "gasUsed",
            "effectiveGasPrice", "l1Fee",
        ];
        atomicWriteJson(path.join(outputDir, "trials.json"), trials);
        writeCsv(path.join(outputDir, "trials.csv"), trials, columns);
        const summary = makeSummary(trials);
        atomicWriteJson(path.join(outputDir, "summary.json"), summary);
        checkpoint.status = "complete";
        checkpoint.completedAtUtc = new Date().toISOString();
        atomicWriteJson(checkpointPath, checkpoint);
        console.log(`Benchmark written to ${outputDir}`);
        console.log(`Complete measured proofs: ${summary.measuredProofs}/${options.count}`);
        console.log(`  zkFetch mean: ${summary.generationMs.mean.toFixed(1)}ms; p95=${summary.generationMs.p95.toFixed(1)}ms`);
        console.log(`  off-chain signed-proof verification mean: ${summary.offchainVerificationMs.mean.toFixed(1)}ms`);
        console.log(`  on-chain attestation verification estimate mean: ${summary.onchainEstimatedGas.mean.toFixed(0)} gas`);
    } catch (error) {
        checkpoint.status = "failed";
        checkpoint.failedAtUtc = new Date().toISOString();
        checkpoint.error = error.message;
        atomicWriteJson(checkpointPath, checkpoint);
        if (trials.length) atomicWriteJson(path.join(outputDir, "partial_trials.json"), trials);
        throw error;
    }
}

main().then(
    () => process.exit(0),
    (error) => {
        console.error(`Reclaim ZK-TLS benchmark failed: ${error.message}`);
        process.exit(1);
    },
);
