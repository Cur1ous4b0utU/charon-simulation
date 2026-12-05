"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

function parseSeedList(value) {
    const seeds = String(value).split(",").map(item => item.trim()).filter(Boolean);
    if (!seeds.length) throw new RangeError("At least one seed is required");
    if (new Set(seeds).size !== seeds.length) throw new Error("Seed list contains duplicates");
    return seeds;
}

function parseNumberList(value) {
    const values = String(value).split(",").map(item => Number(item.trim()));
    if (!values.length || values.some(item => !Number.isFinite(item) || item <= 0)) {
        throw new RangeError("List must contain positive numbers");
    }
    if (new Set(values).size !== values.length) throw new Error("Number list contains duplicates");
    return values;
}

function canonicalJson(value) {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    if (value && typeof value === "object") {
        return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
}

function sha256Value(value) {
    return crypto.createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function readFrozenPolicy(file) {
    const resolved = path.resolve(file);
    const payload = JSON.parse(fs.readFileSync(resolved, "utf8").replace(/^\uFEFF/, ""));
    if (payload.schemaVersion !== 1 || !Array.isArray(payload.brain)) {
        throw new Error(`Unsupported frozen-policy file: ${resolved}`);
    }
    const observed = sha256Value(payload.brain);
    if (observed !== payload.brainSha256) {
        throw new Error(`Frozen-policy SHA-256 mismatch: expected ${payload.brainSha256}, observed ${observed}`);
    }
    return { resolved, payload };
}

function assertDisjoint(trainSeeds, evaluationSeeds) {
    const train = new Set(trainSeeds.map(String));
    const overlap = evaluationSeeds.map(String).filter(seed => train.has(seed));
    if (overlap.length) throw new Error(`Training/evaluation seed leakage: ${overlap.join(", ")}`);
}

function percentile(values, quantile) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const index = (sorted.length - 1) * quantile;
    const lower = Math.floor(index); const upper = Math.ceil(index);
    if (lower === upper) return sorted[lower];
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function mean(values) {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function queueSlope(rows) {
    const n = rows.length;
    if (n < 2) return 0;
    const meanX = (n + 1) / 2;
    const meanY = mean(rows.map(row => row.queueWaitMs));
    let numerator = 0; let denominator = 0;
    for (let i = 0; i < n; i++) {
        const dx = (i + 1) - meanX;
        numerator += dx * (rows[i].queueWaitMs - meanY);
        denominator += dx * dx;
    }
    return denominator ? numerator / denominator : 0;
}

function summarizeRows({ seed, policy, offeredLoadTps, rows }) {
    const firstArrival = rows[0].arrivalTimeMs;
    const lastArrival = rows.at(-1).arrivalTimeMs;
    const lastCompletion = Math.max(...rows.map(row => row.completionTimeMs));
    const actualOffered = rows.length > 1 ? (rows.length - 1) * 1000 / (lastArrival - firstArrival) : 0;
    const delivered = rows.length * 1000 / Math.max(1, lastCompletion - firstArrival);
    const latencies = rows.map(row => row.e2eLatencyMs);
    const waits = rows.map(row => row.queueWaitMs);
    const successRate = mean(rows.map(row => row.success));
    const p95Queue = percentile(waits, 0.95);
    const slope = queueSlope(rows);
    return {
        seed, policy, n: rows.length,
        offered_load_tps: offeredLoadTps ?? actualOffered,
        actual_offered_tps: actualOffered,
        delivered_throughput_tps: delivered,
        throughput_ratio: actualOffered ? delivered / actualOffered : null,
        success_rate: successRate,
        median_e2e_ms: percentile(latencies, 0.5),
        p95_e2e_ms: percentile(latencies, 0.95),
        mean_queue_wait_ms: mean(waits),
        p95_queue_wait_ms: p95Queue,
        queue_wait_slope_ms_per_request: slope,
        mean_evaluation_utility: mean(rows.map(row => row.evaluationUtility)),
        mean_cost_gwei: mean(rows.map(row => row.costGwei)),
        // Explicit operational definition, not a universal capacity theorem.
        sustainable_under_declared_criterion: successRate >= 0.99 && delivered >= actualOffered * 0.95 && p95Queue <= 1000 && slope <= 0.5,
    };
}

module.exports = {
    parseSeedList, parseNumberList, canonicalJson, sha256Value, readFrozenPolicy,
    assertDisjoint, percentile, mean, summarizeRows,
};
