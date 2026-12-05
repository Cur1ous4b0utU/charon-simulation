"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const DEFAULT_RECLAIM_ADDRESS = "0xF90085f5Fd1a3bEb8678623409b3811eCeC5f6A5";
const DEFAULT_CHAIN_ID = 84532;
const DEFAULT_URL = "https://api.github.com/repos/reclaimprotocol/zk-fetch";
const DEFAULT_MATCH_VALUE = "\"full_name\"\\s*:\\s*\"reclaimprotocol/zk-fetch\"";

function parseArgs(argv) {
    const options = {
        run: false,
        send: false,
        count: 10,
        warmup: 1,
        runId: "reclaim-zktls-canonical-01",
        outputDir: null,
        url: DEFAULT_URL,
        matchType: "regex",
        matchValue: DEFAULT_MATCH_VALUE,
        engine: "stwo",
        timeoutSeconds: 900,
        retries: 3,
        retryIntervalMs: 5000,
        reclaimAddress: DEFAULT_RECLAIM_ADDRESS,
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === "--run") options.run = true;
        else if (arg === "--send") options.send = true;
        else if (arg === "--count") options.count = Number(argv[++i]);
        else if (arg === "--warmup") options.warmup = Number(argv[++i]);
        else if (arg === "--run-id") options.runId = String(argv[++i]);
        else if (arg === "--output-dir") options.outputDir = String(argv[++i]);
        else if (arg === "--url") options.url = String(argv[++i]);
        else if (arg === "--match-type") options.matchType = String(argv[++i]);
        else if (arg === "--match-value") options.matchValue = String(argv[++i]);
        else if (arg === "--engine") options.engine = String(argv[++i]);
        else if (arg === "--timeout-seconds") options.timeoutSeconds = Number(argv[++i]);
        else if (arg === "--retries") options.retries = Number(argv[++i]);
        else if (arg === "--retry-interval-ms") options.retryIntervalMs = Number(argv[++i]);
        else if (arg === "--reclaim-address") options.reclaimAddress = String(argv[++i]);
        else throw new Error(`Unknown argument: ${arg}`);
    }

    if (options.send && !options.run) throw new Error("--send requires --run");
    for (const [name, value, minimum] of [
        ["count", options.count, 1],
        ["warmup", options.warmup, 0],
        ["timeout-seconds", options.timeoutSeconds, 1],
        ["retries", options.retries, 1],
        ["retry-interval-ms", options.retryIntervalMs, 0],
    ]) {
        if (!Number.isInteger(value) || value < minimum) {
            throw new Error(`--${name} must be an integer >= ${minimum}`);
        }
    }
    if (!/^[A-Za-z0-9._-]+$/.test(options.runId)) {
        throw new Error("--run-id may contain only letters, digits, dot, underscore, and hyphen");
    }
    if (!new URL(options.url).protocol.startsWith("https")) throw new Error("--url must use HTTPS");
    if (!new Set(["contains", "regex"]).has(options.matchType)) {
        throw new Error("--match-type must be contains or regex");
    }
    if (!options.matchValue) throw new Error("--match-value must not be empty");
    if (!new Set(["stwo", "snarkjs"]).has(options.engine)) {
        throw new Error("--engine must be stwo or snarkjs");
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(options.reclaimAddress)) {
        throw new Error("--reclaim-address must be an EVM address");
    }
    return options;
}

function buildExpectedClaimParams(options) {
    return {
        url: options.url,
        method: "GET",
        body: "",
        responseMatches: [{ type: options.matchType, value: options.matchValue }],
        responseRedactions: [],
    };
}

function normalizeClaimParams(value) {
    return {
        url: value?.url ?? "",
        method: value?.method ?? "GET",
        body: value?.body ?? "",
        responseMatches: (value?.responseMatches ?? []).map((entry) => ({
            type: entry.type ?? "contains",
            value: entry.value ?? "",
        })),
        responseRedactions: (value?.responseRedactions ?? []).map((entry) => ({
            jsonPath: entry.jsonPath ?? "",
            xPath: entry.xPath ?? "",
            regex: entry.regex ?? "",
            hash: entry.hash ?? undefined,
        })),
    };
}

