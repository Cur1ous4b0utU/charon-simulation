"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs",
    "e4b-hyperlane-base-ethereum-sepolia-atomic-ack.json");
const RouterArtifact = require("../artifacts/contracts/CanonicalCandidateRouter.sol/CanonicalCandidateRouter.json");
const InferenceArtifact = require("../artifacts/contracts/FixedPointInferenceVerifier.sol/FixedPointInferenceVerifier.json");
const PolicyArtifact = require("../artifacts/contracts/FixedPointPolicyVerifier.sol/FixedPointPolicyVerifier.json");
const RegistryArtifact = require("../artifacts/contracts/OptimisticInferenceRegistryV2.sol/OptimisticInferenceRegistryV2.json");
const AdapterArtifact = require("../artifacts/contracts/CanonicalHyperlaneAdapter.sol/CanonicalHyperlaneAdapter.json");
const DestinationArtifact = require("../artifacts/contracts/CanonicalHyperlaneDestination.sol/CanonicalHyperlaneDestination.json");
const E1B_EVIDENCE_PATH = path.join(ROOT, "evidence", "e2e-e1b",
    "e1b-revision2-local-canonical-01", "evidence.json");
const MailboxAbi = [
    "function localDomain() view returns (uint32)",
    "function quoteDispatch(uint32,bytes32,bytes) view returns (uint256)",
    "function quoteDispatch(uint32,bytes32,bytes,bytes) view returns (uint256)",
];

