const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const dotenv = require("dotenv");
const { ethers } = require("ethers");
const snarkjs = require("snarkjs");
const { buildBatchMerkleInput } = require("./lib/batch-proof");
const { sanitizeRpcUrl, toCsv } = require("./lib/e2e-evidence");
const { atomicWriteJson, ensureFreshOutputDir, summarize } = require("./lib/scenario3-benchmark");
const { evaluate: evaluateWesolowski } = require("./lib/wesolowski-vdf");

const ROOT = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(ROOT, ".env"), quiet: true });

const NETWORKS = {
    baseSepolia: { chainId: 84532, rpcEnv: "BASE_SEPOLIA_RPC_URL" },
    ethereumSepolia: { chainId: 11155111, rpcEnv: "ETHEREUM_SEPOLIA_RPC_URL" },
};

function parseArgs(argv) {
    const options = { send: false, deployCurrent: false, count: 3, vdfDelay: 65536, runId: "scenario3-testnet-gas-01", network: "baseSepolia", outputDir: null };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === "--send") options.send = true;
        else if (argv[i] === "--deploy-current") options.deployCurrent = true;
        else if (argv[i] === "--count") options.count = Number(argv[++i]);
        else if (argv[i] === "--vdf-delay") options.vdfDelay = Number(argv[++i]);
        else if (argv[i] === "--run-id") options.runId = argv[++i];
        else if (argv[i] === "--network") options.network = argv[++i];
        else if (argv[i] === "--output-dir") options.outputDir = argv[++i];
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!NETWORKS[options.network]) throw new Error(`Unsupported --network: ${options.network}`);
    if (!Number.isInteger(options.count) || options.count < 1 || options.count > 100) throw new Error("--count must be an integer in [1, 100]");
    if (!Number.isSafeInteger(options.vdfDelay) || options.vdfDelay < 1 || options.vdfDelay > 10_000_000) throw new Error("--vdf-delay must be an integer in [1, 10000000]");
    if (!/^[A-Za-z0-9._-]+$/.test(options.runId)) throw new Error("Invalid --run-id");
    if (options.deployCurrent && !options.send) throw new Error("--deploy-current requires --send because deployment changes public state");
    return options;
}

function loadDeployment(network, name, optional = false) {
    const filePath = path.join(ROOT, "deployments", network, `${name}.json`);
    if (!fs.existsSync(filePath)) {
        if (optional) return { address: null, filePath, missing: true };
        throw new Error(`Missing deployment file: ${filePath}`);
    }
    const deployment = JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
    if (!ethers.isAddress(deployment.address)) throw new Error(`Invalid ${name} address in ${filePath}`);
    return { ...deployment, filePath };
}