function validateProofShapeAndBinding(proof, expectedParams, expectedContext) {
    if (!proof || typeof proof !== "object") throw new Error("zkFetch returned no proof");
    if (!proof.claimData || typeof proof.claimData !== "object") throw new Error("Proof has no claimData");
    if (!Array.isArray(proof.signatures) || proof.signatures.length < 1) {
        throw new Error("Proof has no witness signature");
    }
    if (proof.claimData.provider !== "http") {
        throw new Error(`Unexpected proof provider: ${proof.claimData.provider}`);
    }
    if (!/^0x[0-9a-fA-F]{64}$/.test(proof.claimData.identifier || "")) {
        throw new Error("Proof claim identifier is not bytes32");
    }

    let actualParams;
    let actualContext;
    try {
        actualParams = JSON.parse(proof.claimData.parameters);
        actualContext = JSON.parse(proof.claimData.context);
    } catch (error) {
        throw new Error(`Proof contains invalid JSON binding: ${error.message}`);
    }

    const actualNormalized = normalizeClaimParams(actualParams);
    const expectedNormalized = normalizeClaimParams(expectedParams);
    if (JSON.stringify(actualNormalized) !== JSON.stringify(expectedNormalized)) {
        throw new Error("Proof HTTP parameters do not match the requested URL/method/content predicate");
    }
    if ((actualContext.contextAddress || "").toLowerCase() !== expectedContext.contextAddress.toLowerCase()) {
        throw new Error("Proof contextAddress does not match the requested context");
    }
    if (actualContext.contextMessage !== expectedContext.contextMessage) {
        throw new Error("Proof contextMessage does not match the requested context");
    }
    return { actualParams, actualContext };
}

function ensureFreshOutputDir(outputDir) {
    if (fs.existsSync(outputDir) && fs.readdirSync(outputDir).length > 0) {
        throw new Error(`Output directory is not empty: ${outputDir}`);
    }
    fs.mkdirSync(outputDir, { recursive: true });
}

function atomicWriteJson(filePath, value) {
    const temporary = `${filePath}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temporary, filePath);
}

function writeCsv(filePath, rows, columns) {
    const escape = (value) => {
        if (value === null || value === undefined) return "";
        const text = String(value);
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const lines = [columns.join(",")];
    for (const row of rows) lines.push(columns.map((column) => escape(row[column])).join(","));
    fs.writeFileSync(filePath, `${lines.join("\n")}\n`);
}

function summarize(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const percentile = (p) => {
        const position = (sorted.length - 1) * p;
        const lower = Math.floor(position);
        const upper = Math.ceil(position);
        return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
    };
    const variance = values.length > 1
        ? values.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / (values.length - 1)
        : 0;
    return {
        count: values.length,
        mean,
        median: percentile(0.5),
        p95: percentile(0.95),
        sampleStandardDeviation: Math.sqrt(variance),
        min: sorted[0],
        max: sorted[sorted.length - 1],
    };
}

function sha256Buffer(value) {
    return crypto.createHash("sha256").update(value).digest("hex");
}

function sha256File(filePath) {
    return sha256Buffer(fs.readFileSync(filePath));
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

function packageVersion(packageRoot) {
    return JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8")).version;
}

module.exports = {
    DEFAULT_CHAIN_ID,
    DEFAULT_MATCH_VALUE,
    DEFAULT_RECLAIM_ADDRESS,
    DEFAULT_URL,
    atomicWriteJson,
    buildExpectedClaimParams,
    ensureFreshOutputDir,
    hardwareProfile,
    packageVersion,
    parseArgs,
    sha256File,
    summarize,
    validateProofShapeAndBinding,
    writeCsv,
};
