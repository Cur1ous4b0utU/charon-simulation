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
    simpleRuleTarget,
    primalDualTarget,
    causalOracleTarget,
    hindsightPersistentTarget,
} = require("./lib/v24-constrained-headroom");

const ROOT = path.join(__dirname, "..");
const protocol = JSON.parse(fs.readFileSync(path.join(
    ROOT, "configs", "protocol-v2.4-constrained-headroom-development.json"), "utf8").replace(/^\uFEFF/, ""));
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const smoke = process.argv.includes("--smoke");
const runId = String(argValue("run-id", smoke ? "v24-gate-a1-smoke-01" : "v24-gate-a1-canonical-01"));
const sourceDir = path.resolve(argValue("source-dir", path.join(
    ROOT, "evidence", "v24-gate-a", "v24-gate-a-canonical-01")));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "v24-gate-a1", runId)));
const gateSeeds = smoke ? [31] : protocol.seedGovernance.developmentGateSeeds;
const families = smoke ? ["cost_budget", "joint_constraints"] : protocol.workload.families;
const transactions = numericArg("transactions", smoke ? 200 : protocol.workload.transactions);
const epochRequests = numericArg("epoch-requests", smoke ? 50 : protocol.workload.epochRequests);
const gridStep = numericArg("grid-step", smoke ? 8 : protocol.weightSpace.gridStep);

