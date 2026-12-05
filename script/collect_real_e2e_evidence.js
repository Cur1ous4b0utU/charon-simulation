/**
 * Capture transaction-linked evidence for the public-testnet -> local relay ->
 * public-testnet Charon pipeline. This is an integration evidence collector,
 * not a deterministic latency benchmark.
 *
 * Safe default: preflight only. Add --send to authorize paid transactions.
 */
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { ethers } = require("ethers");
const {
    sanitizeRpcUrl,
    correlationKey,
    toCsv,
    jsonReplacer,
    parseJsonText,
    parsePositiveInteger
} = require("./lib/e2e-evidence");
const { readJsonLines } = require("./lib/pipeline-stage-log");

const PROJECT_ROOT = path.join(__dirname, "..");
const STACK_STATE = path.join(PROJECT_ROOT, ".run", "real-e2e-stack.json");
const LOCAL_PORTS = [8545, 8546, 8547, 8553, 8554, 8566, 8567, 8568, 8569, 8570];
const SourceArtifact = require("../artifacts/contracts/SourceApp.sol/SourceApp.json");
const RelayArtifact = require("../artifacts/contracts/RelayRegistry.sol/RelayRegistry.json");
const RoutingRegistryArtifact = require("../artifacts/contracts/NewRelayRegistry.sol/NewRelayRegistry.json");
const TargetArtifact = require("../artifacts/contracts/TargetReceiver.sol/TargetReceiver.json");

function parseArgs(argv) {
    const options = {
        send: false,
        finalize: false,
        count: 3,
        timeoutSeconds: 600,
        pollMs: 5000,
        runId: null,
        trialId: null,
        outputDir: null
    };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--send") options.send = true;
        else if (arg === "--finalize") options.finalize = true;
        else if (arg === "--count") options.count = parsePositiveInteger(argv[++i], "--count", 1, 20);
        else if (arg === "--timeout-seconds") options.timeoutSeconds = parsePositiveInteger(argv[++i], "--timeout-seconds", 30, 3600);
        else if (arg === "--poll-ms") options.pollMs = parsePositiveInteger(argv[++i], "--poll-ms", 1000, 60000);
        else if (arg === "--run-id") options.runId = argv[++i];
        else if (arg === "--trial-id") options.trialId = argv[++i];
        else if (arg === "--output-dir") options.outputDir = argv[++i];
        else throw new Error(`Unknown argument: ${arg}`);
    }
    if (options.send && options.finalize) throw new Error("--send and --finalize are mutually exclusive");
    return options;
}

