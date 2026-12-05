"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { enumerateBoundedSimplex } = require("./lib/scenario1-v2-audit");
const {
    validateV25Protocol, generateV25Workload, simulateV25Policy,
    continuousSlaRuleTarget, v25PrimalDualTarget, v25ExpectedWitnessTarget, v25CausalMpcTarget,
} = require("./lib/v25-application-objectives");

const ROOT = path.join(__dirname, "..");
const protocolPath = path.join(ROOT, "configs", "protocol-v2.5-application-objectives-development.json");
const protocol = JSON.parse(fs.readFileSync(protocolPath, "utf8").replace(/^\uFEFF/, ""));
const smoke = process.argv.includes("--smoke"); const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const runId = String(argValue("run-id", smoke ? "v25-gate-a-smoke-01" : "v25-gate-a-canonical-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "v25-gate-a", runId)));
const tuningSeeds = smoke ? [81] : protocol.seedGovernance.developmentTuningSeeds;
const gateSeeds = smoke ? [91] : protocol.seedGovernance.frozenDevelopmentGateSeeds;
const families = smoke ? ["smooth_tradeoff", "compound_cycle"] : protocol.workload.families;
const transactions = numericArg("transactions", smoke ? 200 : protocol.workload.transactions);
const epochRequests = numericArg("epoch-requests", smoke ? 50 : protocol.workload.epochRequests);
const gridStep = numericArg("grid-step", smoke ? 8 : protocol.weightSpace.gridStep);

function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function key(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function csvEscape(value) {
    const text = Array.isArray(value) || (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => csvEscape(row[column])).join(","))].join("\n") + "\n");
}
function pairedBootstrap(values, iterations = 5000) {
    const rng = seedrandom("CHARON_V25_GATE_A_PAIRED_BOOTSTRAP_V1"); const estimates = [];
    for (let iteration = 0; iteration < iterations; iteration++) {
        let total = 0; for (let i = 0; i < values.length; i++) total += values[Math.floor(rng() * values.length)];
        estimates.push(total / values.length);
    }
    estimates.sort((a, b) => a - b);
    return { low: estimates[Math.floor(iterations * 0.025)], high: estimates[Math.floor(iterations * 0.975)] };
}
function row(seed, family, result) {
    return { seed, family, policy: result.policy, constrained_utility: result.constrainedUtility,
        mean_base_utility: result.meanBaseUtility, aggregate_operational_violation: result.aggregateOperationalViolation,
        cost_budget_overshoot: result.costBudgetOvershoot, risk_budget_excess: result.riskBudgetExcess,
        mean_latency_violation: result.meanLatencyViolation, mean_cost_violation: result.meanCostViolation,
        success_rate: result.successRate, mean_cost_gwei: result.meanCostGwei, p95_e2e_ms: result.p95E2eMs,
        final_weights: result.finalWeights };
}

