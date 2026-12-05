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
    const options = { runId: null, samples: 10000, seed: "20260720-scenario3" };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === "--run-id") options.runId = argv[++i];
        else if (argv[i] === "--samples") options.samples = Number(argv[++i]);
        else if (argv[i] === "--seed") options.seed = argv[++i];
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!options.runId) throw new Error("--run-id is required");
    if (!Number.isInteger(options.samples) || options.samples < 1) throw new Error("--samples must be a positive integer");
    return options;
}

function metric(values, options) {
    return {
        ...summarize(values),
        bootstrap95CiMean: bootstrapMeanCi(values, options.samples, options.seed),
    };
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const runDir = path.join(ROOT, "evidence", "scenario3", options.runId);
    const manifestPath = path.join(runDir, "scenario3_manifest.json");
    const trialsPath = path.join(runDir, "scenario3_trials.json");
    if (!fs.existsSync(manifestPath) || !fs.existsSync(trialsPath)) throw new Error(`Scenario 3 evidence not found: ${runDir}`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const trials = JSON.parse(fs.readFileSync(trialsPath, "utf8"));
    if (manifest.status !== "COMPLETE" || manifest.completedMeasurements !== trials.length) throw new Error("Scenario 3 evidence is incomplete");
    if (!trials.every((row) => row.offchainVerified && row.localEvmVerified)) throw new Error("At least one Groth16 proof was not verified");
    const hasWesolowskiV2 = trials.every((row) => row.vdfConstruction === "WESOLOWSKI_RSA2048_V2"
        && row.vdfOffchainVerified && row.vdfLocalEvmVerified);
    const hasLegacyModexp = trials.every((row) => row.modexpGenerationTimeMs !== undefined && row.modexpGasUsed !== undefined);
    if (!hasWesolowskiV2 && !hasLegacyModexp) throw new Error("Scenario 3 VDF evidence is incomplete or has a mixed schema");

    const publication = {
        schemaVersion: 1,
        runId: options.runId,
        provenance: manifest.provenance,
        independentUnit: "sequential measured proof repetition",
        bootstrap: { samples: options.samples, seed: options.seed },
        measurements: trials.length,
        allProofsVerified: true,
        provingTimeMs: metric(trials.map((row) => row.provingTimeMs), options),
        offchainVerificationTimeMs: metric(trials.map((row) => row.offchainVerificationTimeMs), options),
        processMaxRssMb: summarize(trials.map((row) => row.processMaxRssMb)),
        zkmlLocalReceiptGas: metric(trials.map((row) => row.zkmlGasUsed), options),
        vdfProfile: hasWesolowskiV2 ? "WESOLOWSKI_RSA2048_V2" : "LEGACY_MODEXP_STATEMENT",
        warning: hasWesolowskiV2
            ? "Controlled local Groth16 and RSA-2048 Wesolowski component benchmark. The VDF supports a sequential-work claim, not public-testnet gas, ZK-TLS, physical distance, network latency, or a complete model-bound fraud proof."
            : "Controlled local cryptographic/EVM component benchmark. Legacy ModExp is not a complete VDF, public-testnet gas, ZK-TLS, a complete model-bound fraud proof, or physical latency.",
    };
    if (hasWesolowskiV2) {
        publication.vdfEvaluationTimeMs = metric(trials.map((row) => row.vdfEvaluationTimeMs), options);
        publication.vdfProofGenerationTimeMs = metric(trials.map((row) => row.vdfProofGenerationTimeMs), options);
        publication.vdfOffchainVerificationTimeMs = metric(trials.map((row) => row.vdfOffchainVerificationTimeMs), options);
        publication.vdfLocalReceiptGas = metric(trials.map((row) => row.vdfGasUsed), options);
    } else {
        publication.modexpGenerationTimeMs = metric(trials.map((row) => row.modexpGenerationTimeMs), options);
        publication.modexpLocalReceiptGas = metric(trials.map((row) => row.modexpGasUsed), options);
    }
    atomicWriteJson(path.join(runDir, "scenario3_publication_summary.json"), publication);
    const rows = [
        { metric: "proving_time_ms", ...publication.provingTimeMs, ciLow: publication.provingTimeMs.bootstrap95CiMean[0], ciHigh: publication.provingTimeMs.bootstrap95CiMean[1] },
        { metric: "offchain_verification_time_ms", ...publication.offchainVerificationTimeMs, ciLow: publication.offchainVerificationTimeMs.bootstrap95CiMean[0], ciHigh: publication.offchainVerificationTimeMs.bootstrap95CiMean[1] },
        { metric: "zkml_local_receipt_gas", ...publication.zkmlLocalReceiptGas, ciLow: publication.zkmlLocalReceiptGas.bootstrap95CiMean[0], ciHigh: publication.zkmlLocalReceiptGas.bootstrap95CiMean[1] },
    ];
    if (hasWesolowskiV2) {
        for (const [name, value] of [
            ["vdf_evaluation_time_ms", publication.vdfEvaluationTimeMs],
            ["vdf_proof_generation_time_ms", publication.vdfProofGenerationTimeMs],
            ["vdf_offchain_verification_time_ms", publication.vdfOffchainVerificationTimeMs],
            ["vdf_local_receipt_gas", publication.vdfLocalReceiptGas],
        ]) rows.push({ metric: name, ...value, ciLow: value.bootstrap95CiMean[0], ciHigh: value.bootstrap95CiMean[1] });
    } else {
        rows.push({ metric: "modexp_generation_time_ms", ...publication.modexpGenerationTimeMs, ciLow: publication.modexpGenerationTimeMs.bootstrap95CiMean[0], ciHigh: publication.modexpGenerationTimeMs.bootstrap95CiMean[1] });
        rows.push({ metric: "modexp_local_receipt_gas", ...publication.modexpLocalReceiptGas, ciLow: publication.modexpLocalReceiptGas.bootstrap95CiMean[0], ciHigh: publication.modexpLocalReceiptGas.bootstrap95CiMean[1] });
    }
    writeCsv(path.join(runDir, "scenario3_publication_summary.csv"), rows,
        ["metric", "count", "mean", "median", "sampleStandardDeviation", "min", "max", "ciLow", "ciHigh"]);
    console.log(`Scenario 3 publication summary written to ${runDir}`);
}

try {
    main();
} catch (error) {
    console.error(`Scenario 3 summary failed: ${error.message}`);
    process.exitCode = 1;
}
