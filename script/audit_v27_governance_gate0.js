"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { enumerateBoundedSimplex } = require("./lib/scenario1-v2-audit");
const {
    validateV27Protocol, generateV27Workload, simulateV27Policy,
    relaySelectionDisagreement, paretoAudit,
} = require("./lib/v27-governance-gate0");

const ROOT = path.join(__dirname, "..");
const protocolPath = path.resolve(argValue("config", path.join(ROOT, "configs", "protocol-v2.7-governance-gate0.json")));
const protocol = JSON.parse(fs.readFileSync(protocolPath, "utf8").replace(/^\uFEFF/, ""));
const smoke = process.argv.includes("--smoke");
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const runId = String(argValue("run-id", smoke ? "v271-gate0-smoke-01" : "v271-gate0-canonical-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "v27-gate0", runId)));
const developmentSeeds = smoke ? [121] : protocol.seedGovernance.profileAndGate0DevelopmentSeeds;
const gateSeeds = smoke ? [131] : protocol.seedGovernance.frozenGate0Seeds;
const schedules = smoke ? ["persistent_blocks", "alternating_blocks"] : protocol.workload.scheduleFamilies;
const profiles = protocol.workload.relayProfileFamilies;
const regimes = protocol.workload.regimes;
const transactions = numericArg("transactions", smoke ? 400 : protocol.workload.transactions);
const regimeTransactions = numericArg("regime-transactions", smoke ? 200 : protocol.workload.regimeOptimizationTransactions);
const epochRequests = numericArg("epoch-requests", smoke ? 100 : protocol.workload.epochRequests);
const gridStep = numericArg("grid-step", smoke ? 8 : protocol.weightSpace.gridStep);

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function median(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b); const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function l1(left, right) { return left.reduce((sum, value, index) => sum + Math.abs(value - right[index]), 0); }
function csvEscape(value) {
    const rendered = Array.isArray(value) || (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(rendered) ? `"${rendered.replace(/"/g, '""')}"` : rendered;
}
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => csvEscape(row[column])).join(","))]
        .join("\n") + "\n");
}
function pairedBootstrap(values, iterations, label) {
    if (!values.length) throw new Error(`No paired values for ${label}`);
    const rng = seedrandom(`CHARON_V27_GATE0_BOOTSTRAP:${label}:V1`); const estimates = [];
    for (let iteration = 0; iteration < iterations; iteration++) {
        let total = 0;
        for (let index = 0; index < values.length; index++) total += values[Math.floor(rng() * values.length)];
        estimates.push(total / values.length);
    }
    estimates.sort((a, b) => a - b);
    return { mean: mean(values), low: estimates[Math.floor(iterations * 0.025)],
        high: estimates[Math.floor(iterations * 0.975)], n: values.length };
}
function appendJsonLine(file, value) { fs.appendFileSync(file, JSON.stringify(value) + "\n"); }
function readJsonLines(file) {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function policyRow(seed, schedule, profile, result, dynamicRegret) {
    return { seed, schedule_family: schedule, relay_profile: profile, policy: result.policy,
        constrained_utility: result.constrainedUtility, dynamic_regret: dynamicRegret,
        mean_base_utility: result.meanBaseUtility,
        aggregate_operational_violation: result.aggregateOperationalViolation,
        cost_budget_overshoot: result.costBudgetOvershoot, risk_budget_excess: result.riskBudgetExcess,
        mean_latency_violation: result.meanLatencyViolation, mean_cost_violation: result.meanCostViolation,
        mean_load_violation: result.meanLoadViolation, success_rate: result.successRate,
        mean_cost_gwei: result.meanCostGwei, p95_e2e_ms: result.p95E2eMs,
        proposals: result.proposals, activations: result.activations,
        action_changes: result.actionChanges, action_change_rate: result.actionChangeRate,
        final_weights: result.finalWeights };
}
function aggregateRows(rows, groupFields) {
    const groups = new Map();
    for (const row of rows) {
        const key = groupFields.map(field => row[field]).join("|");
        if (!groups.has(key)) groups.set(key, []); groups.get(key).push(row);
    }
    return [...groups.values()].map(group => ({
        ...Object.fromEntries(groupFields.map(field => [field, group[0][field]])), cells: group.length,
        mean_constrained_utility: mean(group.map(row => row.constrained_utility)),
        mean_dynamic_regret: mean(group.map(row => row.dynamic_regret)),
        mean_operational_violation: mean(group.map(row => row.aggregate_operational_violation)),
        mean_success_rate: mean(group.map(row => row.success_rate)),
        mean_action_change_rate: mean(group.map(row => Number(row.action_change_rate ?? 0))),
    }));
}
function getMatchedDeltas(rows, leftPolicy, rightPolicy, predicate = () => true) {
    const right = new Map(rows.filter(row => row.policy === rightPolicy && predicate(row))
        .map(row => [`${row.seed}|${row.schedule_family}|${row.relay_profile}`, row.constrained_utility]));
    return rows.filter(row => row.policy === leftPolicy && predicate(row)).map(row => {
        const key = `${row.seed}|${row.schedule_family}|${row.relay_profile}`;
        if (!right.has(key)) throw new Error(`Missing matched ${rightPolicy} cell ${key}`);
        return row.constrained_utility - right.get(key);
    });
}
function printProgress(label, completed, total, startedAt, completedThisRun) {
    const elapsed = (Date.now() - startedAt) / 1000;
    const rate = completedThisRun / Math.max(elapsed, 1e-9);
    const eta = completedThisRun ? (total - completed) / rate / 60 : 0;
    console.log(`  ${label}: ${completed}/${total}; ETA=${eta.toFixed(1)}m`);
}

async function main() {
    validateV27Protocol(protocol);
    if (transactions < epochRequests * 2 || transactions % epochRequests !== 0) {
        throw new RangeError("--transactions must be an epoch-aligned workload with at least two epochs");
    }
    if (regimeTransactions < epochRequests * 2 || regimeTransactions % epochRequests !== 0) {
        throw new RangeError("--regime-transactions must be epoch-aligned with at least two epochs");
    }
    const candidates = enumerateBoundedSimplex({ min: protocol.weightSpace.min, max: protocol.weightSpace.max,
        total: protocol.weightSpace.total, step: gridStep });
    if (!candidates.length) throw new Error("The requested bounded-simplex grid is empty");
    const canonical = !smoke && transactions === protocol.workload.transactions
        && regimeTransactions === protocol.workload.regimeOptimizationTransactions
        && epochRequests === protocol.workload.epochRequests && gridStep === protocol.weightSpace.gridStep
        && schedules.length === protocol.workload.scheduleFamilies.length;
    console.log("CHARON V2.7 automated-governance Gate 0 preflight");
    console.log(`  Development seeds: ${developmentSeeds.join(",")}`);
    console.log(`  Frozen gate seeds: ${gateSeeds.join(",")}`);
    console.log(`  Profiles:          ${profiles.join(",")}`);
    console.log(`  Schedules:         ${schedules.join(",")}`);
    console.log(`  Gate workload:     ${transactions} requests; ${epochRequests}/epoch`);
    console.log(`  Regime fitting:    ${regimeTransactions} requests/cell`);
    console.log(`  Weight grid:       ${candidates.length} vectors (step=${gridStep})`);
    console.log(`  Output:            ${outputDir}`);
    console.log(`  Canonical:         ${canonical}`);
    console.log("  Scope:             Gate 0 only; no SAC, FRL, circuit, testnet, or full-stack run");
    console.log("  Governance:        validation 61--80 and final 41--60 remain untouched");
    if (!shouldRun) { console.log("Preflight passed. No simulation was run (add --run)."); return; }

    const meta = { schemaVersion: 1, protocolVersion: protocol.protocolVersion, protocolPath, smoke, canonical,
        developmentSeeds, gateSeeds, schedules, profiles, regimes, transactions, regimeTransactions,
        epochRequests, gridStep, candidateCount: candidates.length };
    const metaFile = path.join(outputDir, "checkpoint-meta.json");
    const staticFile = path.join(outputDir, "static-tuning-checkpoint.jsonl");
    const regimeFile = path.join(outputDir, "regime-tuning-checkpoint.jsonl");
    const cellFile = path.join(outputDir, "gate-cell-checkpoint.jsonl");
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume or a fresh run ID`);
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
    if (resume) {
        if (fs.existsSync(path.join(outputDir, "gate.json"))) throw new Error(`V2.7 Gate 0 is already complete at ${outputDir}`);
        if (!fs.existsSync(metaFile)) throw new Error(`Missing resume metadata at ${metaFile}`);
        const existing = JSON.parse(fs.readFileSync(metaFile, "utf8").replace(/^\uFEFF/, ""));
        if (JSON.stringify(existing) !== JSON.stringify(meta)) throw new Error("Resume arguments do not match the checkpoint metadata");
    } else {
        fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2));
        fs.writeFileSync(staticFile, ""); fs.writeFileSync(regimeFile, ""); fs.writeFileSync(cellFile, "");
    }

    const developmentWorkloads = [];
    for (const seed of developmentSeeds) for (const schedule of schedules) for (const profile of profiles) {
        developmentWorkloads.push({ seed, schedule, profile,
            workload: generateV27Workload(protocol, seed, schedule, profile, transactions, epochRequests) });
    }
    const staticRows = readJsonLines(staticFile); const completedStatic = new Set(staticRows.map(row => row.candidateId));
    let started = Date.now(); let completedThisRun = 0;
    for (let candidateId = 0; candidateId < candidates.length; candidateId++) {
        if (completedStatic.has(candidateId)) continue;
        const weights = candidates[candidateId];
        const scores = developmentWorkloads.map(({ workload }) => simulateV27Policy({ protocol, workload,
            policyName: "static_tuning", initialWeights: weights }).constrainedUtility);
        const saved = { candidateId, weights, cells: scores.length, meanConstrainedUtility: mean(scores) };
        staticRows.push(saved); appendJsonLine(staticFile, saved); completedStatic.add(candidateId); completedThisRun++;
        if (completedThisRun === 1 || completedThisRun % 25 === 0 || completedStatic.size === candidates.length) {
            printProgress("Static tuning", completedStatic.size, candidates.length, started, completedThisRun);
        }
    }
    staticRows.sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility || left.candidateId - right.candidateId);
    const bestStatic = staticRows[0];
    console.log(`  Best static: [${bestStatic.weights.join(",")}] score=${bestStatic.meanConstrainedUtility.toFixed(6)}`);

    const regimeWorkloads = new Map();
    for (const profile of profiles) for (const regime of regimes) {
        regimeWorkloads.set(`${profile}|${regime}`, developmentSeeds.map(seed => generateV27Workload(protocol, seed,
            "persistent_blocks", profile, regimeTransactions, epochRequests, regime)));
    }
    const regimeRows = readJsonLines(regimeFile);
    const completedRegime = new Set(regimeRows.map(row => `${row.profile}|${row.regime}|${row.candidateId}`));
    const totalRegime = profiles.length * regimes.length * candidates.length;
    started = Date.now(); completedThisRun = 0;
    for (const profile of profiles) for (const regime of regimes) for (let candidateId = 0; candidateId < candidates.length; candidateId++) {
        const checkpointKey = `${profile}|${regime}|${candidateId}`;
        if (completedRegime.has(checkpointKey)) continue;
        const weights = candidates[candidateId];
        const scores = regimeWorkloads.get(`${profile}|${regime}`).map(workload => simulateV27Policy({ protocol, workload,
            policyName: "regime_tuning", initialWeights: weights }).constrainedUtility);
        const saved = { profile, regime, candidateId, weights, cells: scores.length, meanConstrainedUtility: mean(scores) };
        regimeRows.push(saved); appendJsonLine(regimeFile, saved); completedRegime.add(checkpointKey); completedThisRun++;
        if (completedThisRun === 1 || completedThisRun % 100 === 0 || completedRegime.size === totalRegime) {
            printProgress("Regime fitting", completedRegime.size, totalRegime, started, completedThisRun);
        }
    }
    const regimeOptima = [];
    for (const profile of profiles) for (const regime of regimes) {
        const ranked = regimeRows.filter(row => row.profile === profile && row.regime === regime)
            .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility || left.candidateId - right.candidateId);
        if (!ranked.length) throw new Error(`No regime optimum candidates for ${profile}/${regime}`);
        regimeOptima.push({ ...ranked[0], rank: 1 });
        console.log(`  ${profile}/${regime}: [${ranked[0].weights.join(",")}] score=${ranked[0].meanConstrainedUtility.toFixed(6)}`);
    }
    const shortlistMap = new Map();
    const shortlistCount = smoke ? 8 : protocol.governance.candidateShortlist;
    for (const row of staticRows.slice(0, shortlistCount)) shortlistMap.set(weightKey(row.weights), row.weights);
    shortlistMap.set(weightKey(bestStatic.weights), bestStatic.weights);
    for (const row of regimeOptima) shortlistMap.set(weightKey(row.weights), row.weights);
    const shortlist = [...shortlistMap.values()];
    console.log(`  Causal optimizer shortlist: ${shortlist.length} unique vectors`);

    const savedCells = readJsonLines(cellFile); const completedCells = new Set(savedCells.map(cell => cell.cellKey));
    const totalCells = gateSeeds.length * schedules.length * profiles.length;
    for (const seed of gateSeeds) for (const schedule of schedules) for (const profile of profiles) {
        const key = `${seed}|${schedule}|${profile}`;
        if (completedCells.has(key)) continue;
        const workload = generateV27Workload(protocol, seed, schedule, profile, transactions, epochRequests);
        const policies = [
            simulateV27Policy({ protocol, workload, policyName: "retuned_best_static", initialWeights: bestStatic.weights }),
            simulateV27Policy({ protocol, workload, policyName: "ideal_zero_delay_governance",
                initialWeights: bestStatic.weights, controllerType: "zero_delay_governance", candidates: shortlist }),
            simulateV27Policy({ protocol, workload, policyName: "causal_mpc",
                initialWeights: bestStatic.weights, controllerType: "causal_mpc", candidates: shortlist }),
        ];
        for (const delay of protocol.governance.additionalGovernanceDelayEpochs) {
            policies.push(simulateV27Policy({ protocol, workload, policyName: `periodic_dao_delay_${delay}`,
                initialWeights: bestStatic.weights, controllerType: "periodic_governance", delayEpochs: delay,
                candidates: shortlist }));
            policies.push(simulateV27Policy({ protocol, workload, policyName: `event_dao_delay_${delay}`,
                initialWeights: bestStatic.weights, controllerType: "event_governance", delayEpochs: delay,
                candidates: shortlist }));
        }
        console.log(`  Frozen cell ${completedCells.size + 1}/${totalCells}: seed=${seed} schedule=${schedule} profile=${profile}`);
        policies.push(simulateV27Policy({ protocol, workload, policyName: "expected_dynamic_witness",
            initialWeights: bestStatic.weights, controllerType: "expected_witness", candidates }));
        const witness = policies.find(result => result.policy === "expected_dynamic_witness");
        const rows = policies.map(result => {
            const regret = result.epochRows.reduce((sum, epoch, index) => sum + witness.epochRows[index].epochScore - epoch.epochScore, 0);
            return policyRow(seed, schedule, profile, result, regret);
        });
        const epochRows = policies.flatMap(result => result.epochRows.map(epoch => ({ seed,
            schedule_family: schedule, relay_profile: profile, policy: result.policy, epoch: epoch.epoch,
            regime_label: epoch.regimeLabel, epoch_score: epoch.epochScore, applied_weights: epoch.appliedWeights,
            proposal_target: epoch.proposalTarget, proposal_delay: epoch.proposalDelay,
            pending_activation_epoch: epoch.pendingActivationEpoch })));
        const optimalWeights = regimeOptima.filter(row => row.profile === profile).map(row => row.weights);
        const optimalSequences = optimalWeights.map((weights, index) => simulateV27Policy({ protocol, workload,
            policyName: `action_relevance_${index}`, initialWeights: weights }).relaySequence);
        const relevance = relaySelectionDisagreement(optimalSequences);
        const pareto = paretoAudit(workload);
        appendJsonLine(cellFile, { cellKey: key, rows, epochRows, actionRelevance: { seed, schedule, profile,
            meanRelaySelectionDisagreement: relevance }, pareto: { seed, schedule, profile, ...pareto } });
        completedCells.add(key);
        console.log(`  Completed frozen cell ${completedCells.size}/${totalCells}; disagreement=${relevance.toFixed(3)}`);
    }

    const allCells = readJsonLines(cellFile);
    const cellRows = allCells.flatMap(cell => cell.rows);
    const epochRows = allCells.flatMap(cell => cell.epochRows);
    const relevanceRows = allCells.map(cell => cell.actionRelevance);
    const paretoRows = allCells.map(cell => cell.pareto);
    if (new Set(allCells.map(cell => cell.cellKey)).size !== totalCells) throw new Error("Frozen Gate 0 checkpoint is incomplete");
    const aggregate = aggregateRows(cellRows, ["policy"]);
    const profileSummary = aggregateRows(cellRows, ["relay_profile", "policy"]);
    const scheduleSummary = aggregateRows(cellRows, ["schedule_family", "relay_profile", "policy"]);
    const delaySummary = aggregate.filter(row => /^(periodic|event)_dao_delay_\d+$/.test(row.policy)).map(row => {
        const match = row.policy.match(/^(periodic|event)_dao_delay_(\d+)$/);
        return { governance_type: match[1], delay_epochs: Number(match[2]), cells: row.cells,
            mean_constrained_utility: row.mean_constrained_utility, mean_dynamic_regret: row.mean_dynamic_regret,
            mean_operational_violation: row.mean_operational_violation,
            mean_action_change_rate: row.mean_action_change_rate };
    });
    const iterations = smoke ? 1000 : protocol.gate0.bootstrapReplicates;
    const witnessStatic = pairedBootstrap(getMatchedDeltas(cellRows, "expected_dynamic_witness", "retuned_best_static"),
        iterations, "witness-static");
    const profileWitnessGains = Object.fromEntries(profiles.map(profile => [profile,
        mean(getMatchedDeltas(cellRows, "expected_dynamic_witness", "retuned_best_static", row => row.relay_profile === profile))]));
    const regimeDistances = [];
    for (const profile of profiles) {
        const rows = regimeOptima.filter(row => row.profile === profile);
        for (let left = 0; left < rows.length; left++) for (let right = left + 1; right < rows.length; right++) {
            regimeDistances.push({ profile, left_regime: rows[left].regime, right_regime: rows[right].regime,
                l1_distance: l1(rows[left].weights, rows[right].weights) });
        }
    }
    const medianRegimeL1 = median(regimeDistances.map(row => row.l1_distance));
    const meanDisagreement = mean(relevanceRows.map(row => row.meanRelaySelectionDisagreement));
    const referenceDelay = protocol.gate0.governanceReferenceDelayEpochs;
    const mpcPeriodic = pairedBootstrap(getMatchedDeltas(cellRows, "causal_mpc", `periodic_dao_delay_${referenceDelay}`),
        iterations, "mpc-periodic");
    const mpcEvent = pairedBootstrap(getMatchedDeltas(cellRows, "causal_mpc", `event_dao_delay_${referenceDelay}`),
        iterations, "mpc-event");
    const mpcStatic = pairedBootstrap(getMatchedDeltas(cellRows, "causal_mpc", "retuned_best_static"), iterations, "mpc-static");
    const mpcZero = pairedBootstrap(getMatchedDeltas(cellRows, "causal_mpc", "ideal_zero_delay_governance"), iterations, "mpc-zero");
    const witnessMpc = pairedBootstrap(getMatchedDeltas(cellRows, "expected_dynamic_witness", "causal_mpc"), iterations, "witness-mpc");
    const causalRows = cellRows.filter(row => row.policy === "causal_mpc");
    const meanCausalActionChangeRate = mean(causalRows.map(row => row.action_change_rate));
    const thresholds = protocol.gate0;
    const criteriaA = {
        witnessGainOverStatic: witnessStatic.mean >= thresholds.minimumWitnessGainOverStatic,
        positivePairedBootstrapLowerBound: !thresholds.requirePositivePairedBootstrapLowerBound || witnessStatic.low > 0,
        relaySelectionDisagreement: meanDisagreement >= thresholds.minimumMeanRelaySelectionDisagreement,
        separatedRegimeOptima: medianRegimeL1 >= thresholds.minimumMedianRegimeOptimalWeightL1Distance,
        profileSpecificWitnessGain: profiles.every(profile => profileWitnessGains[profile] >= thresholds.minimumProfileSpecificWitnessGain),
    };
    const criteriaB = {
        causalMpcOverPeriodicDao: mpcPeriodic.mean >= thresholds.minimumCausalMpcGainOverPeriodicDao,
        causalMpcOverEventDao: mpcEvent.mean >= thresholds.minimumCausalMpcGainOverEventDao,
    };
    const criteriaC = {
        causalMpcOverStatic: mpcStatic.mean >= thresholds.minimumCausalMpcGainOverStatic,
        causalMpcNonInferiorToZeroDelay: mpcZero.mean >= -thresholds.causalMpcNonInferiorityToZeroDelayMargin,
        causalActionChangeRate: meanCausalActionChangeRate >= thresholds.minimumCausalActionChangeRate,
    };
    const passA = Object.values(criteriaA).every(Boolean);
    const passB = Object.values(criteriaB).every(Boolean);
    const passC = Object.values(criteriaC).every(Boolean);
    const decision = !passA ? "STOP_NO_REPRESENTATIONAL_HEADROOM" : !passB ? "STOP_NO_GOVERNANCE_GAP"
        : !passC ? "STOP_NO_CAUSAL_LEARNABILITY" : thresholds.passDecision;
    const report = { schemaVersion: 1, status: "frozen-development-gate-not-validation-or-final-evidence",
        protocolVersion: protocol.protocolVersion, canonical, smoke,
        provenance: { trace_grounded: protocol.profiles.trace_grounded.description,
            pareto_stress: protocol.profiles.pareto_stress.description },
        seedGovernance: { developmentSeeds, gateSeeds, futureSacTrainingSeedsUntouched: true,
            futureResidualSacGateSeedsUntouched: true, validationSeedsUntouched: true, finalSeedsUntouched: true },
        bestStatic, regimeOptima, shortlistSize: shortlist.length,
        diagnostics: { witnessOverStatic: witnessStatic, profileWitnessGains, medianRegimeOptimalWeightL1Distance: medianRegimeL1,
            meanRelaySelectionDisagreement: meanDisagreement, causalMpcOverPeriodicDao: mpcPeriodic,
            causalMpcOverEventDao: mpcEvent, causalMpcOverStatic: mpcStatic,
            causalMpcVsIdealZeroDelay: mpcZero, witnessMinusCausalMpcDiagnosticOnly: witnessMpc,
            meanCausalActionChangeRate, paretoByProfile: Object.fromEntries(profiles.map(profile => [profile, {
                meanFrontierRelays: mean(paretoRows.filter(row => row.profile === profile).map(row => row.meanFrontierRelays)),
                meanDominatedRelays: mean(paretoRows.filter(row => row.profile === profile).map(row => row.meanDominatedRelays)),
            }])) },
        thresholds, criteria: { gate0ARepresentationalRelevance: criteriaA,
            gate0BGovernanceGap: criteriaB, gate0CCausalLearnability: criteriaC },
        gatePass: { gate0A: passA, gate0B: passB, gate0C: passC, all: passA && passB && passC }, decision,
        interpretation: decision === thresholds.passDecision
            ? "Gate 0 supports developing residual SAC as a causal automated-governance surrogate; it does not yet establish a CHARON performance claim."
            : "The predeclared prerequisite failed. Residual SAC, federation, proof rebuild, validation, final evaluation, and full-stack reruns remain blocked." };

    writeCsv(path.join(outputDir, "static_tuning.csv"), staticRows.map(row => ({ candidate_id: row.candidateId,
        weights: row.weights, cells: row.cells, mean_constrained_utility: row.meanConstrainedUtility })));
    writeCsv(path.join(outputDir, "regime_optima.csv"), regimeOptima.map(row => ({ relay_profile: row.profile,
        regime: row.regime, candidate_id: row.candidateId, weights: row.weights, development_cells: row.cells,
        mean_constrained_utility: row.meanConstrainedUtility })));
    writeCsv(path.join(outputDir, "regime_optimal_distances.csv"), regimeDistances);
    writeCsv(path.join(outputDir, "gate_cells.csv"), cellRows);
    writeCsv(path.join(outputDir, "epoch_trace.csv"), epochRows);
    writeCsv(path.join(outputDir, "policy_summary.csv"), aggregate);
    writeCsv(path.join(outputDir, "profile_summary.csv"), profileSummary);
    writeCsv(path.join(outputDir, "schedule_profile_summary.csv"), scheduleSummary);
    writeCsv(path.join(outputDir, "delay_summary.csv"), delaySummary);
    writeCsv(path.join(outputDir, "action_relevance.csv"), relevanceRows);
    writeCsv(path.join(outputDir, "pareto_audit.csv"), paretoRows);
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(report, null, 2));
    const files = ["static_tuning.csv", "regime_optima.csv", "regime_optimal_distances.csv", "gate_cells.csv",
        "epoch_trace.csv", "policy_summary.csv", "profile_summary.csv", "schedule_profile_summary.csv",
        "delay_summary.csv", "action_relevance.csv", "pareto_audit.csv", "gate.json"];
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v27_automated_governance_gate0",
        seed: `${developmentSeeds.join("-")}_${gateSeeds.join("-")}`, config: meta, files });
    console.log(`V2.7 Gate 0 evidence written to ${outputDir}`);
    console.log(`  Witness - static: ${witnessStatic.mean.toFixed(6)} (95% [${witnessStatic.low.toFixed(6)}, ${witnessStatic.high.toFixed(6)}])`);
    console.log(`  Relay disagreement: ${meanDisagreement.toFixed(3)}; regime-optimal median L1=${medianRegimeL1.toFixed(1)}`);
    console.log(`  Causal MPC - periodic DAO(d=${referenceDelay}): ${mpcPeriodic.mean.toFixed(6)}`);
    console.log(`  Causal MPC - event DAO(d=${referenceDelay}): ${mpcEvent.mean.toFixed(6)}`);
    console.log(`  Causal MPC - static: ${mpcStatic.mean.toFixed(6)}`);
    console.log(`  Witness - causal MPC (diagnostic): ${witnessMpc.mean.toFixed(6)}`);
    console.log(`  Gate 0A/0B/0C: ${passA}/${passB}/${passC}`);
    console.log(`  Decision: ${decision}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
