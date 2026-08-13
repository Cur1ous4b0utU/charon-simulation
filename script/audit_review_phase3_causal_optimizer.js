#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const os = require("os");
const seedrandom = require("seedrandom");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { validateV27Protocol, generateV27Workload } = require("./lib/v27-governance-gate0");
const { simulateInstrumentedPolicy } = require("./lib/review-phase3-causal");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase3-objective-matched-causal-v1.json");
const METRICS = ["constrainedUtility", "meanBaseUtility", "meanSecurityScore", "meanLatencyScore",
    "meanCostScore", "meanLoadScore", "meanReliabilityScore", "aggregateOperationalViolation",
    "costBudgetOvershoot", "riskBudgetExcess", "latencyViolationRate", "costViolationRate",
    "loadViolationRate", "reliabilityShortfallRate", "securityShortfallRate", "successRate",
    "failureRate", "unservedRate", "meanCostGwei", "meanE2eMs", "p50E2eMs", "p95E2eMs",
    "p99E2eMs", "maxE2eMs", "objectiveEvaluations", "simulatorTransitions",
    "meanDecisionLatencyMs", "p95DecisionLatencyMs"];

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function readJsonLines(file) {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function weightKey(weights) { return weights.map(value => value.toFixed(9)).join("|"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function quantile(values, p) {
    const sorted = [...values].sort((a, b) => a - b); if (!sorted.length) return 0;
    const position = (sorted.length - 1) * p; const low = Math.floor(position); const high = Math.ceil(position);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}
function csvEscape(value) {
    const rendered = Array.isArray(value) || (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
    return /[",\n]/.test(rendered) ? `"${rendered.replace(/"/g, '""')}"` : rendered;
}
function writeCsv(file, rows) {
    if (!rows.length) { fs.writeFileSync(file, ""); return; }
    const headers = [...new Set(rows.flatMap(row => Object.keys(row)))];
    fs.writeFileSync(file, `${headers.join(",")}\n${rows.map(row => headers.map(key => csvEscape(row[key])).join(",")).join("\n")}\n`);
}
function appendJsonLine(file, row) { fs.appendFileSync(file, `${JSON.stringify(row)}\n`); }

function buildHistoricalShortlist(config, finiteGate) {
    const sourceDir = path.resolve(ROOT, config.sourceFiniteDirectory);
    const staticRows = readJsonLines(path.join(sourceDir, "static-tuning-checkpoint.jsonl"))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility || left.candidateId - right.candidateId);
    const map = new Map();
    for (const row of staticRows.slice(0, 32)) map.set(weightKey(row.weights), row.weights);
    map.set(weightKey(finiteGate.bestStatic.weights), finiteGate.bestStatic.weights);
    for (const row of finiteGate.regimeOptima) map.set(weightKey(row.weights), row.weights);
    return [...map.values()];
}

function validate(config, protocol, finiteGate, staticGate, shortlist) {
    if (config.protocolVersion !== "review-phase3-objective-matched-causal-v1") throw new Error("Unexpected Phase-3 protocol");
    validateV27Protocol(protocol);
    const protectedSeeds = [...config.seedGovernance.protectedValidationSeeds,
        ...config.seedGovernance.protectedFinalSeeds];
    const used = [...config.seedGovernance.frozenDevelopmentSeeds, config.seedGovernance.smokeSeed,
        config.fairness.warmupSeed];
    if (new Set([...protectedSeeds, ...used]).size !== protectedSeeds.length + used.length) {
        throw new Error("Phase-3 seed firewall overlaps protected validation/final seeds");
    }
    if (sha256File(path.resolve(ROOT, config.sourceFiniteGate)) !== config.sourceFiniteGateSha256) {
        throw new Error("Historical finite MPC gate hash changed");
    }
    if (finiteGate.shortlistSize !== config.finiteSearch.expectedUniqueShortlist
        || shortlist.length !== config.finiteSearch.expectedUniqueShortlist) throw new Error("Historical finite MPC shortlist changed");
    if (staticGate.decision !== config.sourceStaticDecision || staticGate.smoke !== false
        || staticGate.seedGovernance?.validationSeedsTouched !== false
        || staticGate.seedGovernance?.finalSeedsTouched !== false) throw new Error("Phase-2 static fairness gate is invalid");
    const continuous = staticGate.resolution.find(row => row.method === "continuous_pairwise_transfer");
    if (!continuous || weightKey(continuous.selectedWeights) !== weightKey(config.initialWeights)) {
        throw new Error("Phase-3 initial weights do not match the frozen Phase-2 continuous comparator");
    }
    if (config.objectiveMatchedSearch.includesResidualCostBudget !== true
        || config.objectiveMatchedSearch.includesResidualRiskBudget !== true
        || config.objectiveMatchedSearch.usesFutureTelemetryOrOutcomeDraws !== false) {
        throw new Error("Objective-matched causal semantics are not locked");
    }
    if (config.reporting.formalOptimalityClaim !== false || config.reporting.causalOptimalityClaim !== false
        || config.blocked.validation !== true || config.blocked.final !== true) throw new Error("Phase-3 claim/firewall is too broad");
}

function clusterBootstrap(rows, leftPolicy, rightPolicy, replicates, seed) {
    const byKey = new Map(rows.map(row => [`${row.policy}|${row.cellKey}`, row]));
    const seeds = [...new Set(rows.map(row => row.seed))]; const bySeed = new Map();
    for (const evaluationSeed of seeds) {
        const cells = rows.filter(row => row.seed === evaluationSeed && row.policy === leftPolicy);
        bySeed.set(evaluationSeed, mean(cells.map(row => row.constrainedUtility
            - byKey.get(`${rightPolicy}|${row.cellKey}`).constrainedUtility)));
    }
    const point = mean([...bySeed.values()]); const rng = seedrandom(seed); const draws = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        const sampled = Array.from({ length: seeds.length }, () => bySeed.get(seeds[Math.floor(rng() * seeds.length)]));
        draws.push(mean(sampled));
    }
    return { mean: point, lower95: quantile(draws, 0.025), upper95: quantile(draws, 0.975),
        clusterUnit: "evaluation_seed", clusters: seeds.length, bootstrapReplicates: replicates };
}

function aggregate(rows) {
    const output = { policy: rows[0].policy, cells: rows.length };
    for (const metric of METRICS) output[metric] = mean(rows.map(row => Number(row[metric] ?? 0)));
    return output;
}

function runCell({ protocol, config, seed, schedule, profile, transactions, shortlist }) {
    const workload = generateV27Workload(protocol, seed, schedule, profile, transactions, config.workload.epochRequests);
    const common = { protocol, workload, initialWeights: config.initialWeights };
    const staticResult = simulateInstrumentedPolicy({ ...common, policyName: "continuous_static" });
    const finite = simulateInstrumentedPolicy({ ...common, policyName: "finite_causal_mpc", candidateTargets: shortlist });
    const equalTransitions = simulateInstrumentedPolicy({ ...common, policyName: "objective_equal_transitions",
        objectiveMode: "equal_transitions", finiteBudgets: finite.decisions,
        objectiveSteps: config.objectiveMatchedSearch.stepSchedule });
    const equalWall = simulateInstrumentedPolicy({ ...common, policyName: "objective_equal_wall",
        objectiveMode: "equal_wall", finiteBudgets: finite.decisions,
        objectiveSteps: config.objectiveMatchedSearch.stepSchedule });
    return [staticResult, finite, equalTransitions, equalWall];
}

function warmup(protocol, config, shortlist) {
    const workload = generateV27Workload(protocol, config.fairness.warmupSeed,
        config.workload.scheduleFamilies[0], config.workload.relayProfiles[0], 200, config.workload.epochRequests);
    const common = { protocol, workload, initialWeights: config.initialWeights };
    const finite = simulateInstrumentedPolicy({ ...common, policyName: "finite_causal_mpc", candidateTargets: shortlist });
    simulateInstrumentedPolicy({ ...common, policyName: "objective_equal_transitions",
        objectiveMode: "equal_transitions", finiteBudgets: finite.decisions,
        objectiveSteps: config.objectiveMatchedSearch.stepSchedule });
}

function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const protocolPath = path.resolve(ROOT, config.sourceProtocol); const protocol = readJson(protocolPath);
    const finiteGate = readJson(path.resolve(ROOT, config.sourceFiniteGate));
    const staticGate = readJson(path.resolve(ROOT, config.sourceStaticFairnessGate));
    const shortlist = buildHistoricalShortlist(config, finiteGate); validate(config, protocol, finiteGate, staticGate, shortlist);
    const smoke = process.argv.includes("--smoke"); const shouldRun = process.argv.includes("--run");
    const resume = process.argv.includes("--resume");
    const seeds = smoke ? [config.seedGovernance.smokeSeed] : config.seedGovernance.frozenDevelopmentSeeds;
    const schedules = smoke ? [config.workload.scheduleFamilies[0]] : config.workload.scheduleFamilies;
    const profiles = config.workload.relayProfiles; const transactions = smoke
        ? config.workload.smokeTransactions : config.workload.transactions;
    const defaultRunId = smoke ? config.outputDefaults.smokeRunId : config.outputDefaults.runId;
    const runId = argValue("run-id", defaultRunId);
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
    console.log("CHARON Phase-3 objective-matched causal optimizer preflight");
    console.log(`  Static anchor: [${config.initialWeights.join(",")}] from exhaustive/continuous Phase 2`);
    console.log(`  Finite MPC:    frozen ${shortlist.length}-target historical shortlist; objective mismatch retained as provenance`);
    console.log(`  New optimizer: exact projected constrained utility with residual cost/risk budgets`);
    console.log(`  Fairness:      equal simulated-transition budget + equal measured wall-clock budget`);
    console.log(`  Seeds:         ${seeds.join(",")}; ${schedules.length} schedules x ${profiles.length} profiles`);
    console.log(`  Workload:      ${transactions} requests/cell; ${config.workload.epochRequests}/epoch`);
    console.log(`  Output:        ${outputDir}`);
    console.log("  Governance:    validation 901--920 and final 921--940 remain untouched");
    if (!shouldRun) { console.log("Preflight passed. No simulation was run (add --run)."); return; }

    const meta = { schemaVersion: 1, protocolVersion: config.protocolVersion, configSha256: sha256File(configPath),
        protocolSha256: sha256File(protocolPath), finiteGateSha256: config.sourceFiniteGateSha256,
        staticGateSha256: sha256File(path.resolve(ROOT, config.sourceStaticFairnessGate)), runId, smoke,
        seeds, schedules, profiles, transactions, shortlistSize: shortlist.length, hostname: os.hostname(),
        cpu: os.cpus()[0]?.model ?? null, node: process.version };
    const metaFile = path.join(outputDir, "checkpoint-meta.json"); const cellsFile = path.join(outputDir, "cell-checkpoint.jsonl");
    const gateFile = path.join(outputDir, "gate.json");
    if (fs.existsSync(gateFile)) throw new Error(`Phase-3 evidence already complete at ${outputDir}`);
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume or a fresh run ID`);
    fs.mkdirSync(outputDir, { recursive: true });
    if (resume) {
        if (!fs.existsSync(metaFile)) throw new Error(`Missing resume metadata ${metaFile}`);
        const prior = readJson(metaFile);
        for (const key of ["protocolVersion", "configSha256", "protocolSha256", "finiteGateSha256", "staticGateSha256",
            "runId", "smoke", "transactions", "shortlistSize"]) if (prior[key] !== meta[key]) throw new Error(`Resume mismatch: ${key}`);
    } else { fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2)); fs.writeFileSync(cellsFile, ""); }

    warmup(protocol, config, shortlist);
    const saved = readJsonLines(cellsFile); const complete = new Set(saved.map(row => row.cellKey));
    for (const seed of seeds) for (const schedule of schedules) for (const profile of profiles) {
        const cellKey = `${seed}|${schedule}|${profile}`; if (complete.has(cellKey)) continue;
        const policies = runCell({ protocol, config, seed, schedule, profile, transactions, shortlist });
        appendJsonLine(cellsFile, { cellKey, seed, schedule, profile, policies }); complete.add(cellKey);
        console.log(`  Seed ${seed} schedule=${schedule} profile=${profile}: complete`);
    }
    const records = readJsonLines(cellsFile); const expected = seeds.length * schedules.length * profiles.length;
    if (records.length !== expected) throw new Error(`Incomplete Phase-3 cells: ${records.length}/${expected}`);
    const rows = []; const decisions = [];
    for (const record of records) for (const policy of record.policies) {
        const { decisions: policyDecisions, ...endpointRow } = policy;
        rows.push({ policy: policy.policy, seed: record.seed, schedule: record.schedule, profile: record.profile,
            cellKey: record.cellKey, ...endpointRow });
        for (const decision of policyDecisions) decisions.push({ seed: record.seed, schedule: record.schedule,
            profile: record.profile, cellKey: record.cellKey, ...decision });
    }
    const summaries = [...new Set(rows.map(row => row.policy))].map(policy => aggregate(rows.filter(row => row.policy === policy)));
    const reps = smoke ? 1000 : config.statistics.bootstrapReplicates;
    const comparisons = {
        objective_equal_transitions_minus_finite_causal_mpc: clusterBootstrap(rows,
            "objective_equal_transitions", "finite_causal_mpc", reps, `${runId}:transition`),
        objective_equal_wall_minus_finite_causal_mpc: clusterBootstrap(rows,
            "objective_equal_wall", "finite_causal_mpc", reps, `${runId}:wall`),
    };
    const finiteDecisionRows = decisions.filter(row => row.policy === "finite_causal_mpc");
    const transitionRows = decisions.filter(row => row.policy === "objective_equal_transitions");
    const wallRows = decisions.filter(row => row.policy === "objective_equal_wall");
    const transitionBudgetExact = finiteDecisionRows.length === transitionRows.length
        && finiteDecisionRows.every((row, index) => row.simulatedTransitions === transitionRows[index].simulatedTransitions);
    const wallDeadlineBreaches = wallRows.filter(row => row.latencyNs > row.referenceBudgetNs).length;
    const wallBudgetUtilization = mean(wallRows.map(row => row.latencyNs / row.referenceBudgetNs));
    const report = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId, smoke,
        source: { finiteGate: config.sourceFiniteGate, finiteGateSha256: config.sourceFiniteGateSha256,
            staticFairnessGate: config.sourceStaticFairnessGate, initialWeights: config.initialWeights,
            finiteShortlistSize: shortlist.length },
        seedGovernance: { evaluationSeeds: seeds, validationSeedsTouched: false, finalSeedsTouched: false },
        causalSemantics: { observedHistoryOnly: true, announcedNextContextOnly: true,
            futureTelemetryUsed: false, futureOutcomeDrawsUsed: false,
            residualCostBudgetIncluded: true, residualRiskBudgetIncluded: true },
        fairness: { equalTransitionBudgetExact: transitionBudgetExact,
            equalWallBudgetHardwareSpecific: true, equalWallDeadlineBreaches: wallDeadlineBreaches,
            meanWallBudgetUtilization: wallBudgetUtilization, warmupExcluded: true },
        summaries, comparisons, decision: config.reporting.decision,
        interpretation: "The historical finite MPC remains a provenance comparator. The objective-matched optimizer is causal and aligns candidate selection with the exact full-episode constrained endpoint; results do not establish formal or global optimality." };
    writeCsv(path.join(outputDir, "endpoint-cells.csv"), rows);
    writeCsv(path.join(outputDir, "decision-trace.csv"), decisions);
    writeCsv(path.join(outputDir, "policy-summary.csv"), summaries);
    fs.writeFileSync(gateFile, JSON.stringify(report, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-phase3-causal-fairness", seed: seeds.join(","),
        config: { ...config, configPath }, files: ["gate.json", "endpoint-cells.csv", "decision-trace.csv",
            "policy-summary.csv", "cell-checkpoint.jsonl", "checkpoint-meta.json"] });
    console.log(`Phase-3 causal fairness evidence written to ${outputDir}`);
    for (const [name, value] of Object.entries(comparisons)) console.log(`  ${name}: ${value.mean.toFixed(6)} [${value.lower95.toFixed(6)}, ${value.upper95.toFixed(6)}]`);
    console.log(`  Equal-transition accounting exact: ${transitionBudgetExact}`);
    console.log(`  Equal-wall deadline breaches: ${wallDeadlineBreaches}/${wallRows.length}; mean utilization=${wallBudgetUtilization.toFixed(3)}`);
    console.log(`  Decision: ${report.decision}`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