function parseArgs(argv) {
    const options = { send: false, deployCurrent: false, runId: null,
        config: DEFAULT_CONFIG, sourceFundingEth: null, destinationFundingEth: null };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--send") options.send = true;
        else if (argv[i] === "--deploy-current") options.deployCurrent = true;
        else if (argv[i] === "--run-id") options.runId = argv[++i];
        else if (argv[i] === "--config") options.config = path.resolve(argv[++i]);
        else if (argv[i] === "--source-funding-eth") options.sourceFundingEth = argv[++i];
        else if (argv[i] === "--destination-funding-eth") options.destinationFundingEth = argv[++i];
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (options.send !== options.deployCurrent) {
        throw new Error("Paid deployment requires both --send and --deploy-current");
    }
    return options;
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function writeJson(file, value) {
    fs.writeFileSync(file, JSON.stringify(value,
        (_, item) => typeof item === "bigint" ? item.toString() : item, 2) + "\n");
}
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function addressBytes32(address) { return ethers.zeroPadValue(address, 32); }
function hookMetadata(gasLimit, refundAddress) {
    return ethers.solidityPacked(["uint16", "uint256", "uint256", "address"],
        [1, 0, gasLimit, refundAddress]);
}
function safeId(value) {
    if (!value) return null;
    const safe = value.replace(/[^a-zA-Z0-9_-]/g, "_");
    if (!safe) throw new Error("Run ID must contain a safe character");
    return safe;
}
function rpcProvider(url, chainId) {
    const request = new ethers.FetchRequest(url); request.timeout = 20_000;
    return new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
}
async function codeHash(provider, address, label) {
    if (!ethers.isAddress(address)) throw new Error(`${label}: invalid address ${address}`);
    const code = await provider.getCode(address);
    if (code === "0x") throw new Error(`${label}: no bytecode at ${address}`);
    return ethers.keccak256(code);
}
async function receiptSummary(provider, receipt) {
    const block = await provider.getBlock(receipt.blockNumber);
    return { transactionHash: receipt.hash, status: Number(receipt.status),
        blockNumber: receipt.blockNumber, blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed, gasPriceWei: receipt.gasPrice || 0n,
        costWei: receipt.gasUsed * (receipt.gasPrice || 0n) };
}
async function deploy(factory, args, label) {
    console.log(`Deploying ${label}...`);
    const contract = await factory.deploy(...args);
    console.log(`  submitted ${contract.deploymentTransaction().hash}`);
    await contract.waitForDeployment();
    const receipt = await contract.deploymentTransaction().wait(1);
    if (Number(receipt.status) !== 1) throw new Error(`${label} deployment reverted`);
    return { contract, receipt };
}
function writeChecksums(directory, runId) {
    const files = fs.readdirSync(directory).filter(name => name !== "SHA256SUMS.json")
        .map(name => path.join(directory, name)).filter(file => fs.statSync(file).isFile());
    writeJson(path.join(directory, "SHA256SUMS.json"), { schemaVersion: 1, runId,
        createdAtUtc: new Date().toISOString(), files: files.sort().map(file => ({
            path: path.basename(file), bytes: fs.statSync(file).size, sha256: sha256File(file),
        })) });
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const config = readJson(options.config);
    if (!Number.isInteger(config.forwardGasLimit) || config.forwardGasLimit < 100_000
        || !Number.isInteger(config.acknowledgementGasLimit)
        || config.acknowledgementGasLimit < 100_000) {
        throw new Error("Profile requires explicit forwardGasLimit and acknowledgementGasLimit");
    }
    const sourceDeploymentPath = config.existingSourceDeployment
        ? path.resolve(ROOT, config.existingSourceDeployment) : null;
    if (sourceDeploymentPath && !fs.existsSync(sourceDeploymentPath)) {
        throw new Error(`Missing source deployment ${sourceDeploymentPath}`);
    }
    const existing = sourceDeploymentPath ? readJson(sourceDeploymentPath) : null;
    let routerAddress = existing?.source?.router?.address || null;
    let registryAddress = existing?.source?.sourceStack?.inferenceRegistry || null;
    const deployFullSourceStack = Boolean(config.deployFullSourceStack);
    if (!deployFullSourceStack && (!routerAddress || !registryAddress)) {
        throw new Error("Profile must provide an existing source deployment or request a full source stack");
    }
    const required = [config.source.rpcEnv, config.destination.rpcEnv, "MY_PRIVATE_KEY"];
    const missing = required.filter(name => !process.env[name]);
    if (missing.length) throw new Error(`Missing .env values: ${missing.join(", ")}`);
    const sourceProvider = rpcProvider(process.env[config.source.rpcEnv], config.source.chainId);
    const destinationProvider = rpcProvider(process.env[config.destination.rpcEnv], config.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationProvider);
    const sourceMailbox = new ethers.Contract(config.source.mailbox, MailboxAbi, sourceProvider);
    const destinationMailbox = new ethers.Contract(config.destination.mailbox, MailboxAbi, destinationProvider);
    const [sourceNetwork, destinationNetwork, sourceBalance, destinationBalance,
        sourceMailboxHash, destinationMailboxHash,
        actualSourceDomain, actualDestinationDomain] = await Promise.all([
        sourceProvider.getNetwork(), destinationProvider.getNetwork(),
        sourceProvider.getBalance(sourceSigner.address), destinationProvider.getBalance(destinationSigner.address),
        codeHash(sourceProvider, config.source.mailbox, "source Hyperlane Mailbox"),
        codeHash(destinationProvider, config.destination.mailbox, "destination Hyperlane Mailbox"),
        sourceMailbox.localDomain(), destinationMailbox.localDomain(),
    ]);
    if (Number(sourceNetwork.chainId) !== config.source.chainId
        || Number(destinationNetwork.chainId) !== config.destination.chainId
        || Number(actualSourceDomain) !== config.source.domain
        || Number(actualDestinationDomain) !== config.destination.domain) {
        throw new Error("Configured chain/domain does not match RPC or Hyperlane Mailbox");
    }
    let router = null;
    let routerHash = null;
    if (!deployFullSourceStack) {
        routerHash = await codeHash(sourceProvider, routerAddress, "canonical source router");
        router = new ethers.Contract(routerAddress, RouterArtifact.abi, sourceSigner);
        const routerOwner = await router.owner();
        if (routerOwner.toLowerCase() !== sourceSigner.address.toLowerCase()) {
            throw new Error(`Router owner ${routerOwner} does not match signer ${sourceSigner.address}`);
        }
    }
    const sourceFunding = ethers.parseEther(options.sourceFundingEth || config.defaultSourceFundingEth);
    const destinationFunding = ethers.parseEther(options.destinationFundingEth || config.defaultDestinationFundingEth);
    const coder = ethers.AbiCoder.defaultAbiCoder();
    const sampleForwardQuote = await sourceMailbox["quoteDispatch(uint32,bytes32,bytes,bytes)"](
        config.destination.domain,
        addressBytes32(destinationSigner.address), coder.encode(["bytes32", "bytes32", "bytes32"],
            [ethers.id("E4B:SAMPLE:MESSAGE"), ethers.id("E4B:SAMPLE:ROUTE"), ethers.id("E4B:SAMPLE:PAYLOAD")]),
        hookMetadata(config.forwardGasLimit, sourceSigner.address));
    const sampleAckQuote = await destinationMailbox["quoteDispatch(uint32,bytes32,bytes,bytes)"](
        config.source.domain,
        addressBytes32(sourceSigner.address), coder.encode(["bytes32", "bytes32", "bytes32", "bytes32"],
            [ethers.id("E4B:SAMPLE:MESSAGE"), ethers.id("E4B:SAMPLE:ROUTE"),
                ethers.id("E4B:SAMPLE:PAYLOAD"), ethers.id("E4B:SAMPLE:RECEIPT")]),
        hookMetadata(config.acknowledgementGasLimit, destinationSigner.address));
    console.log("CHARON E4b Hyperlane provider deployment preflight");
    console.log(`  Path:        ${config.source.network} (${config.source.domain}) -> ${config.destination.network} (${config.destination.domain})`);
    console.log(`  Router:      ${deployFullSourceStack ? "deploy current canonical stack" : routerAddress}`);
    console.log(`  Registry:    ${deployFullSourceStack ? "deploy current canonical stack" : registryAddress}`);
    console.log(`  Mailboxes:   ${config.source.mailbox} -> ${config.destination.mailbox}`);
    console.log(`  Signer:      ${sourceSigner.address}`);
    console.log(`  Balances:    ${ethers.formatEther(sourceBalance)} source; ${ethers.formatEther(destinationBalance)} destination ETH`);
    console.log(`  Prefunding:  ${ethers.formatEther(sourceFunding)} source adapter; ${ethers.formatEther(destinationFunding)} destination ack`);
    console.log(`  Gas limits:  ${config.forwardGasLimit} forward; ${config.acknowledgementGasLimit} acknowledgement`);
    console.log(`  Quotes now:  ${ethers.formatEther(sampleForwardQuote)} forward; ${ethers.formatEther(sampleAckQuote)} acknowledgement ETH`);
    console.log("  Provider:    Hyperlane Mailbox + relayer, independent of CHARON 2-of-3 reporters");
    if (!options.send) {
        console.log("Preflight passed. No transaction was sent (add --send --deploy-current and a fresh --run-id).");
        return;
    }
    const runId = safeId(options.runId);
    if (!runId) throw new Error("Paid deployment requires a fresh --run-id");
    const outputDir = path.join(ROOT, "evidence", "e4b-deployment", runId);
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    if (sourceBalance <= sourceFunding || destinationBalance <= destinationFunding) {
        throw new Error("Signer balance is insufficient for prefunding plus deployment gas");
    }
    if (sourceFunding < sampleForwardQuote || destinationFunding < sampleAckQuote) {
        throw new Error("Configured prefunding is below the current Hyperlane quote");
    }

    const sourceStack = {};
    const sourceStackTransactions = {};
    if (deployFullSourceStack) {
        if (!fs.existsSync(E1B_EVIDENCE_PATH)) throw new Error(`Missing E1B evidence ${E1B_EVIDENCE_PATH}`);
        const e1b = readJson(E1B_EVIDENCE_PATH);
        const modelCommitment = `0x${e1b.source.modelCommitmentSha256.replace(/^0x/, "")}`;
        const inferenceDeployment = await deploy(new ethers.ContractFactory(
            InferenceArtifact.abi, InferenceArtifact.bytecode, sourceSigner), [],
        "FixedPointInferenceVerifier");
        const policyDeployment = await deploy(new ethers.ContractFactory(
            PolicyArtifact.abi, PolicyArtifact.bytecode, sourceSigner), [],
        "FixedPointPolicyVerifier");
        const registryDeployment = await deploy(new ethers.ContractFactory(
            RegistryArtifact.abi, RegistryArtifact.bytecode, sourceSigner),
        [inferenceDeployment.contract.target, policyDeployment.contract.target,
            ethers.parseEther("0.01"), ethers.parseEther("0.001"), 300, 20],
        "OptimisticInferenceRegistryV2");
        const routerDeployment = await deploy(new ethers.ContractFactory(
            RouterArtifact.abi, RouterArtifact.bytecode, sourceSigner),
        [registryDeployment.contract.target], "CanonicalCandidateRouter");
        const modelAuthorizationReceipt = await (await registryDeployment.contract.authorizeModel(
            modelCommitment, e1b.commitments.modelNeuronRoot)).wait(1);
        registryAddress = registryDeployment.contract.target;
        routerAddress = routerDeployment.contract.target;
        router = routerDeployment.contract;
        routerHash = await codeHash(sourceProvider, routerAddress, "deployed source router");
        Object.assign(sourceStack, { inferenceVerifier: inferenceDeployment.contract.target,
            policyVerifier: policyDeployment.contract.target, inferenceRegistry: registryAddress,
            router: routerAddress, modelCommitment,
            modelNeuronRoot: e1b.commitments.modelNeuronRoot,
            challengeBlocks: 300, proposerBondWei: ethers.parseEther("0.01"),
            challengerBondWei: ethers.parseEther("0.001") });
        Object.assign(sourceStackTransactions, {
            inferenceDeployment: await receiptSummary(sourceProvider, inferenceDeployment.receipt),
            policyDeployment: await receiptSummary(sourceProvider, policyDeployment.receipt),
            registryDeployment: await receiptSummary(sourceProvider, registryDeployment.receipt),
            routerDeployment: await receiptSummary(sourceProvider, routerDeployment.receipt),
            modelAuthorization: await receiptSummary(sourceProvider, modelAuthorizationReceipt),
        });
    } else {
        Object.assign(sourceStack, existing.source.sourceStack);
    }

    const destinationDeployment = await deploy(new ethers.ContractFactory(
        DestinationArtifact.abi, DestinationArtifact.bytecode, destinationSigner),
    [config.destination.mailbox, config.source.domain], "CanonicalHyperlaneDestination");
    const adapterDeployment = await deploy(new ethers.ContractFactory(
        AdapterArtifact.abi, AdapterArtifact.bytecode, sourceSigner),
    [routerAddress, config.source.mailbox, config.destination.domain,
        addressBytes32(destinationDeployment.contract.target)], "CanonicalHyperlaneAdapter");
    const bindReceipt = await (await destinationDeployment.contract.bindSourceAdapter(
        addressBytes32(adapterDeployment.contract.target))).wait(1);
    const adapterId = ethers.id(config.adapterIdLabel);
    const authorizeReceipt = await (await router.authorizeAdapter(
        adapterId, adapterDeployment.contract.target)).wait(1);
    const sourceFundingReceipt = await (await sourceSigner.sendTransaction({
        to: adapterDeployment.contract.target, value: sourceFunding })).wait(1);
    const destinationFundingReceipt = await (await destinationSigner.sendTransaction({
        to: destinationDeployment.contract.target, value: destinationFunding })).wait(1);
    const evidence = {
        schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(),
        profile: config.profile, claimScope: config.claimScope, trustStatement: config.trustStatement,
        deliveryGasLimits: { forward: config.forwardGasLimit,
            acknowledgement: config.acknowledgementGasLimit },
        config: { path: path.relative(ROOT, options.config).replace(/\\/g, "/"),
            sha256: sha256File(options.config) },
        source: { network: config.source.network, chainId: config.source.chainId,
            domain: config.source.domain, mailbox: config.source.mailbox,
            mailboxCodeHash: sourceMailboxHash, signer: sourceSigner.address,
            balanceBeforeWei: sourceBalance, registry: registryAddress,
            router: routerAddress, routerCodeHash: routerHash,
            sourceStack,
            adapter: adapterDeployment.contract.target, adapterId,
            prefundingWei: sourceFunding },
        destination: { network: config.destination.network, chainId: config.destination.chainId,
            domain: config.destination.domain, mailbox: config.destination.mailbox,
            mailboxCodeHash: destinationMailboxHash,
            receiver: destinationDeployment.contract.target, prefundingWei: destinationFunding },
        transactions: {
            ...sourceStackTransactions,
            destinationDeployment: await receiptSummary(destinationProvider, destinationDeployment.receipt),
            adapterDeployment: await receiptSummary(sourceProvider, adapterDeployment.receipt),
            destinationBinding: await receiptSummary(destinationProvider, bindReceipt),
            routerAuthorization: await receiptSummary(sourceProvider, authorizeReceipt),
            sourcePrefunding: await receiptSummary(sourceProvider, sourceFundingReceipt),
            destinationPrefunding: await receiptSummary(destinationProvider, destinationFundingReceipt),
        },
        checks: {
            routerAdapterBinding: (await router.authorizedAdapters(adapterId)).toLowerCase()
                === adapterDeployment.contract.target.toLowerCase(),
            destinationSourceBinding: (await destinationDeployment.contract.sourceAdapter()).toLowerCase()
                === addressBytes32(adapterDeployment.contract.target).toLowerCase(),
            sourceMailboxDomain: Number(await adapterDeployment.contract.sourceDomain()),
            destinationMailboxDomain: Number(await destinationDeployment.contract.destinationDomain()),
        },
        status: "DEPLOYED_FUNDED_AND_BOUND",
    };
    writeJson(path.join(outputDir, "deployment-evidence.json"), evidence);
    writeChecksums(outputDir, runId);
    const deploymentFile = config.deploymentOutput
        ? path.resolve(ROOT, config.deploymentOutput)
        : path.join(ROOT, "deployments", "e4b",
            `${config.source.network}-${config.destination.network}-hyperlane.json`);
    fs.mkdirSync(path.dirname(deploymentFile), { recursive: true });
    writeJson(deploymentFile, evidence);
    console.log(`E4b Hyperlane deployment evidence written to ${outputDir}`);
    console.log(`  Adapter:     ${adapterDeployment.contract.target}`);
    console.log(`  Destination: ${destinationDeployment.contract.target}`);
    console.log(`  Deployment:  ${deploymentFile}`);
}

main().catch(error => {
    console.error(`E4b Hyperlane deployment failed: ${error.shortMessage || error.message || error.code || String(error)}`);
    if (error.cause) console.error(`  Cause: ${error.cause.message || error.cause}`);
    if (Array.isArray(error.errors)) {
        for (const nested of error.errors) console.error(`  Nested: ${nested.message || nested}`);
    }
    process.exitCode = 1;
});
