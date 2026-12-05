"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { toCsv } = require("./lib/e2e-evidence");

function parseArgs(argv) {
    const options = { benchmarkId: null, bootstrapSamples: 10000,
        seed: "CHARON-E2C-PUBLIC-BOOTSTRAP-V1" };
    for (let index = 0; index < argv.length; index++) {
        if (argv[index] === "--benchmark-id") options.benchmarkId = argv[++index];
        else if (argv[index] === "--bootstrap-samples") options.bootstrapSamples = Number(argv[++index]);
        else if (argv[index] === "--seed") options.seed = argv[++index];
        else throw new Error(`Unknown argument: ${argv[index]}`);
    }
    if (!options.benchmarkId || !/^[a-zA-Z0-9_-]+$/.test(options.benchmarkId)) {
        throw new Error("Safe --benchmark-id is required");
    }
    return options;
}

function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function percentile(values, p) {
    const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * p;
    const lower = Math.floor(position); const upper = Math.ceil(position);
    return lower === upper ? sorted[lower]
        : sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}
function bootstrapMean(values, samples, rng) {
    const estimates = [];
    for (let sample = 0; sample < samples; sample++) {
        let total = 0;
        for (let index = 0; index < values.length; index++) {
            total += values[Math.floor(rng() * values.length)];
        }
        estimates.push(total / values.length);
    }
    return [percentile(estimates, 0.025), percentile(estimates, 0.975)];
}
function describe(name, values, options) {
    const ci = bootstrapMean(values, options.bootstrapSamples,
        seedrandom(`${options.seed}:${name}`));
    return { n: values.length, mean: mean(values), median: percentile(values, 0.5),
        p95: percentile(values, 0.95), bootstrap95CiMean: ci };
}
function secondsBetween(left, right) {
    return (Date.parse(right) - Date.parse(left)) / 1000;
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const root = path.resolve(__dirname, "..");
    const directory = path.join(root, "evidence", "e2c-benchmark", options.benchmarkId);
    const manifestFile = path.join(directory, "benchmark-manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8").replace(/^\uFEFF/, ""));
    if (manifest.status !== "COMPLETE" || manifest.completedTrials !== manifest.requestedTrials) {
        throw new Error("Refusing to summarize an incomplete E2C benchmark");
    }
    const rows = [];
    const operationRows = [];
    for (const trial of manifest.trials.sort((a, b) => a.trial - b.trial)) {
        const evidenceFile = path.join(root, "evidence", "e2c-public", trial.runId, "evidence.json");
        const evidence = JSON.parse(fs.readFileSync(evidenceFile, "utf8").replace(/^\uFEFF/, ""));
        const byOperation = Object.fromEntries(evidence.transactions
            .filter(item => !item.skipped).map(item => [item.operation, item]));
        const required = ["authorize_snapshot", "propose_inference", "finalize_inference",
            "select_route", "dispatch", "confirm_source", "destination_execute",
            "confirm_destination_execution", "confirm_destination_finality"];
        if (evidence.status !== "E2C_PUBLIC_VERTICAL_SLICE_PASS"
            || required.some(operation => !byOperation[operation])) {
            throw new Error(`Incomplete lifecycle evidence in ${trial.runId}`);
        }
        const sourceGas = evidence.transactions.filter(item => Number(item.chainId) === 84532 && !item.skipped)
            .reduce((sum, item) => sum + BigInt(item.gasUsed), 0n);
        const destinationGas = evidence.transactions
            .filter(item => Number(item.chainId) === 11155111 && !item.skipped)
            .reduce((sum, item) => sum + BigInt(item.gasUsed), 0n);
        for (const item of evidence.transactions.filter(item => !item.skipped)) {
            operationRows.push({ trial: trial.trial, operation: item.operation,
                chain_id: Number(item.chainId), gas: Number(item.gasUsed),
                cost_wei: Number(item.costWei || 0) });
        }
        rows.push({ trial: trial.trial, run_id: trial.runId, success: 1,
            total_lifecycle_s: secondsBetween(byOperation.authorize_snapshot.blockTimestampUtc,
                byOperation.confirm_destination_finality.blockTimestampUtc),
            snapshot_to_proposal_s: secondsBetween(byOperation.authorize_snapshot.blockTimestampUtc,
                byOperation.propose_inference.blockTimestampUtc),
            inference_challenge_s: secondsBetween(byOperation.propose_inference.blockTimestampUtc,
                byOperation.finalize_inference.blockTimestampUtc),
            post_finalize_to_route_s: secondsBetween(byOperation.finalize_inference.blockTimestampUtc,
                byOperation.select_route.blockTimestampUtc),
            route_to_destination_execution_s: secondsBetween(byOperation.select_route.blockTimestampUtc,
                byOperation.destination_execute.blockTimestampUtc),
            dispatch_to_destination_execution_s: secondsBetween(byOperation.dispatch.blockTimestampUtc,
                byOperation.destination_execute.blockTimestampUtc),
            destination_confirmation_s: secondsBetween(byOperation.destination_execute.blockTimestampUtc,
                byOperation.confirm_destination_finality.blockTimestampUtc),
            source_gas: Number(sourceGas), destination_gas: Number(destinationGas),
            total_gas: Number(sourceGas + destinationGas) });
    }
    const metricNames = ["total_lifecycle_s", "snapshot_to_proposal_s", "inference_challenge_s",
        "post_finalize_to_route_s",
        "route_to_destination_execution_s", "dispatch_to_destination_execution_s",
        "destination_confirmation_s", "source_gas", "destination_gas", "total_gas"];
    const metrics = Object.fromEntries(metricNames.map(name => [name,
        describe(name, rows.map(row => row[name]), options)]));
    const sharedOperations = new Set(["authorize_snapshot", "propose_inference",
        "finalize_inference", "withdraw_proposer_bond"]);
    const operations = [...new Set(operationRows.map(row => row.operation))];
    const operationBreakdown = operations.map(operation => {
        const values = operationRows.filter(row => row.operation === operation);
        return { operation, scope: sharedOperations.has(operation) ? "epoch_shared" : "per_message",
            chain_id: values[0].chain_id, mean_gas: mean(values.map(row => row.gas)),
            min_gas: Math.min(...values.map(row => row.gas)),
            max_gas: Math.max(...values.map(row => row.gas)),
            mean_cost_wei: mean(values.map(row => row.cost_wei)) };
    });
    const sharedGas = operationBreakdown.filter(row => row.scope === "epoch_shared")
        .reduce((sum, row) => sum + row.mean_gas, 0);
    const perMessageGas = operationBreakdown.filter(row => row.scope === "per_message")
        .reduce((sum, row) => sum + row.mean_gas, 0);
    const amortizedGas = [1, 5, 10, 25, 50, 100].map(batchSize => ({
        messages_per_epoch: batchSize, epoch_shared_gas: sharedGas,
        per_message_unshared_gas: perMessageGas,
        amortized_gas_per_message: perMessageGas + sharedGas / batchSize
    }));
    const summary = { schemaVersion: 1, benchmarkId: options.benchmarkId,
        createdAtUtc: new Date().toISOString(), status: "COMPLETE",
        independentUnit: "complete public-testnet lifecycle trial",
        trials: rows.length, successes: rows.reduce((sum, row) => sum + row.success, 0),
        successRate: mean(rows.map(row => row.success)),
        bootstrap: { samples: options.bootstrapSamples, seed: options.seed },
        measurement: "receipt block-timestamp spans across the two public testnets",
        warning: "Sequential single-message trials include the optimistic challenge window and destination confirmation policy. They do not estimate saturated throughput, source consensus finality, or physical network latency.",
        metrics, gasAccounting: {
            definition: "sum of gasUsed for all successful receipts in one unbatched lifecycle trial",
            epochSharedOperations: [...sharedOperations],
            epochSharedMeanGas: sharedGas, perMessageMeanGas: perMessageGas,
            unbatchedTotalMeanGas: sharedGas + perMessageGas,
            warning: "Amortized rows are arithmetic projections from measured receipts, not an implemented batch benchmark."
        } };
    fs.writeFileSync(path.join(directory, "trial-metrics.csv"), toCsv(rows, Object.keys(rows[0])));
    fs.writeFileSync(path.join(directory, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
    fs.writeFileSync(path.join(directory, "operation-breakdown.csv"),
        toCsv(operationBreakdown, Object.keys(operationBreakdown[0])));
    fs.writeFileSync(path.join(directory, "amortized-gas.csv"),
        toCsv(amortizedGas, Object.keys(amortizedGas[0])));
    const flat = { benchmark_id: options.benchmarkId, trials: rows.length,
        success_rate: summary.successRate };
    for (const [name, value] of Object.entries(metrics)) {
        flat[`${name}_mean`] = value.mean; flat[`${name}_median`] = value.median;
        flat[`${name}_p95`] = value.p95;
        flat[`${name}_ci95_low`] = value.bootstrap95CiMean[0];
        flat[`${name}_ci95_high`] = value.bootstrap95CiMean[1];
    }
    fs.writeFileSync(path.join(directory, "summary.csv"), toCsv([flat], Object.keys(flat)));
    console.log(`E2C benchmark summary written to ${directory}`);
    console.log(`  Success: ${summary.successes}/${summary.trials}`);
    console.log(`  Mean total lifecycle: ${metrics.total_lifecycle_s.mean.toFixed(1)} s`);
    console.log(`  Mean route-to-destination execution: ${metrics.route_to_destination_execution_s.mean.toFixed(1)} s`);
    console.log(`  Mean total gas: ${metrics.total_gas.mean.toFixed(0)}`);
}

try { main(); }
catch (error) {
    console.error(`E2C benchmark summary failed: ${error.message}`);
    process.exitCode = 1;
}
