/**
 * Controlled local SourceApp -> 10-relay pool -> TargetReceiver benchmark.
 *
 * The launcher uses separate local Hardhat processes for source, relay and
 * destination chains. Both relay hops generate and verify the repository's
 * Groth16 batch proof. This measures a controlled local pipeline; it is not a
 * public-network or physical-latency benchmark.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ethers } = require("ethers");
const {
    correlationKey,
    jsonReplacer,
    parseJsonText,
    parsePositiveInteger,
    toCsv
} = require("./lib/e2e-evidence");
const { readJsonLines } = require("./lib/pipeline-stage-log");

const PROJECT_ROOT = path.join(__dirname, "..");
const STATE_PATH = path.join(PROJECT_ROOT, ".run", "local-e2e-benchmark-stack.json");
const SourceArtifact = require("../artifacts/contracts/SourceApp.sol/SourceApp.json");
const TargetArtifact = require("../artifacts/contracts/TargetReceiver.sol/TargetReceiver.json");

function parseNonNegativeInteger(value, name, maximum) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > maximum) {
        throw new Error(`${name} must be an integer in [0, ${maximum}]`);
    }
    return parsed;
}

function parseArgs(argv) {
    const options = {
        run: false,
        transactions: 100,
        trials: 1,
        concurrency: 10,
        warmup: 10,
        timeoutSeconds: 3600,
        pollMs: 250
    };
    for (let index = 0; index < argv.length; index++) {
        const arg = argv[index];
        if (arg === "--run") options.run = true;
        else if (arg === "--transactions") options.transactions = parsePositiveInteger(argv[++index], arg, 1, 10000);
        else if (arg === "--trials") options.trials = parsePositiveInteger(argv[++index], arg, 1, 50);
        else if (arg === "--concurrency") options.concurrency = parsePositiveInteger(argv[++index], arg, 1, 200);
        else if (arg === "--warmup") options.warmup = parseNonNegativeInteger(argv[++index], arg, 1000);
        else if (arg === "--timeout-seconds") options.timeoutSeconds = parsePositiveInteger(argv[++index], arg, 30, 86400);
        else if (arg === "--poll-ms") options.pollMs = parsePositiveInteger(argv[++index], arg, 100, 10000);
        else throw new Error(`Unknown argument: ${arg}`);
    }
    return options;
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function percentile(values, probability) {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!sorted.length) return null;
    const position = (sorted.length - 1) * probability;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    if (lower === upper) return sorted[lower];
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function mean(values) {
    const valid = values.filter(Number.isFinite);
    return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
}

function readState() {
    if (!fs.existsSync(STATE_PATH)) {
        throw new Error("Local benchmark stack is not running. Start script/start-local-e2e-benchmark.ps1 first.");
    }
    return parseJsonText(fs.readFileSync(STATE_PATH, "utf8"));
}

async function checkContract(provider, address, label) {
    if (!address || !ethers.isAddress(address)) throw new Error(`${label}: missing or invalid address`);
    if (await provider.getCode(address) === "0x") throw new Error(`${label}: no bytecode at ${address}`);
}

async function queryInChunks(contract, eventName, fromBlock, toBlock, chunkSize = 1000) {
    const events = [];
    for (let start = fromBlock; start <= toBlock; start += chunkSize) {
        const end = Math.min(toBlock, start + chunkSize - 1);
        events.push(...await contract.queryFilter(eventName, start, end));
    }
    return events;
}

async function buildContext(state) {
    const sourceProvider = new ethers.JsonRpcProvider(state.sourceRpc);
    const destinationProvider = new ethers.JsonRpcProvider(state.destinationRpc);
    const sourceSigner = await sourceProvider.getSigner(0);
    const [sourceNetwork, destinationNetwork] = await Promise.all([
        sourceProvider.getNetwork(),
        destinationProvider.getNetwork()
    ]);
    await checkContract(sourceProvider, state.sourceAppAddress, "local SourceApp");
    await checkContract(destinationProvider, state.destinationReceiverAddress, "local TargetReceiver");
    return {
        sourceProvider,
        destinationProvider,
        sourceSigner,
        sourceContract: new ethers.Contract(state.sourceAppAddress, SourceArtifact.abi, sourceSigner),
        destinationContract: new ethers.Contract(state.destinationReceiverAddress, TargetArtifact.abi, destinationProvider),
        sourceChainId: Number(sourceNetwork.chainId),
        destinationChainId: Number(destinationNetwork.chainId)
    };
}

function flattenStageEvents(outputDir, records) {
    const stageFiles = [
        path.join(outputDir, "prover_sc2rc_stage_events.jsonl"),
        path.join(outputDir, "prover_rc2dc_stage_events.jsonl")
    ];
    const byKey = new Map(records.map(record => [record.correlationKey, record]));
    for (const file of stageFiles) {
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
                if (event.stage === "relay_confirmed") {
                    record.relay = event.relay;
                    record.relayTransactionHash = event.transactionHash;
                    record.relayGasUsed = event.gasUsed;
                }
            }
        }
    }
}

async function sendPhase(context, state, options, trial, phase, count) {
    if (count === 0) return [];
    const destinationStartBlock = await context.destinationProvider.getBlockNumber();
    const baseNonce = await context.sourceProvider.getTransactionCount(await context.sourceSigner.getAddress(), "pending");
    const records = new Array(count);
    let cursor = 0;

    async function worker() {
        while (true) {
            const zeroBasedIndex = cursor++;
            if (zeroBasedIndex >= count) return;
            const index = zeroBasedIndex + 1;
            const sendStartedAtUnixMs = Date.now();
            const payload = {
                schema: "charon-local-e2e-benchmark-v1",
                runId: state.runId,
                trial,
                phase,
                index
            };
            const data = ethers.toUtf8Bytes(JSON.stringify(payload));
            const tx = await context.sourceContract.sendContext(
                state.destinationReceiverAddress,
                data,
                { nonce: baseNonce + zeroBasedIndex }
            );
            const broadcastAtUnixMs = Date.now();
            const receipt = await tx.wait(1);
            const sourceConfirmedAtUnixMs = Date.now();
            if (Number(receipt.status) !== 1) throw new Error(`Source transaction reverted: ${tx.hash}`);
            const parsed = receipt.logs
                .map(log => { try { return context.sourceContract.interface.parseLog(log); } catch { return null; } })
                .find(event => event?.name === "ContextSent");
            if (!parsed) throw new Error(`ContextSent event missing from ${tx.hash}`);
            const sourceNonce = parsed.args.nonce.toString();
            const emittedData = parsed.args.data;
            const block = await context.sourceProvider.getBlock(receipt.blockNumber);
            records[zeroBasedIndex] = {
                trial,
                phase,
                index,
                sourceNonce,
                data: emittedData,
                dataHash: ethers.keccak256(emittedData),
                correlationKey: correlationKey(emittedData, sourceNonce),
                sendStartedAtUnixMs,
                broadcastAtUnixMs,
                sourceConfirmedAtUnixMs,
                sourceTransactionHash: tx.hash,
                sourceBlockNumber: receipt.blockNumber,
                sourceBlockTimestampUnixMs: block ? Number(block.timestamp) * 1000 : null,
                sourceGasUsed: receipt.gasUsed.toString(),
                destination: null,
                complete: false
            };
        }
    }

    const workers = Array.from({ length: Math.min(options.concurrency, count) }, () => worker());
    await Promise.all(workers);

    const expected = new Map(records.map(record => [record.correlationKey, record]));
    let nextDestinationBlock = destinationStartBlock + 1;
    const deadline = Date.now() + options.timeoutSeconds * 1000;
    while (Date.now() < deadline && records.some(record => !record.destination)) {
        const latest = await context.destinationProvider.getBlockNumber();
        if (latest >= nextDestinationBlock) {
            const events = await queryInChunks(context.destinationContract, "MessageReceived", nextDestinationBlock, latest);
            for (const event of events) {
                const record = expected.get(correlationKey(event.args.data, event.args.nonce));
                if (!record || record.destination) continue;
                const receipt = await context.destinationProvider.getTransactionReceipt(event.transactionHash);
                const block = await context.destinationProvider.getBlock(receipt.blockNumber);
                record.destination = {
                    observedAtUnixMs: Date.now(),
                    transactionHash: event.transactionHash,
                    blockNumber: receipt.blockNumber,
                    blockTimestampUnixMs: block ? Number(block.timestamp) * 1000 : null,
                    gasUsed: receipt.gasUsed.toString(),
                    status: Number(receipt.status)
                };
            }
            nextDestinationBlock = latest + 1;
        }
        if (records.some(record => !record.destination)) await delay(options.pollMs);
    }

    for (const record of records) {
        record.complete = Boolean(record.destination && record.destination.status === 1);
        record.sourceConfirmationMs = record.sourceConfirmedAtUnixMs - record.sendStartedAtUnixMs;
        record.clientObservedE2eMs = record.complete
            ? record.destination.observedAtUnixMs - record.sendStartedAtUnixMs
            : null;
        record.crossChainBlockTimestampDeltaMs = record.complete
            && Number.isFinite(record.sourceBlockTimestampUnixMs)
            && Number.isFinite(record.destination.blockTimestampUnixMs)
            ? record.destination.blockTimestampUnixMs - record.sourceBlockTimestampUnixMs
            : null;
    }
    return records;
}

function createBatchRows(records) {
    const groups = new Map();
    for (const record of records.filter(record => record.complete && record.phase === "measurement")) {
        const key = record.destination.transactionHash;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(record);
    }
    return [...groups.entries()].map(([transactionHash, members]) => {
        const started = Math.min(...members.map(record => record.sendStartedAtUnixMs));
        const completed = Math.max(...members.map(record => record.destination.observedAtUnixMs));
        return {
            trial: members[0].trial,
            destination_batch_id: members[0].rc2dcBatchId || "",
            destination_tx_hash: transactionHash,
            message_count: members.length,
            started_at_unix_ms: started,
            completed_at_unix_ms: completed,
            batch_completion_ms: completed - started,
            destination_gas_used: members[0].destination.gasUsed
        };
    });
}

function createTrialRows(records, options) {
    const rows = [];
    for (let trial = 1; trial <= options.trials; trial++) {
        const members = records.filter(record => record.trial === trial && record.phase === "measurement");
        const complete = members.filter(record => record.complete);
        const started = members.length ? Math.min(...members.map(record => record.sendStartedAtUnixMs)) : null;
        const completed = complete.length ? Math.max(...complete.map(record => record.destination.observedAtUnixMs)) : null;
        const durationMs = started !== null && completed !== null ? completed - started : null;
        const latencies = complete.map(record => record.clientObservedE2eMs);
        rows.push({
            trial,
            requested_transactions: members.length,
            completed_transactions: complete.length,
            success_rate: members.length ? complete.length / members.length : 0,
            measurement_duration_ms: durationMs,
            completed_throughput_tx_per_s: durationMs > 0 ? complete.length / (durationMs / 1000) : null,
            e2e_mean_ms: mean(latencies),
            e2e_p50_ms: percentile(latencies, 0.5),
            e2e_p95_ms: percentile(latencies, 0.95),
            destination_batches: new Set(complete.map(record => record.destination.transactionHash)).size
        });
    }
    return rows;
}

function flattenTransactions(records) {
    return records.map(record => ({
        trial: record.trial,
        phase: record.phase,
        index: record.index,
        complete: record.complete ? 1 : 0,
        source_nonce: record.sourceNonce,
        correlation_key: record.correlationKey,
        source_tx_hash: record.sourceTransactionHash,
        source_block: record.sourceBlockNumber,
        source_gas_used: record.sourceGasUsed,
        relay: record.relay || "",
        sc2rc_batch_id: record.sc2rcBatchId || "",
        sc2rc_proof_ms: record.sc2rcProofMs ?? "",
        relay_tx_hash: record.relayTransactionHash || "",
        relay_gas_used: record.relayGasUsed || "",
        rc2dc_batch_id: record.rc2dcBatchId || "",
        rc2dc_proof_ms: record.rc2dcProofMs ?? "",
        destination_tx_hash: record.destination?.transactionHash || "",
        destination_block: record.destination?.blockNumber ?? "",
        destination_gas_used: record.destination?.gasUsed || "",
        source_confirmation_ms: record.sourceConfirmationMs,
        client_observed_e2e_ms: record.clientObservedE2eMs ?? "",
        cross_chain_block_timestamp_delta_ms: record.crossChainBlockTimestampDeltaMs ?? ""
    }));
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const state = readState();
    const context = await buildContext(state);
    const outputDir = path.resolve(state.evidenceDir);
    const manifestPath = path.join(outputDir, "local_e2e_benchmark_manifest.json");
    const checkpointPath = path.join(outputDir, "local_e2e_benchmark_checkpoint.json");

    console.log(`Local E2E benchmark preflight for ${state.runId}`);
    console.log(`  Source:      ${state.sourceRpc} ${state.sourceAppAddress}`);
    console.log(`  Destination: ${state.destinationRpc} ${state.destinationReceiverAddress}`);
    console.log(`  Workload:    ${options.trials} trial(s) x ${options.transactions} measured tx; warm-up=${options.warmup}; concurrency=${options.concurrency}`);
    if (!options.run) {
        console.log("Preflight passed. No transaction was sent (add --run). ");
        return;
    }
    if (fs.existsSync(manifestPath) || fs.existsSync(checkpointPath)) {
        throw new Error(`Refusing to append or overwrite benchmark output in ${outputDir}`);
    }

    const startedAtUtc = new Date().toISOString();
    const allRecords = [];
    const writeCheckpoint = status => fs.writeFileSync(checkpointPath, JSON.stringify({
        schemaVersion: 1,
        runId: state.runId,
        status,
        updatedAtUtc: new Date().toISOString(),
        options,
        completedRecords: allRecords.filter(record => record.complete).length,
        records: allRecords
    }, jsonReplacer, 2));
    writeCheckpoint("STARTED");

    for (let trial = 1; trial <= options.trials; trial++) {
        console.log(`Trial ${trial}/${options.trials}: warm-up ${options.warmup}`);
        allRecords.push(...await sendPhase(context, state, options, trial, "warmup", options.warmup));
        writeCheckpoint(`TRIAL_${trial}_WARMUP_COMPLETE`);
        console.log(`Trial ${trial}/${options.trials}: measurement ${options.transactions}`);
        allRecords.push(...await sendPhase(context, state, options, trial, "measurement", options.transactions));
        writeCheckpoint(`TRIAL_${trial}_MEASUREMENT_COMPLETE`);
    }

    flattenStageEvents(outputDir, allRecords);
    const transactionRows = flattenTransactions(allRecords);
    const batchRows = createBatchRows(allRecords);
    const trialRows = createTrialRows(allRecords, options);
    const measured = allRecords.filter(record => record.phase === "measurement");
    const completed = measured.filter(record => record.complete);
    const manifest = {
        schemaVersion: 1,
        runId: state.runId,
        provenance: "CONTROLLED_LOCAL_HARDHAT_PIPELINE_WITH_REAL_GROTH16_PROOFS",
        warning: "This benchmark uses twelve local Hardhat processes and synthetic fixed relay metrics. It measures controlled local pipeline performance, not public-network or physical cross-chain latency.",
        startedAtUtc,
        finishedAtUtc: new Date().toISOString(),
        configuration: options,
        requestedMeasurementTransactions: measured.length,
        completedMeasurementTransactions: completed.length,
        successRate: measured.length ? completed.length / measured.length : 0,
        independentUnit: "trial; transaction rows sharing a destination batch are not independent",
        sourceChainId: context.sourceChainId,
        destinationChainId: context.destinationChainId,
        software: { node: process.version, platform: process.platform, architecture: process.arch },
        hardware: {
            cpuModel: os.cpus()[0]?.model || null,
            logicalCpus: os.cpus().length,
            totalMemoryBytes: os.totalmem()
        },
        files: [
            "local_e2e_transactions.json",
            "local_e2e_transactions.csv",
            "local_e2e_batches.csv",
            "local_e2e_trials.csv",
            "prover_sc2rc_stage_events.jsonl",
            "prover_rc2dc_stage_events.jsonl"
        ]
    };
    fs.writeFileSync(path.join(outputDir, "local_e2e_transactions.json"), JSON.stringify(allRecords, jsonReplacer, 2));
    fs.writeFileSync(path.join(outputDir, "local_e2e_transactions.csv"), toCsv(transactionRows, Object.keys(transactionRows[0])));
    fs.writeFileSync(path.join(outputDir, "local_e2e_batches.csv"), toCsv(batchRows, batchRows.length ? Object.keys(batchRows[0]) : ["trial"]));
    fs.writeFileSync(path.join(outputDir, "local_e2e_trials.csv"), toCsv(trialRows, Object.keys(trialRows[0])));
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, jsonReplacer, 2));
    writeCheckpoint(completed.length === measured.length ? "COMPLETE" : "INCOMPLETE");

    console.log(`Benchmark written to ${outputDir}`);
    console.log(`Complete measured transactions: ${completed.length}/${measured.length}`);
    for (const row of trialRows) {
        console.log(`  Trial ${row.trial}: ${row.completed_transactions}/${row.requested_transactions}, ${row.completed_throughput_tx_per_s?.toFixed(3) || "n/a"} tx/s, p50=${row.e2e_p50_ms?.toFixed(0) || "n/a"}ms, p95=${row.e2e_p95_ms?.toFixed(0) || "n/a"}ms`);
    }
    if (completed.length !== measured.length) process.exitCode = 2;
}

main().catch(error => {
    console.error(`Local E2E benchmark failed: ${error.shortMessage || error.message}`);
    process.exitCode = 1;
});
