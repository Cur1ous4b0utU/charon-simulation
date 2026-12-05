"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });
const { ethers } = require("ethers");
const { buildModelBinding } = require("./lib/centered-five-trust-v3");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "centered-five-public-hyperlane-base-ethereum-v1.json");
const ARTIFACTS = {
    verifier: require("../artifacts/contracts/CenteredFiveTrustVerifierV3.sol/CenteredFiveTrustVerifierV3.json"),
    registry: require("../artifacts/contracts/CenteredFiveTrustRegistryV3.sol/CenteredFiveTrustRegistryV3.json"),
    router: require("../artifacts/contracts/CenteredFiveCandidateRouterV3.sol/CenteredFiveCandidateRouterV3.json"),
    adapter: require("../artifacts/contracts/CanonicalHyperlaneAdapter.sol/CanonicalHyperlaneAdapter.json"),
    destination: require("../artifacts/contracts/CanonicalHyperlaneDestination.sol/CanonicalHyperlaneDestination.json"),
};
const MAILBOX_ABI = [
    "function localDomain() view returns (uint32)",
    "function quoteDispatch(uint32,bytes32,bytes,bytes) view returns (uint256)",
];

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
function addressBytes32(address) { return ethers.zeroPadValue(address, 32); }
function hookMetadata(gasLimit, refund) {
    return ethers.solidityPacked(["uint16", "uint256", "uint256", "address"], [1, 0, gasLimit, refund]);
}
async function codeHash(rpc, address, label) {
    const code = await rpc.getCode(address);
    if (code === "0x") throw new Error(`${label}: no bytecode at ${address}`);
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
function checksums(directory, runId) {
    const files = fs.readdirSync(directory).filter(name => name !== "SHA256SUMS.json")
        .map(name => path.join(directory, name)).filter(file => fs.statSync(file).isFile()).sort();
    writeJson(path.join(directory, "SHA256SUMS.json"), { schemaVersion: 1, runId,
        createdAtUtc: new Date().toISOString(), files: files.map(file => ({ path: path.basename(file),
            bytes: fs.statSync(file).size, sha256: sha256File(file) })) });
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const config = readJson(options.config);
    if (config.profile !== "centered-five-trust-v3-hyperlane-public-v1") throw new Error("Wrong public profile");
    const modelPath = path.resolve(ROOT, config.actor.fixedModel);
    const e0Path = path.resolve(ROOT, config.actor.e0Audit);
    const scenario3Path = path.resolve(ROOT, config.scenario3.localEvidence);
    const model = readJson(modelPath); const e0 = readJson(e0Path); const scenario3 = readJson(scenario3Path);
    const binding = buildModelBinding(model);
    if (model.parameterCount !== 21_258 || e0.decision !== config.actor.requiredE0Decision
        || scenario3.verifiedProofs !== config.scenario3.requiredVerifiedProofs
        || scenario3.profileId !== "centered-five-geometric-median-fraud-proof-v1"
        || scenario3.registryContract !== "CenteredFiveGeometricMedianFraudProofRegistry"
        || scenario3.modelSize !== config.scenario3.jointParameterCount || scenario3.numBlocks !== 3_921) {
        throw new Error("Centered-five E0/Scenario 3 prerequisite mismatch");
    }
    const required = [config.source.rpcEnv, config.destination.rpcEnv, "MY_PRIVATE_KEY"];
    const missing = required.filter(name => !process.env[name]);
    if (missing.length) throw new Error(`Missing .env values: ${missing.join(", ")}`);
    const sourceProvider = provider(process.env[config.source.rpcEnv], config.source.chainId);
    const destinationProvider = provider(process.env[config.destination.rpcEnv], config.destination.chainId);
    const sourceSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationProvider);
    const sourceMailbox = new ethers.Contract(config.source.mailbox, MAILBOX_ABI, sourceProvider);
    const destinationMailbox = new ethers.Contract(config.destination.mailbox, MAILBOX_ABI, destinationProvider);
    const [sourceNetwork, destinationNetwork, sourceDomain, destinationDomain,
        sourceBalance, destinationBalance, sourceMailboxCodeHash, destinationMailboxCodeHash] = await Promise.all([
        sourceProvider.getNetwork(), destinationProvider.getNetwork(), sourceMailbox.localDomain(), destinationMailbox.localDomain(),
        sourceProvider.getBalance(sourceSigner.address), destinationProvider.getBalance(destinationSigner.address),
        codeHash(sourceProvider, config.source.mailbox, "source Mailbox"),
        codeHash(destinationProvider, config.destination.mailbox, "destination Mailbox"),
    ]);
    if (Number(sourceNetwork.chainId) !== config.source.chainId || Number(destinationNetwork.chainId) !== config.destination.chainId
        || Number(sourceDomain) !== config.source.domain || Number(destinationDomain) !== config.destination.domain) {
        throw new Error("RPC chain or Hyperlane domain mismatch");
    }
    const sourceFunding = ethers.parseEther(config.provider.defaultSourceFundingEther);
    const destinationFunding = ethers.parseEther(config.provider.defaultDestinationFundingEther);
    const coder = ethers.AbiCoder.defaultAbiCoder();
    const forwardBody = coder.encode(["bytes32", "bytes32", "bytes32"],
        [ethers.id("CENTERED5:SAMPLE:MESSAGE"), ethers.id("CENTERED5:SAMPLE:ROUTE"), ethers.id("CENTERED5:SAMPLE:PAYLOAD")]);
    const ackBody = coder.encode(["bytes32", "bytes32", "bytes32", "bytes32"],
        [ethers.id("CENTERED5:SAMPLE:MESSAGE"), ethers.id("CENTERED5:SAMPLE:ROUTE"),
            ethers.id("CENTERED5:SAMPLE:PAYLOAD"), ethers.id("CENTERED5:SAMPLE:RECEIPT")]);
    const [forwardQuote, acknowledgementQuote] = await Promise.all([
        sourceMailbox["quoteDispatch(uint32,bytes32,bytes,bytes)"](config.destination.domain,
            addressBytes32(destinationSigner.address), forwardBody,
            hookMetadata(config.provider.forwardGasLimit, sourceSigner.address)),
        destinationMailbox["quoteDispatch(uint32,bytes32,bytes,bytes)"](config.source.domain,
            addressBytes32(sourceSigner.address), ackBody,
            hookMetadata(config.provider.acknowledgementGasLimit, destinationSigner.address)),
    ]);
    console.log("CHARON centered-five Trust V3 public Hyperlane deployment preflight");
    console.log(`  Path:        ${config.source.network} -> ${config.destination.network}`);
    console.log(`  Actor:       seed=${config.actor.algorithmSeed}; ${model.parameterCount.toLocaleString("en-US")} parameters; 5D centered action`);
    console.log(`  Model:       ${binding.canonicalModelCommitment}`);
    console.log(`  V3 binding:  ${binding.modelBindingHash}`);
    console.log(`  Scenario 3:  ${config.scenario3.jointParameterCount.toLocaleString("en-US")} parameters; ${scenario3.verifiedProofs}/${scenario3.verifiedProofs} local proofs`);
    console.log(`  Signer:      ${sourceSigner.address}`);
    console.log(`  Balances:    ${ethers.formatEther(sourceBalance)} source; ${ethers.formatEther(destinationBalance)} destination ETH`);
    console.log(`  Quotes:      ${ethers.formatEther(forwardQuote)} forward; ${ethers.formatEther(acknowledgementQuote)} acknowledgement ETH`);
    console.log("  Isolation:   no actor-351 deployment or historical 4D registry is reusable");
    if (!options.send) {
        console.log("Preflight passed. No transaction was sent (add --send --deploy-current and a fresh --run-id).");
        return;
    }
    const runId = safeRunId(options.runId);
    const outputDir = path.join(ROOT, "evidence", "centered-five-public-deployment", runId);
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    if (sourceBalance <= sourceFunding + ethers.parseEther(config.trust.proposerBondEther)
        || destinationBalance <= destinationFunding || sourceFunding < forwardQuote || destinationFunding < acknowledgementQuote) {
        throw new Error("Insufficient testnet balance or provider prefunding");
    }
    const verifier = await deploy(new ethers.ContractFactory(ARTIFACTS.verifier.abi, ARTIFACTS.verifier.bytecode, sourceSigner), [], "CenteredFiveTrustVerifierV3");
    const registry = await deploy(new ethers.ContractFactory(ARTIFACTS.registry.abi, ARTIFACTS.registry.bytecode, sourceSigner),
        [verifier.contract.target, ethers.parseEther(config.trust.proposerBondEther),
            ethers.parseEther(config.trust.challengerBondEther), config.trust.challengeWindowBlocks,
            config.trust.availabilityResponseBlocks], "CenteredFiveTrustRegistryV3");
    const router = await deploy(new ethers.ContractFactory(ARTIFACTS.router.abi, ARTIFACTS.router.bytecode, sourceSigner),
        [registry.contract.target], "CenteredFiveCandidateRouterV3");
    const authorizeModelReceipt = await (await registry.contract.authorizeModel(binding.canonicalModelCommitment,
        binding.modelNeuronRoot, binding.modelBindingHash)).wait(1);
    const destination = await deploy(new ethers.ContractFactory(ARTIFACTS.destination.abi, ARTIFACTS.destination.bytecode, destinationSigner),
        [config.destination.mailbox, config.source.domain], "CanonicalHyperlaneDestination");
    const adapter = await deploy(new ethers.ContractFactory(ARTIFACTS.adapter.abi, ARTIFACTS.adapter.bytecode, sourceSigner),
        [router.contract.target, config.source.mailbox, config.destination.domain,
            addressBytes32(destination.contract.target)], "CanonicalHyperlaneAdapter");
    const destinationBindingReceipt = await (await destination.contract.bindSourceAdapter(addressBytes32(adapter.contract.target))).wait(1);
    const adapterId = ethers.id(config.trust.adapterIdLabel);
    const adapterAuthorizationReceipt = await (await router.contract.authorizeAdapter(adapterId, adapter.contract.target)).wait(1);
    const sourceFundingReceipt = await (await sourceSigner.sendTransaction({ to: adapter.contract.target, value: sourceFunding })).wait(1);
    const destinationFundingReceipt = await (await destinationSigner.sendTransaction({ to: destination.contract.target, value: destinationFunding })).wait(1);
    const deployment = {
        schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(), profile: config.profile,
        config: { path: path.relative(ROOT, options.config).replace(/\\/g, "/"), sha256: sha256File(options.config) },
        actor: { algorithmSeed: config.actor.algorithmSeed, parameterCount: model.parameterCount,
            architecture: config.actor.architecture, actionCoordinates: config.actor.actionCoordinates,
            fixedModel: config.actor.fixedModel, fixedModelSha256: sha256File(modelPath),
            canonicalModelCommitment: binding.canonicalModelCommitment,
            modelNeuronRoot: binding.modelNeuronRoot, modelBindingHash: binding.modelBindingHash },
        scenario3: { jointParameterCount: config.scenario3.jointParameterCount,
            localEvidence: config.scenario3.localEvidence, localEvidenceSha256: sha256File(scenario3Path),
            verifiedProofs: scenario3.verifiedProofs, registryContract: scenario3.registryContract,
            numBlocks: scenario3.numBlocks },
        source: { network: config.source.network, chainId: config.source.chainId, domain: config.source.domain,
            mailbox: config.source.mailbox, mailboxCodeHash: sourceMailboxCodeHash, signer: sourceSigner.address,
            verifier: verifier.contract.target, registry: registry.contract.target, router: router.contract.target,
            adapter: adapter.contract.target, adapterId, sourceFundingWei: sourceFunding },
        destination: { network: config.destination.network, chainId: config.destination.chainId,
            domain: config.destination.domain, mailbox: config.destination.mailbox,
            mailboxCodeHash: destinationMailboxCodeHash, receiver: destination.contract.target,
            destinationFundingWei: destinationFunding },
        trust: config.trust, provider: config.provider, governance: config.governance, claimScope: config.claimScope,
        transactions: {
            verifierDeployment: await receiptRecord(sourceProvider, verifier.receipt),
            registryDeployment: await receiptRecord(sourceProvider, registry.receipt),
            routerDeployment: await receiptRecord(sourceProvider, router.receipt),
            modelAuthorization: await receiptRecord(sourceProvider, authorizeModelReceipt),
            destinationDeployment: await receiptRecord(destinationProvider, destination.receipt),
            adapterDeployment: await receiptRecord(sourceProvider, adapter.receipt),
            destinationBinding: await receiptRecord(destinationProvider, destinationBindingReceipt),
            adapterAuthorization: await receiptRecord(sourceProvider, adapterAuthorizationReceipt),
            sourceFunding: await receiptRecord(sourceProvider, sourceFundingReceipt),
            destinationFunding: await receiptRecord(destinationProvider, destinationFundingReceipt),
        },
        checks: {
            registryVerifier: (await registry.contract.verifier()).toLowerCase() === verifier.contract.target.toLowerCase(),
            routerRegistry: (await router.contract.registry()).toLowerCase() === registry.contract.target.toLowerCase(),
            authorizedModelRoot: (await registry.contract.authorizedModelRoots(binding.canonicalModelCommitment)) === binding.modelNeuronRoot,
            authorizedAdapter: (await router.contract.authorizedAdapters(adapterId)).toLowerCase() === adapter.contract.target.toLowerCase(),
            destinationSourceBinding: (await destination.contract.sourceAdapter()).toLowerCase() === addressBytes32(adapter.contract.target).toLowerCase(),
        },
        status: "CENTERED_FIVE_V3_PUBLIC_STACK_DEPLOYED_BOUND_AND_FUNDED",
    };
    writeJson(path.join(outputDir, "deployment-evidence.json"), deployment);
    checksums(outputDir, runId);
    const deploymentFile = path.resolve(ROOT, config.deploymentOutput);
    fs.mkdirSync(path.dirname(deploymentFile), { recursive: true });
    if (fs.existsSync(deploymentFile)) throw new Error(`Refusing to overwrite versioned deployment ${deploymentFile}`);
    writeJson(deploymentFile, deployment);
    console.log(`Centered-five public deployment evidence written to ${outputDir}`);
    console.log(`  Registry:    ${registry.contract.target}`);
    console.log(`  Router:      ${router.contract.target}`);
    console.log(`  Adapter:     ${adapter.contract.target}`);
    console.log(`  Destination: ${destination.contract.target}`);
}

main().catch(error => {
    console.error(`Centered-five public deployment failed: ${error.shortMessage || error.message || String(error)}`);
    process.exitCode = 1;
});
