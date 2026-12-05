"use strict";

const seedrandom = require("seedrandom");

const REGIMES = Object.freeze(["latency", "capacity", "reliability", "cost", "eligibility_observability", "security"]);

function integer(rng, min, max) { return min + Math.floor(rng() * (max - min + 1)); }
function uniform(rng, min, max) { return min + rng() * (max - min); }
function shuffle(values, rng) {
    const result = [...values];
    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}
function targets(rng, count) {
    return shuffle(Array.from({ length: 10 }, (_, index) => `RC${index + 1}`), rng).slice(0, count);
}

function severityFor(regime, rng, config) {
    const ranges = config.severityRanges;
    if (regime === "latency") return { multiplier: uniform(rng, ...ranges.latencyMultiplier) };
    if (regime === "capacity") return { multiplier: uniform(rng, ...ranges.capacityMultiplier) };
    if (regime === "reliability") return { delta: uniform(rng, ...ranges.reliabilityDelta) };
    if (regime === "cost") return { multiplier: uniform(rng, ...ranges.costMultiplier) };
    if (regime === "security") return { delta: uniform(rng, ...ranges.securityDelta) };
    if (regime === "eligibility_observability") return { mode: rng() < 0.5 ? "eligibility" : "observability" };
    throw new Error(`Unknown V2.1 training regime ${regime}`);
}

function createCurriculum({ seed, steps, config }) {
    if (!Number.isInteger(steps) || steps <= 0 || steps % config.blockLengthRequests !== 0) {
        throw new Error(`V2.1 curriculum steps must be a positive multiple of ${config.blockLengthRequests}`);
    }
    if (JSON.stringify(config.regimes) !== JSON.stringify(REGIMES)) throw new Error("V2.1 curriculum regime order/schema mismatch");
    const blocks = steps / config.blockLengthRequests;
    const episodes = []; let cursor = 1; let episodeId = 0;
    for (let block = 1; block <= blocks; block++) {
        const rng = seedrandom(`${config.rngDomain}:seed=${seed}:block=${block}`);
        const order = shuffle(REGIMES, rng);
        const shocks = order.map(() => integer(rng, config.shockDurationRangeRequests[0], config.shockDurationRangeRequests[1]));
        const recovery = Array(REGIMES.length).fill(config.minimumRecoveryRequests);
        let remainder = config.blockLengthRequests - shocks.reduce((sum, value) => sum + value, 0)
            - recovery.reduce((sum, value) => sum + value, 0);
        if (remainder < 0) throw new Error("V2.1 curriculum durations exceed block length");
        while (remainder-- > 0) recovery[Math.floor(rng() * recovery.length)]++;
        for (let index = 0; index < order.length; index++) {
            const regime = order[index];
            const targetRange = regime === "eligibility_observability"
                ? config.eligibilityTargetRelayCountRange : config.targetRelayCountRange;
            const duration = shocks[index];
            episodes.push({ episodeId: ++episodeId, block, regimeLabel: regime, onsetStep: cursor,
                endStep: cursor + duration - 1, durationRequests: duration,
                targetRelays: targets(rng, integer(rng, targetRange[0], targetRange[1])),
                severity: severityFor(regime, rng, config), targetAction: config.targetAction[regime] });
            cursor += duration;
            const recoveryDuration = recovery[index];
            episodes.push({ episodeId: ++episodeId, block, regimeLabel: "nominal_recovery", onsetStep: cursor,
                endStep: cursor + recoveryDuration - 1, durationRequests: recoveryDuration,
                targetRelays: [], severity: {}, targetAction: null });
            cursor += recoveryDuration;
        }
    }
    if (cursor !== steps + 1) throw new Error("V2.1 curriculum does not exactly cover the training horizon");
    return { schemaVersion: 1, protocolVersion: "2.1.0-pre-final-lock", seed: String(seed),
        rngDomain: config.rngDomain, steps, blockLengthRequests: config.blockLengthRequests,
        blocks, regimes: [...REGIMES], episodes };
}

function episodeAt(curriculum, step) {
    const episode = curriculum.episodes.find(row => step >= row.onsetStep && step <= row.endStep);
    if (!episode) throw new Error(`No V2.1 curriculum episode for step ${step}`);
    return episode;
}

function applyRegime(request, episode) {
    if (episode.regimeLabel === "nominal_recovery") return { ...request, regimeLabel: episode.regimeLabel,
        curriculumBlock: episode.block, curriculumEpisode: episode.episodeId,
        relays: request.relays.map(relay => ({ ...relay })) };
    const selected = new Set(episode.targetRelays);
    return { ...request, regimeLabel: episode.regimeLabel, curriculumBlock: episode.block,
        curriculumEpisode: episode.episodeId, relays: request.relays.map(relay => {
            if (!selected.has(relay.name)) return { ...relay };
            if (episode.regimeLabel === "latency") return { ...relay, latencyMs: Math.max(1, Math.round(relay.latencyMs * episode.severity.multiplier)) };
            if (episode.regimeLabel === "capacity") return { ...relay, capacity: relay.capacity * episode.severity.multiplier,
                load: Math.min(0.99, relay.load + (1 - episode.severity.multiplier) * 0.45) };
            if (episode.regimeLabel === "reliability") return { ...relay, reliability: Math.max(0, relay.reliability + episode.severity.delta) };
            if (episode.regimeLabel === "cost") return { ...relay, gasGwei: relay.gasGwei * episode.severity.multiplier };
            if (episode.regimeLabel === "security") return { ...relay, security: Math.max(0, relay.security + episode.severity.delta) };
            if (episode.regimeLabel === "eligibility_observability") return episode.severity.mode === "eligibility"
                ? { ...relay, active: false, capacity: 0 } : { ...relay, telemetryAvailable: false };
            throw new Error(`Unsupported V2.1 regime ${episode.regimeLabel}`);
        }) };
}

function actionEntropy(counts) {
    const total = counts.reduce((sum, value) => sum + value, 0);
    if (!total) return 0;
    return Math.max(0, -counts.reduce((sum, count) => count ? sum + count / total * Math.log(count / total) : sum, 0));
}

function jensenShannon(left, right) {
    const leftTotal = left.reduce((sum, value) => sum + value, 0);
    const rightTotal = right.reduce((sum, value) => sum + value, 0);
    const p = left.map(value => value / leftTotal); const q = right.map(value => value / rightTotal);
    const m = p.map((value, index) => (value + q[index]) / 2);
    const kl = (a, b) => a.reduce((sum, value, index) => value ? sum + value * Math.log(value / b[index]) : sum, 0);
    return Math.max(0, (kl(p, m) + kl(q, m)) / 2);
}

module.exports = { REGIMES, createCurriculum, episodeAt, applyRegime, actionEntropy, jensenShannon };
