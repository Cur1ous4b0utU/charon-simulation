"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { sha256, normalizeHyperlaneRecord, normalizeLayerZeroRecord } = require("./lib/external-trace-replay");

const ROOT = path.join(__dirname, "..");
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const quietPages = process.argv.includes("--quiet-pages");
const configPath = path.resolve(argValue("config", path.join(ROOT, "configs", "review-phase7-external-trace-replay-v1.json")));
const configText = fs.readFileSync(configPath, "utf8");
const config = JSON.parse(configText);
const runId = String(argValue("run-id", config.outputDefaults.rawRunId));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", config.outputDefaults.folder, runId)));
const rawDir = path.join(outputDir, "raw");
const configSha256 = sha256(configText);

function writeAtomic(file, value) {
    const temp = `${file}.tmp-${process.pid}`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n");
    fs.renameSync(temp, file);
}

function csv(file, rows) {
    if (!rows.length) return writeAtomic(file, "");
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const text = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    writeAtomic(file, [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))].join("\n") + "\n");
}

async function pause(milliseconds) { return new Promise(resolve => setTimeout(resolve, milliseconds)); }

async function fetchText(url, options = {}, attempts = 4) {
    let last;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            const response = await fetch(url, { ...options, headers: { accept: "application/json", ...(options.headers ?? {}) } });
            const text = await response.text();
            if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 500)}`);
            return text;
        } catch (error) {
            last = error; if (attempt < attempts) await pause(500 * 2 ** (attempt - 1));
        }
    }
    throw last;
}

function validate() {
    if (config.protocolVersion !== "review-phase7-external-trace-replay-v1") throw new Error("Phase-7 protocol changed");
    const start = Date.parse(config.acquisition.windowStartUtc);
    const calibration = Date.parse(config.acquisition.calibrationEndUtc);
    const end = Date.parse(config.acquisition.windowEndUtc);
    if (!(start < calibration && calibration < end) || config.acquisition.bucketSeconds !== 21600) throw new Error("Invalid frozen temporal split");
    if (config.acquisition.acquireOnlyAfterWindowEnd && Date.now() <= end) throw new Error("Acquisition window has not closed");
    if (config.acquisition.providers.map(item => item.id).join(",") !== "hyperlane,layerzero") throw new Error("Provider set changed");
    if (config.acquisition.paths.length !== 6) throw new Error("Directed path set changed");
}

function hyperlaneQuery(offset, limit) {
    const pathFilters = config.acquisition.paths.map(item =>
        `{origin_chain_id:{_eq:${item.sourceChainId}},destination_chain_id:{_eq:${item.destinationChainId}}}`).join(",");
    return `query { message_view(limit:${limit},offset:${offset},order_by:{send_occurred_at:asc},where:{send_occurred_at:{_gte:"${config.acquisition.windowStartUtc}",_lt:"${config.acquisition.windowEndUtc}"},_or:[${pathFilters}]}) { msg_id origin_chain_id destination_chain_id send_occurred_at delivery_occurred_at delivery_latency origin_tx_gas_used origin_tx_effective_gas_price destination_tx_gas_used destination_tx_effective_gas_price total_payment total_gas_amount is_delivered } }`;
}

async function collectHyperlane() {
    const provider = config.acquisition.providers.find(item => item.id === "hyperlane");
    const directory = path.join(rawDir, "hyperlane"); fs.mkdirSync(directory, { recursive: true });
    const records = []; let offset = 0; let page = 0;
    while (true) {
        page++; const file = path.join(directory, `page-${String(page).padStart(5, "0")}.json`);
        let checkpoint;
        if (resume && fs.existsSync(file)) checkpoint = JSON.parse(fs.readFileSync(file, "utf8"));
        else {
            const query = hyperlaneQuery(offset, provider.pageSize);
            const request = { query }; const requestText = JSON.stringify(request);
            const responseText = await fetchText(provider.endpoint, { method: "POST",
                headers: { "content-type": "application/json" }, body: requestText });
            const response = JSON.parse(responseText);
            if (response.errors?.length) throw new Error(`Hyperlane GraphQL: ${JSON.stringify(response.errors)}`);
            const rows = response?.data?.message_view;
            if (!Array.isArray(rows)) throw new Error("Hyperlane response lacks message_view rows");
            checkpoint = { provider: "hyperlane", page, offset, limit: provider.pageSize,
                requestSha256: sha256(requestText), responseSha256: sha256(responseText), responseCount: rows.length,
                rows, acquiredAtUtc: new Date().toISOString() };
            writeAtomic(file, checkpoint);
        }
        if (checkpoint.offset !== offset || checkpoint.limit !== provider.pageSize) throw new Error(`Hyperlane resume identity mismatch at page ${page}`);
        for (const row of checkpoint.rows) { const normalized = normalizeHyperlaneRecord(row, config); if (normalized) records.push(normalized); }
        if (!quietPages) console.log(`  Hyperlane page ${page}: ${checkpoint.responseCount} record(s)`);
        if (checkpoint.responseCount < provider.pageSize) break;
        offset += provider.pageSize;
    }
    return records;
}

async function collectLayerZero() {
    const provider = config.acquisition.providers.find(item => item.id === "layerzero");
    const directory = path.join(rawDir, "layerzero"); fs.mkdirSync(directory, { recursive: true });
    const records = []; let token = null; let page = 0;
    while (true) {
        page++; const file = path.join(directory, `page-${String(page).padStart(5, "0")}.json`);
        let checkpoint;
        if (resume && fs.existsSync(file)) checkpoint = JSON.parse(fs.readFileSync(file, "utf8"));
        else {
            const parameters = new URLSearchParams({ limit: String(provider.pageSize),
                start: config.acquisition.windowStartUtc, end: config.acquisition.windowEndUtc });
            if (token) parameters.set("nextToken", token);
            const url = `${provider.endpoint}?${parameters.toString()}`;
            const responseText = await fetchText(url); const response = JSON.parse(responseText);
            if (!Array.isArray(response.data)) throw new Error("LayerZero response lacks data array");
            const matching = response.data.filter(item => normalizeLayerZeroRecord(item, config));
            checkpoint = { provider: "layerzero", page, requestUrl: url, incomingTokenSha256: token ? sha256(token) : null,
                responseSha256: sha256(responseText), responseCount: response.data.length,
                matchingCount: matching.length, matchingRows: matching, nextToken: response.nextToken ?? null,
                acquiredAtUtc: new Date().toISOString() };
            writeAtomic(file, checkpoint);
        }
        if ((token ? sha256(token) : null) !== checkpoint.incomingTokenSha256) throw new Error(`LayerZero resume token mismatch at page ${page}`);
        for (const row of checkpoint.matchingRows) { const normalized = normalizeLayerZeroRecord(row, config); if (normalized) records.push(normalized); }
        if (!quietPages) console.log(`  LayerZero page ${page}: ${checkpoint.responseCount} total; ${checkpoint.matchingCount} matching`);
        token = checkpoint.nextToken;
        if (!token) break;
    }
    return records;
}

async function main() {
    validate();
    console.log(`CHARON Phase-7 external trace acquisition preflight for ${runId}`);
    console.log(`  Window:      ${config.acquisition.windowStartUtc} -> ${config.acquisition.windowEndUtc}`);
    console.log(`  Split:       calibration before ${config.acquisition.calibrationEndUtc}; later buckets held out`);
    console.log(`  Providers:   Hyperlane Explorer GraphQL; LayerZero Scan API`);
    console.log(`  Paths:       ${config.acquisition.paths.map(item => item.id).join(",")}`);
    console.log(`  Output:      ${outputDir}`);
    console.log(`  Claim:       independent public operational trace replay; not prospective production validation`);
    if (!shouldRun) { console.log("Preflight passed. No external request was made (add --run)."); return; }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume`);
    fs.mkdirSync(outputDir, { recursive: true });
    const identityFile = path.join(outputDir, "acquisition-identity.json");
    if (fs.existsSync(identityFile)) {
        const identity = JSON.parse(fs.readFileSync(identityFile, "utf8"));
        if (identity.configSha256 !== configSha256 || identity.runId !== runId) throw new Error("Acquisition resume identity mismatch");
    } else writeAtomic(identityFile, { protocolVersion: config.protocolVersion, runId, configSha256,
        windowStartUtc: config.acquisition.windowStartUtc, windowEndUtc: config.acquisition.windowEndUtc,
        createdAtUtc: new Date().toISOString() });
    const hyperlane = await collectHyperlane();
    const layerzero = await collectLayerZero();
    const map = new Map();
    for (const record of [...hyperlane, ...layerzero]) map.set(`${record.provider_id}|${record.message_id}`, record);
    const records = [...map.values()].sort((a, b) => a.timestamp_utc.localeCompare(b.timestamp_utc)
        || a.provider_id.localeCompare(b.provider_id) || a.message_id.localeCompare(b.message_id));
    const start = Date.parse(config.acquisition.windowStartUtc); const end = Date.parse(config.acquisition.windowEndUtc);
    const rawPaginationDuplicatesRemoved = hyperlane.length + layerzero.length - records.length;
    if (rawPaginationDuplicatesRemoved < 0) throw new Error("Invalid canonical external trace deduplication count");
    if (records.some(record => !record.message_id || !Number.isFinite(Date.parse(record.timestamp_utc))
        || Date.parse(record.timestamp_utc) < start || Date.parse(record.timestamp_utc) >= end)) {
        throw new Error("Canonical external trace contains an empty ID or out-of-window timestamp");
    }
    const canonicalText = records.map(item => JSON.stringify(item)).join("\n") + "\n";
    writeAtomic(path.join(outputDir, "canonical-records.jsonl"), canonicalText);
    csv(path.join(outputDir, "canonical-records.csv"), records);
    const counts = Object.fromEntries(["hyperlane", "layerzero"].map(providerId => [providerId,
        records.filter(item => item.provider_id === providerId).length]));
    const manifestFile = path.join(outputDir, "acquisition-manifest.json");
    const previousManifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : null;
    const manifest = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        configPath: path.relative(ROOT, configPath).replace(/\\/g, "/"), configSha256,
        acquiredAtUtc: previousManifest?.acquiredAtUtc ?? new Date().toISOString(), canonicalRecords: records.length, providerCounts: counts,
        canonicalJsonlSha256: sha256(canonicalText), duplicateCanonicalRecords: 0,
        rawPaginationDuplicatesRemoved,
        outOfWindowCanonicalRecords: 0, rawPageCounts: {
            hyperlane: fs.readdirSync(path.join(rawDir, "hyperlane")).filter(name => name.endsWith(".json")).length,
            layerzero: fs.readdirSync(path.join(rawDir, "layerzero")).filter(name => name.endsWith(".json")).length },
        temporalWindow: { start: config.acquisition.windowStartUtc, calibrationEnd: config.acquisition.calibrationEndUtc,
            end: config.acquisition.windowEndUtc }, claimBoundary: config.claimBoundary };
    writeAtomic(manifestFile, manifest);
    writeAtomic(path.join(outputDir, "gate.json"), { protocolVersion: config.protocolVersion,
        decision: "PHASE7_INDEPENDENT_PUBLIC_TRACE_ACQUISITION_COMPLETE", complete: true,
        records: records.length, providerCounts: counts, canonicalJsonlSha256: manifest.canonicalJsonlSha256 });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review_phase7_external_trace_acquisition",
        seed: "public-explorer-window-20260801-20260805", config: { provenance: "INDEPENDENT_PUBLIC_EXPLORER_TRACE",
            protocolVersion: config.protocolVersion, runId, command: process.argv.join(" "),
            configPath: path.relative(ROOT, configPath), configSha256 },
        files: ["canonical-records.jsonl", "canonical-records.csv", "acquisition-manifest.json", "gate.json"] });
    console.log(`Phase-7 public trace acquisition written to ${outputDir}`);
    console.log(`  Hyperlane: ${counts.hyperlane}; LayerZero: ${counts.layerzero}; canonical=${records.length}`);
    console.log(`  SHA-256:   ${manifest.canonicalJsonlSha256}`);
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
