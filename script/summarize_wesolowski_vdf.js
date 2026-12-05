const fs = require("fs");
const path = require("path");
const {
    atomicWriteJson,
    bootstrapMeanCi,
    summarize,
    writeCsv,
} = require("./lib/scenario3-benchmark");

const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
    const options = { runId: null, samples: 10000, seed: "20260722-vdf" };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === "--run-id") options.runId = argv[++i];
        else if (argv[i] === "--samples") options.samples = Number(argv[++i]);
        else if (argv[i] === "--seed") options.seed = String(argv[++i]);
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!options.runId) throw new Error("--run-id is required");
    if (!Number.isInteger(options.samples) || options.samples < 1) throw new Error("--samples must be a positive integer");
    return options;
}

function metric(values, options, name) {
    return {
        ...summarize(values),
        bootstrap95CiMean: bootstrapMeanCi(values, options.samples, `${options.seed}:${name}`),
    };
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const runDir = path.join(ROOT, "evidence", "scenario3", options.runId);
    const manifestPath = path.join(runDir, "vdf_manifest.json");
    const trialsPath = path.join(runDir, "vdf_trials.json");
    if (!fs.existsSync(manifestPath) || !fs.existsSync(trialsPath)) throw new Error(`VDF evidence not found: ${runDir}`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const trials = JSON.parse(fs.readFileSync(trialsPath, "utf8"));
    if (manifest.status !== "COMPLETE" || manifest.completedMeasurements !== trials.length) throw new Error("VDF evidence is incomplete");
    if (!trials.every((row) => row.offchainVerified && row.localEvmVerified)) throw new Error("At least one VDF proof was not verified");
    if (!trials.every((row) => row.construction === "WESOLOWSKI_RSA2048_V2_OPTIMIZED_VERIFIER")) throw new Error("Unexpected or mixed VDF schema");

    const publication = {
        schemaVersion: 1,
        runId: options.runId,
        provenance: manifest.provenance,
        independentUnit: "sequential measured VDF repetition",
        bootstrap: { samples: options.samples, seed: options.seed },
        measurements: trials.length,
        allProofsVerified: true,
        evaluationTimeMs: metric(trials.map((row) => row.evaluationTimeMs), options, "evaluation"),
        proofGenerationTimeMs: metric(trials.map((row) => row.proofGenerationTimeMs), options, "proof"),
        offchainVerificationTimeMs: metric(trials.map((row) => row.offchainVerificationTimeMs), options, "verification"),
        hashToPrimeAttempts: metric(trials.map((row) => row.hashToPrimeAttempts), options, "hash-to-prime"),
        localReceiptGas: metric(trials.map((row) => row.gasUsed), options, "gas"),
        warning: "Controlled local RSA-2048 Wesolowski benchmark. It supports sequential-work and amortized epoch/batch verification claims, not physical latency, per-message affordability, or public-testnet gas.",
    };
    atomicWriteJson(path.join(runDir, "vdf_publication_summary.json"), publication);
    const rows = [
        ["evaluation_time_ms", publication.evaluationTimeMs],
        ["proof_generation_time_ms", publication.proofGenerationTimeMs],
        ["offchain_verification_time_ms", publication.offchainVerificationTimeMs],
        ["hash_to_prime_attempts", publication.hashToPrimeAttempts],
        ["local_receipt_gas", publication.localReceiptGas],
    ].map(([name, value]) => ({ metric: name, ...value, ciLow: value.bootstrap95CiMean[0], ciHigh: value.bootstrap95CiMean[1] }));
    writeCsv(path.join(runDir, "vdf_publication_summary.csv"), rows,
        ["metric", "count", "mean", "median", "sampleStandardDeviation", "min", "max", "ciLow", "ciHigh"]);
    console.log(`VDF publication summary written to ${runDir}`);
}

try {
    main();
} catch (error) {
    console.error(`VDF summary failed: ${error.message}`);
    process.exitCode = 1;
}
