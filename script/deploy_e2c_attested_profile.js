"use strict";

/**
 * Deploy the E2C threshold-attested adapter profile.
 * Safe default: read-only preflight. Paid writes require both --send and
 * --deploy-current. It can reuse a frozen E2 router or, only with the additional
 * --deploy-full-source-stack flag, deploy the current E1B-r2/E2 source stack.
 */
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");
const CONFIG_PATH = path.join(ROOT, "configs", "e2c-base-ethereum-sepolia-attested.json");
const CONFIG = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
const RouterArtifact = require("../artifacts/contracts/CanonicalCandidateRouter.sol/CanonicalCandidateRouter.json");
const InferenceArtifact = require("../artifacts/contracts/FixedPointInferenceVerifier.sol/FixedPointInferenceVerifier.json");
const PolicyArtifact = require("../artifacts/contracts/FixedPointPolicyVerifier.sol/FixedPointPolicyVerifier.json");
const RegistryArtifact = require("../artifacts/contracts/OptimisticInferenceRegistryV2.sol/OptimisticInferenceRegistryV2.json");
const AdapterArtifact = require("../artifacts/contracts/CanonicalAttestedSourceAdapter.sol/CanonicalAttestedSourceAdapter.json");
const ReceiverArtifact = require("../artifacts/contracts/CanonicalDestinationReceiver.sol/CanonicalDestinationReceiver.json");
const DestinationApplicationArtifact = require("../artifacts/contracts/CanonicalDestinationApplication.sol/CanonicalDestinationApplication.json");
const E1B_EVIDENCE_PATH = path.join(ROOT, "evidence", "e2e-e1b",
    "e1b-revision2-local-canonical-01", "evidence.json");
const DEFAULT_REPORTER_FILE = path.join(ROOT, ".run", "e2c-reporters.local.json");

function parseArgs(argv) {
    const options = { send: false, deployCurrent: false, deployFullSourceStack: false,
        runId: null, routerAddress: null };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--send") options.send = true;
        else if (argv[i] === "--deploy-current") options.deployCurrent = true;
        else if (argv[i] === "--deploy-full-source-stack") options.deployFullSourceStack = true;
        else if (argv[i] === "--run-id") options.runId = argv[++i];
        else if (argv[i] === "--router-address") options.routerAddress = argv[++i];
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (options.send !== options.deployCurrent) {
        throw new Error("Paid deployment requires both --send and --deploy-current");
    }
    if (options.deployFullSourceStack && !options.deployCurrent) {
        throw new Error("--deploy-full-source-stack requires --send --deploy-current");
    }
    return options;
}

function safeId(value) {
    if (!value) return null;
    const safe = value.replace(/[^a-zA-Z0-9_-]/g, "_");
    if (!safe) throw new Error("Run ID must contain a safe character");
    return safe;
}

function reporterAddresses() {
    const raw = process.env[CONFIG.reporterAddressesEnv] || "";
    let values = raw.split(",").map(value => value.trim()).filter(Boolean);
    if (values.length === 0) {
        const reporterFile = path.resolve(process.env.E2C_REPORTER_FILE || DEFAULT_REPORTER_FILE);
        if (fs.existsSync(reporterFile)) {
            const material = JSON.parse(fs.readFileSync(reporterFile, "utf8"));
            values = (material.wallets || []).map(wallet => wallet.address);
        }
    }
    if (values.length < CONFIG.reporterThreshold) {
        throw new Error(`${CONFIG.reporterAddressesEnv} or .run/e2c-reporters.local.json requires at least ${CONFIG.reporterThreshold} reporter addresses`);
    }
    const normalized = values.map(value => {
        if (!ethers.isAddress(value)) throw new Error(`Invalid reporter address: ${value}`);
        return ethers.getAddress(value);
    });
    if (new Set(normalized.map(value => value.toLowerCase())).size !== normalized.length) {
        throw new Error("Reporter addresses must be unique");
    }
    return normalized;
}

