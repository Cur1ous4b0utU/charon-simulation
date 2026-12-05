"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { aggregateFlat } = require("./lib/tensor-aggregation");

const ROOT = path.join(__dirname, "..");
function argValue(name, fallback) { const index = process.argv.indexOf(`--${name}`); return index >= 0 ? process.argv[index + 1] : fallback; }
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function sd(values) { const m = mean(values); return values.length > 1
    ? Math.sqrt(values.reduce((sum, value) => sum + (value - m) ** 2, 0) / (values.length - 1)) : 0; }
function summary(values) { const sorted = [...values].sort((a, b) => a - b); return { count: values.length,
    mean: mean(values), sampleStandardDeviation: sd(values), min: sorted[0], median: sorted[Math.floor(sorted.length / 2)],
    p95: sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))], max: sorted[sorted.length - 1] }; }
function rms(a, b) { let sum = 0; for (let index = 0; index < a.length; index++) sum += (a[index] - b[index]) ** 2;
    return Math.sqrt(sum / a.length); }
function transition(rng, stateSize, actionSize, round, version, worker, index) {
    const state = Array.from({ length: stateSize }, (_, feature) => Math.sin((feature + 1) * 0.13
        + round * 0.19 + worker * 0.07 + index * 0.03) * 0.8 + (rng() - 0.5) * 0.02);
    const nextState = state.map((value, feature) => Math.max(-1, Math.min(1,
        value * 0.96 + Math.cos((feature + 1) * 0.11 + round * 0.17) * 0.025)));
    const residualAction = Array.from({ length: actionSize }, (_, action) => Math.tanh(
        state[(action * 5 + worker) % stateSize] * 0.55 + (action - 2) * 0.04));
    const reward = 0.18 + 0.07 * Math.sin(round * 0.31 + worker * 0.17 + index * 0.09)
        - 0.015 * residualAction.reduce((sum, value) => sum + Math.abs(value), 0);
    return { state, residualAction, reward, nextState, done: false,
        sourceRound: round, sourceModelVersion: version };
}

