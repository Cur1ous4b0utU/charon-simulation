"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { argValue } = require("./lib/experiment");

const ROOT = path.join(__dirname, "..");
const runIds = String(argValue("source-runs", "scenario1-frl-load-sweep-canonical-01,scenario1-frl-load-extension-01"))
    .split(",").map(value => value.trim()).filter(Boolean);
const runId = String(argValue("run-id", "scenario1-frl-load-combined-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario1-heldout", runId)));
const shouldRun = process.argv.includes("--run");
if (runIds.length < 2) throw new RangeError("At least two --source-runs are required");

function hash(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function parseCsv(file) {
    const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const columns = lines[0].split(",");
    return { header: lines[0], rows: lines.slice(1).map(line => ({ line, values: Object.fromEntries(line.split(",").map((value, index) => [columns[index], value])) })) };
}

function main() {
    const sources = runIds.map(sourceRunId => {
        const dir = path.join(ROOT, "evidence", "scenario1-heldout", sourceRunId);
        const summary = path.join(dir, "scenario1_frl_heldout_cell_summary.csv");
        const manifest = path.join(dir, `${sourceRunId}_manifest.json`);
        if (!fs.existsSync(summary) || !fs.existsSync(manifest)) throw new Error(`Incomplete source run: ${sourceRunId}`);
        return { sourceRunId, dir, summary, manifest, parsed: parseCsv(summary) };
    });
    const expectedHeader = sources[0].parsed.header;
    if (sources.some(source => source.parsed.header !== expectedHeader)) throw new Error("Source summary schemas differ");
    const combined = []; const keys = new Set(); const offeredLoads = new Set();
    for (const source of sources) for (const row of source.parsed.rows) {
        const value = row.values;
        const key = `${value.training_model_seed}|${value.evaluation_seed}|${value.policy}|${value.offered_load_tps}`;
        if (keys.has(key)) throw new Error(`Duplicate crossed cell across source runs: ${key}`);
        keys.add(key); offeredLoads.add(Number(value.offered_load_tps)); combined.push(row);
    }
    combined.sort((a, b) => Number(a.values.offered_load_tps) - Number(b.values.offered_load_tps)
        || Number(a.values.evaluation_seed) - Number(b.values.evaluation_seed)
        || String(a.values.policy).localeCompare(String(b.values.policy))
        || Number(a.values.training_model_seed || 0) - Number(b.values.training_model_seed || 0));
    console.log(`Scenario 1 FRL load-run combination preflight for ${runId}`);
    console.log(`  Sources: ${runIds.join(", ")}`);
    console.log(`  Loads:   ${[...offeredLoads].sort((a,b)=>a-b).join(",")} tx/s`);
    console.log(`  Cells:   ${combined.length}`);
    console.log(`  Output:  ${outputDir}`);
    if (!shouldRun) { console.log("Preflight passed. Add --run to write the combined index."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite existing output directory: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const csvFile = path.join(outputDir, "scenario1_frl_heldout_cell_summary.csv");
    fs.writeFileSync(csvFile, [expectedHeader, ...combined.map(row => row.line)].join("\n") + "\n");
    fs.writeFileSync(path.join(outputDir, "scenario1_frl_heldout_cell_summary.json"), JSON.stringify(combined.map(row => {
        const converted = {};
        for (const [key, value] of Object.entries(row.values)) {
            if (value === "true") converted[key] = true;
            else if (value === "false") converted[key] = false;
            else if (value !== "" && Number.isFinite(Number(value))) converted[key] = Number(value);
            else converted[key] = value;
        }
        return converted;
    }), null, 2));
    fs.writeFileSync(path.join(outputDir, "combined-load-manifest.json"), JSON.stringify({
        schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(),
        provenance: "INDEX_OVER_CANONICAL_AND_EXPLORATORY_FROZEN_FRL_LOAD_RUNS",
        sourceRuns: sources.map(source => ({ runId: source.sourceRunId,
            summary: path.relative(ROOT, source.summary).replace(/\\/g, "/"), summarySha256: hash(source.summary),
            manifest: path.relative(ROOT, source.manifest).replace(/\\/g, "/"), manifestSha256: hash(source.manifest) })),
        offeredLoads: [...offeredLoads].sort((a,b)=>a-b), cells: combined.length,
        rawDataCopied: false,
        interpretation: "Loads 1-40 are canonical; loads 50-80 are a post-boundary exploratory extension.",
    }, null, 2));
    console.log(`Combined summary index written to ${outputDir}`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
