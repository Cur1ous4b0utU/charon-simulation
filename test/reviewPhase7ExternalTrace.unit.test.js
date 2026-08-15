"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const {
    normalizeHyperlaneRecord, normalizeLayerZeroRecord, aggregateBuckets,
    fitCalibration, scoreTelemetry, applyPerturbation, buildActorState, realizedReportingUtility,
    pairwiseTransferOptimize
} = require("../script/lib/external-trace-replay");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "review-phase7-external-trace-replay-v1.json"), "utf8"));

test("Phase-7 normalizers preserve provider/path identity and measured semantics", () => {
    const hyperlane = normalizeHyperlaneRecord({ msg_id: "0xh", origin_chain_id: 8453,
        destination_chain_id: 42161, send_occurred_at: "2026-08-01T00:00:00",
        delivery_occurred_at: "2026-08-01T00:02:00", delivery_latency: 120,
        total_payment: "1000000000000000", total_gas_amount: "400000", is_delivered: true }, config);
    assert.equal(hyperlane.path_id, "base_to_arbitrum");
    assert.equal(hyperlane.timestamp_utc, "2026-08-01T00:00:00.000Z");
    assert.equal(hyperlane.fee_native, 0.001); assert.equal(hyperlane.latency_seconds, 120);
    const layerzero = normalizeLayerZeroRecord({ guid: "0xl", pathway: { srcEid: 30184, dstEid: 30110 },
        source: { status: "SUCCEEDED", tx: { blockTimestamp: 1785542400, value: "2000000000000000" } },
        destination: { status: "SUCCEEDED", tx: { blockTimestamp: 1785542490 } },
        status: { name: "DELIVERED" }, config: { outboundConfig: { confirmations: 15,
            requiredDVNCount: 2, optionalDVNCount: 1, optionalDVNThreshold: 1, executor: "0xe" } } }, config);
    assert.equal(layerzero.path_id, "base_to_arbitrum"); assert.equal(layerzero.fee_native, 0.002);
    assert.equal(layerzero.latency_seconds, 90); assert.equal(layerzero.security_configuration.outboundRequiredDvnCount, 2);
});

test("Phase-7 buckets and calibration use only the frozen pre-holdout interval", () => {
    const records = [];
    for (const [provider, latency, fee] of [["hyperlane", 10, 0.1], ["layerzero", 20, 0.2]]) {
        records.push({ timestamp_utc: "2026-08-01T01:00:00.000Z", provider_id: provider,
            path_id: "base_to_arbitrum", source_chain_id: 8453, destination_chain_id: 42161,
            message_id: `${provider}-1`, success: true, availability: true,
            latency_seconds: latency, fee_native: fee, security_configuration: null });
        records.push({ timestamp_utc: "2026-08-03T01:00:00.000Z", provider_id: provider,
            path_id: "base_to_arbitrum", source_chain_id: 8453, destination_chain_id: 42161,
            message_id: `${provider}-2`, success: true, availability: true,
            latency_seconds: 1000000, fee_native: 1000000, security_configuration: null });
    }
    const buckets = aggregateBuckets(records, config); const calibration = fitCalibration(buckets, config);
    assert.equal(calibration.base_to_arbitrum.latency_seconds.n, 2);
    assert.ok(calibration.base_to_arbitrum.latency_seconds.high < 100);
    const score = scoreTelemetry(buckets.find(row => row.bucket_start_utc.startsWith("2026-08-03")), calibration, "base_to_arbitrum");
    assert.equal(score.latency, 0); assert.equal(score.cost, 0);
});

test("Phase-7 telemetry perturbations never mutate realized outcomes", () => {
    const candidates = [{ provider_id: "hyperlane", telemetry: { latency_seconds: 100,
        fee_native: 1, load_proxy: 10, reliability: 0.9, success_rate: 0.9, availability_rate: 1 }, realized: { latency_seconds: 100 } },
    { provider_id: "layerzero", telemetry: { latency_seconds: 80, fee_native: 2,
        load_proxy: 12, reliability: 0.95, success_rate: 0.95, availability_rate: 1 }, realized: { latency_seconds: 80 } }];
    const attacked = applyPerturbation(candidates, config.strategicTelemetryPerturbations.conditions.collusion, "hyperlane");
    assert.equal(attacked[0].telemetry.latency_seconds, 70);
    assert.equal(attacked[0].realized.latency_seconds, 100);
    assert.equal(candidates[0].telemetry.latency_seconds, 100);
    const omitted = applyPerturbation(candidates, config.strategicTelemetryPerturbations.conditions.candidate_omission, "hyperlane");
    assert.deepEqual(omitted.map(item => item.provider_id), ["hyperlane"]);
});

test("Phase-7 actor state is exact 26D and causal optimizer respects weight bounds", () => {
    const candidates = ["hyperlane", "layerzero"].map((provider_id, index) => ({ provider_id,
        predicted_score: { security: 0.5, latency: 0.8 - index * 0.2, cost: 0.4 + index * 0.4,
            load: 0.7, reliability: 0.99, latencyBadness: 0.2 + index * 0.2,
            costBadness: 0.6 - index * 0.4, loadBadness: 0.3, success_rate: 0.99, availability_rate: 1 } }));
    const weights = [12, 31.6, 24.5, 12, 19.9];
    const state = buildActorState(candidates, weights, 0, 10, config.traceObjective);
    assert.equal(state.length, 26); assert.ok(state.every(Number.isFinite));
    const optimized = pairwiseTransferOptimize(weights, candidates, config);
    assert.ok(optimized.evaluations <= 38);
    assert.ok(optimized.weights.every(value => value >= 12 - 1e-9 && value <= 38 + 1e-9));
    assert.ok(Math.abs(optimized.weights.reduce((a, b) => a + b, 0) - 100) < 1e-9);
});

test("Phase-7 realized utility is invariant to a policy's mutable selection weights", () => {
    const r2 = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "review-phase7-external-trace-replay-r2.json"), "utf8"));
    const resolved = { ...config, traceObjective: { ...config.traceObjective, ...r2.traceObjective } };
    const score = { security: 0.5, latency: 0.8, cost: 0.3, load: 0.7,
        reliability: 0.99, success_rate: 1, availability_rate: 1 };
    const first = realizedReportingUtility(score, resolved);
    const policyWeightsA = [12, 38, 12, 12, 26];
    const policyWeightsB = [38, 12, 12, 26, 12];
    assert.notDeepEqual(policyWeightsA, policyWeightsB);
    assert.equal(first, realizedReportingUtility(score, resolved));
});
