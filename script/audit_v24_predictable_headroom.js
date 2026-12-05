"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { enumerateBoundedSimplex } = require("./lib/scenario1-v2-audit");
const {
    validateProtocol,
    buildConstrainedWorkload,
    simulatePolicy,
    primalDualTarget,
    causalOracleTarget,
    expectedTelemetryPersistentTarget,
    safeEmpiricalMpcTarget,
} = require("./lib/v24-constrained-headroom");

const ROOT = path.join(__dirname, "..");
const protocol = JSON.parse(fs.readFileSync(path.join(
    ROOT, "configs", "protocol-v2.4-constrained-headroom-development.json"), "utf8").replace(/^\uFEFF/, ""));
const smoke = process.argv.includes("--smoke");
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const runId = String(argValue("run-id", smoke ? "v24-gate-a2-smoke-01" : "v24-gate-a2-canonical-01"));
const sourceGateADir = path.resolve(argValue("source-gate-a-dir", path.join(
    ROOT, "evidence", "v24-gate-a", "v24-gate-a-canonical-01")));
const sourceGateA1Dir = path.resolve(argValue("source-gate-a1-dir", path.join(
    ROOT, "evidence", "v24-gate-a1", "v24-gate-a1-canonical-01")));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "v24-gate-a2", runId)));
const tuningSeeds = smoke ? [21] : protocol.seedGovernance.staticBaselineTuningSeeds;
const gateSeeds = smoke ? [31] : protocol.seedGovernance.developmentGateSeeds;
const families = smoke ? ["cost_budget", "joint_constraints"] : protocol.workload.families;
const transactions = numericArg("transactions", smoke ? 200 : protocol.workload.transactions);
const epochRequests = numericArg("epoch-requests", smoke ? 50 : protocol.workload.epochRequests);
const gridStep = numericArg("grid-step", smoke ? 8 : protocol.weightSpace.gridStep);

function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function csvEscape(value) {
    const text = Array.isArray(value) || (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => csvEscape(row[column])).join(","))].join("\n") + "\n");
}
function pairedBootstrap(values, domain, iterations = 5000) {
    const rng = seedrandom(domain); const estimates = [];
    for (let iteration = 0; iteration < iterations; iteration++) {
        let total = 0;
        for (let i = 0; i < values.length; i++) total += values[Math.floor(rng() * values.length)];
        estimates.push(total / values.length);
    }
    estimates.sort((a, b) => a - b);
    return { low: estimates[Math.floor(iterations * 0.025)], high: estimates[Math.floor(iterations * 0.975)] };
}
function cartesianConfigs(grid) {
    const result = [];
    for (const windowRequests of grid.windowRequests)
        for (const ensembleBlocks of grid.ensembleBlocks)
            for (const riskPenalty of grid.riskPenalty)
                for (const improvementMargin of grid.improvementMargin)
                    result.push({ windowRequests, ensembleBlocks, riskPenalty, improvementMargin });
    return result;
}
function resultRow(seed, family, result) {
    return {
        seed, family, policy: result.policy,
        constrained_utility: result.constrainedUtility,
        mean_base_utility: result.meanBaseUtility,
        aggregate_operational_violation: result.aggregateOperationalViolation,
        cost_overshoot_fraction: result.costOvershootFraction,
        failure_budget_excess_rate: result.failureBudgetExcessRate,
        latency_violation_area: result.latencyViolationArea,
        reliability_shortfall_area: result.reliabilityShortfallArea,
        success_rate: result.successRate,
        mean_cost_gwei: result.meanCostGwei,
        p95_e2e_ms: result.p95E2eMs,
        final_weights: result.finalWeights,
    };
}

