"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
function argValue(name, fallback) { const index = process.argv.indexOf(`--${name}`); return index >= 0 ? process.argv[index + 1] : fallback; }
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function parseCsv(text) {
    const lines = text.trim().split(/\r?\n/); const headers = lines.shift().split(",");
    return lines.map(line => { const values = line.split(","); return Object.fromEntries(headers.map((key, index) => [key, values[index] ?? ""])); });
}
function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function sampleSd(values) { const m = mean(values); return values.length > 1
    ? Math.sqrt(values.reduce((sum, value) => sum + (value - m) ** 2, 0) / (values.length - 1)) : 0; }
function summarize(values) {
    const ordered = [...values].sort((a, b) => a - b); const m = mean(values);
    return { count: values.length, mean: m, sampleStandardDeviation: sampleSd(values),
        coefficientOfVariation: Math.abs(m) > 1e-15 ? sampleSd(values) / Math.abs(m) : null,
        min: ordered[0], median: ordered[Math.floor(ordered.length / 2)],
        p95: ordered[Math.min(ordered.length - 1, Math.floor(0.95 * ordered.length))], max: ordered[ordered.length - 1] };
}
function replayComposition(replaySize, priorReplaySize, currentRound, transitionsPerRound) {
    const currentTransitions = replaySize - priorReplaySize;
    if (currentTransitions < 0 || currentTransitions > transitionsPerRound) throw new Error("Invalid replay-size progression");
    const staleTransitions = priorReplaySize; const ages = [];
    for (let round = 1; round <= currentRound; round += 1) {
        const count = round === currentRound ? currentTransitions : Math.min(transitionsPerRound,
            Math.max(0, replaySize - (round - 1) * transitionsPerRound));
        for (let index = 0; index < count; index += 1) ages.push(currentRound - round);
    }
    return { replaySize, currentTransitions, staleTransitions,
        staleFraction: replaySize ? staleTransitions / replaySize : 0,
        expectedAgeRounds: ages.length ? mean(ages) : 0,
        maximumAgeRounds: ages.length ? Math.max(...ages) : 0 };
}

