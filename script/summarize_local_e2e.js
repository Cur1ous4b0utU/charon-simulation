const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { parseJsonText, toCsv } = require("./lib/e2e-evidence");

function parseArgs(argv) {
    const options = { runId: null, bootstrapSamples: 10000, seed: "20260720-local-e2e" };
    for (let index = 0; index < argv.length; index++) {
        const arg = argv[index];
        if (arg === "--run-id") options.runId = argv[++index];
        else if (arg === "--bootstrap-samples") options.bootstrapSamples = Number(argv[++index]);
        else if (arg === "--seed") options.seed = argv[++index];
        else throw new Error(`Unknown argument: ${arg}`);
    }
    if (!options.runId) throw new Error("--run-id is required");
    if (!Number.isInteger(options.bootstrapSamples) || options.bootstrapSamples < 1000) {
        throw new Error("--bootstrap-samples must be an integer >= 1000");
    }
    options.runId = options.runId.replace(/[^a-zA-Z0-9_-]/g, "_");
    return options;
}

function parseSimpleCsv(file) {
    const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const columns = lines.shift().split(",");
    return lines.map(line => {
        const values = line.split(",");
        return Object.fromEntries(columns.map((column, index) => [column, values[index]]));
    });
}

function mean(values) {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function sampleStandardDeviation(values) {
    const center = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1));
}

function percentile(values, probability) {
    const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * probability;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    if (lower === upper) return sorted[lower];
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function bootstrapMeanCi(values, samples, rng) {
    const means = [];
    for (let sample = 0; sample < samples; sample++) {
        let total = 0;
        for (let index = 0; index < values.length; index++) {
            total += values[Math.floor(rng() * values.length)];
        }
        means.push(total / values.length);
    }
    return [percentile(means, 0.025), percentile(means, 0.975)];
}

function summarizeMetric(name, values, options) {
    const rng = seedrandom(`${options.seed}:${name}`);
    const [ciLow, ciHigh] = bootstrapMeanCi(values, options.bootstrapSamples, rng);
    return {
        mean: mean(values),
        median: median(values),
        sampleStandardDeviation: sampleStandardDeviation(values),
        bootstrap95CiMean: [ciLow, ciHigh]
    };
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const projectRoot = path.join(__dirname, "..");
    const directory = path.join(projectRoot, "evidence", "local-e2e", options.runId);
    const manifest = parseJsonText(fs.readFileSync(path.join(directory, "local_e2e_benchmark_manifest.json"), "utf8"));
    const trials = parseSimpleCsv(path.join(directory, "local_e2e_trials.csv"));
    const batches = parseSimpleCsv(path.join(directory, "local_e2e_batches.csv"));
    if (manifest.completedMeasurementTransactions !== manifest.requestedMeasurementTransactions) {
        throw new Error("Refusing to summarize an incomplete benchmark");
    }
    if (trials.length !== manifest.configuration.trials) {
        throw new Error(`Expected ${manifest.configuration.trials} trials, found ${trials.length}`);
    }
    const numberColumn = name => trials.map(row => Number(row[name]));
    const throughput = summarizeMetric("throughput", numberColumn("completed_throughput_tx_per_s"), options);
    const p50 = summarizeMetric("p50", numberColumn("e2e_p50_ms"), options);
    const p95 = summarizeMetric("p95", numberColumn("e2e_p95_ms"), options);
    const summary = {
        schemaVersion: 1,
        runId: options.runId,
        provenance: manifest.provenance,
        independentUnit: "trial",
        warning: "Transaction-level latency values within a trial share batches and are correlated. This is controlled local Hardhat pipeline performance, not public-chain consensus/finality or physical latency.",
        bootstrap: { samples: options.bootstrapSamples, seed: options.seed },
        trials: trials.length,
        requestedMeasurementTransactions: manifest.requestedMeasurementTransactions,
        completedMeasurementTransactions: manifest.completedMeasurementTransactions,
        successRate: manifest.successRate,
        destinationBatches: batches.length,
        throughputTxPerSecond: throughput,
        trialP50E2eMs: p50,
        trialP95E2eMs: p95
    };
    const flat = {
        run_id: options.runId,
        independent_trials: trials.length,
        completed_transactions: manifest.completedMeasurementTransactions,
        success_rate: manifest.successRate,
        destination_batches: batches.length,
        throughput_mean_tx_per_s: throughput.mean,
        throughput_median_tx_per_s: throughput.median,
        throughput_bootstrap95_low: throughput.bootstrap95CiMean[0],
        throughput_bootstrap95_high: throughput.bootstrap95CiMean[1],
        trial_p50_mean_ms: p50.mean,
        trial_p50_bootstrap95_low_ms: p50.bootstrap95CiMean[0],
        trial_p50_bootstrap95_high_ms: p50.bootstrap95CiMean[1],
        trial_p95_mean_ms: p95.mean,
        trial_p95_bootstrap95_low_ms: p95.bootstrap95CiMean[0],
        trial_p95_bootstrap95_high_ms: p95.bootstrap95CiMean[1]
    };
    fs.writeFileSync(path.join(directory, "local_e2e_publication_summary.json"), JSON.stringify(summary, null, 2));
    fs.writeFileSync(path.join(directory, "local_e2e_publication_summary.csv"), toCsv([flat], Object.keys(flat)));
    console.log(`Local E2E summary written for ${options.runId}`);
    console.log(`  Throughput mean ${throughput.mean.toFixed(3)} tx/s (bootstrap 95% CI ${throughput.bootstrap95CiMean[0].toFixed(3)}-${throughput.bootstrap95CiMean[1].toFixed(3)})`);
    console.log(`  Trial p50 mean ${(p50.mean / 1000).toFixed(3)} s; trial p95 mean ${(p95.mean / 1000).toFixed(3)} s`);
}

try {
    main();
} catch (error) {
    console.error(`Local E2E summary failed: ${error.message}`);
    process.exitCode = 1;
}