function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function key(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function csvEscape(value) {
    const text = Array.isArray(value) ? JSON.stringify(value) : String(value ?? "");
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
        let sum = 0;
        for (let i = 0; i < values.length; i++) sum += values[Math.floor(rng() * values.length)];
        estimates.push(sum / values.length);
    }
    estimates.sort((a, b) => a - b);
    return { low: estimates[Math.floor(iterations * 0.025)], high: estimates[Math.floor(iterations * 0.975)] };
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

async function main() {
    validateProtocol(protocol);
    const sourceGateFile = path.join(sourceDir, "gate.json");
    if (!fs.existsSync(sourceGateFile)) throw new Error(`Missing completed canonical Gate A source: ${sourceGateFile}`);
    const sourceGate = JSON.parse(fs.readFileSync(sourceGateFile, "utf8").replace(/^\uFEFF/, ""));
    if (!sourceGate.canonical || sourceGate.protocolVersion !== protocol.protocolVersion) {
        throw new Error("Gate A.1 requires the completed canonical V2.4 Gate A output");
    }
    const bestStaticWeights = sourceGate.selectedBestStatic.weights;
    const candidates = enumerateBoundedSimplex({ min: protocol.weightSpace.min, max: protocol.weightSpace.max,
        total: protocol.weightSpace.total, step: gridStep });
    for (const weights of [bestStaticWeights, protocol.baselines.tunedAcheronWeights]) {
        if (!candidates.some(candidate => key(candidate) === key(weights))) candidates.push([...weights]);
    }
    const canonical = !smoke && transactions === protocol.workload.transactions
        && epochRequests === protocol.workload.epochRequests && gridStep === protocol.weightSpace.gridStep;
    console.log("CHARON V2.4 Gate A.1 hindsight-headroom preflight");
    console.log(`  Source Gate A: ${sourceDir}`);
    console.log(`  Fair initial:  [${bestStaticWeights.join(",")}] (all adaptive policies)`);
    console.log(`  Gate seeds:    ${gateSeeds.join(",")}`);
    console.log(`  Families:      ${families.join(",")}`);
    console.log(`  Workload:      ${transactions} requests; ${epochRequests}/epoch`);
    console.log(`  Candidates:    ${candidates.length} (step=${gridStep}, including off-grid anchors)`);
    console.log(`  Output:        ${outputDir}`);
    console.log(`  Canonical:     ${canonical}`);
    console.log("  Hindsight:     realized-future feasible witness; NOT a deployable policy or mathematical upper bound");
    console.log("  Governance:    validation 61--80 and final 41--60 remain blocked and untouched");
    if (!shouldRun) { console.log("Preflight passed. No simulation was run (add --run)."); return; }

    const metadata = { schemaVersion: 1, protocolVersion: protocol.protocolVersion, sourceDir,
        bestStaticWeights, smoke, canonical, gateSeeds, families, transactions, epochRequests,
        gridStep, candidates: candidates.length };
    const metaFile = path.join(outputDir, "checkpoint-meta.json");
    const checkpointFile = path.join(outputDir, "gate-a1-cell-checkpoint.jsonl");
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume or a fresh run ID`);
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
    if (resume) {
        if (fs.existsSync(path.join(outputDir, "gate_a1.json"))) throw new Error(`Gate A.1 is already complete at ${outputDir}`);
        if (!fs.existsSync(metaFile) || !fs.existsSync(checkpointFile)) throw new Error("No resumable Gate A.1 checkpoint exists");
        const existing = JSON.parse(fs.readFileSync(metaFile, "utf8").replace(/^\uFEFF/, ""));
        if (JSON.stringify(existing) !== JSON.stringify(metadata)) throw new Error("Resume arguments do not match Gate A.1 checkpoint");
    } else {
        fs.writeFileSync(metaFile, JSON.stringify(metadata, null, 2));
        fs.writeFileSync(checkpointFile, "");
    }

    const cellRows = []; const epochRows = []; const completed = new Set();
    for (const line of fs.readFileSync(checkpointFile, "utf8").split(/\r?\n/).filter(Boolean)) {
        const saved = JSON.parse(line); completed.add(saved.cellKey);
        cellRows.push(...saved.rows); epochRows.push(...saved.epochRows);
    }
    const totalCells = gateSeeds.length * families.length;
    for (const seed of gateSeeds) for (const family of families) {
        const cellKey = `${seed}|${family}`;
        if (completed.has(cellKey)) continue;
        const workload = buildConstrainedWorkload(protocol, seed, family, transactions, epochRequests);
        const staticBest = simulatePolicy({ protocol, workload, policyName: "retuned_best_static",
            initialWeights: bestStaticWeights, decideTarget: null });
        const priorAcheron = simulatePolicy({ protocol, workload, policyName: "prior_tuned_acheron_reference",
            initialWeights: protocol.baselines.tunedAcheronWeights, decideTarget: null });
        const rule = simulatePolicy({ protocol, workload, policyName: "delay_matched_rule_best_static_init",
            initialWeights: bestStaticWeights, decideTarget: simpleRuleTarget });
        const primal = simulatePolicy({ protocol, workload, policyName: "primal_dual_best_static_init",
            initialWeights: bestStaticWeights, decideTarget: primalDualTarget });
        const causalMpc = simulatePolicy({ protocol, workload, policyName: "causal_mpc_best_static_init",
            initialWeights: bestStaticWeights, decideTarget: causalOracleTarget, candidates });
        console.log(`  Hindsight cell ${completed.size + 1}/${totalCells}: seed=${seed} family=${family}`);
        const progressState = {
            onHindsightProgress: ({ epochIndex, evaluated, total, bestScore }) => {
                console.log(`    epoch ${epochIndex + 1}: ${evaluated}/${total} targets; best=${bestScore.toFixed(6)}`);
            },
        };
        const hindsight = simulatePolicy({ protocol, workload, policyName: "hindsight_feasible_witness",
            initialWeights: bestStaticWeights, decideTarget: hindsightPersistentTarget, candidates,
            initialControllerState: progressState });
        const results = [priorAcheron, staticBest, rule, primal, causalMpc, hindsight];
        const rows = results.map(result => resultRow(seed, family, result));
        const localEpochRows = results.flatMap(result => result.epochRows.map(row => ({
            seed, family, policy: result.policy, epoch: row.epoch,
            applied_weights: row.appliedWeights, next_target_weights: row.nextTargetWeights,
            next_applied_weights: row.nextAppliedWeights,
            constrained_utility_so_far: row.constrainedUtilitySoFar,
        })));
        cellRows.push(...rows); epochRows.push(...localEpochRows);
        fs.appendFileSync(checkpointFile, JSON.stringify({ cellKey, rows, epochRows: localEpochRows }) + "\n");
        completed.add(cellKey);
        console.log(`  Completed cell ${completed.size}/${totalCells}`);
    }

    const policyNames = [...new Set(cellRows.map(row => row.policy))];
    const aggregate = Object.fromEntries(policyNames.map(policy => {
        const rows = cellRows.filter(row => row.policy === policy);
        return [policy, { policy, cells: rows.length,
            meanConstrainedUtility: mean(rows.map(row => row.constrained_utility)),
            meanOperationalViolation: mean(rows.map(row => row.aggregate_operational_violation)),
            meanSuccessRate: mean(rows.map(row => row.success_rate)),
            meanCostGwei: mean(rows.map(row => row.mean_cost_gwei)),
            meanP95E2eMs: mean(rows.map(row => row.p95_e2e_ms)) }];
    }));
    const adaptiveNames = ["delay_matched_rule_best_static_init", "primal_dual_best_static_init"];
    const bestSimple = adaptiveNames.reduce((best, name) => aggregate[name].meanConstrainedUtility
        > aggregate[best].meanConstrainedUtility ? name : best, adaptiveNames[0]);
    const pairedDelta = (left, right) => cellRows.filter(row => row.policy === left).map(leftRow => {
        const rightRow = cellRows.find(row => row.seed === leftRow.seed && row.family === leftRow.family && row.policy === right);
        return leftRow.constrained_utility - rightRow.constrained_utility;
    });
    const hindsightDelta = pairedDelta("hindsight_feasible_witness", "retuned_best_static");
    const causalStaticDelta = pairedDelta("causal_mpc_best_static_init", "retuned_best_static");
    const causalSimpleDelta = pairedDelta("causal_mpc_best_static_init", bestSimple);
    const familySummary = families.map(family => {
        const rows = cellRows.filter(row => row.family === family);
        const score = policy => mean(rows.filter(row => row.policy === policy).map(row => row.constrained_utility));
        return { family,
            retuned_best_static: score("retuned_best_static"),
            best_simple_adaptive: score(bestSimple),
            causal_mpc: score("causal_mpc_best_static_init"),
            hindsight_feasible_witness: score("hindsight_feasible_witness"),
            hindsight_minus_best_static: score("hindsight_feasible_witness") - score("retuned_best_static"),
            causal_mpc_minus_best_static: score("causal_mpc_best_static_init") - score("retuned_best_static") };
    });
    const gains = {
        hindsightOverBestStatic: mean(hindsightDelta),
        causalMpcOverBestStatic: mean(causalStaticDelta),
        causalMpcOverBestSimpleAdaptive: mean(causalSimpleDelta),
    };
    const criteria = {
        feasibleDynamicHeadroomWitnessed: gains.hindsightOverBestStatic
            >= protocol.gateA1.minimumHindsightWitnessGainOverBestStatic,
        causalMpcBeatsBestStatic: gains.causalMpcOverBestStatic
            >= protocol.gateA1.minimumCausalMpcGainOverBestStatic,
        causalMpcBeatsBestSimpleAdaptive: gains.causalMpcOverBestSimpleAdaptive
            >= protocol.gateA1.minimumCausalMpcGainOverBestSimpleAdaptive,
    };
    let decision;
    if (!criteria.feasibleDynamicHeadroomWitnessed) decision = "NO_DYNAMIC_HEADROOM_WITNESSED_REDESIGN_CONTROL_PROBLEM";
    else if (!criteria.causalMpcBeatsBestStatic || !criteria.causalMpcBeatsBestSimpleAdaptive) {
        decision = "DYNAMIC_HEADROOM_EXISTS_IMPROVE_CAUSAL_CONTROLLER_BEFORE_SAC";
    } else decision = "ADVANCE_TO_CENTRALIZED_SAC";
    const report = {
        schemaVersion: 1,
        status: "development-diagnostic-not-confirmatory-evidence",
        protocolVersion: protocol.protocolVersion,
        canonical, smoke, sourceGateA: sourceDir,
        seedGovernance: { gateSeeds, validationSeedsUntouched: true, finalSeedsUntouched: true },
        fairInitializationWeights: bestStaticWeights,
        hindsightSemantics: "non-causal feasible receding-horizon constant-target witness; lower bound on dynamic optimum, not an upper bound",
        aggregate, bestSimpleAdaptive: bestSimple,
        gains,
        pairedBootstrap95: {
            hindsightOverBestStatic: pairedBootstrap(hindsightDelta, "CHARON_V24_A1_HINDSIGHT_V1"),
            causalMpcOverBestStatic: pairedBootstrap(causalStaticDelta, "CHARON_V24_A1_CAUSAL_STATIC_V1"),
            causalMpcOverBestSimpleAdaptive: pairedBootstrap(causalSimpleDelta, "CHARON_V24_A1_CAUSAL_SIMPLE_V1"),
        },
        familySummary,
        thresholds: protocol.gateA1,
        criteria,
        decision,
    };
    writeCsv(path.join(outputDir, "gate_a1_cells.csv"), cellRows);
    writeCsv(path.join(outputDir, "gate_a1_epoch_trace.csv"), epochRows);
    writeCsv(path.join(outputDir, "gate_a1_family_summary.csv"), familySummary);
    fs.writeFileSync(path.join(outputDir, "gate_a1.json"), JSON.stringify(report, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v24_gate_a1_hindsight_headroom",
        seed: gateSeeds.join("-"), config: metadata,
        files: ["gate_a1_cells.csv", "gate_a1_epoch_trace.csv", "gate_a1_family_summary.csv", "gate_a1.json"] });
    console.log(`Gate A.1 evidence written to ${outputDir}`);
    console.log(`  Hindsight witness - best static: ${gains.hindsightOverBestStatic.toFixed(6)}`);
    console.log(`  Causal MPC - best static: ${gains.causalMpcOverBestStatic.toFixed(6)}`);
    console.log(`  Causal MPC - ${bestSimple}: ${gains.causalMpcOverBestSimpleAdaptive.toFixed(6)}`);
    console.log(`  Decision: ${decision}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