function loadSources() {
    const gateAFile = path.join(sourceGateADir, "gate.json");
    const gateA1File = path.join(sourceGateA1Dir, "gate_a1.json");
    const tuningFile = path.join(sourceGateADir, "static-tuning-checkpoint.jsonl");
    for (const file of [gateAFile, gateA1File, tuningFile]) if (!fs.existsSync(file)) throw new Error(`Missing source evidence ${file}`);
    const gateA = JSON.parse(fs.readFileSync(gateAFile, "utf8").replace(/^\uFEFF/, ""));
    const gateA1 = JSON.parse(fs.readFileSync(gateA1File, "utf8").replace(/^\uFEFF/, ""));
    if (!gateA.canonical || !gateA1.canonical || gateA.protocolVersion !== protocol.protocolVersion
        || gateA1.protocolVersion !== protocol.protocolVersion) throw new Error("Gate A.2 requires canonical matching Gate A and A.1 sources");
    const tuningRows = fs.readFileSync(tuningFile, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse)
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility || left.candidateId - right.candidateId);
    return { gateA, gateA1, tuningRows };
}

async function main() {
    validateProtocol(protocol);
    const { gateA, gateA1, tuningRows } = loadSources();
    const bestStaticWeights = gateA.selectedBestStatic.weights;
    const fullCandidates = enumerateBoundedSimplex({ min: protocol.weightSpace.min, max: protocol.weightSpace.max,
        total: protocol.weightSpace.total, step: gridStep });
    for (const anchor of [bestStaticWeights, protocol.baselines.tunedAcheronWeights]) {
        if (!fullCandidates.some(weights => weightKey(weights) === weightKey(anchor))) fullCandidates.push([...anchor]);
    }
    const shortlistMap = new Map();
    const shortlistSize = smoke ? 8 : protocol.gateA2.candidateShortlistSize;
    for (const row of tuningRows.slice(0, shortlistSize)) shortlistMap.set(weightKey(row.weights), row.weights);
    for (const weights of [bestStaticWeights, protocol.baselines.tunedAcheronWeights,
        ...Object.values(protocol.baselines.simpleProfiles)]) shortlistMap.set(weightKey(weights), weights);
    const shortlist = [...shortlistMap.values()];
    let tuningConfigs = cartesianConfigs(protocol.gateA2.empiricalForecastTuningGrid);
    if (smoke) tuningConfigs = tuningConfigs.slice(0, 2);
    const canonical = !smoke && transactions === protocol.workload.transactions
        && epochRequests === protocol.workload.epochRequests && gridStep === protocol.weightSpace.gridStep;
    console.log("CHARON V2.4 Gate A.2 predictable-headroom preflight");
    console.log(`  Gate A:          ${sourceGateADir}`);
    console.log(`  Gate A.1:        ${sourceGateA1Dir}`);
    console.log(`  Fair initial:    [${bestStaticWeights.join(",")}]`);
    console.log(`  Tuning seeds:    ${tuningSeeds.join(",")}`);
    console.log(`  Gate seeds:      ${gateSeeds.join(",")}`);
    console.log(`  Families:        ${families.join(",")}`);
    console.log(`  Workload:        ${transactions} requests; ${epochRequests}/epoch`);
    console.log(`  MPC candidates:  ${shortlist.length}; tuning configs=${tuningConfigs.length}`);
    console.log(`  Witness targets: ${fullCandidates.length}`);
    console.log(`  Output:          ${outputDir}`);
    console.log(`  Canonical:       ${canonical}`);
    console.log("  Outcome guard:   expected-telemetry witness never reads future success draws");
    console.log("  Governance:      validation 61--80 and final 41--60 remain blocked and untouched");
    if (!shouldRun) { console.log("Preflight passed. No simulation was run (add --run)."); return; }

    const metadata = { schemaVersion: 1, protocolVersion: protocol.protocolVersion, smoke, canonical,
        sourceGateADir, sourceGateA1Dir, bestStaticWeights, tuningSeeds, gateSeeds, families,
        transactions, epochRequests, gridStep, shortlist, tuningConfigs, fullCandidateCount: fullCandidates.length };
    const metaFile = path.join(outputDir, "checkpoint-meta.json");
    const tuningCheckpoint = path.join(outputDir, "empirical-tuning-checkpoint.jsonl");
    const gateCheckpoint = path.join(outputDir, "gate-a2-cell-checkpoint.jsonl");
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume or a fresh run ID`);
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
    if (resume) {
        if (fs.existsSync(path.join(outputDir, "gate_a2.json"))) throw new Error(`Gate A.2 is already complete at ${outputDir}`);
        if (!fs.existsSync(metaFile)) throw new Error("No Gate A.2 checkpoint metadata exists");
        const existing = JSON.parse(fs.readFileSync(metaFile, "utf8").replace(/^\uFEFF/, ""));
        if (JSON.stringify(existing) !== JSON.stringify(metadata)) throw new Error("Resume arguments do not match Gate A.2 checkpoint");
    } else {
        fs.writeFileSync(metaFile, JSON.stringify(metadata, null, 2));
        fs.writeFileSync(tuningCheckpoint, ""); fs.writeFileSync(gateCheckpoint, "");
    }

    const tuningRowsOut = []; const completedConfigs = new Set();
    for (const line of fs.readFileSync(tuningCheckpoint, "utf8").split(/\r?\n/).filter(Boolean)) {
        const row = JSON.parse(line); tuningRowsOut.push(row); completedConfigs.add(row.configId);
    }
    for (let configId = 0; configId < tuningConfigs.length; configId++) {
        if (completedConfigs.has(configId)) continue;
        const empiricalConfig = tuningConfigs[configId]; const scores = [];
        console.log(`  Tuning ${configId + 1}/${tuningConfigs.length}: ${JSON.stringify(empiricalConfig)}`);
        for (const seed of tuningSeeds) for (const family of families) {
            const workload = buildConstrainedWorkload(protocol, seed, family, transactions, epochRequests);
            const result = simulatePolicy({ protocol, workload, policyName: "safe_empirical_mpc_tuning",
                initialWeights: bestStaticWeights, decideTarget: safeEmpiricalMpcTarget, candidates: shortlist,
                initialControllerState: { empiricalConfig } });
            scores.push(result.constrainedUtility);
        }
        const row = { configId, empiricalConfig, cells: scores.length, meanConstrainedUtility: mean(scores) };
        tuningRowsOut.push(row); completedConfigs.add(configId);
        fs.appendFileSync(tuningCheckpoint, JSON.stringify(row) + "\n");
        console.log(`    score=${row.meanConstrainedUtility.toFixed(6)}`);
    }
    tuningRowsOut.sort((a, b) => b.meanConstrainedUtility - a.meanConstrainedUtility || a.configId - b.configId);
    const selectedConfig = tuningRowsOut[0];
    console.log(`  Selected causal forecast: ${JSON.stringify(selectedConfig.empiricalConfig)} score=${selectedConfig.meanConstrainedUtility.toFixed(6)}`);

    const cellRows = []; const epochRows = []; const completedCells = new Set();
    for (const line of fs.readFileSync(gateCheckpoint, "utf8").split(/\r?\n/).filter(Boolean)) {
        const saved = JSON.parse(line); completedCells.add(saved.cellKey);
        cellRows.push(...saved.rows); epochRows.push(...saved.epochRows);
    }
    const totalCells = gateSeeds.length * families.length;
    for (const seed of gateSeeds) for (const family of families) {
        const cellKey = `${seed}|${family}`;
        if (completedCells.has(cellKey)) continue;
        const workload = buildConstrainedWorkload(protocol, seed, family, transactions, epochRequests);
        const bestStatic = simulatePolicy({ protocol, workload, policyName: "retuned_best_static",
            initialWeights: bestStaticWeights, decideTarget: null });
        const primal = simulatePolicy({ protocol, workload, policyName: "primal_dual_best_static_init",
            initialWeights: bestStaticWeights, decideTarget: primalDualTarget });
        const oldMpc = simulatePolicy({ protocol, workload, policyName: "last_snapshot_mpc",
            initialWeights: bestStaticWeights, decideTarget: causalOracleTarget, candidates: fullCandidates });
        const safeMpc = simulatePolicy({ protocol, workload, policyName: "safe_empirical_mpc",
            initialWeights: bestStaticWeights, decideTarget: safeEmpiricalMpcTarget, candidates: shortlist,
            initialControllerState: { empiricalConfig: selectedConfig.empiricalConfig } });
        console.log(`  Expected-telemetry cell ${completedCells.size + 1}/${totalCells}: seed=${seed} family=${family}`);
        const expectedWitness = simulatePolicy({ protocol, workload, policyName: "expected_telemetry_witness",
            initialWeights: bestStaticWeights, decideTarget: expectedTelemetryPersistentTarget,
            candidates: fullCandidates,
            initialControllerState: { onExpectedOracleProgress: ({ epochIndex, evaluated, total, bestScore }) =>
                console.log(`    epoch ${epochIndex + 1}: ${evaluated}/${total} targets; best=${bestScore.toFixed(6)}`) } });
        const results = [bestStatic, primal, oldMpc, safeMpc, expectedWitness];
        const rows = results.map(result => resultRow(seed, family, result));
        const localEpochRows = results.flatMap(result => result.epochRows.map(row => ({
            seed, family, policy: result.policy, epoch: row.epoch,
            applied_weights: row.appliedWeights, next_target_weights: row.nextTargetWeights,
            next_applied_weights: row.nextAppliedWeights,
            constrained_utility_so_far: row.constrainedUtilitySoFar,
        })));
        cellRows.push(...rows); epochRows.push(...localEpochRows);
        fs.appendFileSync(gateCheckpoint, JSON.stringify({ cellKey, rows, epochRows: localEpochRows }) + "\n");
        completedCells.add(cellKey); console.log(`  Completed cell ${completedCells.size}/${totalCells}`);
    }

    const policies = [...new Set(cellRows.map(row => row.policy))];
    const aggregate = Object.fromEntries(policies.map(policy => {
        const rows = cellRows.filter(row => row.policy === policy);
        return [policy, { policy, cells: rows.length,
            meanConstrainedUtility: mean(rows.map(row => row.constrained_utility)),
            meanOperationalViolation: mean(rows.map(row => row.aggregate_operational_violation)),
            meanSuccessRate: mean(rows.map(row => row.success_rate)), meanCostGwei: mean(rows.map(row => row.mean_cost_gwei)),
            meanP95E2eMs: mean(rows.map(row => row.p95_e2e_ms)) }];
    }));
    const paired = (left, right) => cellRows.filter(row => row.policy === left).map(leftRow => {
        const rightRow = cellRows.find(row => row.seed === leftRow.seed && row.family === leftRow.family && row.policy === right);
        return leftRow.constrained_utility - rightRow.constrained_utility;
    });
    const expectedDelta = paired("expected_telemetry_witness", "retuned_best_static");
    const safeStaticDelta = paired("safe_empirical_mpc", "retuned_best_static");
    const safeSimpleDelta = paired("safe_empirical_mpc", "primal_dual_best_static_init");
    const gains = { expectedTelemetryWitnessOverBestStatic: mean(expectedDelta),
        safeEmpiricalMpcOverBestStatic: mean(safeStaticDelta),
        safeEmpiricalMpcOverBestSimpleAdaptive: mean(safeSimpleDelta) };
    const familySummary = families.map(family => {
        const rows = cellRows.filter(row => row.family === family);
        const score = policy => mean(rows.filter(row => row.policy === policy).map(row => row.constrained_utility));
        return { family, best_static: score("retuned_best_static"), primal_dual: score("primal_dual_best_static_init"),
            last_snapshot_mpc: score("last_snapshot_mpc"), safe_empirical_mpc: score("safe_empirical_mpc"),
            expected_telemetry_witness: score("expected_telemetry_witness"),
            expected_witness_minus_static: score("expected_telemetry_witness") - score("retuned_best_static"),
            safe_mpc_minus_static: score("safe_empirical_mpc") - score("retuned_best_static") };
    });
    const criteria = {
        structuralTelemetryHeadroom: gains.expectedTelemetryWitnessOverBestStatic
            >= protocol.gateA2.minimumExpectedTelemetryWitnessGainOverBestStatic,
        safeCausalMpcBeatsStatic: gains.safeEmpiricalMpcOverBestStatic
            >= protocol.gateA2.minimumSafeEmpiricalMpcGainOverBestStatic,
        safeCausalMpcBeatsSimple: gains.safeEmpiricalMpcOverBestSimpleAdaptive
            >= protocol.gateA2.minimumSafeEmpiricalMpcGainOverBestSimpleAdaptive,
    };
    let decision;
    if (!criteria.structuralTelemetryHeadroom) decision = "HEADROOM_NOT_SEPARABLE_FROM_OUTCOME_RANDOMNESS_OR_FUTURE_TELEMETRY";
    else if (!criteria.safeCausalMpcBeatsStatic || !criteria.safeCausalMpcBeatsSimple) {
        decision = "STRUCTURAL_HEADROOM_EXISTS_CAUSAL_FORECAST_STILL_INSUFFICIENT";
    } else decision = "ADVANCE_TO_CENTRALIZED_SAC";
    const report = { schemaVersion: 1, status: "development-diagnostic-not-confirmatory-evidence",
        protocolVersion: protocol.protocolVersion, canonical, smoke,
        sources: { gateA: sourceGateADir, gateA1: sourceGateA1Dir,
            gateA1HindsightGain: gateA1.gains.hindsightOverBestStatic },
        seedGovernance: { tuningSeeds, gateSeeds, validationSeedsUntouched: true, finalSeedsUntouched: true },
        fairInitializationWeights: bestStaticWeights, shortlistSize: shortlist.length,
        selectedEmpiricalConfig: selectedConfig, aggregate, gains,
        pairedBootstrap95: {
            expectedTelemetryWitnessOverBestStatic: pairedBootstrap(expectedDelta, "CHARON_V24_A2_EXPECTED_V1"),
            safeEmpiricalMpcOverBestStatic: pairedBootstrap(safeStaticDelta, "CHARON_V24_A2_SAFE_STATIC_V1"),
            safeEmpiricalMpcOverBestSimpleAdaptive: pairedBootstrap(safeSimpleDelta, "CHARON_V24_A2_SAFE_SIMPLE_V1"),
        },
        familySummary, thresholds: protocol.gateA2, criteria, decision,
        interpretation: "The expected-telemetry witness is non-causal in future telemetry but integrates out future outcome draws; safe empirical MPC is fully causal." };
    writeCsv(path.join(outputDir, "empirical_tuning.csv"), tuningRowsOut.map(row => ({
        config_id: row.configId, config: row.empiricalConfig, cells: row.cells,
        mean_constrained_utility: row.meanConstrainedUtility })));
    writeCsv(path.join(outputDir, "gate_a2_cells.csv"), cellRows);
    writeCsv(path.join(outputDir, "gate_a2_epoch_trace.csv"), epochRows);
    writeCsv(path.join(outputDir, "gate_a2_family_summary.csv"), familySummary);
    fs.writeFileSync(path.join(outputDir, "gate_a2.json"), JSON.stringify(report, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v24_gate_a2_predictable_headroom",
        seed: `${tuningSeeds.join("-")}_${gateSeeds.join("-")}`, config: metadata,
        files: ["empirical_tuning.csv", "gate_a2_cells.csv", "gate_a2_epoch_trace.csv", "gate_a2_family_summary.csv", "gate_a2.json"] });
    console.log(`Gate A.2 evidence written to ${outputDir}`);
    console.log(`  Expected-telemetry witness - static: ${gains.expectedTelemetryWitnessOverBestStatic.toFixed(6)}`);
    console.log(`  Safe empirical MPC - static: ${gains.safeEmpiricalMpcOverBestStatic.toFixed(6)}`);
    console.log(`  Safe empirical MPC - primal-dual: ${gains.safeEmpiricalMpcOverBestSimpleAdaptive.toFixed(6)}`);
    console.log(`  Decision: ${decision}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
