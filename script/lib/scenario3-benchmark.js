const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const seedrandom = require("seedrandom");

const NUM_WORKERS = 10;
const VECTOR_SIZE = 4869;
const VDF_MODULUS = 0xC466184039382218770265147726563336718872288111663044026601n;

function parseArgs(argv) {
    const options = {
        run: false,
        repetitions: 10,
        warmup: 1,
        vdfDelay: 65536,
        seed: "Charon2026-scenario3",
        runId: "scenario3-crypto-canonical-01",
        outputDir: null,
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === "--run") options.run = true;
        else if (arg === "--repetitions") options.repetitions = Number(argv[++i]);
        else if (arg === "--warmup") options.warmup = Number(argv[++i]);
        else if (arg === "--vdf-delay") options.vdfDelay = Number(argv[++i]);
        else if (arg === "--seed") options.seed = String(argv[++i]);
        else if (arg === "--run-id") options.runId = String(argv[++i]);
        else if (arg === "--output-dir") options.outputDir = String(argv[++i]);
        else throw new Error(`Unknown argument: ${arg}`);
    }

    for (const [name, value] of [["repetitions", options.repetitions], ["warmup", options.warmup]]) {
        if (!Number.isInteger(value) || value < (name === "repetitions" ? 1 : 0)) {
            throw new Error(`--${name} must be ${name === "repetitions" ? "a positive" : "a non-negative"} integer`);
        }
    }
    if (!Number.isSafeInteger(options.vdfDelay) || options.vdfDelay < 1 || options.vdfDelay > 10_000_000) {
        throw new Error("--vdf-delay must be an integer in [1, 10000000]");
    }
    if (!/^[A-Za-z0-9._-]+$/.test(options.runId)) {
        throw new Error("--run-id may contain only letters, digits, dot, underscore, and hyphen");
    }
    return options;
}

function makeFedAvgInput(seed, modelId) {
    const rng = seedrandom(String(seed));
    const workerWeights = Array.from({ length: NUM_WORKERS }, () =>
        Array.from({ length: VECTOR_SIZE }, () => Math.floor(rng() * 100))
    );
    const globalWeights = Array.from({ length: VECTOR_SIZE }, (_, v) => {
        let sum = 0;
        for (let worker = 0; worker < NUM_WORKERS; worker += 1) sum += workerWeights[worker][v];
        return Math.floor(sum / NUM_WORKERS);
    });
    return { workerWeights, globalWeights, modelId };
}

function sha256Buffer(value) {
    return crypto.createHash("sha256").update(value).digest("hex");
}

function sha256File(filePath) {
    return sha256Buffer(fs.readFileSync(filePath));
}

function inputCommitment(input) {
    return sha256Buffer(JSON.stringify(input));
}

function modPow(base, exponent, modulus) {
    if (modulus <= 0n || exponent < 0n) throw new Error("Invalid modular-exponentiation operands");
    let result = 1n;
    let b = ((base % modulus) + modulus) % modulus;
    let e = exponent;
    while (e > 0n) {
        if (e & 1n) result = (result * b) % modulus;
        e >>= 1n;
        b = (b * b) % modulus;
    }
    return result;
}

function ensureFreshOutputDir(outputDir) {
    if (fs.existsSync(outputDir) && fs.readdirSync(outputDir).length > 0) {
        throw new Error(`Output directory is not empty: ${outputDir}`);
    }
    fs.mkdirSync(outputDir, { recursive: true });
}

function atomicWriteJson(filePath, value) {
    const tempPath = `${filePath}.tmp`;
    fs.writeFileSync(tempPath, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(tempPath, filePath);
}

function csvEscape(value) {
    if (value === null || value === undefined) return "";
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function writeCsv(filePath, rows, columns) {
    const lines = [columns.join(",")];
    for (const row of rows) lines.push(columns.map((column) => csvEscape(row[column])).join(","));
    fs.writeFileSync(filePath, `${lines.join("\n")}\n`);
}

function summarize(values) {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const median = sorted.length % 2
        ? sorted[(sorted.length - 1) / 2]
        : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
    const variance = values.length > 1
        ? values.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / (values.length - 1)
        : 0;
    return { count: values.length, mean, median, sampleStandardDeviation: Math.sqrt(variance), min: sorted[0], max: sorted[sorted.length - 1] };
}

function bootstrapMeanCi(values, samples, seed, alpha = 0.05) {
    if (!Array.isArray(values) || values.length === 0) throw new Error("Bootstrap requires at least one value");
    if (!Number.isInteger(samples) || samples < 1) throw new Error("Bootstrap samples must be a positive integer");
    const rng = seedrandom(String(seed));
    const means = [];
    for (let sample = 0; sample < samples; sample += 1) {
        let total = 0;
        for (let i = 0; i < values.length; i += 1) total += values[Math.floor(rng() * values.length)];
        means.push(total / values.length);
    }
    means.sort((a, b) => a - b);
    const quantile = (p) => {
        const position = (means.length - 1) * p;
        const lower = Math.floor(position);
        const upper = Math.ceil(position);
        return means[lower] + (means[upper] - means[lower]) * (position - lower);
    };
    return [quantile(alpha / 2), quantile(1 - alpha / 2)];
}

function hardwareProfile() {
    const cpus = os.cpus();
    return {
        capturedAtUtc: new Date().toISOString(),
        platform: process.platform,
        architecture: process.arch,
        nodeVersion: process.version,
        cpuModel: cpus[0]?.model || "unknown",
        logicalCpus: cpus.length,
        totalMemoryBytes: os.totalmem(),
        freeMemoryBytesAtStart: os.freemem(),
        hostnameHash: sha256Buffer(os.hostname()).slice(0, 16),
    };
}

module.exports = {
    NUM_WORKERS,
    VECTOR_SIZE,
    VDF_MODULUS,
    atomicWriteJson,
    bootstrapMeanCi,
    ensureFreshOutputDir,
    hardwareProfile,
    inputCommitment,
    makeFedAvgInput,
    modPow,
    parseArgs,
    sha256File,
    summarize,
    writeCsv,
};
