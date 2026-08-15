"use strict";

const crypto = require("crypto");

function sha256(value) {
    return crypto.createHash("sha256").update(value).digest("hex");
}

function clamp(value, low = 0, high = 1) {
    return Math.max(low, Math.min(high, value));
}

function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function quantile(values, probability) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const index = (sorted.length - 1) * probability;
    const lower = Math.floor(index); const upper = Math.ceil(index);
    if (lower === upper) return sorted[lower];
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function numeric(value) {
    if (value === null || value === undefined || value === "") return null;
    const result = Number(value);
    return Number.isFinite(result) ? result : null;
}

function utcDate(value) {
    if (value instanceof Date) return new Date(value.getTime());
    const text = String(value ?? "").trim();
    if (!text) return new Date(Number.NaN);
    // Hyperlane's Hasura timestamp columns are UTC but are serialized without
    // an explicit zone suffix. Treat only an actually present Z/offset as zoned.
    const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`;
    return new Date(zoned);
}

function native18(value) {
    if (value === null || value === undefined || value === "") return null;
    try {
        const text = String(value);
        const negative = text.startsWith("-");
        const digits = negative ? text.slice(1) : text;
        if (!/^\d+$/.test(digits)) return numeric(value);
        const padded = digits.padStart(19, "0");
        const whole = padded.slice(0, -18); const fractional = padded.slice(-18).replace(/0+$/, "");
        return Number(`${negative ? "-" : ""}${whole}${fractional ? `.${fractional}` : ""}`);
    } catch (_) { return null; }
}

function pathIndexes(config) {
    const byChain = new Map(); const byEid = new Map();
    for (const item of config.acquisition.paths) {
        byChain.set(`${item.sourceChainId}->${item.destinationChainId}`, item);
        byEid.set(`${item.layerZeroSourceEid}->${item.layerZeroDestinationEid}`, item);
    }
    return { byChain, byEid };
}

function normalizeHyperlaneRecord(row, config) {
    const pathSpec = pathIndexes(config).byChain.get(`${Number(row.origin_chain_id)}->${Number(row.destination_chain_id)}`);
    if (!pathSpec) return null;
    const timestamp = utcDate(row.send_occurred_at);
    if (!Number.isFinite(timestamp.getTime())) return null;
    const deliveredAt = row.delivery_occurred_at ? utcDate(row.delivery_occurred_at) : null;
    const suppliedLatency = numeric(row.delivery_latency);
    const latency = suppliedLatency !== null ? suppliedLatency
        : deliveredAt && Number.isFinite(deliveredAt.getTime()) ? (deliveredAt - timestamp) / 1000 : null;
    const delivered = row.is_delivered === true;
    return {
        timestamp_utc: timestamp.toISOString(), provider_id: "hyperlane", path_id: pathSpec.id,
        source_chain_id: pathSpec.sourceChainId, destination_chain_id: pathSpec.destinationChainId,
        message_id: String(row.msg_id), success: delivered, availability: delivered,
        fee_native: native18(row.total_payment), fee_raw: row.total_payment === null ? null : String(row.total_payment),
        fee_semantics: "hyperlane_total_igp_payment_source_native",
        latency_seconds: delivered && Number.isFinite(latency) && latency >= 0 ? latency : null,
        confirmation_seconds: delivered && Number.isFinite(latency) && latency >= 0 ? latency : null,
        load_proxy: null, reliability: null, security_configuration: null,
        provenance: { source: "hyperlane_explorer_graphql", rowId: String(row.msg_id),
            sendOccurredAt: row.send_occurred_at, deliveryOccurredAt: row.delivery_occurred_at ?? null,
            originTxGasUsed: row.origin_tx_gas_used ?? null,
            originTxEffectiveGasPrice: row.origin_tx_effective_gas_price ?? null,
            destinationTxGasUsed: row.destination_tx_gas_used ?? null,
            destinationTxEffectiveGasPrice: row.destination_tx_effective_gas_price ?? null,
            totalGasAmount: row.total_gas_amount ?? null }
    };
}

function normalizeLayerZeroRecord(message, config) {
    const pathSpec = pathIndexes(config).byEid.get(`${Number(message?.pathway?.srcEid)}->${Number(message?.pathway?.dstEid)}`);
    if (!pathSpec) return null;
    const sourceSeconds = numeric(message?.source?.tx?.blockTimestamp);
    if (!Number.isFinite(sourceSeconds)) return null;
    const destinationSeconds = numeric(message?.destination?.tx?.blockTimestamp);
    const topStatus = String(message?.status?.name ?? "").toUpperCase();
    const destinationStatus = String(message?.destination?.status ?? "").toUpperCase();
    const delivered = topStatus === "DELIVERED";
    const reachedDestination = Number.isFinite(destinationSeconds)
        || ["SUCCEEDED", "FAILED", "PAYLOAD_STORED", "SIMULATION_REVERTED"].includes(destinationStatus);
    const latency = Number.isFinite(destinationSeconds) ? destinationSeconds - sourceSeconds : null;
    const outbound = message?.config?.outboundConfig ?? null;
    const inbound = message?.config?.inboundConfig ?? null;
    return {
        timestamp_utc: new Date(sourceSeconds * 1000).toISOString(), provider_id: "layerzero", path_id: pathSpec.id,
        source_chain_id: pathSpec.sourceChainId, destination_chain_id: pathSpec.destinationChainId,
        message_id: String(message.guid ?? message?.pathway?.id ?? ""), success: delivered,
        availability: reachedDestination, fee_native: native18(message?.source?.tx?.value),
        fee_raw: message?.source?.tx?.value === undefined ? null : String(message.source.tx.value),
        fee_semantics: "layerzero_source_transaction_value_proxy_source_native",
        latency_seconds: delivered && Number.isFinite(latency) && latency >= 0 ? latency : null,
        confirmation_seconds: delivered && Number.isFinite(latency) && latency >= 0 ? latency : null,
        load_proxy: null, reliability: null,
        security_configuration: outbound || inbound ? {
            outboundConfirmations: numeric(outbound?.confirmations),
            outboundRequiredDvnCount: numeric(outbound?.requiredDVNCount),
            outboundOptionalDvnCount: numeric(outbound?.optionalDVNCount),
            outboundOptionalDvnThreshold: numeric(outbound?.optionalDVNThreshold),
            inboundConfirmations: numeric(inbound?.confirmations),
            inboundRequiredDvnCount: numeric(inbound?.requiredDVNCount),
            inboundOptionalDvnCount: numeric(inbound?.optionalDVNCount),
            inboundOptionalDvnThreshold: numeric(inbound?.optionalDVNThreshold),
            executor: outbound?.executor ?? inbound?.executor ?? null
        } : null,
        provenance: { source: "layerzero_scan_api", guid: message.guid ?? null,
            pathwayId: message?.pathway?.id ?? null, nonce: message?.pathway?.nonce ?? null,
            sourceTxHash: message?.source?.tx?.txHash ?? null,
            destinationTxHash: message?.destination?.tx?.txHash ?? null,
            sourceStatus: message?.source?.status ?? null, destinationStatus: message?.destination?.status ?? null,
            verificationDvnStatus: message?.verification?.dvn?.status ?? null,
            topStatus, created: message.created ?? null, updated: message.updated ?? null }
    };
}

function bucketStart(timestamp, bucketSeconds) {
    const seconds = Math.floor(new Date(timestamp).getTime() / 1000);
    return new Date(Math.floor(seconds / bucketSeconds) * bucketSeconds * 1000).toISOString();
}

function aggregateBuckets(records, config) {
    const groups = new Map();
    for (const record of records) {
        const bucket = bucketStart(record.timestamp_utc, config.acquisition.bucketSeconds);
        const key = `${record.provider_id}|${record.path_id}|${bucket}`;
        if (!groups.has(key)) groups.set(key, { provider_id: record.provider_id, path_id: record.path_id,
            bucket_start_utc: bucket, source_chain_id: record.source_chain_id,
            destination_chain_id: record.destination_chain_id, records: [] });
        groups.get(key).records.push(record);
    }
    return [...groups.values()].map(group => {
        const deliveredLatencies = group.records.map(item => item.latency_seconds).filter(Number.isFinite);
        const fees = group.records.map(item => item.fee_native).filter(value => Number.isFinite(value) && value >= 0);
        const security = group.records.map(item => item.security_configuration).filter(Boolean);
        return { provider_id: group.provider_id, path_id: group.path_id,
            bucket_start_utc: group.bucket_start_utc, source_chain_id: group.source_chain_id,
            destination_chain_id: group.destination_chain_id, message_count: group.records.length,
            success_rate: mean(group.records.map(item => item.success ? 1 : 0)),
            availability_rate: mean(group.records.map(item => item.availability ? 1 : 0)),
            latency_seconds: median(deliveredLatencies), fee_native: median(fees),
            load_proxy: group.records.length, reliability: mean(group.records.map(item => item.success ? 1 : 0)),
            security_observation_count: security.length,
            message_ids: group.records.map(item => item.message_id).sort() };
    }).sort((a, b) => a.bucket_start_utc.localeCompare(b.bucket_start_utc)
        || a.path_id.localeCompare(b.path_id) || a.provider_id.localeCompare(b.provider_id));
}

function fitCalibration(buckets, config) {
    const end = config.acquisition.calibrationEndUtc;
    const calibration = buckets.filter(row => row.bucket_start_utc < end);
    const [lowQ, highQ] = config.alignment.calibrationOnlyQuantiles;
    const metrics = ["latency_seconds", "fee_native", "load_proxy"];
    const fits = {};
    for (const pathSpec of config.acquisition.paths) {
        fits[pathSpec.id] = {};
        const pathRows = calibration.filter(row => row.path_id === pathSpec.id);
        for (const metric of metrics) {
            const values = pathRows.map(row => row[metric]).filter(Number.isFinite);
            if (values.length) fits[pathSpec.id][metric] = { low: quantile(values, lowQ), high: quantile(values, highQ), n: values.length };
        }
    }
    for (const metric of metrics) {
        const values = calibration.map(row => row[metric]).filter(Number.isFinite);
        fits.__global ??= {}; fits.__global[metric] = { low: quantile(values, lowQ), high: quantile(values, highQ), n: values.length };
    }
    return fits;
}

function badness(value, fit) {
    if (!Number.isFinite(value) || !fit || !Number.isFinite(fit.low) || !Number.isFinite(fit.high)) return 0.5;
    if (Math.abs(fit.high - fit.low) < 1e-15) return 0.5;
    return clamp((value - fit.low) / (fit.high - fit.low));
}

function scoreTelemetry(row, calibration, pathId, securityScore = 0.5) {
    const pathFit = calibration[pathId] ?? {}; const fallback = calibration.__global ?? {};
    const latencyBadness = badness(row.latency_seconds, pathFit.latency_seconds ?? fallback.latency_seconds);
    const costBadness = badness(row.fee_native, pathFit.fee_native ?? fallback.fee_native);
    const loadBadness = badness(row.load_proxy, pathFit.load_proxy ?? fallback.load_proxy);
    return { security: securityScore, latency: 1 - latencyBadness, cost: 1 - costBadness,
        load: 1 - loadBadness, reliability: clamp(row.reliability ?? row.success_rate ?? 0),
        latencyBadness, costBadness, loadBadness,
        success_rate: clamp(row.success_rate ?? row.reliability ?? 0),
        availability_rate: clamp(row.availability_rate ?? row.success_rate ?? 0) };
}

function weightedUtility(score, weights, objective) {
    const names = objective.attributes;
    let utility = names.reduce((sum, name, index) => sum + weights[index] / 100 * score[name], 0);
    utility -= objective.failurePenalty * (1 - score.success_rate);
    utility -= objective.availabilityPenalty * (1 - score.availability_rate);
    return utility;
}

function realizedReportingUtility(score, config) {
    const weights = config?.traceObjective?.realizedReportingWeights;
    if (!Array.isArray(weights) || weights.length !== 5 || !weights.every(Number.isFinite)) {
        throw new Error("Phase-7 realized reporting weights are missing or invalid");
    }
    return weightedUtility(score, weights, config.traceObjective);
}

function updateEwma(previous, current, alpha) {
    if (!previous) return { ...current };
    const output = {};
    for (const key of ["latency_seconds", "fee_native", "load_proxy", "reliability", "success_rate", "availability_rate"]) {
        const value = current[key]; const old = previous[key];
        output[key] = Number.isFinite(value) ? (Number.isFinite(old) ? alpha * value + (1 - alpha) * old : value) : old;
    }
    return output;
}

function applyPerturbation(candidates, condition, targetProvider, historicalSnapshots = null) {
    const spec = condition ?? {}; const result = candidates.map(item => ({ ...item, telemetry: { ...item.telemetry } }));
    if (spec.omitNonTargetCandidate) return result.filter(item => item.provider_id === targetProvider);
    for (const item of result) {
        if (item.provider_id !== targetProvider) continue;
        const source = spec.additionalLagBuckets && historicalSnapshots
            ? historicalSnapshots(item.provider_id, spec.additionalLagBuckets) : null;
        if (source) item.telemetry = { ...source };
        if (Number.isFinite(spec.latencyFactor) && Number.isFinite(item.telemetry.latency_seconds)) item.telemetry.latency_seconds *= spec.latencyFactor;
        if (Number.isFinite(spec.costFactor) && Number.isFinite(item.telemetry.fee_native)) item.telemetry.fee_native *= spec.costFactor;
        if (Number.isFinite(spec.loadFactor) && Number.isFinite(item.telemetry.load_proxy)) item.telemetry.load_proxy *= spec.loadFactor;
        if (Number.isFinite(spec.reliabilityAdditive)) {
            item.telemetry.reliability = clamp((item.telemetry.reliability ?? 0) + spec.reliabilityAdditive);
            item.telemetry.success_rate = clamp((item.telemetry.success_rate ?? 0) + spec.reliabilityAdditive);
            item.telemetry.availability_rate = clamp((item.telemetry.availability_rate ?? 0) + spec.reliabilityAdditive);
        }
    }
    return result;
}

function selectCandidate(candidates, weights, objective) {
    if (!candidates.length) throw new Error("No candidate available for trace replay decision");
    return [...candidates].map(item => ({ ...item, predicted_utility: weightedUtility(item.predicted_score, weights, objective) }))
        .sort((a, b) => b.predicted_utility - a.predicted_utility || a.provider_id.localeCompare(b.provider_id))[0];
}

function buildActorState(candidates, weights, epochIndex, epochCount, objective) {
    const scores = candidates.map(item => item.predicted_score);
    const utilities = candidates.map(item => weightedUtility(item.predicted_score, weights, objective)).sort((a, b) => b - a);
    const avg = key => mean(scores.map(score => score[key])) ?? 0.5;
    const dispersion = scores.length >= 2 ? Math.abs(scores[0].latencyBadness - scores[1].latencyBadness) / 2 : 0;
    const telemetry = [avg("security"), avg("latencyBadness"), dispersion, avg("loadBadness"),
        scores.filter(score => score.loadBadness >= 0.75).length / Math.max(1, scores.length), avg("costBadness"),
        avg("reliability"), 1 - avg("loadBadness"), 1, clamp((utilities[0] ?? 0) - (utilities[1] ?? 0))];
    const neutralApplication = Array(8).fill(0.5);
    const neutralBudgets = [0, 0];
    return [...telemetry, ...neutralApplication, ...neutralBudgets,
        epochIndex / Math.max(1, epochCount - 1), ...weights.map(value => value / 100)];
}

function pairwiseTransferOptimize(initialWeights, candidates, config) {
    const spec = config.policies.objectiveMatchedCausal; const bounds = config.policies.charon;
    const minimum = config.actionBounds?.min ?? 12; const maximum = config.actionBounds?.max ?? 38;
    let weights = [...initialWeights]; let evaluations = 1;
    const objective = candidateWeights => selectCandidate(candidates, candidateWeights, config.traceObjective).predicted_utility;
    let best = objective(weights);
    for (const step of spec.stepSchedule) {
        let improved = true;
        while (improved) {
            improved = false; let bestMove = null; let exhausted = false;
            candidateSearch: for (let from = 0; from < weights.length; from++) for (let to = 0; to < weights.length; to++) {
                if (from === to || weights[from] - step < minimum - 1e-9 || weights[to] + step > maximum + 1e-9) continue;
                const candidate = [...weights]; candidate[from] -= step; candidate[to] += step;
                const value = objective(candidate); evaluations++;
                if (value > best + 1e-12 && (!bestMove || value > bestMove.value + 1e-12)) bestMove = { candidate, value };
                if (evaluations >= spec.maximumUniqueCandidateEvaluationsPerDecision) { exhausted = true; break candidateSearch; }
            }
            if (bestMove) { weights = bestMove.candidate; best = bestMove.value; improved = true; }
            if (exhausted) return { weights, evaluations, predictedUtility: best };
        }
    }
    return { weights, evaluations, predictedUtility: best };
}

module.exports = { sha256, clamp, mean, median, quantile, numeric, utcDate, native18, pathIndexes,
    normalizeHyperlaneRecord, normalizeLayerZeroRecord, bucketStart, aggregateBuckets,
    fitCalibration, badness, scoreTelemetry, weightedUtility, realizedReportingUtility, updateEwma,
    applyPerturbation, selectCandidate, buildActorState, pairwiseTransferOptimize };
