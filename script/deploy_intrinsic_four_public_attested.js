"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "intrinsic-four-public-attested-base-ethereum-v1.json");
function loadArtifacts() {
    return {
        registry: require("../artifacts/contracts/IntrinsicFourTrustRegistryV1.sol/IntrinsicFourTrustRegistryV1.json"),
        router: require("../artifacts/contracts/IntrinsicFourCandidateRouterV1.sol/IntrinsicFourCandidateRouterV1.json"),
        adapter: require("../artifacts/contracts/CanonicalAttestedSourceAdapter.sol/CanonicalAttestedSourceAdapter.json"),
        receiver: require("../artifacts/contracts/CanonicalDestinationReceiver.sol/CanonicalDestinationReceiver.json"),
        application: require("../artifacts/contracts/CanonicalDestinationApplication.sol/CanonicalDestinationApplication.json"),
        reverter: require("../artifacts/contracts/mocks/CanonicalRevertingDestinationTarget.sol/CanonicalRevertingDestinationTarget.json"),
    };
}

function parseArgs(argv) {
    const options = { config: DEFAULT_CONFIG, runId: null, send: false, deployCurrent: false };
    for (let index = 0; index < argv.length; index++) {
        if (argv[index] === "--config") options.config = path.resolve(argv[++index]);
        else if (argv[index] === "--run-id") options.runId = argv[++index];
        else if (argv[index] === "--send") options.send = true;
        else if (argv[index] === "--deploy-current") options.deployCurrent = true;
        else throw new Error(`Unknown argument: ${argv[index]}`);
    }
    if (options.send !== options.deployCurrent) throw new Error("Paid deployment requires --send and --deploy-current together");
    return options;
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function writeJson(file, value) {
    fs.writeFileSync(file, JSON.stringify(value,
        (_, item) => typeof item === "bigint" ? item.toString() : item, 2) + "\n");
}
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function safeRunId(value) {
    if (!value || !/^[A-Za-z0-9._-]+$/.test(value)) throw new Error("A fresh safe --run-id is required");
    return value;
}
function provider(url, chainId) {
    const request = new ethers.FetchRequest(url); request.timeout = 20_000;
    return new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
}
function reporterAddresses(config) {
    const fromEnvironment = (process.env.E2C_REPORTER_ADDRESSES || "").split(",")
        .map(value => value.trim()).filter(Boolean);
    const values = fromEnvironment.length ? fromEnvironment : (readJson(path.resolve(ROOT, config.reporterFile)).wallets || [])
        .map(wallet => wallet.address);
    const normalized = [...new Set(values.map(value => ethers.getAddress(value)))];
    if (normalized.length < config.reporterThreshold) throw new Error("Insufficient configured reporter addresses");
    return normalized;
}
async function requireCode(rpc, address, label) {
    const code = await rpc.getCode(address);
    if (!ethers.isAddress(address) || code === "0x") throw new Error(`${label}: missing bytecode at ${address}`);
    return ethers.keccak256(code);
}
async function receiptRecord(rpc, receipt) {
    const block = await rpc.getBlock(receipt.blockNumber);
    return { transactionHash: receipt.hash, status: Number(receipt.status), blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash, blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed, gasPriceWei: receipt.gasPrice || 0n,
        costWei: receipt.gasUsed * (receipt.gasPrice || 0n) };
}
async function deploy(factory, args, label) {
    console.log(`Deploying ${label}...`);
    const contract = await factory.deploy(...args);
    console.log(`  submitted ${contract.deploymentTransaction().hash}`);
    await contract.waitForDeployment();
    const receipt = await contract.deploymentTransaction().wait(1);
    if (!receipt || Number(receipt.status) !== 1) throw new Error(`${label} deployment failed`);
    return { contract, receipt };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const config = readJson(options.config);
    if (config.profile !== "intrinsic-four-trust-v1-threshold-attested-public-v1") throw new Error("Wrong attested profile");
    const sourceStackFile = path.resolve(ROOT, config.sourceStackDeployment);
    if (!fs.existsSync(sourceStackFile)) throw new Error(`Deploy the current intrinsic-four source stack first: ${sourceStackFile}`);
    const sourceStack = readJson(sourceStackFile);
    if (sourceStack.actor?.parameterCount !== 21_000 || sourceStack.actor?.actionCoordinates !== 4
        || sourceStack.source?.chainId !== config.source.chainId || sourceStack.destination?.chainId !== config.destination.chainId) {
        throw new Error("Source stack is not the current intrinsic-four Trust V1 deployment");
    }
    const required = [config.source.rpcEnv, config.destination.rpcEnv, "MY_PRIVATE_KEY"];
    const missing = required.filter(name => !process.env[name]);
    if (missing.length) throw new Error(`Missing .env values: ${missing.join(", ")}`);
    const reporters = reporterAddresses(config);
    const sourceProvider = provider(process.env[config.source.rpcEnv], config.source.chainId);
    const destinationProvider = provider(process.env[config.destination.rpcEnv], config.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationProvider);
    const [sourceNetwork, destinationNetwork, sourceBalance, destinationBalance] = await Promise.all([
        sourceProvider.getNetwork(), destinationProvider.getNetwork(), sourceProvider.getBalance(sourceSigner.address),
        destinationProvider.getBalance(destinationSigner.address),
    ]);
    if (Number(sourceNetwork.chainId) !== config.source.chainId || Number(destinationNetwork.chainId) !== config.destination.chainId) {
        throw new Error("RPC chain mismatch");
    }
    const registryAddress = sourceStack.source.registry; const routerAddress = sourceStack.source.router;
    await Promise.all([requireCode(sourceProvider, registryAddress, "Trust V3 registry"),
        requireCode(sourceProvider, routerAddress, "Trust V3 router")]);
    const ARTIFACTS = loadArtifacts();
    const registry = new ethers.Contract(registryAddress, ARTIFACTS.registry.abi, sourceSigner);
    const router = new ethers.Contract(routerAddress, ARTIFACTS.router.abi, sourceSigner);
    const bindingChecks = {
        routerRegistry: (await router.registry()).toLowerCase() === registryAddress.toLowerCase(),
        modelRoot: (await registry.authorizedModelRoots(sourceStack.actor.canonicalModelCommitment)) === sourceStack.actor.modelNeuronRoot,
        modelBinding: (await registry.authorizedModelBindings(sourceStack.actor.canonicalModelCommitment)) === sourceStack.actor.modelBindingHash,
    };
    if (Object.values(bindingChecks).some(value => !value)) throw new Error("Current source stack binding mismatch");
    console.log("CHARON intrinsic-four Trust V1 threshold-attested provider deployment preflight");
    console.log(`  Path:        ${config.source.network} -> ${config.destination.network}`);
    console.log(`  Actor:       seed=${sourceStack.actor.algorithmSeed}; 21,000 parameters; 4D intrinsic action`);
    console.log(`  Registry:    ${registryAddress}`);
    console.log(`  Router:      ${routerAddress}`);
    console.log(`  Reporters:   ${reporters.length}; threshold=${config.reporterThreshold}`);
    console.log(`  Finality:    ${config.destination.minimumConfirmations} destination confirmations`);
    console.log(`  Balances:    ${ethers.formatEther(sourceBalance)} source; ${ethers.formatEther(destinationBalance)} destination ETH`);
    console.log("  Trust scope: fixed reporter quorum; not a destination light client");
    if (!options.send) {
        console.log("Preflight passed. No transaction was sent (add --send --deploy-current and a fresh --run-id).");
        return;
    }
    const runId = safeRunId(options.runId);
    const outputDir = path.join(ROOT, "evidence", "intrinsic-four-public-deployment", runId);
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const receiver = await deploy(new ethers.ContractFactory(ARTIFACTS.receiver.abi, ARTIFACTS.receiver.bytecode, destinationSigner),
        [config.source.chainId, reporters, config.reporterThreshold], "CanonicalDestinationReceiver");
    const application = await deploy(new ethers.ContractFactory(ARTIFACTS.application.abi, ARTIFACTS.application.bytecode, destinationSigner),
        [receiver.contract.target], "CanonicalDestinationApplication");
    const reverter = await deploy(new ethers.ContractFactory(ARTIFACTS.reverter.abi, ARTIFACTS.reverter.bytecode, destinationSigner),
        [], "CanonicalRevertingDestinationTarget");
    const adapter = await deploy(new ethers.ContractFactory(ARTIFACTS.adapter.abi, ARTIFACTS.adapter.bytecode, sourceSigner),
        [routerAddress, config.destination.chainId, receiver.contract.target, reporters,
            config.reporterThreshold, config.destination.minimumConfirmations], "CanonicalAttestedSourceAdapter");
    const bindReceipt = await (await receiver.contract.bindSourceAdapter(adapter.contract.target)).wait(1);
    const adapterId = ethers.id(config.adapterIdLabel);
    const authorizeReceipt = await (await router.authorizeAdapter(adapterId, adapter.contract.target)).wait(1);
    const deployment = {
        schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(), profile: config.profile,
        config: { path: path.relative(ROOT, options.config).replace(/\\/g, "/"), sha256: sha256File(options.config) },
        sourceStack: { path: config.sourceStackDeployment, sha256: sha256File(sourceStackFile) },
        actor: sourceStack.actor, proofMigration: sourceStack.proofMigration,
        source: { network: config.source.network, chainId: config.source.chainId, signer: sourceSigner.address,
            verifier: sourceStack.source.verifier, registry: registryAddress, router: routerAddress,
            adapter: adapter.contract.target, adapterId },
        destination: { network: config.destination.network, chainId: config.destination.chainId,
            receiver: receiver.contract.target, application: application.contract.target,
            revertingTarget: reverter.contract.target },
        attestation: { reporters, threshold: config.reporterThreshold,
            minimumConfirmations: config.destination.minimumConfirmations },
        bindingChecks,
        transactions: {
            receiverDeployment: await receiptRecord(destinationProvider, receiver.receipt),
            applicationDeployment: await receiptRecord(destinationProvider, application.receipt),
            revertingTargetDeployment: await receiptRecord(destinationProvider, reverter.receipt),
            adapterDeployment: await receiptRecord(sourceProvider, adapter.receipt),
            receiverBinding: await receiptRecord(destinationProvider, bindReceipt),
            routerAuthorization: await receiptRecord(sourceProvider, authorizeReceipt),
        },
        claimScope: config.claimScope,
        status: "INTRINSIC_FOUR_V1_THRESHOLD_ATTESTED_PROVIDER_DEPLOYED_AND_BOUND",
    };
    writeJson(path.join(outputDir, "deployment-evidence.json"), deployment);
    const deploymentFile = path.resolve(ROOT, config.deploymentOutput);
    fs.mkdirSync(path.dirname(deploymentFile), { recursive: true });
    if (fs.existsSync(deploymentFile)) throw new Error(`Refusing to overwrite versioned deployment ${deploymentFile}`);
    writeJson(deploymentFile, deployment);
    console.log(`Intrinsic-four attested deployment evidence written to ${outputDir}`);
    console.log(`  Adapter:     ${adapter.contract.target}`);
    console.log(`  Receiver:    ${receiver.contract.target}`);
    console.log(`  Application: ${application.contract.target}`);
    console.log(`  Reverter:    ${reverter.contract.target}`);
}

main().catch(error => {
    console.error(`Intrinsic-four attested deployment failed: ${error.shortMessage || error.message || String(error)}`);
    if (error.stack) console.error(error.stack);
    process.exitCode = 1;
});
