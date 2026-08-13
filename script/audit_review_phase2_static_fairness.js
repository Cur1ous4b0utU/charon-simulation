#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { enumerateBoundedSimplex } = require("./lib/scenario1-v2-audit");
const { validateV27Protocol, generateV27Workload, simulateStaticV27Endpoint }
    = require("./lib/v27-governance-gate0");
const {
    ENDPOINT_METRICS, aggregateEndpoints, compareCandidateRows, continuousPairwiseSearch,
    pairedBootstrap, validateSeedFirewall, weightKey,
} = require("./lib/review-phase2-static");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase2-static-baseline-fairness-v1.json");

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}
function readJsonLines(file) {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function appendJsonLine(file, value) { fs.appendFileSync(file, `${JSON.stringify(value)}\n`); }
function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function csvEscape(value) {
    const rendered = Array.isArray(value) || (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
    return /[",\n]/.test(rendered) ? `"${rendered.replace(/"/g, '""')}"` : rendered;
}
function writeCsv(file, rows) {
    if (!rows.length) { fs.writeFileSync(file, ""); return; }
    const headers = [...new Set(rows.flatMap(row => Object.keys(row)))];
    fs.writeFileSync(file, `${headers.join(",")}\n${rows.map(row => headers.map(key => csvEscape(row[key])).join(",")).join("\n")}\n`);
}

function validate(config, protocol, intrinsicGate) {
    if (config.protocolVersion !== "review-phase2-static-baseline-fairness-v1") throw new Error("Unexpected Phase-2 protocol");
    validateSeedFirewall(config); validateV27Protocol(protocol);
    if (intrinsicGate.decision !== config.sourceIntrinsicFourDecision || intrinsicGate.smoke !== false
        || intrinsicGate.criteria?.basisInvariant !== true || intrinsicGate.criteria?.noCommonMode !== true
        || intrinsicGate.criteria?.criticAndReplayIntrinsic !== true || intrinsicGate.criteria?.utilityPilotNonInferior !== true) {
        throw new Error("Phase 1 intrinsic-four advancement gate is absent or invalid");
    }
    if (intrinsicGate.seedGovernance?.validationSeedsTouched !== false
        || intrinsicGate.seedGovernance?.finalSeedsTouched !== false) throw new Error("Phase 1 seed firewall was violated");
    const space = config.weightSpace;
    if (space.dimensions !== 5 || space.min !== 12 || space.max !== 38 || space.total !== 100) {
        throw new Error("Phase-2 static feasible set must remain five weights in [12,38] summing to 100");
    }
    if (config.gridSearch.exhaustive !== true || JSON.stringify(config.gridSearch.steps) !== JSON.stringify([4, 2, 1])) {
        throw new Error("Phase-2 requires exhaustive spacing 4, 2, and 1 grids");
    }
    if (config.reporting.formalOptimalityClaim !== false || config.blocked.validation !== true
        || config.blocked.final !== true || config.blocked.federation !== true) throw new Error("Phase-2 claim/firewall is too broad");
}

function buildWorkloads(protocol, seeds, config, transactions, smoke) {
    const schedules = smoke ? [config.workload.scheduleFamilies[0]] : config.workload.scheduleFamilies;
    const profiles = config.workload.relayProfiles;
    const rows = [];
    for (const seed of seeds) for (const schedule of schedules) for (const profile of profiles) {
        rows.push({ seed, schedule, profile, cellKey: `${seed}|${schedule}|${profile}`,
            workload: generateV27Workload(protocol, seed, schedule, profile,
                transactions, config.workload.epochRequests) });
    }
    return rows;
}

function evaluateWeights(weights, workloads, protocol) {
    const endpoints = workloads.map(cell => simulateStaticV27Endpoint({ protocol, workload: cell.workload, weights }));
    const aggregate = aggregateEndpoints(endpoints);
    return { ...aggregate, meanConstrainedUtility: aggregate.constrainedUtility, cells: endpoints.length,
        simulatorTransitions: endpoints.length * workloads[0].workload.requests.length };
}

function gridPaths(outputDir, step, shardIndex, shardCount) {
    const base = `grid-step-${step}-shard-${shardIndex}-of-${shardCount}`;
    return { rows: path.join(outputDir, `${base}.jsonl`), meta: path.join(outputDir, `${base}-meta.json`),
        complete: path.join(outputDir, `${base}-complete.json`) };
}

function runGridShard({ config, protocol, outputDir, step, shardIndex, shardCount, smoke, resume }) {
    if (!config.gridSearch.steps.includes(step)) throw new RangeError(`Grid step ${step} is not predeclared`);
    if (!Number.isInteger(shardIndex) || !Number.isInteger(shardCount) || shardCount <= 0
        || shardIndex < 0 || shardIndex >= shardCount) throw new RangeError("Invalid grid shard");
    const allCandidates = enumerateBoundedSimplex({ ...config.weightSpace, step });
    const candidates = smoke ? allCandidates.slice(0, Math.min(16, allCandidates.length)) : allCandidates;
    const assigned = candidates.map((weights, candidateId) => ({ candidateId, weights }))
        .filter(row => row.candidateId % shardCount === shardIndex);
    const files = gridPaths(outputDir, step, shardIndex, shardCount);
    const meta = { schemaVersion: 1, protocolVersion: config.protocolVersion, step, shardIndex, shardCount,
        smoke, candidateUniverse: candidates.length, assignedCandidates: assigned.length,
        configSha256: sha256(JSON.stringify(config)), startedAtUtc: new Date().toISOString() };
    fs.mkdirSync(outputDir, { recursive: true });
    if (fs.existsSync(files.complete)) {
        if (!resume) throw new Error(`Grid shard already complete: ${files.complete}`);
        console.log(`Grid step ${step} shard ${shardIndex}/${shardCount}: already complete`); return;
    }
    if ((fs.existsSync(files.rows) || fs.existsSync(files.meta)) && !resume) {
        throw new Error(`Refusing to overwrite grid shard; use --resume or a fresh run ID: ${files.rows}`);
    }
    if (resume && fs.existsSync(files.meta)) {
        const prior = readJson(files.meta);
        for (const key of ["protocolVersion", "step", "shardIndex", "shardCount", "smoke", "candidateUniverse", "assignedCandidates", "configSha256"]) {
            if (prior[key] !== meta[key]) throw new Error(`Resume metadata mismatch: ${key}`);
        }
    } else {
        fs.writeFileSync(files.meta, JSON.stringify(meta, null, 2)); fs.writeFileSync(files.rows, "");
    }
    const tuningSeeds = smoke ? [config.seedGovernance.smokeTuningSeed] : config.seedGovernance.staticTuningSeeds;
    const transactions = smoke ? 200 : config.workload.tuningTransactions;
    const workloads = buildWorkloads(protocol, tuningSeeds, config, transactions, smoke);
    const existingRows = readJsonLines(files.rows); const completeIds = new Set(existingRows.map(row => row.candidateId));
    const started = Date.now(); let completedThisRun = 0;
    for (const candidate of assigned) {
        if (completeIds.has(candidate.candidateId)) continue;
        const candidateStarted = Date.now(); const result = evaluateWeights(candidate.weights, workloads, protocol);
        appendJsonLine(files.rows, { gridStep: step, ...candidate, ...result, elapsedMs: Date.now() - candidateStarted });
        completeIds.add(candidate.candidateId); completedThisRun++;
        if (completedThisRun === 1 || completedThisRun % 100 === 0 || completeIds.size === assigned.length) {
            console.log(`  grid=${step} shard=${shardIndex}/${shardCount} ${completeIds.size}/${assigned.length}`);
        }
    }
    const completion = { ...meta, resumed: resume, rows: completeIds.size, completedAtUtc: new Date().toISOString(),
        elapsedThisInvocationMs: Date.now() - started, complete: completeIds.size === assigned.length };
    if (!completion.complete) throw new Error(`Grid shard incomplete: ${completeIds.size}/${assigned.length}`);
    fs.writeFileSync(files.complete, JSON.stringify(completion, null, 2));
}

function collectGrid(config, outputDir, step, shardCount, smoke) {
    const expectedCandidates = smoke ? Math.min(16,
        enumerateBoundedSimplex({ ...config.weightSpace, step }).length)
        : enumerateBoundedSimplex({ ...config.weightSpace, step }).length;
    const rows = []; const completion = [];
    for (let shard = 0; shard < shardCount; shard++) {
        const files = gridPaths(outputDir, step, shard, shardCount);
        if (!fs.existsSync(files.complete)) throw new Error(`Missing complete grid shard ${files.complete}`);
        const done = readJson(files.complete); if (done.complete !== true) throw new Error(`Incomplete grid shard ${files.complete}`);
        completion.push(done); rows.push(...readJsonLines(files.rows));
    }
    const unique = new Map();
    for (const row of rows) {
        if (unique.has(row.candidateId)) throw new Error(`Duplicate grid-${step} candidate ${row.candidateId}`);
        unique.set(row.candidateId, row);
    }
    if (unique.size !== expectedCandidates) throw new Error(`Grid-${step} has ${unique.size}/${expectedCandidates} candidates`);
    const ranked = [...unique.values()].sort(compareCandidateRows);
    return { step, candidateCount: unique.size, winner: ranked[0], rows: ranked,
        computeMs: rows.reduce((sum, row) => sum + row.elapsedMs, 0), completion };
}

function assessmentRows(winners, workloads, protocol) {
    const rows = [];
    for (const [policy, candidate] of Object.entries(winners)) for (const cell of workloads) {
        const endpoint = simulateStaticV27Endpoint({ protocol, workload: cell.workload, weights: candidate.weights });
        rows.push({ policy, seed: cell.seed, schedule: cell.schedule, profile: cell.profile, cellKey: cell.cellKey,
            weights: candidate.weights, ...endpoint });
    }
    return rows;
}

function summarizeAssessment(rows) {
    const policies = [...new Set(rows.map(row => row.policy))];
    return policies.map(policy => {
        const selected = rows.filter(row => row.policy === policy);
        return { policy, weights: selected[0].weights, cells: selected.length,
            ...aggregateEndpoints(selected), meanConstrainedUtility: aggregateEndpoints(selected).constrainedUtility };
    });
}

function finalize({ config, protocol, outputDir, runId, smoke, shardCount }) {
    const grids = config.gridSearch.steps.map(step => collectGrid(config, outputDir, step, shardCount, smoke));
    const tuningSeeds = smoke ? [config.seedGovernance.smokeTuningSeed] : config.seedGovernance.staticTuningSeeds;
    const tuningTransactions = smoke ? 200 : config.workload.tuningTransactions;
    const tuningWorkloads = buildWorkloads(protocol, tuningSeeds, config, tuningTransactions, smoke);
    const starts = [{ label: "equal_weights", weights: [20, 20, 20, 20, 20] },
        ...grids.map(grid => ({ label: `grid_step_${grid.step}_winner`, weights: grid.winner.weights }))];
    const continuousConfig = smoke ? { ...config.continuousSearch, stepSchedule: [1], maximumUniqueObjectiveEvaluations: 40 }
        : config.continuousSearch;
    const continuousStarted = Date.now();
    const continuous = continuousPairwiseSearch({ starts, space: config.weightSpace, config: continuousConfig,
        evaluate: weights => evaluateWeights(weights, tuningWorkloads, protocol) });
    continuous.elapsedMs = Date.now() - continuousStarted;
    fs.writeFileSync(path.join(outputDir, "continuous-search.json"), JSON.stringify(continuous, null, 2));
    writeCsv(path.join(outputDir, "continuous-search-trace.csv"), continuous.trace);

    const winners = Object.fromEntries(grids.map(grid => [`grid_step_${grid.step}`, grid.winner]));
    winners.continuous = continuous.winner;
    const assessmentSeeds = smoke ? [config.seedGovernance.smokeAssessmentSeed]
        : config.seedGovernance.frozenDevelopmentAssessmentSeeds;
    const assessmentTransactions = smoke ? 200 : config.workload.assessmentTransactions;
    const frozenWorkloads = buildWorkloads(protocol, assessmentSeeds, config, assessmentTransactions, smoke);
    const cells = assessmentRows(winners, frozenWorkloads, protocol); const summary = summarizeAssessment(cells);
    const byPolicy = new Map(summary.map(row => [row.policy, row]));
    const comparisons = {};
    for (const policy of ["grid_step_2", "grid_step_1", "continuous"]) {
        if (!winners[policy]) continue;
        const right = new Map(cells.filter(row => row.policy === "grid_step_4").map(row => [row.cellKey, row]));
        const deltas = cells.filter(row => row.policy === policy)
            .map(row => row.constrainedUtility - right.get(row.cellKey).constrainedUtility);
        comparisons[`${policy}_minus_grid_step_4`] = pairedBootstrap(deltas,
            smoke ? 1000 : config.statistics.bootstrapReplicates, `${runId}:${policy}`);
    }
    const resolution = grids.map(grid => ({ method: `grid_step_${grid.step}`, gridStep: grid.step,
        searchSize: grid.candidateCount, selectedWeights: grid.winner.weights,
        tuningMeanConstrainedUtility: grid.winner.meanConstrainedUtility,
        tuningCells: grid.winner.cells, simulatorTransitionsPerCandidate: grid.winner.simulatorTransitions,
        totalSimulatorTransitions: grid.winner.simulatorTransitions * grid.candidateCount,
        measuredComputeMs: grid.computeMs,
        assessmentMeanConstrainedUtility: byPolicy.get(`grid_step_${grid.step}`).meanConstrainedUtility }))
        .concat([{ method: "continuous_pairwise_transfer", gridStep: null,
            searchSize: continuous.uniqueEvaluations, selectedWeights: continuous.winner.weights,
            tuningMeanConstrainedUtility: continuous.winner.meanConstrainedUtility,
            tuningCells: continuous.winner.cells, simulatorTransitionsPerCandidate: continuous.winner.simulatorTransitions,
            totalSimulatorTransitions: continuous.winner.simulatorTransitions * continuous.uniqueEvaluations,
            measuredComputeMs: continuous.elapsedMs,
            assessmentMeanConstrainedUtility: byPolicy.get("continuous").meanConstrainedUtility }]);
    const report = {
        schemaVersion: 1, protocolVersion: config.protocolVersion,
        status: smoke ? "smoke-not-evidence" : "frozen-development-assessment-not-validation-or-final",
        runId, smoke, sourceIntrinsicFourDecision: config.sourceIntrinsicFourDecision,
        seedGovernance: { tuningSeeds, assessmentSeeds, validationSeedsTouched: false, finalSeedsTouched: false },
        feasibleSet: config.weightSpace,
        selectionProtocol: { gridExhaustive: true, commonTuningWorkloads: true,
            tuningTransactions, tuningCells: tuningWorkloads.length, continuous: continuousConfig },
        resolution, assessment: summary, pairedComparisons: comparisons,
        decision: smoke ? "PHASE2_STATIC_FAIRNESS_SMOKE_COMPLETE_NOT_A_GATE"
            : config.reporting.decision,
        interpretation: "All static weights were selected on development-only workloads and assessed once on disjoint frozen development seeds. Continuous search is budgeted and derivative-free; it is not claimed to prove a global optimum."
    };
    writeCsv(path.join(outputDir, "search-resolution.csv"), resolution);
    writeCsv(path.join(outputDir, "frozen-development-cells.csv"), cells);
    writeCsv(path.join(outputDir, "frozen-development-summary.csv"), summary);
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(report, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review_phase2_static_baseline_fairness",
        seed: `${tuningSeeds.join("-")}_${assessmentSeeds.join("-")}`, config, files: [
            "search-resolution.csv", "continuous-search.json", "continuous-search-trace.csv",
            "frozen-development-cells.csv", "frozen-development-summary.csv", "gate.json",
        ] });
    console.log(`Phase-2 static fairness evidence written to ${outputDir}`);
    for (const row of resolution) console.log(`  ${row.method}: n=${row.searchSize} weights=[${row.selectedWeights.join(",")}] assessment=${row.assessmentMeanConstrainedUtility.toFixed(6)}`);
    for (const [name, result] of Object.entries(comparisons)) console.log(`  ${name}: ${result.mean.toFixed(6)} [${result.low.toFixed(6)}, ${result.high.toFixed(6)}]`);
    console.log(`  Decision: ${report.decision}`);
}

function main() {
    const configPath = path.resolve(argValue("config", DEFAULT_CONFIG)); const configText = fs.readFileSync(configPath, "utf8");
    const config = JSON.parse(configText.replace(/^\uFEFF/, ""));
    const protocol = readJson(path.resolve(ROOT, config.sourceProtocol));
    const intrinsicGate = readJson(path.resolve(ROOT, config.sourceIntrinsicFourGate)); validate(config, protocol, intrinsicGate);
    const smoke = process.argv.includes("--smoke"); const shouldRun = process.argv.includes("--run");
    const resume = process.argv.includes("--resume"); const stage = String(argValue("stage", "preflight")).toLowerCase();
    const runId = String(argValue("run-id", smoke ? config.outputDefaults.smokeRunId : config.outputDefaults.runId));
    const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", config.outputDefaults.folder, runId)));
    const shardCount = numericArg("shard-count", smoke ? 1 : config.gridSearch.parallelShards);
    const counts = Object.fromEntries(config.gridSearch.steps.map(step => [step,
        enumerateBoundedSimplex({ ...config.weightSpace, step }).length]));
    console.log("CHARON Phase-2 static baseline fairness preflight");
    console.log(`  Source:      intrinsic-four PASS; static feasible set 5D, sum=100, bounds=[12,38]`);
    console.log(`  Grids:       ${config.gridSearch.steps.map(step => `step ${step}: ${counts[step].toLocaleString()} vectors`).join("; ")}`);
    console.log(`  Continuous:  ${config.continuousSearch.method}; max ${config.continuousSearch.maximumUniqueObjectiveEvaluations} unique evaluations`);
    console.log(`  Tuning:      ${(smoke ? [config.seedGovernance.smokeTuningSeed] : config.seedGovernance.staticTuningSeeds).join(",")}; ${smoke ? 200 : config.workload.tuningTransactions} requests/cell`);
    console.log(`  Assessment:  ${(smoke ? [config.seedGovernance.smokeAssessmentSeed] : config.seedGovernance.frozenDevelopmentAssessmentSeeds).join(",")}; ${smoke ? 200 : config.workload.assessmentTransactions} requests/cell`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  validation 901--920, final 921--940, federation/proofs/public remain blocked");
    if (!shouldRun) { console.log("Preflight passed. No simulation was run."); return; }
    fs.mkdirSync(outputDir, { recursive: true });
    if (stage === "grid") {
        runGridShard({ config, protocol, outputDir, step: numericArg("grid-step", NaN),
            shardIndex: numericArg("shard-index", NaN), shardCount, smoke, resume }); return;
    }
    if (stage === "finalize") { finalize({ config, protocol, outputDir, runId, smoke, shardCount }); return; }
    if (stage === "all") {
        if (shardCount !== 1) throw new Error("Node --stage all is sequential and requires --shard-count 1; use the PowerShell parallel runner for canonical execution");
        for (const step of config.gridSearch.steps) runGridShard({ config, protocol, outputDir, step,
            shardIndex: 0, shardCount: 1, smoke, resume });
        finalize({ config, protocol, outputDir, runId, smoke, shardCount: 1 }); return;
    }
    throw new RangeError(`Unknown --stage ${stage}`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
