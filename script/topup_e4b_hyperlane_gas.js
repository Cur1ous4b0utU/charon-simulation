#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");
require("dotenv").config({ quiet: true });

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "e4b-hyperlane-base-ethereum-sepolia.json");

const IGP_ABI = [
    "function quoteGasPayment(uint32 destinationDomain,uint256 gasAmount) view returns(uint256)",
    "function payForGas(bytes32 messageId,uint32 destinationDomain,uint256 gasAmount,address refundAddress) payable",
];
const MAILBOX_ABI = ["function delivered(bytes32 messageId) view returns(bool)"];

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function writeJson(file, value) {
    fs.writeFileSync(file, `${JSON.stringify(value, (_, item) =>
        typeof item === "bigint" ? item.toString() : item, 2)}\n`);
}

function safeId(value) {
    if (!value || !/^[A-Za-z0-9._-]+$/.test(value)) throw new Error("--run-id is required and must be filesystem-safe");
    return value;
}

function parseArgs(argv) {
    const options = { send: false, direction: "forward", runId: null,
        config: DEFAULT_CONFIG, gasAmount: null };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--send") options.send = true;
        else if (argv[i] === "--direction") options.direction = argv[++i];
        else if (argv[i] === "--run-id") options.runId = argv[++i];
        else if (argv[i] === "--config") options.config = path.resolve(argv[++i]);
        else if (argv[i] === "--gas-amount") options.gasAmount = Number(argv[++i]);
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!new Set(["forward", "acknowledgement"]).has(options.direction)) {
        throw new Error("--direction must be forward or acknowledgement");
    }
    if (options.gasAmount !== null && (!Number.isInteger(options.gasAmount)
        || options.gasAmount < 50_000 || options.gasAmount > 2_000_000)) {
        throw new Error("--gas-amount must be an integer in 50000..2000000");
    }
    return options;
}

function provider(url, chainId) {
    const request = new ethers.FetchRequest(url);
    request.timeout = 20_000;
    return new ethers.JsonRpcProvider(request, chainId, { staticNetwork: true });
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const runId = safeId(options.runId);
    const config = readJson(options.config);
    const outputDir = path.join(ROOT, "evidence", "e4b-public", runId);
    const checkpointFile = path.join(outputDir, "checkpoint.json");
    if (!fs.existsSync(checkpointFile)) throw new Error(`Missing checkpoint: ${checkpointFile}`);
    const checkpoint = readJson(checkpointFile);

    const forward = options.direction === "forward";
    const origin = forward ? config.source : config.destination;
    const destination = forward ? config.destination : config.source;
    const providerMessageId = forward
        ? checkpoint.providerMessageId : checkpoint.acknowledgementProviderMessageId;
    if (!providerMessageId || providerMessageId === ethers.ZeroHash) {
        throw new Error(`${options.direction} provider message is not checkpointed yet`);
    }
    if (!origin.interchainGasPaymaster) {
        throw new Error(`Missing ${options.direction} interchainGasPaymaster in config`);
    }
    const rpcValues = [origin.rpcEnv, destination.rpcEnv, "MY_PRIVATE_KEY"];
    const missing = rpcValues.filter(key => !process.env[key]);
    if (missing.length) throw new Error(`Missing .env values: ${missing.join(", ")}`);

    const originProvider = provider(process.env[origin.rpcEnv], origin.chainId);
    const destinationProvider = provider(process.env[destination.rpcEnv], destination.chainId);
    const signer = new ethers.Wallet(process.env.MY_PRIVATE_KEY, originProvider);
    const igp = new ethers.Contract(origin.interchainGasPaymaster, IGP_ABI, signer);
    const mailbox = new ethers.Contract(destination.mailbox, MAILBOX_ABI, destinationProvider);
    if ((await originProvider.getCode(origin.interchainGasPaymaster)) === "0x") {
        throw new Error(`No IGP bytecode at ${origin.interchainGasPaymaster}`);
    }

    const gasAmount = options.gasAmount || (forward
        ? config.forwardRecoveryGasAmount : config.acknowledgementRecoveryGasAmount);
    if (!Number.isInteger(gasAmount) || gasAmount <= 0) throw new Error("Recovery gas amount is not configured");
    const quote = await igp.quoteGasPayment(destination.domain, gasAmount);
    const balance = await originProvider.getBalance(signer.address);
    const delivered = await mailbox.delivered(providerMessageId);
    const operation = forward ? "hyperlane_forward_gas_topup" : "hyperlane_acknowledgement_gas_topup";
    const prior = checkpoint.transactions.find(item => item.operation === operation);

    console.log(`CHARON E4b Hyperlane ${options.direction} gas-recovery preflight`);
    console.log(`  Run:         ${runId}; checkpoint=${checkpoint.stage}`);
    console.log(`  Message:     ${providerMessageId}`);
    console.log(`  IGP:         ${origin.interchainGasPaymaster}`);
    console.log(`  Gas top-up:  ${gasAmount}`);
    console.log(`  Quote:       ${quote} wei (${ethers.formatEther(quote)} ETH)`);
    console.log(`  Delivered:   ${delivered}`);
    console.log(`  Signer:      ${signer.address}; balance=${ethers.formatEther(balance)} ETH`);
    if (prior) {
        console.log(`Top-up already checkpointed: ${prior.transactionHash}`);
        return;
    }
    if (delivered) {
        console.log("Message is already delivered; no top-up is required.");
        return;
    }
    if (!options.send) {
        console.log("Preflight passed. No payment was sent (add --send).");
        return;
    }
    if (balance <= quote) throw new Error("Signer balance is insufficient for top-up plus transaction gas");

    await igp.payForGas.staticCall(providerMessageId, destination.domain, gasAmount,
        signer.address, { value: quote });
    const tx = await igp.payForGas(providerMessageId, destination.domain, gasAmount,
        signer.address, { value: quote });
    console.log(`  submitted ${tx.hash}`);
    const receipt = await tx.wait(1);
    const block = await originProvider.getBlock(receipt.blockNumber);
    const record = {
        operation,
        chainId: origin.chainId,
        transactionHash: receipt.hash,
        status: receipt.status,
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed,
        gasPriceWei: receipt.gasPrice || 0n,
        costWei: receipt.gasUsed * (receipt.gasPrice || 0n),
        providerMessageId,
        destinationDomain: destination.domain,
        gasAmount,
        paymentWei: quote,
        igp: origin.interchainGasPaymaster,
    };
    checkpoint.transactions.push(record);
    checkpoint[forward ? "forwardGasRecovery" : "acknowledgementGasRecovery"] = record;
    checkpoint.updatedAtUtc = new Date().toISOString();
    writeJson(checkpointFile, checkpoint);
    writeJson(path.join(outputDir, `${operation}.json`), record);
    console.log(`Gas recovery checkpointed: ${receipt.hash}`);
}

main().catch(error => {
    console.error(`E4b Hyperlane gas recovery failed: ${error.shortMessage || error.message || error}`);
    process.exitCode = 1;
});