function readJson(relativePath) {
    return parseJsonText(fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8"));
}

function deploymentAddress(relativePath, fallback) {
    try {
        return readJson(relativePath).address;
    } catch {
        return fallback || null;
    }
}

function loadStackState() {
    if (!fs.existsSync(STACK_STATE)) return null;
    return parseJsonText(fs.readFileSync(STACK_STATE, "utf8"));
}

function safeRunId(value) {
    if (!value) return null;
    const safe = value.replace(/[^a-zA-Z0-9_-]/g, "_");
    if (!safe) throw new Error("Run ID must contain at least one safe character");
    return safe;
}

async function contractCheck(provider, address, label) {
    if (!address || !ethers.isAddress(address)) throw new Error(`${label}: missing or invalid address`);
    const code = await provider.getCode(address);
    if (code === "0x") throw new Error(`${label}: no contract bytecode at ${address}`);
}

async function receiptRecord(provider, receipt, observedAtUtc) {
    const [transaction, network] = await Promise.all([
        provider.getTransaction(receipt.hash),
        provider.getNetwork()
    ]);
    let block = null;
    for (let attempt = 0; attempt < 5 && !block; attempt++) {
        block = await provider.getBlock(receipt.blockNumber);
        if (!block) await new Promise(resolve => setTimeout(resolve, 1000));
    }
    const gasPrice = receipt.gasPrice || 0n;
    const explorerHosts = {
        84532: "https://sepolia.basescan.org/tx/",
        11155111: "https://sepolia.etherscan.io/tx/"
    };
    const chainId = Number(network.chainId);
    return {
        chainId,
        transactionHash: receipt.hash,
        explorerUrl: explorerHosts[chainId] ? `${explorerHosts[chainId]}${receipt.hash}` : null,
        status: Number(receipt.status),
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        observedAtUtc,
        from: receipt.from,
        to: receipt.to,
        gasUsed: receipt.gasUsed.toString(),
        effectiveGasPriceWei: gasPrice.toString(),
        transactionCostWei: (receipt.gasUsed * gasPrice).toString(),
        cumulativeGasUsed: receipt.cumulativeGasUsed.toString(),
        blockBaseFeePerGasWei: block?.baseFeePerGas?.toString() || null,
        transactionNonce: transaction?.nonce ?? null,
        calldataBytes: transaction?.data ? Math.max(0, (transaction.data.length - 2) / 2) : null,
        valueWei: transaction?.value?.toString() || "0"
    };
}

function flattenRecords(records, runId) {
    return records.map(record => ({
        run_id: runId,
        index: record.index,
        source_nonce: record.sourceNonce,
        data_hash: record.dataHash,
        complete: record.complete ? 1 : 0,
        source_tx_hash: record.source.transactionHash,
        source_block: record.source.blockNumber,
        source_gas_used: record.source.gasUsed,
        source_cost_wei: record.source.transactionCostWei,
        relay: record.relay?.relay,
        relay_tx_hash: record.relay?.receipt.transactionHash,
        relay_block: record.relay?.receipt.blockNumber,
        relay_gas_used: record.relay?.receipt.gasUsed,
        destination_tx_hash: record.destination?.receipt.transactionHash,
        destination_block: record.destination?.receipt.blockNumber,
        destination_gas_used: record.destination?.receipt.gasUsed,
        destination_cost_wei: record.destination?.receipt.transactionCostWei,
        sc2rc_batch_id: record.sc2rcBatchId,
        sc2rc_proof_ms: record.sc2rcProofMs,
        rc2dc_batch_id: record.rc2dcBatchId,
        rc2dc_proof_ms: record.rc2dcProofMs,
        source_confirmation_ms: record.sourceConfirmationMs,
        client_observed_e2e_ms: record.clientObservedE2eMs,
        cross_chain_block_timestamp_delta_ms: record.crossChainBlockTimestampDeltaMs
    }));
}

function enrichRecordsFromStageLogs(records, outputDir) {
    const byKey = new Map(records.map(record => [record.correlationKey, record]));
    const files = [
        path.join(outputDir, "prover_sc2rc_stage_events.jsonl"),
        path.join(outputDir, "prover_rc2dc_stage_events.jsonl")
    ];
    for (const file of files) {
        for (const event of readJsonLines(file)) {
            const keys = event.correlationKeys || (event.correlationKey ? [event.correlationKey] : []);
            for (const key of keys) {
                const record = byKey.get(key);
                if (!record) continue;
                record.stageEvents ||= [];
                record.stageEvents.push(event);
                if (event.component === "prover_sc2rc" && event.batchId) record.sc2rcBatchId = event.batchId;
                if (event.component === "prover_rc2dc" && event.batchId) record.rc2dcBatchId = event.batchId;
                if (event.stage === "proof_completed" && event.component === "prover_sc2rc") record.sc2rcProofMs = event.durationMs;
                if (event.stage === "proof_completed" && event.component === "prover_rc2dc") record.rc2dcProofMs = event.durationMs;
            }
        }
    }
    for (const record of records) {
        const startedMs = Date.parse(record.sendStartedAtUtc);
        const sourceObservedMs = Date.parse(record.source?.observedAtUtc);
        const destinationObservedMs = Date.parse(record.destination?.receipt?.observedAtUtc);
        record.sourceConfirmationMs = Number.isFinite(startedMs) && Number.isFinite(sourceObservedMs)
            ? sourceObservedMs - startedMs
            : null;
        record.clientObservedE2eMs = Number.isFinite(startedMs) && Number.isFinite(destinationObservedMs)
            ? destinationObservedMs - startedMs
            : null;
    }
}

function flattenDestinationBatches(records, runId) {
    const groups = new Map();
    for (const record of records.filter(record => record.complete && record.destination?.receipt?.transactionHash)) {
        const key = record.destination.receipt.transactionHash;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(record);
    }
    return [...groups.entries()].map(([transactionHash, members]) => {
        const started = members.map(record => Date.parse(record.sendStartedAtUtc)).filter(Number.isFinite);
        const completed = members.map(record => Date.parse(record.destination.receipt.observedAtUtc)).filter(Number.isFinite);
        return {
            run_id: runId,
            destination_batch_id: members[0].rc2dcBatchId || "",
            destination_tx_hash: transactionHash,
            message_count: members.length,
            earliest_source_send_utc: started.length ? new Date(Math.min(...started)).toISOString() : "",
            destination_observed_utc: completed.length ? new Date(Math.max(...completed)).toISOString() : "",
            batch_completion_ms: started.length && completed.length ? Math.max(...completed) - Math.min(...started) : "",
            destination_gas_used: members[0].destination.receipt.gasUsed,
            destination_cost_wei: members[0].destination.receipt.transactionCostWei
        };
    });
}

async function finalizeExistingEvidence(context, outputDir, runId, stageLogDir = outputDir) {
    const recordsPath = path.join(outputDir, "real_e2e_transactions.json");
    const manifestPath = path.join(outputDir, "real_e2e_run_manifest.json");
    const checkpointPath = path.join(outputDir, "real_e2e_checkpoint.json");
    if (![recordsPath, manifestPath, checkpointPath].every(file => fs.existsSync(file))) {
        throw new Error(`Cannot finalize incomplete evidence files in ${outputDir}`);
    }
    const records = parseJsonText(fs.readFileSync(recordsPath, "utf8"));
    const manifest = parseJsonText(fs.readFileSync(manifestPath, "utf8"));
    if (manifest.runId !== runId || records.length !== manifest.requestedTransactions) {
        throw new Error("Evidence run ID or record count does not match its manifest");
    }

    for (const record of records) {
        const sourceReceipt = await context.sourceProvider.getTransactionReceipt(record.source.transactionHash);
        if (!sourceReceipt) throw new Error(`Missing source receipt ${record.source.transactionHash}`);
        record.source = await receiptRecord(context.sourceProvider, sourceReceipt, record.source.observedAtUtc);

        const relayContext = context.relays.find(relay => relay.name === record.relay?.relay);
        if (!relayContext) throw new Error(`Unknown or missing relay for record ${record.index}`);
        const relayReceipt = await relayContext.provider.getTransactionReceipt(record.relay.receipt.transactionHash);
        if (!relayReceipt) throw new Error(`Missing relay receipt ${record.relay.receipt.transactionHash}`);
        record.relay.receipt = await receiptRecord(relayContext.provider, relayReceipt, record.relay.receipt.observedAtUtc);

        const destinationReceipt = await context.destinationProvider.getTransactionReceipt(record.destination?.receipt.transactionHash);
        if (!destinationReceipt) throw new Error(`Missing destination receipt for record ${record.index}`);
        record.destination.receipt = await receiptRecord(
            context.destinationProvider, destinationReceipt, record.destination.receipt.observedAtUtc
        );

        if ([record.source.status, record.relay.receipt.status, record.destination.receipt.status].some(status => status !== 1)) {
            throw new Error(`Non-success receipt in record ${record.index}`);
        }
        if (correlationKey(record.data, record.sourceNonce) !== record.correlationKey) {
            throw new Error(`Correlation mismatch in record ${record.index}`);
        }
        const sourceMs = Date.parse(record.source.blockTimestampUtc);
        const destinationMs = Date.parse(record.destination.receipt.blockTimestampUtc);
        if (!Number.isFinite(sourceMs) || !Number.isFinite(destinationMs)) {
            throw new Error(`Missing block timestamp after receipt refresh for record ${record.index}`);
        }
        record.crossChainBlockTimestampDeltaMs = destinationMs - sourceMs;
        record.complete = true;
    }

    const [sourceBalanceAfter, destinationBalanceAfter] = await Promise.all([
        context.sourceProvider.getBalance(context.signer.address),
        context.destinationProvider.getBalance(context.destinationSigner.address)
    ]);
    manifest.validatedAtUtc = new Date().toISOString();
    manifest.validation = {
        status: "VALIDATED_ALL_RECEIPTS",
        records: records.length,
        sourceBalanceAfterWei: sourceBalanceAfter.toString(),
        destinationBalanceAfterWei: destinationBalanceAfter.toString()
    };
    enrichRecordsFromStageLogs(records, stageLogDir);
    const rows = flattenRecords(records, runId);
    const batchRows = flattenDestinationBatches(records, runId);
    fs.writeFileSync(recordsPath, JSON.stringify(records, jsonReplacer, 2));
    fs.writeFileSync(path.join(outputDir, "real_e2e_transactions.csv"), toCsv(rows, Object.keys(rows[0])));
    fs.writeFileSync(path.join(outputDir, "real_e2e_destination_batches.csv"), toCsv(
        batchRows,
        batchRows.length ? Object.keys(batchRows[0]) : ["run_id"]
    ));
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, jsonReplacer, 2));
    fs.writeFileSync(checkpointPath, JSON.stringify({
        schemaVersion: 1,
        runId,
        status: "COMPLETE_VALIDATED",
        updatedAtUtc: manifest.validatedAtUtc,
        records
    }, jsonReplacer, 2));
    console.log(`Validated and refreshed ${records.length}/${records.length} E2E receipt chains.`);
}