function main() {
    const configFile = path.resolve(argValue("config", path.join(ROOT, "configs",
        "post-final-centered-five-frl-state-diagnostic-v1.json")));
    const config = readJson(configFile); const runId = argValue("run-id", config.outputDefaults.runId);
    const trainingDir = path.resolve(ROOT, config.trainingDirectory);
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
    const files = config.algorithmSeeds.map(seed => path.join(trainingDir, `algorithm-seed-${seed}`, "worker-episodes.csv"));
    console.log(`CHARON centered-five FRL state diagnostic preflight for ${runId}`);
    console.log(`  Frozen training seeds: ${config.algorithmSeeds.join(",")}`);
    console.log(`  Expected: ${config.expectedWorkers} workers x ${config.expectedRounds} rounds; replay persists across broadcasts`);
    console.log("  Scope: retrospective replay composition and loss/temperature diagnostics; no formal convergence guarantee");
    if (files.some(file => !fs.existsSync(file))) throw new Error("Missing canonical worker-episode evidence");
    if (!process.argv.includes("--run")) { console.log("Preflight passed. Add --run to analyze canonical logs."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const rows = [];
    for (let seedIndex = 0; seedIndex < files.length; seedIndex += 1) {
        for (const raw of parseCsv(fs.readFileSync(files[seedIndex], "utf8"))) {
            rows.push({ seed: Number(raw.federation_seed), round: Number(raw.round), worker: Number(raw.worker),
                replaySize: Number(raw.replay_size), alpha: Number(raw.alpha),
                q1Loss: raw.q1_loss === "" ? null : Number(raw.q1_loss),
                q2Loss: raw.q2_loss === "" ? null : Number(raw.q2_loss),
                cumulativeUpdates: Number(raw.cumulative_sac_updates) });
        }
    }
    const expectedRows = config.algorithmSeeds.length * config.expectedWorkers * config.expectedRounds;
    if (rows.length !== expectedRows || rows.some(row => !Number.isFinite(row.alpha))) {
        throw new Error(`Canonical FRL log integrity failed: ${rows.length}/${expectedRows} rows`);
    }
    const keyed = new Map(rows.map(row => [`${row.seed}|${row.worker}|${row.round}`, row]));
    const roundRows = []; const criticJumps = []; const replayRows = [];
    for (const round of Array.from({ length: config.expectedRounds }, (_, index) => index + 1)) {
        const current = rows.filter(row => row.round === round); const finiteCritics = current.filter(row => row.q1Loss !== null && row.q2Loss !== null);
        const compositions = current.map(row => {
            const prior = keyed.get(`${row.seed}|${row.worker}|${round - 1}`)?.replaySize ?? 0;
            return replayComposition(row.replaySize, prior, round, config.expectedTransitionsPerRound);
        });
        const alpha = summarize(current.map(row => row.alpha));
        const q1 = finiteCritics.length ? summarize(finiteCritics.map(row => row.q1Loss)) : null;
        const q2 = finiteCritics.length ? summarize(finiteCritics.map(row => row.q2Loss)) : null;
        const qGap = finiteCritics.length ? summarize(finiteCritics.map(row => Math.abs(row.q1Loss - row.q2Loss))) : null;
        roundRows.push({ round, workersAcrossSeeds: current.length, alphaMean: alpha.mean, alphaSd: alpha.sampleStandardDeviation,
            alphaMin: alpha.min, alphaMax: alpha.max, q1Mean: q1?.mean ?? "", q2Mean: q2?.mean ?? "",
            qLossGapMean: qGap?.mean ?? "", staleFractionMean: mean(compositions.map(item => item.staleFraction)),
            expectedReplayAgeRoundsMean: mean(compositions.map(item => item.expectedAgeRounds)),
            maximumReplayAgeRounds: Math.max(...compositions.map(item => item.maximumAgeRounds)) });
        replayRows.push(...compositions.map((item, index) => ({ seed: current[index].seed, worker: current[index].worker, round, ...item })));
        if (round > 1) for (const row of finiteCritics) {
            const prior = keyed.get(`${row.seed}|${row.worker}|${round - 1}`);
            if (prior?.q1Loss !== null && prior?.q2Loss !== null) criticJumps.push({ seed: row.seed, worker: row.worker, round,
                q1AbsoluteJump: Math.abs(row.q1Loss - prior.q1Loss), q2AbsoluteJump: Math.abs(row.q2Loss - prior.q2Loss),
                meanAbsoluteJump: (Math.abs(row.q1Loss - prior.q1Loss) + Math.abs(row.q2Loss - prior.q2Loss)) / 2 });
        }
    }
    const finalRound = roundRows[roundRows.length - 1]; const allFinite = rows.filter(row => row.q1Loss !== null && row.q2Loss !== null);
    const report = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        generatedAt: new Date().toISOString(), sourceTrainingDirectory: config.trainingDirectory,
        integrity: { seeds: config.algorithmSeeds, rows: rows.length, expectedRows, workers: config.expectedWorkers,
            rounds: config.expectedRounds, aggregation: config.aggregation },
        replayStaleness: { persistenceAcrossAggregationBroadcast: config.replayPersistenceAcrossBroadcast,
            sampling: config.replaySampling, finalRoundStaleFraction: finalRound.staleFractionMean,
            finalRoundExpectedAgeRounds: finalRound.expectedReplayAgeRoundsMean,
            finalRoundMaximumAgeRounds: finalRound.maximumReplayAgeRounds,
            interpretation: "A transition is stale when collected before the most recent global-model broadcast." },
        criticDiagnostics: { observations: allFinite.length,
            q1Loss: summarize(allFinite.map(row => row.q1Loss)), q2Loss: summarize(allFinite.map(row => row.q2Loss)),
            twinLossAbsoluteGap: summarize(allFinite.map(row => Math.abs(row.q1Loss - row.q2Loss))),
            postBroadcastEndOfEpisodeAbsoluteJump: summarize(criticJumps.map(row => row.meanAbsoluteJump)),
            instantaneousFixedProbeShockMeasured: false,
            interpretation: config.claimBoundary.criticMetric },
        entropyTemperature: { allRows: summarize(rows.map(row => row.alpha)),
            finalRound: summarize(rows.filter(row => row.round === config.expectedRounds).map(row => row.alpha)),
            interpretation: config.claimBoundary.temperatureMetric },
        roundDiagnostics: roundRows,
        limitations: [config.claimBoundary.criticMetric, config.claimBoundary.replayMetric,
            "Target critics are hard-synchronized after every federated parameter restore, while replay transitions remain local and persistent.",
            "Observed finite loss/temperature dispersion is empirical and does not prove optimization convergence."],
        formalConvergenceOrStabilityGuarantee: false,
        decision: "CENTERED_FIVE_FRL_STATE_DIAGNOSTIC_REPORTED_NO_FORMAL_STABILITY_CLAIM" };
    fs.writeFileSync(path.join(outputDir, "frl-state-diagnostic.json"), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(outputDir, "round-diagnostics.csv"),
        [Object.keys(roundRows[0]).join(","), ...roundRows.map(row => Object.values(row).join(","))].join("\n"));
    fs.writeFileSync(path.join(outputDir, "critic-jumps.csv"),
        [Object.keys(criticJumps[0]).join(","), ...criticJumps.map(row => Object.values(row).join(","))].join("\n"));
    console.log(`FRL state evidence written to ${outputDir}`);
    console.log(`  Final replay stale fraction: ${(report.replayStaleness.finalRoundStaleFraction * 100).toFixed(1)}%; expected age=${report.replayStaleness.finalRoundExpectedAgeRounds.toFixed(2)} rounds`);
    console.log(`  Final alpha: mean=${report.entropyTemperature.finalRound.mean.toFixed(6)} sd=${report.entropyTemperature.finalRound.sampleStandardDeviation.toExponential(3)}`);
    console.log(`  Critic endpoint-jump p95: ${report.criticDiagnostics.postBroadcastEndOfEpisodeAbsoluteJump.p95.toFixed(6)}`);
    console.log(`  Decision: ${report.decision}`);
}

if (require.main === module) main();
module.exports = { parseCsv, summarize, replayComposition };