async function main() {
    validateV25Protocol(protocol);
    const candidates = enumerateBoundedSimplex({ min: protocol.weightSpace.min, max: protocol.weightSpace.max,
        total: protocol.weightSpace.total, step: gridStep });
    const canonical = !smoke && transactions === protocol.workload.transactions
        && epochRequests === protocol.workload.epochRequests && gridStep === protocol.weightSpace.gridStep;
    console.log("CHARON V2.5 application-objective Gate A preflight");
    console.log(`  Tuning seeds: ${tuningSeeds.join(",")}`); console.log(`  Gate seeds:   ${gateSeeds.join(",")}`);
    console.log(`  Families:     ${families.join(",")}`);
    console.log(`  Workload:     ${transactions} requests; ${epochRequests}/epoch`);
    console.log(`  Weight grid:  ${candidates.length} targets (step=${gridStep})`);
    console.log(`  Output:       ${outputDir}`); console.log(`  Canonical:    ${canonical}`);
    console.log("  Context:      continuous application constraints; no target weights exposed");
    console.log("  Governance:   seeds 1--80 blocked; validation 61--80 and final 41--60 untouched");
    if (!shouldRun) { console.log("Preflight passed. No simulation was run (add --run)."); return; }

    const meta = { schemaVersion: 1, protocolVersion: protocol.protocolVersion, smoke, canonical,
        tuningSeeds, gateSeeds, families, transactions, epochRequests, gridStep, candidates: candidates.length };
    const metaFile = path.join(outputDir, "checkpoint-meta.json");
    const staticFile = path.join(outputDir, "static-tuning-checkpoint.jsonl");
    const comparatorFile = path.join(outputDir, "comparator-tuning-checkpoint.jsonl");
    const gateFile = path.join(outputDir, "gate-cell-checkpoint.jsonl");
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume or a fresh run ID`);
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
    if (resume) {
        if (fs.existsSync(path.join(outputDir, "gate.json"))) throw new Error(`V2.5 Gate A already complete at ${outputDir}`);
        const existing = JSON.parse(fs.readFileSync(metaFile, "utf8").replace(/^\uFEFF/, ""));
        if (JSON.stringify(existing) !== JSON.stringify(meta)) throw new Error("Resume arguments do not match checkpoint");
    } else {
        fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2));
        fs.writeFileSync(staticFile, ""); fs.writeFileSync(comparatorFile, ""); fs.writeFileSync(gateFile, "");
    }

    const tuningWorkloads = [];
    for (const seed of tuningSeeds) for (const family of families)
        tuningWorkloads.push({ seed, family, workload: generateV25Workload(protocol, seed, family, transactions, epochRequests) });
    const staticRows = []; const completedStatic = new Set();
    for (const line of fs.readFileSync(staticFile, "utf8").split(/\r?\n/).filter(Boolean)) {
        const saved = JSON.parse(line); staticRows.push(saved); completedStatic.add(saved.candidateId);
    }
    const started = Date.now(); let completedNow = 0;
    for (let candidateId = 0; candidateId < candidates.length; candidateId++) {
        if (completedStatic.has(candidateId)) continue;
        const weights = candidates[candidateId];
        const scores = tuningWorkloads.map(({ workload }) => simulateV25Policy({ protocol, workload,
            policyName: "static_tuning", initialWeights: weights }).constrainedUtility);
        const saved = { candidateId, weights, cells: scores.length, meanConstrainedUtility: mean(scores) };
        staticRows.push(saved); completedStatic.add(candidateId); completedNow++;
        fs.appendFileSync(staticFile, JSON.stringify(saved) + "\n");
        if (completedNow === 1 || completedNow % 25 === 0 || completedStatic.size === candidates.length) {
            const seconds = (Date.now() - started) / 1000; const rate = completedNow / Math.max(seconds, 1e-9);
            console.log(`  Static tuning ${completedStatic.size}/${candidates.length}; ETA=${((candidates.length - completedStatic.size) / rate / 60).toFixed(1)}m`);
        }
    }
    staticRows.sort((a, b) => b.meanConstrainedUtility - a.meanConstrainedUtility || a.candidateId - b.candidateId);
    const bestStatic = staticRows[0]; console.log(`  Best static: [${bestStatic.weights.join(",")}] score=${bestStatic.meanConstrainedUtility.toFixed(6)}`);
    const shortlistMap = new Map(); const shortlistSize = smoke ? 8 : protocol.comparatorTuning.causalMpcCandidateShortlist;
    for (const item of staticRows.slice(0, shortlistSize)) shortlistMap.set(key(item.weights), item.weights);
    shortlistMap.set(key(bestStatic.weights), bestStatic.weights); const shortlist = [...shortlistMap.values()];

    const comparatorConfigs = [
        ...protocol.comparatorTuning.ruleResponseGain.map(value => ({ type: "rule", config: { ruleResponseGain: value } })),
        ...protocol.comparatorTuning.primalDual.map(value => ({ type: "primal_dual", config: value })),
        ...protocol.comparatorTuning.causalMpc.map(value => ({ type: "causal_mpc", config: value })),
    ];
    const effectiveComparatorConfigs = smoke
        ? ["rule", "primal_dual", "causal_mpc"].map(type => comparatorConfigs.find(item => item.type === type))
        : comparatorConfigs;
    const comparatorRows = []; const completedConfigs = new Set();
    for (const line of fs.readFileSync(comparatorFile, "utf8").split(/\r?\n/).filter(Boolean)) {
        const saved = JSON.parse(line); comparatorRows.push(saved); completedConfigs.add(saved.configId);
    }
    for (let configId = 0; configId < effectiveComparatorConfigs.length; configId++) {
        if (completedConfigs.has(configId)) continue;
        const spec = effectiveComparatorConfigs[configId]; const scores = [];
        for (const { workload } of tuningWorkloads) {
            let decideTarget; let state; let policyName;
            if (spec.type === "rule") { decideTarget = continuousSlaRuleTarget; state = spec.config; policyName = "rule_tuning"; }
            else if (spec.type === "primal_dual") { decideTarget = v25PrimalDualTarget;
                state = { primalDualConfig: spec.config, baseWeights: bestStatic.weights }; policyName = "primal_tuning"; }
            else { decideTarget = v25CausalMpcTarget; state = { mpcConfig: spec.config }; policyName = "mpc_tuning"; }
            scores.push(simulateV25Policy({ protocol, workload, policyName, initialWeights: bestStatic.weights,
                decideTarget, candidates: shortlist, initialControllerState: state }).constrainedUtility);
        }
        const saved = { configId, type: spec.type, config: spec.config, cells: scores.length,
            meanConstrainedUtility: mean(scores) };
        comparatorRows.push(saved); completedConfigs.add(configId); fs.appendFileSync(comparatorFile, JSON.stringify(saved) + "\n");
        console.log(`  Comparator ${configId + 1}/${effectiveComparatorConfigs.length}: ${spec.type} score=${saved.meanConstrainedUtility.toFixed(6)}`);
    }
    const selected = {};
    for (const type of ["rule", "primal_dual", "causal_mpc"]) {
        const rows = comparatorRows.filter(item => item.type === type).sort((a, b) => b.meanConstrainedUtility - a.meanConstrainedUtility);
        if (rows.length) selected[type] = rows[0];
    }
    console.log(`  Selected comparators: ${JSON.stringify(selected)}`);

    const cellRows = []; const epochRows = []; const completedCells = new Set();
    for (const line of fs.readFileSync(gateFile, "utf8").split(/\r?\n/).filter(Boolean)) {
        const saved = JSON.parse(line); completedCells.add(saved.cellKey); cellRows.push(...saved.rows); epochRows.push(...saved.epochRows);
    }
    const totalCells = gateSeeds.length * families.length;
    for (const seed of gateSeeds) for (const family of families) {
        const cellKey = `${seed}|${family}`; if (completedCells.has(cellKey)) continue;
        const workload = generateV25Workload(protocol, seed, family, transactions, epochRequests);
        const results = [simulateV25Policy({ protocol, workload, policyName: "retuned_best_static",
            initialWeights: bestStatic.weights })];
        if (selected.rule) results.push(simulateV25Policy({ protocol, workload, policyName: "continuous_sla_rule",
            initialWeights: bestStatic.weights, decideTarget: continuousSlaRuleTarget,
            initialControllerState: selected.rule.config }));
        if (selected.primal_dual) results.push(simulateV25Policy({ protocol, workload, policyName: "primal_dual",
            initialWeights: bestStatic.weights, decideTarget: v25PrimalDualTarget,
            initialControllerState: { primalDualConfig: selected.primal_dual.config, baseWeights: bestStatic.weights } }));
        if (selected.causal_mpc) results.push(simulateV25Policy({ protocol, workload, policyName: "causal_mpc",
            initialWeights: bestStatic.weights, decideTarget: v25CausalMpcTarget, candidates: shortlist,
            initialControllerState: { mpcConfig: selected.causal_mpc.config } }));
        console.log(`  Witness cell ${completedCells.size + 1}/${totalCells}: seed=${seed} family=${family}`);
        results.push(simulateV25Policy({ protocol, workload, policyName: "expected_dynamic_witness",
            initialWeights: bestStatic.weights, decideTarget: v25ExpectedWitnessTarget, candidates,
            initialControllerState: { onProgress: ({ epochIndex, evaluated, total, bestScore }) =>
                console.log(`    epoch ${epochIndex + 1}: ${evaluated}/${total}; best=${bestScore.toFixed(6)}`) } }));
        const rows = results.map(result => row(seed, family, result));
        const localEpochRows = results.flatMap(result => result.epochRows.map(trace => ({ seed, family,
            policy: result.policy, epoch: trace.epoch, applied_weights: trace.appliedWeights,
            next_target_weights: trace.nextTargetWeights, next_applied_weights: trace.nextAppliedWeights })));
        cellRows.push(...rows); epochRows.push(...localEpochRows);
        fs.appendFileSync(gateFile, JSON.stringify({ cellKey, rows, epochRows: localEpochRows }) + "\n");
        completedCells.add(cellKey); console.log(`  Completed cell ${completedCells.size}/${totalCells}`);
    }

    const policies = [...new Set(cellRows.map(item => item.policy))];
    const aggregate = Object.fromEntries(policies.map(policy => {
        const rows = cellRows.filter(item => item.policy === policy);
        return [policy, { policy, cells: rows.length, meanConstrainedUtility: mean(rows.map(item => item.constrained_utility)),
            meanOperationalViolation: mean(rows.map(item => item.aggregate_operational_violation)),
            meanSuccessRate: mean(rows.map(item => item.success_rate)), meanCostGwei: mean(rows.map(item => item.mean_cost_gwei)),
            meanP95E2eMs: mean(rows.map(item => item.p95_e2e_ms)) }];
    }));
    const adaptivePolicies = policies.filter(policy => !["retuned_best_static", "expected_dynamic_witness"].includes(policy));
    const bestSimple = adaptivePolicies.reduce((best, policy) => aggregate[policy].meanConstrainedUtility
        > aggregate[best].meanConstrainedUtility ? policy : best, adaptivePolicies[0]);
    const paired = right => cellRows.filter(item => item.policy === "expected_dynamic_witness").map(left => {
        const baseline = cellRows.find(item => item.seed === left.seed && item.family === left.family && item.policy === right);
        return left.constrained_utility - baseline.constrained_utility;
    });
    const staticDelta = paired("retuned_best_static"); const simpleDelta = paired(bestSimple);
    const gains = { witnessOverBestStatic: mean(staticDelta), witnessOverBestSimpleAdaptive: mean(simpleDelta) };
    const ci = pairedBootstrap(staticDelta);
    const familySummary = families.map(family => {
        const rows = cellRows.filter(item => item.family === family);
        const score = policy => mean(rows.filter(item => item.policy === policy).map(item => item.constrained_utility));
        return { family, best_static: score("retuned_best_static"), best_simple_adaptive: score(bestSimple),
            expected_dynamic_witness: score("expected_dynamic_witness"),
            witness_minus_static: score("expected_dynamic_witness") - score("retuned_best_static"),
            witness_minus_simple: score("expected_dynamic_witness") - score(bestSimple) };
    });
    const positiveFamilies = familySummary.filter(item => item.witness_minus_static > 0).length;
    const criteria = { beatsBestStatic: gains.witnessOverBestStatic >= protocol.gateA.minimumExpectedWitnessGainOverBestStatic,
        beatsBestSimpleAdaptive: gains.witnessOverBestSimpleAdaptive >= protocol.gateA.minimumExpectedWitnessGainOverBestSimpleAdaptive,
        positiveFamilyCoverage: positiveFamilies >= protocol.gateA.minimumFamiliesWithPositiveGain,
        positivePairedBootstrapLowerBound: !protocol.gateA.requirePositivePairedBootstrapLowerBound || ci.low > 0 };
    const passed = Object.values(criteria).every(Boolean);
    const report = { schemaVersion: 1, status: "development-gate-not-confirmatory-evidence",
        protocolVersion: protocol.protocolVersion, canonical, smoke,
        seedGovernance: { tuningSeeds, gateSeeds, validationSeedsUntouched: true, finalSeedsUntouched: true,
            historicalDevelopmentSeedsBlocked: true }, bestStatic, selectedComparators: selected,
        aggregate, bestSimpleAdaptive: bestSimple, gains, pairedBootstrap95WitnessOverStatic: ci,
        positiveFamilies, familySummary, thresholds: protocol.gateA, criteria,
        decision: passed ? "ADVANCE_TO_CENTRALIZED_SAC" : "STOP_BEFORE_SAC",
        interpretation: passed ? "Structural application-objective headroom exists; learning remains unproven."
            : "The V2.5 action space does not retain sufficient headroom beyond fair static and simple adaptive comparators." };
    writeCsv(path.join(outputDir, "static_tuning.csv"), staticRows.map(item => ({ candidate_id: item.candidateId,
        weights: item.weights, cells: item.cells, mean_constrained_utility: item.meanConstrainedUtility })));
    writeCsv(path.join(outputDir, "comparator_tuning.csv"), comparatorRows.map(item => ({ config_id: item.configId,
        type: item.type, config: item.config, cells: item.cells, mean_constrained_utility: item.meanConstrainedUtility })));
    writeCsv(path.join(outputDir, "gate_cells.csv"), cellRows); writeCsv(path.join(outputDir, "epoch_trace.csv"), epochRows);
    writeCsv(path.join(outputDir, "family_summary.csv"), familySummary);
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(report, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v25_application_objective_gate_a",
        seed: `${tuningSeeds.join("-")}_${gateSeeds.join("-")}`, config: meta,
        files: ["static_tuning.csv", "comparator_tuning.csv", "gate_cells.csv", "epoch_trace.csv", "family_summary.csv", "gate.json"] });
    console.log(`V2.5 Gate A evidence written to ${outputDir}`);
    console.log(`  Witness - best static: ${gains.witnessOverBestStatic.toFixed(6)} (95% [${ci.low.toFixed(6)}, ${ci.high.toFixed(6)}])`);
    console.log(`  Witness - ${bestSimple}: ${gains.witnessOverBestSimpleAdaptive.toFixed(6)}`);
    console.log(`  Positive families: ${positiveFamilies}/${families.length}`);
    console.log(`  Decision: ${report.decision}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