async function queryInChunks(contract, eventName, fromBlock, toBlock, chunkSize = 2000) {
    const events = [];
    for (let start = fromBlock; start <= toBlock; start += chunkSize) {
        const end = Math.min(toBlock, start + chunkSize - 1);
        events.push(...await contract.queryFilter(eventName, start, end));
    }
    return events;
}

async function preflight() {
    const requiredEnv = ["BASE_SEPOLIA_RPC_URL", "ETHEREUM_SEPOLIA_RPC_URL", "MY_PRIVATE_KEY"];
    const missing = requiredEnv.filter(name => !process.env[name]);
    if (missing.length) throw new Error(`Missing .env values: ${missing.join(", ")}`);

    const sourceProvider = new ethers.JsonRpcProvider(process.env.BASE_SEPOLIA_RPC_URL);
    const destinationProvider = new ethers.JsonRpcProvider(process.env.ETHEREUM_SEPOLIA_RPC_URL);
    const signer = new ethers.Wallet(process.env.MY_PRIVATE_KEY, sourceProvider);
    const destinationSigner = new ethers.Wallet(process.env.MY_PRIVATE_KEY, destinationProvider);
    const sourceAddress = deploymentAddress("deployments/baseSepolia/SourceApp.json", process.env.SOURCE_APP_ADDRESS);
    const destinationAddress = deploymentAddress("deployments/ethereumSepolia/TargetReceiver.json", process.env.DC_TARGET_RECEIVER_ADDRESS);

    const [sourceNetwork, destinationNetwork, sourceBalance, destinationBalance] = await Promise.all([
        sourceProvider.getNetwork(),
        destinationProvider.getNetwork(),
        sourceProvider.getBalance(signer.address),
        destinationProvider.getBalance(destinationSigner.address)
    ]);
    if (Number(sourceNetwork.chainId) !== 84532) throw new Error(`Expected Base Sepolia chain ID 84532, got ${sourceNetwork.chainId}`);
    if (Number(destinationNetwork.chainId) !== 11155111) throw new Error(`Expected Ethereum Sepolia chain ID 11155111, got ${destinationNetwork.chainId}`);
    await contractCheck(sourceProvider, sourceAddress, "Base Sepolia SourceApp");
    await contractCheck(destinationProvider, destinationAddress, "Ethereum Sepolia TargetReceiver");
    if (sourceBalance === 0n) throw new Error(`Signer ${signer.address} has zero Base Sepolia balance`);
    if (destinationBalance === 0n) throw new Error(`Signer ${destinationSigner.address} has zero Ethereum Sepolia balance`);

    const relays = [];
    for (let index = 0; index < LOCAL_PORTS.length; index++) {
        const name = `relayChain${index + 1}`;
        const address = deploymentAddress(`deployments/${name}/RelayRegistry.json`);
        const provider = new ethers.JsonRpcProvider(`http://127.0.0.1:${LOCAL_PORTS[index]}`);
        const network = await provider.getNetwork();
        if (Number(network.chainId) !== 31337) throw new Error(`${name}: expected chain ID 31337, got ${network.chainId}`);
        await contractCheck(provider, address, `${name} RelayRegistry`);
        relays.push({ name, port: LOCAL_PORTS[index], chainId: Number(network.chainId), address, provider });
    }

    const routingRegistryAddress = deploymentAddress("deployments/relayChain1/NewRelayRegistry.json");
    await contractCheck(relays[0].provider, routingRegistryAddress, "relayChain1 NewRelayRegistry");
    const routingRegistry = new ethers.Contract(routingRegistryAddress, RoutingRegistryArtifact.abi, relays[0].provider);
    const activeRelayIds = await routingRegistry.getActiveRelayIds();
    let eligibleRelays = 0;
    for (const relayId of activeRelayIds) {
        const relay = await routingRegistry.getRelay(relayId);
        if (Number(relay.metrics.transactionCost) > 0) eligibleRelays++;
    }
    if (activeRelayIds.length !== 10 || eligibleRelays === 0) {
        throw new Error(`Routing registry is not ready: active=${activeRelayIds.length}, eligible=${eligibleRelays}`);
    }

    return {
        sourceProvider,
        destinationProvider,
        signer,
        destinationSigner,
        sourceAddress,
        destinationAddress,
        relays,
        routingRegistryAddress,
        activeRelayCount: activeRelayIds.length,
        eligibleRelayCount: eligibleRelays,
        public: {
            source: {
                network: "baseSepolia",
                chainId: Number(sourceNetwork.chainId),
                rpcProvider: sanitizeRpcUrl(process.env.BASE_SEPOLIA_RPC_URL),
                contract: sourceAddress,
                signer: signer.address,
                balanceWei: sourceBalance.toString(),
                balanceEth: ethers.formatEther(sourceBalance)
            },
            destination: {
                network: "ethereumSepolia",
                chainId: Number(destinationNetwork.chainId),
                rpcProvider: sanitizeRpcUrl(process.env.ETHEREUM_SEPOLIA_RPC_URL),
                contract: destinationAddress,
                signer: destinationSigner.address,
                balanceWei: destinationBalance.toString(),
                balanceEth: ethers.formatEther(destinationBalance)
            }
        }
    };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const state = loadStackState();
    const trialId = safeRunId(options.trialId);
    const defaultRunId = trialId && state?.runId ? `${state.runId}-${trialId}` : state?.runId;
    const runId = safeRunId(options.runId || defaultRunId || `real-e2e-${new Date().toISOString().replace(/[-:.TZ]/g, "")}`);
    const defaultOutputDir = trialId && state?.evidenceDir
        ? path.join(state.evidenceDir, "trials", trialId)
        : state?.evidenceDir;
    const outputDir = path.resolve(options.outputDir || defaultOutputDir || path.join(PROJECT_ROOT, "evidence", "real-e2e", runId));
    const stageLogDir = path.resolve(state?.evidenceDir || outputDir);
    const checkedAtUtc = new Date().toISOString();

    console.log(`Real E2E preflight for run ${runId}`);
    const context = await preflight();
    console.log(`  Source:      Base Sepolia ${context.sourceAddress}`);
    console.log(`  Source signer balance:      ${context.public.source.balanceEth} ETH`);
    console.log(`  Destination: Ethereum Sepolia ${context.destinationAddress}`);
    console.log(`  Destination signer balance: ${context.public.destination.balanceEth} ETH`);
    console.log(`  Local relays: ${context.relays.length}/10 online with deployed bytecode`);
    console.log(`  Routing registry: ${context.activeRelayCount} active, ${context.eligibleRelayCount} eligible`);

    if (options.finalize) {
        await finalizeExistingEvidence(context, outputDir, runId, stageLogDir);
        return;
    }

    if (!options.send) {
        console.log("Preflight passed. No transaction was sent (add --send to authorize paid transactions). ");
        return;
    }

    const checkpointPath = path.join(outputDir, "real_e2e_checkpoint.json");
    if (fs.existsSync(path.join(outputDir, "real_e2e_run_manifest.json")) || fs.existsSync(checkpointPath)) {
        throw new Error(`Refusing to append or overwrite an existing evidence run: ${outputDir}`);
    }
    fs.mkdirSync(outputDir, { recursive: true });

    const records = [];
    function writeCheckpoint(status) {
        fs.writeFileSync(checkpointPath, JSON.stringify({
            schemaVersion: 1,
            runId,
            status,
            updatedAtUtc: new Date().toISOString(),
            warning: "If this run is interrupted, do not invoke --send again with the same run ID; preserve this file for receipt recovery.",
            records
        }, jsonReplacer, 2));
    }
    writeCheckpoint("STARTED_NO_SOURCE_TRANSACTION");

    const sourceContract = new ethers.Contract(context.sourceAddress, SourceArtifact.abi, context.signer);
    const destinationContract = new ethers.Contract(context.destinationAddress, TargetArtifact.abi, context.destinationProvider);
    const destinationStartBlock = await context.destinationProvider.getBlockNumber();
    for (const relay of context.relays) relay.startBlock = await relay.provider.getBlockNumber();

    let nextNonce = await context.sourceProvider.getTransactionCount(context.signer.address, "pending");
    for (let index = 1; index <= options.count; index++) {
        const startedAtUtc = new Date().toISOString();
        const payloadObject = {
            schema: "charon-real-e2e-v1",
            runId,
            trialId,
            index,
            createdAtUtc: startedAtUtc,
            destination: context.destinationAddress
        };
        const data = ethers.toUtf8Bytes(JSON.stringify(payloadObject));
        const fee = await context.sourceProvider.getFeeData();
        const overrides = { nonce: nextNonce++ };
        if (fee.maxFeePerGas) overrides.maxFeePerGas = fee.maxFeePerGas * 2n;
        if (fee.maxPriorityFeePerGas) overrides.maxPriorityFeePerGas = fee.maxPriorityFeePerGas * 2n;
        console.log(`Sending ${index}/${options.count}...`);
        const tx = await sourceContract.sendContext(context.destinationAddress, data, overrides);
        const receipt = await tx.wait(1);
        const observedAtUtc = new Date().toISOString();
        if (Number(receipt.status) !== 1) throw new Error(`Source transaction reverted: ${tx.hash}`);
        const parsed = receipt.logs
            .map(log => { try { return sourceContract.interface.parseLog(log); } catch { return null; } })
            .find(event => event?.name === "ContextSent");
        if (!parsed) throw new Error(`ContextSent event missing from ${tx.hash}`);
        const sourceNonce = parsed.args.nonce.toString();
        const emittedData = parsed.args.data;
        records.push({
            index,
            correlationKey: correlationKey(emittedData, sourceNonce),
            sourceNonce,
            data: emittedData,
            dataHash: ethers.keccak256(emittedData),
            payload: payloadObject,
            sendStartedAtUtc: startedAtUtc,
            source: await receiptRecord(context.sourceProvider, receipt, observedAtUtc),
            relay: null,
            destination: null
        });
        writeCheckpoint(`SOURCE_CONFIRMED_${records.length}_OF_${options.count}`);
        console.log(`  Source confirmed: ${tx.hash} nonce=${sourceNonce}`);
    }

    const expected = new Map(records.map(record => [record.correlationKey, record]));
    const deadline = Date.now() + options.timeoutSeconds * 1000;
    while (Date.now() < deadline && records.some(record => !record.destination)) {
        for (const relay of context.relays) {
            const latest = await relay.provider.getBlockNumber();
            if (latest < relay.startBlock + 1) continue;
            const contract = new ethers.Contract(relay.address, RelayArtifact.abi, relay.provider);
            const events = await queryInChunks(contract, "RelayedFromSource", relay.startBlock + 1, latest);
            for (const event of events) {
                if (event.args.sourceAddress.toLowerCase() !== context.sourceAddress.toLowerCase()) continue;
                const record = expected.get(correlationKey(event.args.data, event.args.nonce));
                if (!record || record.relay) continue;
                const receipt = await relay.provider.getTransactionReceipt(event.transactionHash);
                record.relay = {
                    relay: relay.name,
                    registry: relay.address,
                    messageHash: event.args.messageHash,
                    receipt: await receiptRecord(relay.provider, receipt, new Date().toISOString())
                };
            }
            relay.startBlock = latest;
        }

        const destinationLatest = await context.destinationProvider.getBlockNumber();
        const events = destinationLatest > destinationStartBlock
            ? await queryInChunks(destinationContract, "MessageReceived", destinationStartBlock + 1, destinationLatest)
            : [];
        for (const event of events) {
            if (event.args.from.toLowerCase() !== context.sourceAddress.toLowerCase()) continue;
            const record = expected.get(correlationKey(event.args.data, event.args.nonce));
            if (!record || record.destination) continue;
            const receipt = await context.destinationProvider.getTransactionReceipt(event.transactionHash);
            record.destination = {
                receiver: context.destinationAddress,
                messageHash: event.args.messageHash,
                receipt: await receiptRecord(context.destinationProvider, receipt, new Date().toISOString())
            };
        }
        writeCheckpoint(`OBSERVING_DESTINATION_${records.filter(record => record.destination).length}_OF_${records.length}`);
        if (records.some(record => !record.destination)) {
            console.log(`Waiting for destination confirmations (${records.filter(record => record.destination).length}/${records.length})...`);
            await new Promise(resolve => setTimeout(resolve, options.pollMs));
        }
    }

    for (const record of records) {
        const sourceBlockMs = record.source.blockTimestampUtc ? Date.parse(record.source.blockTimestampUtc) : null;
        const destinationBlockMs = record.destination?.receipt.blockTimestampUtc ? Date.parse(record.destination.receipt.blockTimestampUtc) : null;
        record.crossChainBlockTimestampDeltaMs = sourceBlockMs !== null && destinationBlockMs !== null
            ? destinationBlockMs - sourceBlockMs
            : null;
        record.complete = Boolean(record.source && record.relay && record.destination);
    }
    enrichRecordsFromStageLogs(records, stageLogDir);

    const completed = records.filter(record => record.complete).length;
    const manifest = {
        schemaVersion: 2,
        runId,
        trialId,
        provenance: "OBSERVED_HYBRID_TESTNET_LOCAL_PIPELINE",
        warning: "This is a Base Sepolia -> local Hardhat relay -> Ethereum Sepolia integration run with synthetic watchtower telemetry. Timing includes public RPC polling, provider delay, block cadence, clock skew, local proving and local relay execution; it is not a physical network-latency claim.",
        createdAtUtc: checkedAtUtc,
        finishedAtUtc: new Date().toISOString(),
        requestedTransactions: options.count,
        completeTransactions: completed,
        status: completed === options.count ? "COMPLETE" : "INCOMPLETE_TIMEOUT",
        independentUnit: "destination batch; transaction rows sharing a destination transaction are not independent",
        timeoutSeconds: options.timeoutSeconds,
        networks: context.public,
        localRelays: context.relays.map(({ name, port, chainId, address }) => ({ name, port, chainId, address })),
        files: ["real_e2e_checkpoint.json", "real_e2e_transactions.json", "real_e2e_transactions.csv", "real_e2e_destination_batches.csv"]
    };

    const flatRows = flattenRecords(records, runId);
    const batchRows = flattenDestinationBatches(records, runId);
    const columns = Object.keys(flatRows[0]);
    fs.writeFileSync(path.join(outputDir, "real_e2e_transactions.json"), JSON.stringify(records, jsonReplacer, 2));
    fs.writeFileSync(path.join(outputDir, "real_e2e_transactions.csv"), toCsv(flatRows, columns));
    fs.writeFileSync(path.join(outputDir, "real_e2e_destination_batches.csv"), toCsv(
        batchRows,
        batchRows.length ? Object.keys(batchRows[0]) : ["run_id"]
    ));
    fs.writeFileSync(path.join(outputDir, "real_e2e_run_manifest.json"), JSON.stringify(manifest, jsonReplacer, 2));
    writeCheckpoint(manifest.status);
    console.log(`Evidence written to ${outputDir}`);
    console.log(`Complete source -> relay -> destination records: ${completed}/${options.count}`);
    if (completed !== options.count) process.exitCode = 2;
}

main().catch(error => {
    console.error(`Real E2E evidence collector failed: ${error.shortMessage || error.message}`);
    process.exitCode = 1;
});
