"use strict";

const seedrandom = require("seedrandom");

const POLICIES = Object.freeze({
    DUAL: "dual_loop",
    SINGLE: "single_loop",
});

function assertPositive(name, value) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be positive`);
}

function quantile(values, probability) {
    if (!values.length) return NaN;
    const ordered = [...values].sort((a, b) => a - b);
    const position = (ordered.length - 1) * probability;
    const lower = Math.floor(position); const upper = Math.ceil(position);
    if (lower === upper) return ordered[lower];
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower);
}

function mean(values) {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function generateAggregationWindows(seed, config) {
    const rng = seedrandom(`${seed}:scenario4:aggregation-windows:v1`);
    const windows = [];
    for (let startMs = config.aggregationPeriodMs; startMs < config.durationMs; startMs += config.aggregationPeriodMs) {
        const delayMs = config.aggregationDelayMinMs
            + rng() * (config.aggregationDelayMaxMs - config.aggregationDelayMinMs);
        windows.push({
            epoch: windows.length + 1,
            startMs,
            delayMs,
            endMs: startMs + delayMs,
        });
    }
    return windows;
}

function generateTrace(seed, offeredLoadTps, config) {
    assertPositive("offeredLoadTps", offeredLoadTps);
    const rng = seedrandom(`${seed}:scenario4:paired-trace:v1:load:${offeredLoadTps}`);
    const baseLatency = [50, 45, 55, 48, 52, 47, 53, 46, 51, 49];
    const transactions = [];
    let arrivalMs = 0;
    while (true) {
        const u = Math.max(Number.EPSILON, 1 - rng());
        arrivalMs += (-Math.log(u) / offeredLoadTps) * 1000;
        if (arrivalMs >= config.durationMs) break;
        const phase = arrivalMs / config.durationMs;
        const congestion = phase >= 0.35 && phase < 0.65 ? 1.7 : (phase >= 0.65 ? 1.15 : 1.0);
        const candidates = baseLatency.map((base, relayIndex) => ({
            relayIndex,
            serviceMs: base + congestion * (20 + rng() * 180) + rng() * 15,
        }));
        candidates.sort((a, b) => a.serviceMs - b.serviceMs || a.relayIndex - b.relayIndex);
        transactions.push({
            txId: `tx_${transactions.length + 1}`,
            arrivalMs,
            selectedRelay: `RC${candidates[0].relayIndex + 1}`,
            relayIndex: candidates[0].relayIndex,
            networkServiceMs: candidates[0].serviceMs,
        });
    }
    return transactions;
}

function releaseFromBlockingWindow(candidateMs, windows, cursorState) {
    let startMs = candidateMs;
    let blocked = false;
    while (cursorState.index < windows.length && windows[cursorState.index].endMs <= startMs) {
        cursorState.index++;
    }
    while (cursorState.index < windows.length) {
        const window = windows[cursorState.index];
        if (startMs < window.startMs || startMs >= window.endMs) break;
        startMs = window.endMs;
        blocked = true;
        cursorState.index++;
        while (cursorState.index < windows.length && windows[cursorState.index].endMs <= startMs) {
            cursorState.index++;
        }
    }
    return { startMs, blocked };
}

function addQueueDepth(rows) {
    let startedPointer = 0;
    for (let index = 0; index < rows.length; index++) {
        const arrivalMs = rows[index].arrivalMs;
        while (startedPointer < index && rows[startedPointer].dispatchStartMs <= arrivalMs) startedPointer++;
        const previousWaiting = index - startedPointer;
        rows[index].controllerQueueDepth = previousWaiting
            + Number(rows[index].dispatchStartMs > arrivalMs + 1e-9);
    }
}

function simulatePolicy({ seed, policy, offeredLoadTps, trace, windows, config }) {
    if (![POLICIES.DUAL, POLICIES.SINGLE].includes(policy)) throw new Error(`Unknown Scenario 4 policy: ${policy}`);
    const relayAvailableAt = new Array(config.relays).fill(0);
    const cursor = { index: 0 };
    const rows = [];
    let controllerAvailableAt = 0;
    for (const tx of trace) {
        const initialDispatchStart = Math.max(tx.arrivalMs, controllerAvailableAt);
        const released = policy === POLICIES.SINGLE
            ? releaseFromBlockingWindow(initialDispatchStart, windows, cursor)
            : { startMs: initialDispatchStart, blocked: false };
        const dispatchStartMs = released.startMs;
        const dispatchEndMs = dispatchStartMs + config.dispatchServiceMs;
        controllerAvailableAt = dispatchEndMs;
        const relayStartMs = Math.max(dispatchEndMs, relayAvailableAt[tx.relayIndex]);
        const relayQueueWaitMs = relayStartMs - dispatchEndMs;
        const completionMs = relayStartMs + tx.networkServiceMs;
        relayAvailableAt[tx.relayIndex] = completionMs;
        const e2eLatencyMs = completionMs - tx.arrivalMs;
        rows.push({
            seed: String(seed), offeredLoadTps, policy, txId: tx.txId,
            arrivalMs: tx.arrivalMs, selectedRelay: tx.selectedRelay,
            controllerWaitMs: dispatchStartMs - tx.arrivalMs,
            dispatchStartMs, dispatchEndMs,
            networkServiceMs: tx.networkServiceMs, relayQueueWaitMs,
            completionMs, e2eLatencyMs,
            blockedByAggregation: Number(released.blocked),
            completedWithinWindow: Number(completionMs <= config.durationMs),
            deadlineMet: Number(e2eLatencyMs <= config.deadlineMs),
            controllerQueueDepth: 0,
        });
    }
    addQueueDepth(rows);
    return rows;
}

function summarizeRows(rows, offeredLoadTps, config) {
    const latencies = rows.map(row => row.e2eLatencyMs);
    const controllerWaits = rows.map(row => row.controllerWaitMs);
    const delivered = rows.filter(row => row.completedWithinWindow).length;
    const actualOffered = rows.length / (config.durationMs / 1000);
    const deliveredThroughput = delivered / (config.durationMs / 1000);
    const finalCompletionMs = rows.length ? Math.max(...rows.map(row => row.completionMs)) : 0;
    const p95 = quantile(latencies, 0.95);
    const deadlineSuccessRate = mean(rows.map(row => row.deadlineMet));
    const throughputRatio = actualOffered ? deliveredThroughput / actualOffered : 0;
    return {
        seed: rows[0]?.seed ?? null,
        policy: rows[0]?.policy ?? null,
        offered_load_tps: offeredLoadTps,
        actual_offered_tps: actualOffered,
        transactions: rows.length,
        delivered_within_window: delivered,
        delivered_throughput_tps: deliveredThroughput,
        throughput_ratio: throughputRatio,
        median_e2e_ms: quantile(latencies, 0.5),
        p95_e2e_ms: p95,
        p99_e2e_ms: quantile(latencies, 0.99),
        mean_controller_wait_ms: mean(controllerWaits),
        p95_controller_wait_ms: quantile(controllerWaits, 0.95),
        max_controller_queue_depth: Math.max(0, ...rows.map(row => row.controllerQueueDepth)),
        backlog_at_window_end: rows.length - delivered,
        drain_time_ms: Math.max(0, finalCompletionMs - config.durationMs),
        aggregation_blocked_fraction: mean(rows.map(row => row.blockedByAggregation)),
        deadline_success_rate: deadlineSuccessRate,
        sustainable: throughputRatio >= config.minThroughputRatio
            && p95 <= config.deadlineMs
            && deadlineSuccessRate >= config.minDeadlineSuccessRate,
    };
}

function validateConfig(config) {
    for (const [name, value] of Object.entries({
        durationMs: config.durationMs,
        aggregationPeriodMs: config.aggregationPeriodMs,
        aggregationDelayMinMs: config.aggregationDelayMinMs,
        aggregationDelayMaxMs: config.aggregationDelayMaxMs,
        dispatchServiceMs: config.dispatchServiceMs,
        deadlineMs: config.deadlineMs,
        relays: config.relays,
    })) assertPositive(name, value);
    if (config.aggregationDelayMaxMs < config.aggregationDelayMinMs) {
        throw new RangeError("aggregationDelayMaxMs must be >= aggregationDelayMinMs");
    }
    if (config.durationMs <= config.aggregationPeriodMs) {
        throw new RangeError("durationMs must exceed aggregationPeriodMs so the paired trace contains a background aggregation window");
    }
    if (config.aggregationDelayMaxMs >= config.aggregationPeriodMs) {
        throw new RangeError("aggregationDelayMaxMs must be below aggregationPeriodMs so scheduled windows do not overlap");
    }
    if (!Number.isInteger(config.relays)) throw new RangeError("relays must be an integer");
}

function runPairedSeed(seed, offeredLoads, config) {
    validateConfig(config);
    const windows = generateAggregationWindows(seed, config);
    const transactions = []; const summaries = [];
    for (const offeredLoadTps of offeredLoads) {
        const trace = generateTrace(seed, offeredLoadTps, config);
        for (const policy of [POLICIES.DUAL, POLICIES.SINGLE]) {
            const rows = simulatePolicy({ seed, policy, offeredLoadTps, trace, windows, config });
            transactions.push(...rows);
            summaries.push(summarizeRows(rows, offeredLoadTps, config));
        }
    }
    return { windows, transactions, summaries };
}

module.exports = {
    POLICIES, quantile, generateAggregationWindows, generateTrace,
    simulatePolicy, summarizeRows, runPairedSeed,
};
