"use strict";

/** Resume the recoverable e2c-full-stack-deployment-01 without redeploying source contracts. */
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");
const PROFILE = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "e2c-base-ethereum-sepolia-attested.json"), "utf8"));
const RegistryArtifact = require("../artifacts/contracts/OptimisticInferenceRegistryV2.sol/OptimisticInferenceRegistryV2.json");
const RouterArtifact = require("../artifacts/contracts/CanonicalCandidateRouter.sol/CanonicalCandidateRouter.json");
const ReceiverArtifact = require("../artifacts/contracts/CanonicalDestinationReceiver.sol/CanonicalDestinationReceiver.json");
const ApplicationArtifact = require("../artifacts/contracts/CanonicalDestinationApplication.sol/CanonicalDestinationApplication.json");
const AdapterArtifact = require("../artifacts/contracts/CanonicalAttestedSourceAdapter.sol/CanonicalAttestedSourceAdapter.json");

function parseArgs(argv) {
    const options = { send: false, runId: "e2c-full-stack-deployment-01" };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--send") options.send = true;
        else if (argv[i] === "--run-id") options.runId = argv[++i];
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(options.runId)) throw new Error("Invalid run ID");
    return options;
}

function rpcProvider(url, chainId) {
    const request = new ethers.FetchRequest(url); request.timeout = 15_000;
    return new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function writeJson(file, value) {
    fs.writeFileSync(file, JSON.stringify(value,
        (_, item) => typeof item === "bigint" ? item.toString() : item, 2) + "\n");
}

function loadReporterMaterial() {
    const raw = process.env[PROFILE.reporterAddressesEnv] || "";
    let addresses = raw.split(",").map(value => value.trim()).filter(Boolean);
    if (!addresses.length) {
        const file = path.resolve(process.env.E2C_REPORTER_FILE
            || path.join(ROOT, ".run", "e2c-reporters.local.json"));
        if (!fs.existsSync(file)) throw new Error("Missing local reporter file");
        addresses = (readJson(file).wallets || []).map(wallet => wallet.address);
    }
    addresses = addresses.map(address => {
        if (!ethers.isAddress(address)) throw new Error(`Invalid reporter address: ${address}`);
        return ethers.getAddress(address);
    });
    if (addresses.length < PROFILE.reporterThreshold
        || new Set(addresses.map(address => address.toLowerCase())).size !== addresses.length) {
        throw new Error("Reporter set does not satisfy the configured threshold/uniqueness rules");
    }
    return addresses;
}

async function receiptSummary(provider, hash) {
    const receipt = typeof hash === "string" ? await provider.getTransactionReceipt(hash) : hash;
    if (!receipt || Number(receipt.status) !== 1) throw new Error(`Missing successful receipt: ${hash}`);
    let block = null;
    for (let attempt = 0; attempt < 8 && !block; attempt++) {
        block = await provider.getBlock(receipt.blockNumber);
        if (!block) await new Promise(resolve => setTimeout(resolve, 1000));
    }
    return { transactionHash: receipt.hash, status: Number(receipt.status),
        blockNumber: receipt.blockNumber, blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed.toString(), gasPriceWei: (receipt.gasPrice || 0n).toString(),
        costWei: (receipt.gasUsed * (receipt.gasPrice || 0n)).toString(),
        contractAddress: receipt.contractAddress };
}

async function ensurePendingReceipt(provider, stage) {
    if (!stage?.transactionHash) return null;
    let receipt = await provider.getTransactionReceipt(stage.transactionHash);
    if (!receipt) receipt = await provider.waitForTransaction(stage.transactionHash, 1, 180_000);
    if (!receipt) throw new Error(`Pending transaction timeout: ${stage.transactionHash}`);
    if (Number(receipt.status) !== 1) throw new Error(`Checkpointed transaction reverted: ${stage.transactionHash}`);
    return receipt;
}

async function ensureDeployment({ name, checkpoint, save, provider, factory, args }) {
    const existing = checkpoint.stages[name];
    if (existing?.address && await provider.getCode(existing.address) !== "0x") {
        console.log(`${name}: already deployed ${existing.address}`);
        return new ethers.Contract(existing.address, factory.interface, factory.runner);
    }
    if (existing?.transactionHash) {
        const receipt = await ensurePendingReceipt(provider, existing);
        if (!receipt.contractAddress) throw new Error(`${name}: receipt has no contract address`);
        checkpoint.stages[name] = { status: "CONFIRMED", address: receipt.contractAddress,
            transactionHash: receipt.hash, receipt: await receiptSummary(provider, receipt) };
        save();
        console.log(`${name}: recovered ${receipt.contractAddress}`);
        return new ethers.Contract(receipt.contractAddress, factory.interface, factory.runner);
    }
    console.log(`Deploying ${name}...`);
    const contract = await factory.deploy(...args);
    const tx = contract.deploymentTransaction();
    checkpoint.stages[name] = { status: "SUBMITTED", transactionHash: tx.hash };
    save();
    console.log(`  submitted ${tx.hash}`);
    const receipt = await tx.wait(1);
    if (Number(receipt.status) !== 1) throw new Error(`${name} deployment reverted`);
    checkpoint.stages[name] = { status: "CONFIRMED", address: receipt.contractAddress,
        transactionHash: receipt.hash, receipt: await receiptSummary(provider, receipt) };
    save();
    return new ethers.Contract(receipt.contractAddress, factory.interface, factory.runner);
}

async function ensureCall({ name, checkpoint, save, provider, satisfied, send }) {
    if (await satisfied()) {
        const existing = checkpoint.stages[name];
        if (existing?.transactionHash) {
            const receipt = await ensurePendingReceipt(provider, existing);
            checkpoint.stages[name] = { status: "CONFIRMED", transactionHash: receipt.hash,
                receipt: await receiptSummary(provider, receipt) };
        } else if (!existing) checkpoint.stages[name] = { status: "ALREADY_SATISFIED" };
        save(); console.log(`${name}: already satisfied`); return;
    }
    const existing = checkpoint.stages[name];
    if (existing?.transactionHash) {
        const receipt = await ensurePendingReceipt(provider, existing);
        checkpoint.stages[name] = { status: "CONFIRMED", transactionHash: receipt.hash,
            receipt: await receiptSummary(provider, receipt) };
        save();
        if (!await satisfied()) throw new Error(`${name}: transaction confirmed but invariant is false`);
        console.log(`${name}: recovered ${receipt.hash}`); return;
    }
    const tx = await send();
    checkpoint.stages[name] = { status: "SUBMITTED", transactionHash: tx.hash };
    save(); console.log(`${name}: submitted ${tx.hash}`);
    const receipt = await tx.wait(1);
    if (Number(receipt.status) !== 1) throw new Error(`${name} reverted`);
    checkpoint.stages[name] = { status: "CONFIRMED", transactionHash: receipt.hash,
        receipt: await receiptSummary(provider, receipt) };
    save();
    if (!await satisfied()) throw new Error(`${name}: postcondition is false`);
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    for (const name of [PROFILE.source.rpcEnv, PROFILE.destination.rpcEnv, "MY_PRIVATE_KEY"]) {
        if (!process.env[name]) throw new Error(`Missing .env value: ${name}`);
    }
    const outputDir = path.join(ROOT, "evidence", "e2c-deployment", options.runId);
    const diagnosisFile = path.join(outputDir, "source-diagnosis.json");
    const recoveryFile = path.join(outputDir, "recovery-input.json");
    if (!fs.existsSync(diagnosisFile) || !fs.existsSync(recoveryFile)) {
        throw new Error(`Missing diagnosis/recovery material in ${outputDir}`);
    }
    const diagnosis = readJson(diagnosisFile); const recovery = readJson(recoveryFile);
    if (diagnosis.decision !== "SOURCE_DEPLOYMENTS_RECOVERABLE_AUTHORIZE_MODEL_CAN_RESUME") {
        throw new Error(`Diagnosis does not authorize resume: ${diagnosis.decision}`);
    }
    const reporters = loadReporterMaterial();
    const sourceProvider = rpcProvider(process.env[PROFILE.source.rpcEnv], PROFILE.source.chainId);
    const destinationProvider = rpcProvider(process.env[PROFILE.destination.rpcEnv], PROFILE.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationProvider);
    const registryAddress = diagnosis.recovered.registryDeployment.contractAddress;
    const routerAddress = diagnosis.recovered.routerDeployment.contractAddress;
    const registry = new ethers.Contract(registryAddress, RegistryArtifact.abi, sourceSigner);
    const router = new ethers.Contract(routerAddress, RouterArtifact.abi, sourceSigner);
    if ((await registry.owner()).toLowerCase() !== sourceSigner.address.toLowerCase()
        || (await router.owner()).toLowerCase() !== sourceSigner.address.toLowerCase()
        || (await router.inferenceRegistry()).toLowerCase() !== registryAddress.toLowerCase()) {
        throw new Error("Recovered source ownership/bindings changed since diagnosis");
    }
    const checkpointFile = path.join(outputDir, "deployment-checkpoint.json");
    const checkpoint = fs.existsSync(checkpointFile) ? readJson(checkpointFile) : {
        schemaVersion: 1, runId: options.runId, status: "RECOVERED_SOURCE_STACK",
        createdAtUtc: new Date().toISOString(), stages: {}
    };
    const save = () => { checkpoint.updatedAtUtc = new Date().toISOString(); writeJson(checkpointFile, checkpoint); };
    save();
    const modelCommitment = diagnosis.bindings.modelCommitment;
    const modelRoot = diagnosis.bindings.modelRoot;
    const adapterId = ethers.id(PROFILE.adapterIdLabel);
    console.log(`E2C deployment resume preflight for ${options.runId}`);
    console.log(`  Recovered registry: ${registryAddress}`);
    console.log(`  Recovered router:   ${routerAddress}`);
    console.log(`  Reporters: ${reporters.length}; threshold=${PROFILE.reporterThreshold}`);
    console.log(`  Model authorization static-call: ${diagnosis.staticCall.succeeds ? "PASS" : "FAIL"}`);
    if (!options.send) {
        console.log("Resume preflight passed. No transaction was sent (add --send). ");
        return;
    }
    await ensureCall({ name: "modelAuthorization", checkpoint, save, provider: sourceProvider,
        satisfied: async () => (await registry.authorizedModelRoots(modelCommitment)).toLowerCase() === modelRoot.toLowerCase(),
        send: () => registry.authorizeModel(modelCommitment, modelRoot, { gasLimit: 120_000 }) });

    const receiver = await ensureDeployment({ name: "destinationReceiver", checkpoint, save,
        provider: destinationProvider,
        factory: new ethers.ContractFactory(ReceiverArtifact.abi, ReceiverArtifact.bytecode, destinationSigner),
        args: [PROFILE.source.chainId, reporters, PROFILE.reporterThreshold] });
    const application = await ensureDeployment({ name: "destinationApplication", checkpoint, save,
        provider: destinationProvider,
        factory: new ethers.ContractFactory(ApplicationArtifact.abi, ApplicationArtifact.bytecode, destinationSigner),
        args: [receiver.target] });
    const adapter = await ensureDeployment({ name: "sourceAdapter", checkpoint, save,
        provider: sourceProvider,
        factory: new ethers.ContractFactory(AdapterArtifact.abi, AdapterArtifact.bytecode, sourceSigner),
        args: [routerAddress, PROFILE.destination.chainId, receiver.target, reporters,
            PROFILE.reporterThreshold, PROFILE.destination.minimumConfirmations] });
    await ensureCall({ name: "receiverSourceBinding", checkpoint, save, provider: destinationProvider,
        satisfied: async () => (await receiver.sourceAdapter()).toLowerCase() === adapter.target.toLowerCase(),
        send: () => receiver.bindSourceAdapter(adapter.target, { gasLimit: 120_000 }) });
    await ensureCall({ name: "routerAdapterAuthorization", checkpoint, save, provider: sourceProvider,
        satisfied: async () => (await router.authorizedAdapters(adapterId)).toLowerCase() === adapter.target.toLowerCase(),
        send: () => router.authorizeAdapter(adapterId, adapter.target, { gasLimit: 120_000 }) });

    const originalTransactions = {};
    for (const [name, hash] of Object.entries(recovery.transactions)) {
        originalTransactions[name] = await receiptSummary(sourceProvider, hash);
    }
    const stageTransactions = {};
    for (const [name, stage] of Object.entries(checkpoint.stages)) {
        if (stage.transactionHash) stageTransactions[name] = stage.receipt
            || await receiptSummary(name.startsWith("destination") || name.startsWith("receiver")
                ? destinationProvider : sourceProvider, stage.transactionHash);
    }
    const sourceStack = {
        inferenceVerifier: diagnosis.recovered.inferenceDeployment.contractAddress,
        policyVerifier: diagnosis.recovered.policyDeployment.contractAddress,
        inferenceRegistry: registryAddress, router: routerAddress,
        modelCommitment, modelNeuronRoot: modelRoot, challengeBlocks: 300,
        proposerBondWei: ethers.parseEther("0.01").toString(),
        challengerBondWei: ethers.parseEther("0.001").toString()
    };
    const evidence = { schemaVersion: 1, runId: options.runId,
        createdAtUtc: new Date().toISOString(), profile: PROFILE.profile,
        claimScope: PROFILE.claimScope, trustStatement: PROFILE.trustStatement,
        recovery: { diagnosisFile: path.relative(ROOT, diagnosisFile),
            originalFailureStage: "modelAuthorization", reusedSourceDeployments: true },
        source: { chainId: PROFILE.source.chainId,
            router: { address: routerAddress, deployed: true, codeHash: ethers.keccak256(await sourceProvider.getCode(routerAddress)) },
            sourceStack,
            adapter: { address: adapter.target, deployed: true, codeHash: ethers.keccak256(await sourceProvider.getCode(adapter.target)) } },
        destination: { chainId: PROFILE.destination.chainId,
            receiver: { address: receiver.target, deployed: true, codeHash: ethers.keccak256(await destinationProvider.getCode(receiver.target)) },
            application: { address: application.target, deployed: true, codeHash: ethers.keccak256(await destinationProvider.getCode(application.target)) },
            minimumConfirmations: PROFILE.destination.minimumConfirmations },
        adapterId, reporters, reporterThreshold: PROFILE.reporterThreshold,
        transactions: { ...originalTransactions, ...stageTransactions },
        status: "DEPLOYED_AND_BOUND_RECOVERED"
    };
    writeJson(path.join(outputDir, "deployment-evidence.json"), evidence);
    const deploymentDir = path.join(ROOT, "deployments", "e2c");
    fs.mkdirSync(deploymentDir, { recursive: true });
    writeJson(path.join(deploymentDir, "baseSepolia-ethereumSepolia-attested.json"), evidence);
    checkpoint.status = evidence.status; save();
    console.log(`Recovered E2C deployment evidence written to ${outputDir}`);
    console.log(`  Source adapter: ${adapter.target}`);
    console.log(`  Destination receiver: ${receiver.target}`);
    console.log(`  Destination application: ${application.target}`);
    console.log(`  Status: ${evidence.status}`);
}

main().catch(error => {
    console.error(`E2C deployment resume failed: ${error.shortMessage || error.message || error.code || String(error)}`);
    process.exitCode = 1;
});