function main() {
    const configFile = path.resolve(argValue("config", path.join(ROOT, "configs",
        "post-final-centered-five-frl-state-diagnostic-v1.json")));
    const config = readJson(configFile); const probe = config.controlledBroadcastProbe;
    const runId = argValue("run-id", config.outputDefaults.runId);
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
    const outputFile = path.join(outputDir, "broadcast-fixed-probe.json");
    console.log(`CHARON centered-five FRL broadcast microprobe for ${runId}`);
    console.log("  Architecture: 30 workers; 26->128->128->10 actor; twin 31->128->128->1 critics");
    console.log(`  Workload: ${probe.rounds} rounds x ${probe.transitionsPerWorkerRound} transitions; fixed ${probe.probeTransitions}-transition TD probe`);
    console.log("  Scope: controlled normalized-state mechanics, not simulator utility or convergence proof");
    if (!process.argv.includes("--run")) { console.log("Preflight passed. Add --run to execute."); return; }
    fs.mkdirSync(outputDir, { recursive: true });
    if (fs.existsSync(outputFile)) throw new Error(`Refusing to overwrite ${outputFile}`);
    const commonNetworkSeed = `${probe.seedDomain}:COMMON`; const workers = Array.from({ length: probe.workers }, (_, worker) =>
        new SACResidualAgentV28({ seed: `${probe.seedDomain}:W${worker}`, networkSeed: commonNetworkSeed,
            rng: seedrandom(`${probe.seedDomain}:W${worker}:RNG`), stateSize: 26, actionDimension: 5,
            actorHiddenUnits: [128, 128], criticHiddenUnits: [128, 128], batchSize: probe.batchSize,
            replayCapacity: 1000, warmupTransitions: probe.batchSize, gradientStepsPerTransition: 1,
            automaticEntropyTuning: true, initialAlpha: 0.1, targetEntropy: -5,
            actorLearningRate: 3e-4, criticLearningRate: 3e-4, alphaLearningRate: 3e-4,
            discountFactor: 1, targetPolyakTau: 0.005, logStdMin: -5, logStdMax: 1 }));
    const common = workers[0].extractFederatedParameters();
    for (let index = 1; index < workers.length; index++) workers[index].restoreFederatedParameters(common);
    const probeRng = seedrandom(`${probe.seedDomain}:FIXED-PROBE`);
    const fixedProbe = Array.from({ length: probe.probeTransitions }, (_, index) =>
        transition(probeRng, 26, 5, 0, 0, 0, index));
    const roundRows = [];
    try {
        for (let round = 1; round <= probe.rounds; round++) {
            for (let worker = 0; worker < workers.length; worker++) {
                const rng = seedrandom(`${probe.seedDomain}:ROUND${round}:WORKER${worker}`);
                for (let index = 0; index < probe.transitionsPerWorkerRound; index++) {
                    workers[worker].remember(transition(rng, 26, 5, round, round - 1, worker, index));
                }
                if (workers[worker].replay.length >= probe.batchSize) {
                    workers[worker].trainReplayBatches(probe.gradientBatchesPerRound);
                }
            }
            const before = workers.map(worker => worker.criticProbe(fixedProbe));
            const locals = workers.map(worker => worker.extractFederatedParameters());
            const global = aggregateFlat(locals, "geometric_median", { iterations: probe.aggregationIterations,
                tolerance: probe.aggregationTolerance });
            const replacementRms = locals.map(local => rms(local, global));
            for (const worker of workers) worker.restoreFederatedParameters(global, { resetOptimizers: true });
            const after = workers.map(worker => worker.criticProbe(fixedProbe));
            const replay = workers.map(worker => worker.replayAgeDiagnostics(round, round));
            const shocks = before.map((value, index) => after[index].meanMse - value.meanMse);
            const ratios = before.map((value, index) => after[index].meanMse / Math.max(1e-12, value.meanMse));
            const alphas = workers.map(worker => worker.alphaValue());
            roundRows.push({ round, beforeTdMseMean: mean(before.map(row => row.meanMse)),
                afterTdMseMean: mean(after.map(row => row.meanMse)), tdMseSignedShockMean: mean(shocks),
                tdMseAbsoluteShockMean: mean(shocks.map(Math.abs)), tdMseRatioMean: mean(ratios),
                tdMseRatioMax: Math.max(...ratios), replacementRmsMean: mean(replacementRms),
                replayStaleRoundFractionMean: mean(replay.map(row => row.staleRoundFraction)),
                replayStaleModelFractionMean: mean(replay.map(row => row.staleModelFraction)),
                replayAgeRoundsMean: mean(replay.map(row => row.meanAgeRounds)),
                alphaMean: mean(alphas), alphaSd: sd(alphas), alphaMin: Math.min(...alphas), alphaMax: Math.max(...alphas) });
            console.log(`  Round ${round}/${probe.rounds}: TD ratio=${roundRows.at(-1).tdMseRatioMean.toFixed(3)} stale-model=${(roundRows.at(-1).replayStaleModelFractionMean * 100).toFixed(1)}%`);
        }
    } finally { workers.forEach(worker => worker.dispose()); }
    const report = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        generatedAt: new Date().toISOString(), design: probe, roundDiagnostics: roundRows,
        aggregate: { tdMseSignedShock: summary(roundRows.map(row => row.tdMseSignedShockMean)),
            tdMseAbsoluteShock: summary(roundRows.map(row => row.tdMseAbsoluteShockMean)),
            tdMseRatio: summary(roundRows.map(row => row.tdMseRatioMean)),
            replacementRms: summary(roundRows.map(row => row.replacementRmsMean)),
            alphaWorkerDispersionSd: summary(roundRows.map(row => row.alphaSd)) },
        finalRound: roundRows.at(-1), formalConvergenceOrStabilityGuarantee: false,
        limitations: [probe.scope, "The microprobe uses deterministic normalized synthetic transitions to isolate replacement mechanics.",
            "It complements, but does not replace, the retrospective canonical 801-810 training-log analysis."],
        decision: "CENTERED_FIVE_FRL_BROADCAST_FIXED_PROBE_REPORTED_NO_FORMAL_STABILITY_CLAIM" };
    fs.writeFileSync(outputFile, JSON.stringify(report, null, 2));
    console.log(`Broadcast fixed-probe evidence written to ${outputFile}`);
    console.log(`  TD-MSE ratio mean=${report.aggregate.tdMseRatio.mean.toFixed(3)} max-round=${report.aggregate.tdMseRatio.max.toFixed(3)}`);
    console.log(`  Decision: ${report.decision}`);
}

if (require.main === module) main();
module.exports = { transition, rms, summary };
