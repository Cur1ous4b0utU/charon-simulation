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
} = require("./lib/v24-constrained-headroom");

const ROOT = path.join(__dirname, "..");
const protocolPath = path.join(ROOT, "configs", "protocol-v2.4-constrained-headroom-development.json");
const protocol = JSON.parse(fs.readFileSync(protocolPath, "utf8").replace(/^\uFEFF/, ""));
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const smoke = process.argv.includes("--smoke");
const runId = String(argValue("run-id", smoke ? "v24-gate-a-smoke-01" : "v24-gate-a-canonical-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "v24-gate-a", runId)));

function parseList(value, numeric = false) {
    const result = String(value).split(",").map(item => item.trim()).filter(Boolean);
    return numeric ? result.map(Number) : result;
}
function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function csvEscape(value) {
    const text = Array.isArray(value) ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(key => csvEscape(row[key])).join(","))].join("\n") + "\n");
}
function pairedBootstrap(values, iterations = 5000) {
    const rng = seedrandom("CHARON_V24_GATE_A_PAIRED_BOOTSTRAP_V1");
    const estimates = [];
    for (let iteration = 0; iteration < iterations; iteration++) {
        let total = 0;
        for (let i = 0; i < values.length; i++) total += values[Math.floor(rng() * values.length)];
        estimates.push(total / values.length);
    }
    estimates.sort((a, b) => a - b);
    return { low: estimates[Math.floor(iterations * 0.025)], high: estimates[Math.floor(iterations * 0.975)] };
}

const tuningSeeds = smoke ? [21] : parseList(argValue("tuning-seeds",
    protocol.seedGovernance.staticBaselineTuningSeeds.join(",")), true);
const gateSeeds = smoke ? [31] : parseList(argValue("gate-seeds",
    protocol.seedGovernance.developmentGateSeeds.join(",")), true);
const families = smoke ? ["cost_budget", "joint_constraints"]
    : parseList(argValue("families", protocol.workload.families.join(",")));
const transactions = numericArg("transactions", smoke ? 200 : protocol.workload.transactions);
const epochRequests = numericArg("epoch-requests", smoke ? 50 : protocol.workload.epochRequests);
const gridStep = numericArg("grid-step", smoke ? 8 : protocol.weightSpace.gridStep);

function validateArguments() {
    validateProtocol(protocol);
    if (!Number.isInteger(transactions) || transactions <= 0) throw new RangeError("--transactions must be positive");
    if (!Number.isInteger(epochRequests) || epochRequests <= 0 || epochRequests > transactions) {
        throw new RangeError("--epoch-requests must be a positive integer no larger than transactions");
    }
    const allowedTuning = new Set(protocol.seedGovernance.staticBaselineTuningSeeds);
    const allowedGate = new Set(protocol.seedGovernance.developmentGateSeeds);
    if (tuningSeeds.some(seed => !allowedTuning.has(seed))) throw new Error("Tuning is restricted to V2.4 development seeds 21--30");
    if (gateSeeds.some(seed => !allowedGate.has(seed))) throw new Error("Gate evaluation is restricted to V2.4 development seeds 31--40");
    if (families.some(family => !protocol.workload.families.includes(family))) throw new Error("Unknown V2.4 workload family");
    if (!tuningSeeds.length || !gateSeeds.length || !families.length) throw new Error("Seed and family lists must be non-empty");
}

function staticResult(workload, weights, name) {
    return simulatePolicy({ protocol, workload, policyName: name, initialWeights: weights, decideTarget: null });
}

function checkpointMetadata(candidateCount) {
    return { schemaVersion: 1, protocolVersion: protocol.protocolVersion, smoke, tuningSeeds, gateSeeds,
        families, transactions, epochRequests, gridStep, candidateCount };
}