function rpcProvider(url, chainId) {
    const request = new ethers.FetchRequest(url);
    request.timeout = 15_000;
    return new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
}

async function codeCheck(provider, address, label, required = true) {
    if (!address || !ethers.isAddress(address)) {
        if (required) throw new Error(`${label}: missing address`);
        return { address: null, deployed: false, codeHash: null };
    }
    const code = await provider.getCode(address);
    if (required && code === "0x") throw new Error(`${label}: no bytecode at ${address}`);
    return { address: ethers.getAddress(address), deployed: code !== "0x",
        codeHash: code === "0x" ? null : ethers.keccak256(code) };
}

async function receiptSummary(provider, receipt) {
    let block = null;
    for (let attempt = 0; attempt < 8 && !block; attempt++) {
        block = await provider.getBlock(receipt.blockNumber);
        if (!block) await new Promise(resolve => setTimeout(resolve, 1000));
    }
    return {
        transactionHash: receipt.hash,
        status: Number(receipt.status),
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed.toString(),
        gasPriceWei: (receipt.gasPrice || 0n).toString(),
        costWei: (receipt.gasUsed * (receipt.gasPrice || 0n)).toString()
    };
}

async function deploy(factory, args, label) {
    console.log(`Deploying ${label}...`);
    const contract = await factory.deploy(...args);
    const deploymentTx = contract.deploymentTransaction();
    console.log(`  submitted ${deploymentTx.hash}`);
    await contract.waitForDeployment();
    const receipt = await deploymentTx.wait(1);
    if (Number(receipt.status) !== 1) throw new Error(`${label} deployment reverted`);
    return { contract, receipt };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const required = [CONFIG.source.rpcEnv, CONFIG.destination.rpcEnv, "MY_PRIVATE_KEY"];
    const missing = required.filter(name => !process.env[name]);
    if (missing.length) throw new Error(`Missing .env values: ${missing.join(", ")}`);
    const reporters = reporterAddresses();
    const sourceProvider = rpcProvider(process.env[CONFIG.source.rpcEnv], CONFIG.source.chainId);
    const destinationProvider = rpcProvider(process.env[CONFIG.destination.rpcEnv], CONFIG.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationProvider);
    const [sourceChainHex, destinationChainHex, sourceBalance, destinationBalance] = await Promise.all([
        sourceProvider.send("eth_chainId", []), destinationProvider.send("eth_chainId", []),
        sourceProvider.getBalance(sourceSigner.address), destinationProvider.getBalance(destinationSigner.address)
    ]);
    const sourceChain = Number(BigInt(sourceChainHex));
    const destinationChain = Number(BigInt(destinationChainHex));
    if (sourceChain !== CONFIG.source.chainId || destinationChain !== CONFIG.destination.chainId) {
        throw new Error(`Chain mismatch: source=${sourceChain}, destination=${destinationChain}`);
    }
    const routerAddress = options.routerAddress || process.env.E2C_SOURCE_ROUTER_ADDRESS || null;
    let routerStatus = await codeCheck(sourceProvider, routerAddress, "CanonicalCandidateRouter",
        options.send && !options.deployFullSourceStack);
    console.log("E2C threshold-attested profile preflight");
    console.log(`  Source:       Base Sepolia ${CONFIG.source.chainId}`);
    console.log(`  Destination:  Ethereum Sepolia ${CONFIG.destination.chainId}`);
    console.log(`  Signer:       ${sourceSigner.address}`);
    console.log(`  Balances:     ${ethers.formatEther(sourceBalance)} source ETH; ${ethers.formatEther(destinationBalance)} destination ETH`);
    console.log(`  Router:       ${routerStatus.deployed ? routerStatus.address : "not configured/deployed"}`);
    console.log(`  Source stack: ${options.deployFullSourceStack ? "deploy current E1B-r2 + E2 router" : "reuse frozen router"}`);
    console.log(`  Reporters:    ${reporters.length}; threshold=${CONFIG.reporterThreshold}`);
    console.log(`  Finality:     ${CONFIG.destination.minimumConfirmations} destination confirmations`);
    console.log(`  Trust scope:  ${CONFIG.trustStatement}`);
    if (!options.send) {
        console.log("Preflight complete. No transaction was sent (add --send --deploy-current with a frozen router address to authorize paid deployment). ");
        return;
    }
    if (sourceBalance === 0n || destinationBalance === 0n) throw new Error("Both chains require funded deployment balances");
    const runId = safeId(options.runId);
    if (!runId) throw new Error("Paid deployment requires a fresh --run-id");
    const outputDir = path.join(ROOT, "evidence", "e2c-deployment", runId);
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const sourceStack = {};
    const sourceStackTransactions = {};
    let router;
    if (options.deployFullSourceStack) {
        if (!fs.existsSync(E1B_EVIDENCE_PATH)) throw new Error(`Missing canonical E1B evidence: ${E1B_EVIDENCE_PATH}`);
        const e1b = JSON.parse(fs.readFileSync(E1B_EVIDENCE_PATH, "utf8"));
        const modelCommitment = e1b.source.modelCommitmentSha256.startsWith("0x")
            ? e1b.source.modelCommitmentSha256 : `0x${e1b.source.modelCommitmentSha256}`;
        const inferenceDeployment = await deploy(
            new ethers.ContractFactory(InferenceArtifact.abi, InferenceArtifact.bytecode, sourceSigner),
            [], "FixedPointInferenceVerifier"
        );
        const policyDeployment = await deploy(
            new ethers.ContractFactory(PolicyArtifact.abi, PolicyArtifact.bytecode, sourceSigner),
            [], "FixedPointPolicyVerifier"
        );
        const registryDeployment = await deploy(
            new ethers.ContractFactory(RegistryArtifact.abi, RegistryArtifact.bytecode, sourceSigner),
            [inferenceDeployment.contract.target, policyDeployment.contract.target,
                ethers.parseEther("0.01"), ethers.parseEther("0.001"), 300, 20],
            "OptimisticInferenceRegistryV2"
        );
        const routerDeployment = await deploy(
            new ethers.ContractFactory(RouterArtifact.abi, RouterArtifact.bytecode, sourceSigner),
            [registryDeployment.contract.target], "CanonicalCandidateRouter"
        );
        console.log("Authorizing canonical fixed actor model...");
        const authorizeModelTx = await registryDeployment.contract.authorizeModel(
            modelCommitment, e1b.commitments.modelNeuronRoot);
        const authorizeModelReceipt = await authorizeModelTx.wait(1);
        router = routerDeployment.contract;
        routerStatus = await codeCheck(sourceProvider, router.target, "CanonicalCandidateRouter");
        Object.assign(sourceStack, {
            inferenceVerifier: inferenceDeployment.contract.target,
            policyVerifier: policyDeployment.contract.target,
            inferenceRegistry: registryDeployment.contract.target,
            router: router.target,
            modelCommitment,
            modelNeuronRoot: e1b.commitments.modelNeuronRoot,
            challengeBlocks: 300,
            proposerBondWei: ethers.parseEther("0.01").toString(),
            challengerBondWei: ethers.parseEther("0.001").toString()
        });
        Object.assign(sourceStackTransactions, {
            inferenceDeployment: await receiptSummary(sourceProvider, inferenceDeployment.receipt),
            policyDeployment: await receiptSummary(sourceProvider, policyDeployment.receipt),
            registryDeployment: await receiptSummary(sourceProvider, registryDeployment.receipt),
            routerDeployment: await receiptSummary(sourceProvider, routerDeployment.receipt),
            modelAuthorization: await receiptSummary(sourceProvider, authorizeModelReceipt)
        });
    } else {
        if (!routerStatus.deployed) throw new Error("A deployed source router is required");
        router = new ethers.Contract(routerStatus.address, RouterArtifact.abi, sourceSigner);
        const owner = await router.owner();
        if (owner.toLowerCase() !== sourceSigner.address.toLowerCase()) {
            throw new Error(`Router owner ${owner} does not match deployment signer ${sourceSigner.address}`);
        }
    }

    const receiverDeployment = await deploy(
        new ethers.ContractFactory(ReceiverArtifact.abi, ReceiverArtifact.bytecode, destinationSigner),
        [CONFIG.source.chainId, reporters, CONFIG.reporterThreshold], "CanonicalDestinationReceiver"
    );
    const applicationDeployment = await deploy(
        new ethers.ContractFactory(DestinationApplicationArtifact.abi,
            DestinationApplicationArtifact.bytecode, destinationSigner),
        [receiverDeployment.contract.target], "CanonicalDestinationApplication"
    );
    const adapterDeployment = await deploy(
        new ethers.ContractFactory(AdapterArtifact.abi, AdapterArtifact.bytecode, sourceSigner),
        [router.target, CONFIG.destination.chainId, receiverDeployment.contract.target,
            reporters, CONFIG.reporterThreshold, CONFIG.destination.minimumConfirmations],
        "CanonicalAttestedSourceAdapter"
    );
    console.log("Binding source adapter on destination...");
    const bindTx = await receiverDeployment.contract.bindSourceAdapter(adapterDeployment.contract.target);
    const bindReceipt = await bindTx.wait(1);
    const adapterId = ethers.id(CONFIG.adapterIdLabel);
    console.log("Authorizing adapter in source router...");
    const authorizeTx = await router.authorizeAdapter(adapterId, adapterDeployment.contract.target);
    const authorizeReceipt = await authorizeTx.wait(1);
    const [receiverCode, applicationCode, adapterCode] = await Promise.all([
        codeCheck(destinationProvider, receiverDeployment.contract.target, "destination receiver"),
        codeCheck(destinationProvider, applicationDeployment.contract.target, "destination application"),
        codeCheck(sourceProvider, adapterDeployment.contract.target, "source adapter")
    ]);
    const evidence = {
        schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(),
        profile: CONFIG.profile, claimScope: CONFIG.claimScope, trustStatement: CONFIG.trustStatement,
        source: { chainId: CONFIG.source.chainId, router: routerStatus, sourceStack,
            adapter: adapterCode, balanceBeforeWei: sourceBalance.toString() },
        destination: { chainId: CONFIG.destination.chainId, receiver: receiverCode,
            application: applicationCode,
            minimumConfirmations: CONFIG.destination.minimumConfirmations,
            balanceBeforeWei: destinationBalance.toString() },
        adapterId, reporters, reporterThreshold: CONFIG.reporterThreshold,
        transactions: {
            ...sourceStackTransactions,
            receiverDeployment: await receiptSummary(destinationProvider, receiverDeployment.receipt),
            destinationApplicationDeployment: await receiptSummary(destinationProvider, applicationDeployment.receipt),
            adapterDeployment: await receiptSummary(sourceProvider, adapterDeployment.receipt),
            receiverBinding: await receiptSummary(destinationProvider, bindReceipt),
            routerAuthorization: await receiptSummary(sourceProvider, authorizeReceipt)
        },
        status: "DEPLOYED_AND_BOUND"
    };
    fs.writeFileSync(path.join(outputDir, "deployment-evidence.json"), JSON.stringify(evidence, null, 2));
    const deploymentDir = path.join(ROOT, "deployments", "e2c");
    fs.mkdirSync(deploymentDir, { recursive: true });
    fs.writeFileSync(path.join(deploymentDir, "baseSepolia-ethereumSepolia-attested.json"),
        JSON.stringify(evidence, null, 2));
    console.log(`E2C deployment evidence written to ${outputDir}`);
}

main().catch(error => {
    const detail = error.shortMessage || error.message || error.code || String(error);
    console.error(`E2C profile deployment failed: ${detail}`);
    if (error.cause?.message) console.error(`  Cause: ${error.cause.message}`);
    process.exitCode = 1;
});