function loadArtifact(contractFile, contractName) {
    const filePath = path.join(ROOT, "artifacts", "contracts", contractFile, `${contractName}.json`);
    if (!fs.existsSync(filePath)) throw new Error(`Missing Hardhat artifact: ${filePath}`);
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function normalizePrivateKey(value) {
    if (!value) throw new Error("MY_PRIVATE_KEY is required only with --send");
    return value.startsWith("0x") ? value : `0x${value}`;
}

function sha256(value) {
    return crypto.createHash("sha256").update(value).digest("hex");
}

async function receiptRecord(component, index, receipt, provider, contractAddress, calldata, submittedAtUtc, confirmedAtUtc) {
    const block = await provider.getBlock(receipt.blockNumber);
    const rawReceipt = await provider.send("eth_getTransactionReceipt", [receipt.hash]);
    const effectiveGasPrice = receipt.gasPrice || 0n;
    const executionFee = receipt.gasUsed * effectiveGasPrice;
    const l1Fee = rawReceipt?.l1Fee ? BigInt(rawReceipt.l1Fee) : 0n;
    return {
        index,
        component,
        contractAddress,
        transactionHash: receipt.hash,
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        submittedAtUtc,
        confirmedAtUtc,
        status: receipt.status,
        gasUsed: Number(receipt.gasUsed),
        effectiveGasPriceWei: effectiveGasPrice.toString(),
        executionFeeWei: executionFee.toString(),
        l1FeeWei: l1Fee.toString(),
        totalFeeWei: (executionFee + l1Fee).toString(),
        calldataBytes: (calldata.length - 2) / 2,
        calldataSha256: sha256(Buffer.from(calldata.slice(2), "hex")),
        validInputConfirmedByStaticCall: true,
    };
}

async function deploymentRecord(component, contract, receipt, provider, expectedRuntimeHash) {
    const address = await contract.getAddress();
    const block = await provider.getBlock(receipt.blockNumber);
    const runtimeCode = await provider.getCode(address);
    const effectiveGasPrice = receipt.gasPrice || 0n;
    const rawReceipt = await provider.send("eth_getTransactionReceipt", [receipt.hash]);
    const executionFee = receipt.gasUsed * effectiveGasPrice;
    const l1Fee = rawReceipt?.l1Fee ? BigInt(rawReceipt.l1Fee) : 0n;
    const runtimeBytecodeHash = ethers.keccak256(runtimeCode);
    if (runtimeBytecodeHash !== expectedRuntimeHash) throw new Error(`${component} deployed bytecode hash mismatch`);
    return {
        component,
        contractAddress: address,
        transactionHash: receipt.hash,
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        status: receipt.status,
        gasUsed: Number(receipt.gasUsed),
        effectiveGasPriceWei: effectiveGasPrice.toString(),
        executionFeeWei: executionFee.toString(),
        l1FeeWei: l1Fee.toString(),
        totalFeeWei: (executionFee + l1Fee).toString(),
        runtimeBytecodeHash,
    };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const networkConfig = NETWORKS[options.network];
    const rpcUrl = process.env[networkConfig.rpcEnv];
    if (!rpcUrl) throw new Error(`${networkConfig.rpcEnv} is missing`);
    const provider = new ethers.JsonRpcProvider(rpcUrl);
    const network = await provider.getNetwork();
    if (Number(network.chainId) !== networkConfig.chainId) throw new Error(`Expected chain ${networkConfig.chainId}, received ${network.chainId}`);

    const verifierDeployment = loadDeployment(options.network, "Verifier");
    const vdfDeployment = loadDeployment(options.network, "WesolowskiVDFV2", true);
    const verifierCode = await provider.getCode(verifierDeployment.address);
    const vdfCode = vdfDeployment.address ? await provider.getCode(vdfDeployment.address) : "0x";
    if (verifierCode === "0x") throw new Error("The Groth16 deployment address has no bytecode");
    const verifierArtifact = loadArtifact("Verifier.sol", "Groth16Verifier");
    const vdfArtifact = loadArtifact("WesolowskiVDFV2.sol", "WesolowskiVDFV2");
    const expectedVerifierRuntimeHash = ethers.keccak256(verifierArtifact.deployedBytecode);
    const expectedVdfRuntimeHash = ethers.keccak256(vdfArtifact.deployedBytecode);
    const existingVerifierRuntimeHash = ethers.keccak256(verifierCode);
    const existingVdfRuntimeHash = ethers.keccak256(vdfCode);
    const outputDir = path.resolve(options.outputDir || path.join(ROOT, "evidence", "scenario3", options.runId));
    const configuredWallet = process.env.MY_PRIVATE_KEY
        ? new ethers.Wallet(normalizePrivateKey(process.env.MY_PRIVATE_KEY), provider)
        : null;
    const configuredBalance = configuredWallet ? await provider.getBalance(configuredWallet.address) : null;
    const preflight = {
        capturedAtUtc: new Date().toISOString(),
        network: options.network,
        chainId: Number(network.chainId),
        rpcProvider: sanitizeRpcUrl(rpcUrl),
        signer: configuredWallet?.address || null,
        signerBalanceWei: configuredBalance?.toString() || null,
        countPerComponent: options.count,
        deployCurrentArtifacts: options.deployCurrent,
        contracts: {
            batchGroth16Verifier: { address: verifierDeployment.address, runtimeBytecodeHash: existingVerifierRuntimeHash, expectedRuntimeBytecodeHash: expectedVerifierRuntimeHash, artifactMatchesDeployment: existingVerifierRuntimeHash === expectedVerifierRuntimeHash },
            wesolowskiVdfVerifierV2: { address: vdfDeployment.address, runtimeBytecodeHash: existingVdfRuntimeHash, expectedRuntimeBytecodeHash: expectedVdfRuntimeHash, artifactMatchesDeployment: vdfCode !== "0x" && existingVdfRuntimeHash === expectedVdfRuntimeHash },
        },
        limitations: [
            "This collector measures public-testnet transaction receipt gas only; it does not measure throughput or physical latency.",
            "WesolowskiVDFV2 verifies an RSA-2048 sequential-work proof; transaction confirmation time is not physical or network latency.",
            "The 255-bit challenge uses a 16-base strong probable-prime test and the implementation is not independently audited.",
            "No MetricsVerifier/ZK-TLS result is included because no matching circuit/proving-key provenance is present.",
            "The batch Groth16 proof and ZKML FedAvg proof are separate circuits; this run does not benchmark a combined SNARK.",
        ],
    };

    console.log(`Scenario 3 testnet gas preflight for ${options.runId}`);
    console.log(`  Network: ${options.network} (${network.chainId})`);
    console.log(`  RPC:     ${preflight.rpcProvider}`);
    console.log(`  Groth16: ${verifierDeployment.address} (current artifact match: ${preflight.contracts.batchGroth16Verifier.artifactMatchesDeployment})`);
    console.log(`  VDF v2:  ${vdfDeployment.address || "not deployed"} (current artifact match: ${preflight.contracts.wesolowskiVdfVerifierV2.artifactMatchesDeployment})`);
    console.log(`  VDF T:   ${options.vdfDelay} sequential squarings`);
    console.log(`  Plan:    ${options.count} valid receipt transaction(s) per component`);
    console.log(`  Signer:  ${configuredWallet ? `${configuredWallet.address} (${ethers.formatEther(configuredBalance)} ETH)` : "not configured"}`);
    if (!options.send) {
        if (!preflight.contracts.batchGroth16Verifier.artifactMatchesDeployment || !preflight.contracts.wesolowskiVdfVerifierV2.artifactMatchesDeployment) {
            console.log("Preflight finding: existing deployments are stale; a paid run requires --deploy-current and a fresh run ID.");
        }
        console.log("Preflight passed. No proof or paid transaction was generated (add --send). ");
        return;
    }

    const wallet = configuredWallet || new ethers.Wallet(normalizePrivateKey(process.env.MY_PRIVATE_KEY), provider);
    const balanceBefore = await provider.getBalance(wallet.address);
    if (balanceBefore === 0n) throw new Error("Signer balance is zero");
    const existingArtifactsMatch = preflight.contracts.batchGroth16Verifier.artifactMatchesDeployment
        && preflight.contracts.wesolowskiVdfVerifierV2.artifactMatchesDeployment;
    if (!existingArtifactsMatch && !options.deployCurrent) {
        throw new Error("Existing deployments do not match current artifacts. Use --deploy-current with a fresh run ID, or deploy explicitly first.");
    }
    ensureFreshOutputDir(outputDir);
    atomicWriteJson(path.join(outputDir, "preflight.json"), { ...preflight, signer: wallet.address, signerBalanceBeforeWei: balanceBefore.toString() });
    const checkpointPath = path.join(outputDir, "testnet_gas_checkpoint.json");
    const records = [];
    const deployments = [];
    const startedAtUtc = new Date().toISOString();

    try {
        let verifierAddress = verifierDeployment.address;
        let vdfAddress = vdfDeployment.address;
        if (options.deployCurrent) {
            if (!preflight.contracts.batchGroth16Verifier.artifactMatchesDeployment) {
                console.log("Deploying current Groth16Verifier artifact...");
                const verifierFactory = new ethers.ContractFactory(verifierArtifact.abi, verifierArtifact.bytecode, wallet);
                const verifierContract = await verifierFactory.deploy();
                const verifierReceipt = await verifierContract.deploymentTransaction().wait();
                if (!verifierReceipt || verifierReceipt.status !== 1) throw new Error("Groth16Verifier deployment failed");
                deployments.push(await deploymentRecord("batch_groth16_verifier_deployment", verifierContract, verifierReceipt, provider, expectedVerifierRuntimeHash));
                verifierAddress = await verifierContract.getAddress();
                atomicWriteJson(verifierDeployment.filePath, {
                    address: verifierAddress,
                    deploymentTransactionHash: verifierReceipt.hash,
                    blockNumber: verifierReceipt.blockNumber,
                    runtimeBytecodeHash: expectedVerifierRuntimeHash,
                    sourceRunId: options.runId,
                    updatedAtUtc: new Date().toISOString(),
                });
            }

            if (!preflight.contracts.wesolowskiVdfVerifierV2.artifactMatchesDeployment) {
                console.log("Deploying current RSA-2048 Wesolowski VDF v2 verifier artifact...");
                const vdfFactory = new ethers.ContractFactory(vdfArtifact.abi, vdfArtifact.bytecode, wallet);
                const vdfContract = await vdfFactory.deploy();
                const vdfReceipt = await vdfContract.deploymentTransaction().wait();
                if (!vdfReceipt || vdfReceipt.status !== 1) throw new Error("Wesolowski VDF v2 verifier deployment failed");
                deployments.push(await deploymentRecord("wesolowski_vdf_v2_verifier_deployment", vdfContract, vdfReceipt, provider, expectedVdfRuntimeHash));
                vdfAddress = await vdfContract.getAddress();
                atomicWriteJson(vdfDeployment.filePath, {
                    address: vdfAddress,
                    deploymentTransactionHash: vdfReceipt.hash,
                    blockNumber: vdfReceipt.blockNumber,
                    runtimeBytecodeHash: expectedVdfRuntimeHash,
                    sourceRunId: options.runId,
                    updatedAtUtc: new Date().toISOString(),
                });
            }
            atomicWriteJson(path.join(outputDir, "deployment_receipts.json"), deployments);
        }

        console.log("Generating and verifying one valid batch Groth16 proof...");
        const proofInput = await buildBatchMerkleInput();
        const wasmPath = path.join(ROOT, "build", "zkp", "proof_js", "proof.wasm");
        const zkeyPath = path.join(ROOT, "build", "zkp", "proof_final.zkey");
        const vkeyPath = path.join(ROOT, "build", "zkp", "proof_vkey.json");
        for (const artifact of [wasmPath, zkeyPath, vkeyPath]) if (!fs.existsSync(artifact)) throw new Error(`Missing proof artifact: ${artifact}`);
        const proofStarted = process.hrtime.bigint();
        const { proof, publicSignals } = await snarkjs.groth16.fullProve(proofInput, wasmPath, zkeyPath);
        const proofGenerationTimeMs = Number(process.hrtime.bigint() - proofStarted) / 1e6;
        const vkey = JSON.parse(fs.readFileSync(vkeyPath, "utf8"));
        if (!await snarkjs.groth16.verify(vkey, publicSignals, proof)) throw new Error("Off-chain batch proof verification failed");
        const callData = JSON.parse(`[${await snarkjs.groth16.exportSolidityCallData(proof, publicSignals)}]`);

        const verifier = new ethers.Contract(verifierAddress, verifierArtifact.abi, wallet);
        const vdf = new ethers.Contract(vdfAddress, vdfArtifact.abi, wallet);
        const verifierData = verifier.interface.encodeFunctionData("verifyProof", callData);
        if (!await verifier.verifyProof.staticCall(...callData)) throw new Error("Deployed batch verifier rejected the valid proof");
        const vdfSeed = ethers.keccak256(ethers.toUtf8Bytes(`${options.runId}:wesolowski-v2`));
        const vdfResult = evaluateWesolowski(vdfSeed, options.vdfDelay);
        const vdfData = vdf.interface.encodeFunctionData("verify", [vdfSeed, options.vdfDelay, vdfResult.outputHex, vdfResult.proofHex]);
        if (!await vdf.verify.staticCall(vdfSeed, options.vdfDelay, vdfResult.outputHex, vdfResult.proofHex)) throw new Error("Deployed Wesolowski VDF v2 verifier rejected the valid proof");

        for (let index = 1; index <= options.count; index += 1) {
            for (const [component, contractAddress, data] of [
                ["batch_groth16_valid_proof", verifierAddress, verifierData],
                ["wesolowski_vdf_v2_valid_proof", vdfAddress, vdfData],
            ]) {
                console.log(`Sending ${component} ${index}/${options.count}...`);
                const submittedAtUtc = new Date().toISOString();
                const tx = await wallet.sendTransaction({ to: contractAddress, data });
                const receipt = await tx.wait();
                const confirmedAtUtc = new Date().toISOString();
                if (!receipt || receipt.status !== 1) throw new Error(`Failed receipt for ${component} ${index}`);
                records.push(await receiptRecord(component, index, receipt, provider, contractAddress, data, submittedAtUtc, confirmedAtUtc));
                atomicWriteJson(checkpointPath, { status: "RUNNING", completedTransactions: records.length, expectedTransactions: options.count * 2, records });
            }
        }

        const balanceAfter = await provider.getBalance(wallet.address);
        const grouped = Object.fromEntries(["batch_groth16_valid_proof", "wesolowski_vdf_v2_valid_proof"].map((component) => [
            component,
            summarize(records.filter((row) => row.component === component).map((row) => row.gasUsed)),
        ]));
        const manifest = {
            schemaVersion: 1,
            runId: options.runId,
            status: "COMPLETE",
            provenance: "OBSERVED_PUBLIC_TESTNET_RECEIPT_GAS_VALID_INPUTS",
            startedAtUtc,
            finishedAtUtc: new Date().toISOString(),
            preflight,
            signer: wallet.address,
            signerBalanceBeforeWei: balanceBefore.toString(),
            signerBalanceAfterWei: balanceAfter.toString(),
            proofGenerationTimeMs,
            vdf: {
                construction: "WESOLOWSKI_RSA2048_V2",
                delay: options.vdfDelay,
                evaluationTimeMs: vdfResult.evaluationTimeMs,
                proofGenerationTimeMs: vdfResult.proofGenerationTimeMs,
                hashToPrimeAttempts: vdfResult.hashToPrimeAttempts,
                outputBytes: 256,
                proofBytes: 256,
            },
            completedTransactions: records.length,
            expectedTransactions: options.count * 2,
            deploymentTransactions: deployments.length,
            deployments,
            gasSummary: grouped,
            limitations: preflight.limitations,
        };
        atomicWriteJson(path.join(outputDir, "testnet_gas_receipts.json"), records);
        fs.writeFileSync(path.join(outputDir, "testnet_gas_receipts.csv"), toCsv(records, Object.keys(records[0])));
        atomicWriteJson(path.join(outputDir, "testnet_gas_manifest.json"), manifest);
        atomicWriteJson(checkpointPath, { status: "COMPLETE", completedTransactions: records.length, expectedTransactions: options.count * 2 });
        console.log(`Testnet gas evidence written to ${outputDir}`);
    } catch (error) {
        atomicWriteJson(checkpointPath, { status: "FAILED", completedTransactions: records.length, expectedTransactions: options.count * 2, completedDeployments: deployments.length, error: error.message, deployments, records });
        throw error;
    }
}

main().then(() => process.exit(0)).catch((error) => {
    console.error(`Scenario 3 testnet collector failed: ${error.stack || error.message}`);
    process.exit(1);
});