async function main() {
    validateArguments();
    const candidates = enumerateBoundedSimplex({
        min: protocol.weightSpace.min, max: protocol.weightSpace.max,
        total: protocol.weightSpace.total, step: gridStep,
    });
    const acheronWeights = protocol.baselines.tunedAcheronWeights;
    if (!candidates.some(weights => weightKey(weights) === weightKey(acheronWeights))) candidates.push([...acheronWeights]);
    const canonical = !smoke && transactions === protocol.workload.transactions
        && epochRequests === protocol.workload.epochRequests && gridStep === protocol.weightSpace.gridStep
        && JSON.stringify(tuningSeeds) === JSON.stringify(protocol.seedGovernance.staticBaselineTuningSeeds)
        && JSON.stringify(gateSeeds) === JSON.stringify(protocol.seedGovernance.developmentGateSeeds)
        && JSON.stringify(families) === JSON.stringify(protocol.workload.families);
    console.log("CHARON V2.4 constrained-headroom Gate A preflight");
    console.log(`  Tuning seeds: ${tuningSeeds.join(",")}`);
    console.log(`  Gate seeds:   ${gateSeeds.join(",")}`);
    console.log(`  Families:     ${families.join(",")}`);
    console.log(`  Workload:     ${transactions} requests; ${epochRequests}/epoch`);
    console.log(`  Weight grid:  step=${gridStep}; ${candidates.length} candidates`);
    console.log(`  Output:       ${outputDir}`);
    console.log(`  Canonical:    ${canonical}`);
    console.log("  Governance:   validation 61--80 and final 41--60 are blocked and untouched");
    if (!shouldRun) { console.log("Preflight passed. No simulation was run (add --run)."); return; }

    const meta = checkpointMetadata(candidates.length);
    const metaFile = path.join(outputDir, "checkpoint-meta.json");
    const tuningCheckpoint = path.join(outputDir, "static-tuning-checkpoint.jsonl");
    const gateCheckpoint = path.join(outputDir, "gate-cell-checkpoint.jsonl");
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use a fresh run ID or --resume`);
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
    if (resume) {
        if (fs.existsSync(path.join(outputDir, "gate.json"))) throw new Error(`Gate A is already complete at ${outputDir}`);
        if (!fs.existsSync(metaFile)) throw new Error("No matching V2.4 checkpoint metadata exists");
        const existing = JSON.parse(fs.readFileSync(metaFile, "utf8").replace(/^\uFEFF/, ""));
        if (JSON.stringify(existing) !== JSON.stringify(meta)) throw new Error("Resume arguments do not match the checkpoint");
    } else {
        fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2));
        fs.writeFileSync(tuningCheckpoint, "");
        fs.writeFileSync(gateCheckpoint, "");
    }

    const tuningRows = [];
    const completedCandidates = new Set();
    if (fs.existsSync(tuningCheckpoint)) {
        for (const line of fs.readFileSync(tuningCheckpoint, "utf8").split(/\r?\n/).filter(Boolean)) {
            const row = JSON.parse(line); tuningRows.push(row); completedCandidates.add(row.candidateId);
        }
    }
    const tuningWorkloads = [];
    for (const seed of tuningSeeds) for (const family of families) {
        tuningWorkloads.push(buildConstrainedWorkload(protocol, seed, family, transactions, epochRequests));
    }
    const tuningStarted = Date.now(); let completedThisRun = 0;
    for (let candidateId = 0; candidateId < candidates.length; candidateId++) {
        if (completedCandidates.has(candidateId)) continue;
        const weights = candidates[candidateId];
        const scores = tuningWorkloads.map(workload => staticResult(workload, weights, "static_candidate").constrainedUtility);
        const row = { candidateId, weights, meanConstrainedUtility: mean(scores), cells: scores.length,
            isPriorTunedAcheron: Number(weightKey(weights) === weightKey(acheronWeights)) };
        tuningRows.push(row); fs.appendFileSync(tuningCheckpoint, JSON.stringify(row) + "\n");
        completedCandidates.add(candidateId); completedThisRun++;
        if (completedThisRun === 1 || completedThisRun % 25 === 0 || completedCandidates.size === candidates.length) {
            const elapsed = (Date.now() - tuningStarted) / 1000;
            const rate = completedThisRun / Math.max(elapsed, 1e-9);
            const etaMinutes = (candidates.length - completedCandidates.size) / Math.max(rate, 1e-9) / 60;
            console.log(`  Static tuning: ${completedCandidates.size}/${candidates.length}; ETA=${etaMinutes.toFixed(1)}m`);
        }
    }
    tuningRows.sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility || left.candidateId - right.candidateId);
    const bestStatic = tuningRows[0];
    console.log(`  Best static:  [${bestStatic.weights.join(",")}] score=${bestStatic.meanConstrainedUtility.toFixed(6)}`);

    const gateRows = [];
    const epochRows = [];
    const completedCells = new Set();
    if (fs.existsSync(gateCheckpoint)) {
        for (const line of fs.readFileSync(gateCheckpoint, "utf8").split(/\r?\n/).filter(Boolean)) {
            const checkpoint = JSON.parse(line); completedCells.add(checkpoint.cellKey);
            gateRows.push(...checkpoint.rows); epochRows.push(...checkpoint.epochRows);
        }
    }
    let completedGateThisRun = 0;
    for (const seed of gateSeeds) for (const family of families) {
        const cellKey = `${seed}|${family}`;
        if (completedCells.has(cellKey)) continue;
        const workload = buildConstrainedWorkload(protocol, seed, family, transactions, epochRequests);
        const policies = [
            staticResult(workload, acheronWeights, "tuned_acheron"),
            staticResult(workload, bestStatic.weights, "retuned_best_static"),
            simulatePolicy({ protocol, workload, policyName: "delay_matched_rule", initialWeights: acheronWeights,
                decideTarget: simpleRuleTarget }),
            simulatePolicy({ protocol, workload, policyName: "primal_dual", initialWeights: acheronWeights,
                decideTarget: primalDualTarget }),
            simulatePolicy({ protocol, workload, policyName: "causal_dynamic_oracle", initialWeights: acheronWeights,
                decideTarget: causalOracleTarget, candidates }),
        ];
        const rows = policies.map(result => ({
            seed, family, policy: result.policy,
            constrained_utility: result.constrainedUtility,
            mean_base_utility: result.meanBaseUtility,
            cost_overshoot_fraction: result.costOvershootFraction,
            failure_budget_excess_rate: result.failureBudgetExcessRate,
            latency_violation_area: result.latencyViolationArea,
            reliability_shortfall_area: result.reliabilityShortfallArea,
            aggregate_operational_violation: result.aggregateOperationalViolation,
            success_rate: result.successRate,
            mean_cost_gwei: result.meanCostGwei,
            p95_e2e_ms: result.p95E2eMs,
            final_weights: result.finalWeights,
        }));
        const cellEpochRows = policies.flatMap(result => result.epochRows.map(row => ({
            seed, family, policy: result.policy, epoch: row.epoch,
            start_request: row.startRequest, end_request: row.endRequest,
            applied_weights: row.appliedWeights, next_target_weights: row.nextTargetWeights,
            next_applied_weights: row.nextAppliedWeights,
            constrained_utility_so_far: row.constrainedUtilitySoFar,
            epoch_mean_cost_gwei: row.lastEpoch.meanCostGwei,
            epoch_failure_rate: row.lastEpoch.failureRate,
            epoch_latency_violation_area: row.lastEpoch.latencyViolationArea,
        })));
        gateRows.push(...rows); epochRows.push(...cellEpochRows);
        fs.appendFileSync(gateCheckpoint, JSON.stringify({ cellKey, rows, epochRows: cellEpochRows }) + "\n");
        completedCells.add(cellKey); completedGateThisRun++;
        console.log(`  Gate cell ${completedCells.size}/${gateSeeds.length * families.length}: seed=${seed} family=${family}`);
    }

    const policies = [...new Set(gateRows.map(row => row.policy))];
    const aggregate = Object.fromEntries(policies.map(policy => {
        const rows = gateRows.filter(row => row.policy === policy);
        return [policy, {
            policy, cells: rows.length,
            meanConstrainedUtility: mean(rows.map(row => row.constrained_utility)),
            meanOperationalViolation: mean(rows.map(row => row.aggregate_operational_violation)),
            meanSuccessRate: mean(rows.map(row => row.success_rate)),
            meanCostGwei: mean(rows.map(row => row.mean_cost_gwei)),
            meanP95E2eMs: mean(rows.map(row => row.p95_e2e_ms)),
        }];
    }));
    const bestSimpleName = aggregate.delay_matched_rule.meanConstrainedUtility >= aggregate.primal_dual.meanConstrainedUtility
        ? "delay_matched_rule" : "primal_dual";
    const oracleRows = gateRows.filter(row => row.policy === "causal_dynamic_oracle");
    const pairedDeltas = oracleRows.map(oracleRow => {
        const baseline = gateRows.find(row => row.seed === oracleRow.seed && row.family === oracleRow.family && row.policy === "tuned_acheron");
        return oracleRow.constrained_utility - baseline.constrained_utility;
    });
    const ci = pairedBootstrap(pairedDeltas);
    const familySummary = families.map(family => {
        const rows = gateRows.filter(row => row.family === family);
        const get = policy => mean(rows.filter(row => row.policy === policy).map(row => row.constrained_utility));
        return {
            family,
            tuned_acheron: get("tuned_acheron"),
            retuned_best_static: get("retuned_best_static"),
            delay_matched_rule: get("delay_matched_rule"),
            primal_dual: get("primal_dual"),
            causal_dynamic_oracle: get("causal_dynamic_oracle"),
            oracle_minus_tuned_acheron: get("causal_dynamic_oracle") - get("tuned_acheron"),
        };
    });
    const oracleGainAcheron = aggregate.causal_dynamic_oracle.meanConstrainedUtility - aggregate.tuned_acheron.meanConstrainedUtility;
    const oracleGainSimple = aggregate.causal_dynamic_oracle.meanConstrainedUtility - aggregate[bestSimpleName].meanConstrainedUtility;
    const positiveFamilies = familySummary.filter(row => row.oracle_minus_tuned_acheron > 0).length;
    const lowerViolation = aggregate.causal_dynamic_oracle.meanOperationalViolation
        < aggregate.tuned_acheron.meanOperationalViolation;
    const criteria = {
        oracleGainOverTunedAcheron: oracleGainAcheron >= protocol.gateA.minimumOracleGainOverTunedAcheron,
        oracleGainOverBestSimpleAdaptive: oracleGainSimple >= protocol.gateA.minimumOracleGainOverBestSimpleAdaptive,
        positiveFamilyCoverage: positiveFamilies >= protocol.gateA.minimumFamiliesWithPositiveGain,
        lowerAggregateOperationalViolation: !protocol.gateA.requireLowerAggregateOperationalViolation || lowerViolation,
    };
    const passed = Object.values(criteria).every(Boolean);
    const gate = {
        schemaVersion: 1,
        status: "development-gate-not-confirmatory-final-evidence",
        protocolVersion: protocol.protocolVersion,
        canonical,
        smoke,
        seedGovernance: { tuningSeeds, gateSeeds, lockedValidationUntouched: true, lockedFinalUntouched: true },
        workload: { families, transactions, epochRequests },
        candidates: candidates.length,
        selectedBestStatic: bestStatic,
        aggregate,
        bestSimpleAdaptive: bestSimpleName,
        oracleGainOverTunedAcheron: oracleGainAcheron,
        oracleGainOverTunedAcheronPairedBootstrap95: ci,
        oracleGainOverBestSimpleAdaptive: oracleGainSimple,
        positiveFamilies,
        familySummary,
        lowerAggregateOperationalViolation: lowerViolation,
        thresholds: protocol.gateA,
        criteria,
        decision: passed ? "ADVANCE_TO_CENTRALIZED_SAC" : "STOP_BEFORE_SAC",
        interpretation: passed
            ? "The constrained control problem has sufficient development headroom; this does not show that SAC can learn it."
            : "The dynamic-weight action space lacks the predeclared development headroom; SAC/FRL training is not justified.",
    };
    writeCsv(path.join(outputDir, "static_tuning.csv"), tuningRows.map(row => ({
        candidate_id: row.candidateId, weights: row.weights,
        mean_constrained_utility: row.meanConstrainedUtility, cells: row.cells,
        is_prior_tuned_acheron: row.isPriorTunedAcheron,
    })));
    writeCsv(path.join(outputDir, "gate_cells.csv"), gateRows);
    writeCsv(path.join(outputDir, "epoch_trace.csv"), epochRows);
    writeCsv(path.join(outputDir, "family_summary.csv"), familySummary);
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(gate, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v24_constrained_headroom_gate_a",
        seed: `${tuningSeeds.join("-")}_${gateSeeds.join("-")}`,
        config: { runId, protocolPath: path.relative(ROOT, protocolPath), canonical, smoke,
            tuningSeeds, gateSeeds, families, transactions, epochRequests, gridStep,
            lockedValidationUntouched: true, lockedFinalUntouched: true },
        files: ["static_tuning.csv", "gate_cells.csv", "epoch_trace.csv", "family_summary.csv", "gate.json"] });
    console.log(`Gate A evidence written to ${outputDir}`);
    console.log(`  Oracle - tuned ACHERON: ${oracleGainAcheron.toFixed(6)} (paired bootstrap 95% [${ci.low.toFixed(6)}, ${ci.high.toFixed(6)}])`);
    console.log(`  Oracle - ${bestSimpleName}: ${oracleGainSimple.toFixed(6)}`);
    console.log(`  Positive families: ${positiveFamilies}/${families.length}`);
    console.log(`  Decision: ${gate.decision}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
