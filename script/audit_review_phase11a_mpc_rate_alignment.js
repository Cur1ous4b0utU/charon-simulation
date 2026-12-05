#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { simulateInstrumentedPolicy } = require("./lib/review-phase3-causal");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase11a-mpc-rate-alignment-audit-v1.json");

function arg(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index < 0 ? fallback : process.argv[index + 1];
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function readJsonLines(file) {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse);
}
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function quantile(sorted, p) {
    return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1))))];
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const text = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))].join("\n") + "\n");
}
function appendJsonLine(file, row) { fs.appendFileSync(file, JSON.stringify(row) + "\n"); }

function buildShortlist(phase3, gate) {
    const rows = readJsonLines(path.resolve(ROOT, phase3.sourceFiniteDirectory, "static-tuning-checkpoint.jsonl"))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility || left.candidateId - right.candidateId);
    const unique = new Map();
    for (const row of rows.slice(0, 32)) unique.set(weightKey(row.weights), row.weights);
    unique.set(weightKey(gate.bestStatic.weights), gate.bestStatic.weights);
    for (const row of gate.regimeOptima) unique.set(weightKey(row.weights), row.weights);
    return [...unique.values()];
}

function validateBranchDefinitions(branches) {
    const expected = {
        A: { rate: 4, initialWeights: [12, 36, 24, 12, 16] },
        B: { rate: 4, initialWeights: [12, 31.6, 24.5, 12, 19.9] },
        C: { rate: 8, initialWeights: [12, 36, 24, 12, 16] },
        D: { rate: 8, initialWeights: [12, 31.6, 24.5, 12, 19.9] },
    };
    for (const label of Object.keys(expected)) {
        if (branches[label]?.rate !== expected[label].rate
            || JSON.stringify(branches[label]?.initialWeights) !== JSON.stringify(expected[label].initialWeights)) {
            throw new Error(`Phase-11A branch ${label} changed`);
        }
    }
    return true;
}

function protocolForBranch(baseProtocol, branch) {
    const protocol = structuredClone(baseProtocol);
    protocol.weightSpace.maxCoordinateDeltaPerEpoch = branch.rate;
    return protocol;
}

function relayDisagreement(left, right) {
    if (left.length !== right.length) return 1;
    return mean(left.map((value, index) => Number(value !== right[index])));
}

function bootstrapTwoWay(rows, actorSeeds, workloadSeeds, left, right, confidence, replicates, label) {
    const cells = [...new Set(rows.map(row => `${row.workload_seed}|${row.schedule}|${row.profile}`))];
    const lookup = new Map(rows.map(row => [
        `${row.policy}|${row.actor_seed}|${row.workload_seed}|${row.schedule}|${row.profile}`,
        row.constrainedUtility,
    ]));
    const matrix = actorSeeds.map(actor => workloadSeeds.map(workload => {
        const selected = cells.filter(key => key.startsWith(`${workload}|`));
        return mean(selected.map(key => {
            const [, schedule, profile] = key.split("|");
            const l = lookup.get(`${left}|${actor}|${workload}|${schedule}|${profile}`);
            const r = lookup.get(`${right}|${actor}|${workload}|${schedule}|${profile}`);
            if (!Number.isFinite(l) || !Number.isFinite(r)) throw new Error(`Incomplete contrast ${left}-${right}`);
            return l - r;
        }));
    }));
    const rng = seedrandom(`PHASE11-BOOT:${label}`), estimates = [];
    for (let n = 0; n < replicates; n++) {
        let total = 0;
        for (let actor = 0; actor < actorSeeds.length; actor++) {
            const sampledActor = Math.floor(rng() * actorSeeds.length);
            for (let workload = 0; workload < workloadSeeds.length; workload++) {
                total += matrix[sampledActor][Math.floor(rng() * workloadSeeds.length)];
            }
        }
        estimates.push(total / (actorSeeds.length * workloadSeeds.length));
    }
    estimates.sort((a, b) => a - b);
    const alpha = (1 - confidence) / 2;
    return {
        estimate: mean(matrix.flat()),
        lower: quantile(estimates, alpha),
        upper: quantile(estimates, 1 - alpha),
        confidence,
    };
}

function classifyMargin(contrast, margin) {
    if (contrast.lower >= margin) return "PASS_NON_INFERIOR";
    if (contrast.upper < margin) return "FAIL_INFERIOR";
    return "BORDERLINE_INTERVAL_STRADDLES_MARGIN";
}

function computeFactorialPointEffects(branchMeans) {
    return {
        D_minus_B: branchMeans.D - branchMeans.B,
        C_minus_A: branchMeans.C - branchMeans.A,
        B_minus_A: branchMeans.B - branchMeans.A,
        D_minus_C: branchMeans.D - branchMeans.C,
    };
}

function checkpointKey(branch, workloadSeed, schedule, profile) {
    return `${branch}|${workloadSeed}|${schedule}|${profile}`;
}

function main() {
    const shouldRun = process.argv.includes("--run");
    const resume = process.argv.includes("--resume");
    const smoke = process.argv.includes("--smoke");
    const configPath = path.resolve(arg("config", DEFAULT_CONFIG));
    const config = readJson(configPath);
    validateBranchDefinitions(config.branches);
    for (const binding of Object.values(config.sourceBindings)) {
        const file = path.resolve(ROOT, binding.file);
        if (!fs.existsSync(file) || sha256File(file) !== binding.sha256) {
            throw new Error(`Phase-11A source binding changed: ${binding.file}`);
        }
    }

    const phase11Config = readJson(path.resolve(ROOT, config.sourceBindings.phase11Config.file));
    const phase3 = readJson(path.resolve(ROOT, config.sourceBindings.phase3Config.file));
    const protocol = readJson(path.resolve(ROOT, config.sourceBindings.v27Protocol.file));
    const phase11Gate = readJson(path.resolve(ROOT, config.sourceBindings.phase11Gate.file));
    const phase11Rows = readJsonLines(path.resolve(ROOT, config.sourceBindings.phase11Checkpoint.file));
    const finiteGate = readJson(path.resolve(ROOT, phase3.sourceFiniteGate));
    const shortlist = buildShortlist(phase3, finiteGate);
    if (shortlist.length !== 38 || protocol.weightSpace.maxCoordinateDeltaPerEpoch !== 8
        || phase11Gate.causalComparator.shortlistSize !== 38
        || phase11Config.evaluation.transactionsPerCell !== config.frozenDomain.transactionsPerCell
        || phase11Config.evaluation.epochRequests !== config.frozenDomain.epochRequests) {
        throw new Error("Phase-11A frozen comparator/domain lock changed");
    }

    const actorSeeds = config.frozenDomain.actorSeeds;
    const allWorkloadSeeds = config.frozenDomain.workloadSeeds;
    const workloadSeeds = smoke ? allWorkloadSeeds.slice(0, 1) : allWorkloadSeeds;
    const schedules = smoke ? config.frozenDomain.scheduleFamilies.slice(0, 1) : config.frozenDomain.scheduleFamilies;
    const profiles = smoke ? config.frozenDomain.relayProfiles.slice(0, 1) : config.frozenDomain.relayProfiles;
    const expectedCells = workloadSeeds.length * schedules.length * profiles.length;
    const referenceRows = phase11Rows.filter(row => row.key.startsWith("comparators|")
        && workloadSeeds.includes(row.workload_seed) && schedules.includes(row.schedule) && profiles.includes(row.profile));
    const policyRows = phase11Rows.filter(row => row.key.startsWith("policies|")
        && workloadSeeds.includes(row.workload_seed) && schedules.includes(row.schedule) && profiles.includes(row.profile));
    if (referenceRows.length !== expectedCells || policyRows.length !== actorSeeds.length * expectedCells) {
        throw new Error(`Phase-11A frozen checkpoint coverage mismatch: comparator=${referenceRows.length}, policy=${policyRows.length}`);
    }
    const reference = new Map(referenceRows.map(row => [
        `${row.workload_seed}|${row.schedule}|${row.profile}`, row,
    ]));

    const runId = arg("run-id", smoke ? config.output.smokeRunId : config.output.runId);
    const outputDir = path.resolve(arg("output-dir", path.join(ROOT, "evidence", config.output.folder, runId)));
    const checkpointFile = path.join(outputDir, "mpc-checkpoint.jsonl");
    console.log(`CHARON Phase-11A finite-MPC rate/init factorial ${smoke ? "smoke" : "audit"} preflight`);
    console.log(`  Frozen Phase-11 cells: ${expectedCells}; CHARON actor-cell rows: ${policyRows.length}`);
    console.log("  Branches: A=r4/old, B=r4/refined, C=r8/old, D=r8/refined");
    console.log("  Mandatory first gate: D must reproduce Phase 11 before A/B/C interpretation");
    console.log(`  Candidate set: ${shortlist.length}; scoring/horizon unchanged; no actor execution`);
    console.log(`  Output: ${outputDir}`);
    if (!shouldRun) {
        console.log("Preflight passed. No comparator was run (add --run). ");
        return;
    }
    fs.mkdirSync(outputDir, { recursive: true });
    if (!resume && fs.existsSync(checkpointFile)) throw new Error(`Refusing to overwrite ${checkpointFile}`);
    const rows = fs.existsSync(checkpointFile) ? readJsonLines(checkpointFile) : [];
    const done = new Set(rows.map(row => row.key));

    function runBranch(label) {
        const branch = config.branches[label];
        const selectedProtocol = protocolForBranch(protocol, branch);
        for (const workloadSeed of workloadSeeds) for (const schedule of schedules) for (const profile of profiles) {
            const key = checkpointKey(label, workloadSeed, schedule, profile);
            if (done.has(key)) continue;
            const workload = generateV27Workload(selectedProtocol, workloadSeed, schedule, profile,
                config.frozenDomain.transactionsPerCell, config.frozenDomain.epochRequests);
            const result = simulateInstrumentedPolicy({ protocol: selectedProtocol, workload,
                policyName: "finite_causal_mpc", initialWeights: branch.initialWeights, candidateTargets: shortlist });
            const row = { key, branch: label, rate: branch.rate, initial_weights: branch.initialWeights,
                workload_seed: workloadSeed, schedule, profile,
                constrained_utility: result.constrainedUtility,
                aggregate_operational_violation: result.aggregateOperationalViolation,
                final_weights: result.finalWeights, relay_sequence: result.relaySequence,
                decisions: result.decisions, simulator_transitions: result.simulatorTransitions };
            appendJsonLine(checkpointFile, row); rows.push(row); done.add(key);
            console.log(`  ${key}: complete`);
        }
    }

    runBranch("D");
    const dRows = rows.filter(row => row.branch === "D" && workloadSeeds.includes(row.workload_seed)
        && schedules.includes(row.schedule) && profiles.includes(row.profile));
    const dChecks = dRows.map(row => {
        const source = reference.get(`${row.workload_seed}|${row.schedule}|${row.profile}`);
        return {
            key: row.key,
            utilityError: Math.abs(row.constrained_utility - source.finite.constrainedUtility),
            violationError: Math.abs(row.aggregate_operational_violation - source.finite.aggregateOperationalViolation),
            relayDisagreement: relayDisagreement(row.relay_sequence, source.finiteRelay),
            decisionsIdentical: JSON.stringify(row.decisions.map(decision => decision.appliedWeights))
                === JSON.stringify(source.finiteDecisions.map(decision => decision.appliedWeights)),
        };
    });
    const maximum = field => Math.max(...dChecks.map(row => row[field]));
    const reproduction = {
        cells: dChecks.length,
        meanMpcUtility: mean(dRows.map(row => row.constrained_utility)),
        maximumAbsoluteCellUtilityError: maximum("utilityError"),
        maximumAbsoluteAggregateViolationError: maximum("violationError"),
        maximumRelaySequenceDisagreement: maximum("relayDisagreement"),
        allAppliedWeightSequencesIdentical: dChecks.every(row => row.decisionsIdentical),
    };
    const sourceCharonRows = policyRows.map(row => ({ policy: "charon", actor_seed: row.actor_seed,
        workload_seed: row.workload_seed, schedule: row.schedule, profile: row.profile,
        constrainedUtility: row.charon.constrainedUtility }));
    const dPolicyRows = policyRows.map(row => {
        const d = dRows.find(candidate => candidate.workload_seed === row.workload_seed
            && candidate.schedule === row.schedule && candidate.profile === row.profile);
        return { policy: "mpc_D", actor_seed: row.actor_seed, workload_seed: row.workload_seed,
            schedule: row.schedule, profile: row.profile, constrainedUtility: d.constrained_utility };
    });
    const dContrast = bootstrapTwoWay([...sourceCharonRows, ...dPolicyRows], actorSeeds, workloadSeeds,
        "charon", "mpc_D", config.statistics.primaryConfidenceLevel,
        smoke ? 500 : config.statistics.replicates, "finite");
    reproduction.charonMinusMpc = dContrast;
    const expected = config.reproductionGate;
    const reproductionPass = reproduction.maximumAbsoluteCellUtilityError <= expected.maximumAbsoluteCellUtilityError
        && reproduction.maximumAbsoluteAggregateViolationError <= expected.maximumAbsoluteAggregateViolationError
        && reproduction.maximumRelaySequenceDisagreement <= expected.maximumRelaySequenceDisagreement
        && reproduction.allAppliedWeightSequencesIdentical
        && (smoke || (Math.abs(reproduction.meanMpcUtility - expected.expectedMeanMpcUtility) <= expected.maximumContrastError
            && Math.abs(dContrast.estimate - expected.expectedCharonMinusMpc) <= expected.maximumContrastError
            && Math.abs(dContrast.lower - expected.expectedAdjustedLower) <= expected.maximumContrastError
            && Math.abs(dContrast.upper - expected.expectedAdjustedUpper) <= expected.maximumContrastError));
    fs.writeFileSync(path.join(outputDir, "d-reproduction-gate.json"), JSON.stringify({
        schemaVersion: 1, smoke, reproduction, pass: reproductionPass,
        decision: reproductionPass ? "PHASE11A_D_REPRODUCTION_PASS" : "PHASE11A_D_REPRODUCTION_FAIL_STOP",
    }, null, 2) + "\n");
    if (!reproductionPass) throw new Error("PHASE11A_D_REPRODUCTION_FAIL_STOP: A/B/C were not interpreted");

    for (const label of ["A", "B", "C"]) runBranch(label);
    const selectedRows = rows.filter(row => ["A", "B", "C", "D"].includes(row.branch)
        && workloadSeeds.includes(row.workload_seed) && schedules.includes(row.schedule) && profiles.includes(row.profile));
    const branchMeans = Object.fromEntries(["A", "B", "C", "D"].map(label => [label,
        mean(selectedRows.filter(row => row.branch === label).map(row => row.constrained_utility))]));
    const allPolicyRows = [...sourceCharonRows];
    for (const row of policyRows) for (const label of ["A", "B", "C", "D"]) {
        const result = selectedRows.find(candidate => candidate.branch === label
            && candidate.workload_seed === row.workload_seed && candidate.schedule === row.schedule
            && candidate.profile === row.profile);
        allPolicyRows.push({ policy: `mpc_${label}`, actor_seed: row.actor_seed,
            workload_seed: row.workload_seed, schedule: row.schedule, profile: row.profile,
            constrainedUtility: result.constrained_utility });
    }
    const contrasts = {};
    for (const label of ["A", "B", "C", "D"]) {
        contrasts[`charon_minus_${label}`] = bootstrapTwoWay(allPolicyRows, actorSeeds, workloadSeeds,
            "charon", `mpc_${label}`, config.statistics.primaryConfidenceLevel,
            smoke ? 500 : config.statistics.replicates, label === "D" ? "finite" : `phase11a-${label}`);
    }
    const decompositionPairs = { D_minus_B: ["D", "B"], C_minus_A: ["C", "A"],
        B_minus_A: ["B", "A"], D_minus_C: ["D", "C"] };
    const decomposition = {};
    for (const [name, [left, right]] of Object.entries(decompositionPairs)) {
        decomposition[name] = bootstrapTwoWay(allPolicyRows, actorSeeds, workloadSeeds,
            `mpc_${left}`, `mpc_${right}`, config.statistics.diagnosticConfidenceLevel,
            smoke ? 500 : config.statistics.replicates, `phase11a-${name}`);
        decomposition[name].meaning = config.decomposition[name];
    }
    const bClassification = classifyMargin(contrasts.charon_minus_B, config.statistics.nonInferiorityMargin);
    const gate = {
        schemaVersion: 1,
        protocolVersion: config.protocolVersion,
        smoke,
        frozenSource: { phase11EvidencePreserved: true, actorsRerun: false, actorsRetrained: false,
            actorSeeds, workloadSeeds, schedules, profiles, candidateCount: shortlist.length },
        reproduction,
        branchMeans,
        charonMeanUtility: mean(sourceCharonRows.map(row => row.constrainedUtility)),
        charonMinusMpc: contrasts,
        decomposition,
        pointEffects: computeFactorialPointEffects(branchMeans),
        fairPrimaryBranch: "B",
        nonInferiorityMargin: config.statistics.nonInferiorityMargin,
        fairPrimaryClassification: bClassification,
        phase11BranchDInterpretation: "stronger_rate_8_sensitivity_not_rate_aligned_primary",
        decision: smoke ? "PHASE11A_SMOKE_PASS"
            : bClassification === "PASS_NON_INFERIOR" ? "PHASE11A_RATE_ALIGNED_MPC_NON_INFERIOR_PASS"
                : bClassification === "FAIL_INFERIOR" ? "PHASE11A_RATE_ALIGNED_MPC_INFERIOR_REPORT_GENUINE_GAP"
                    : "PHASE11A_RATE_ALIGNED_MPC_BORDERLINE_REPORT_MIXED",
        noRetuning: true,
    };
    csv(path.join(outputDir, "mpc-factorial-cells.csv"), selectedRows.map(row => ({
        branch: row.branch, rate: row.rate, initial_weights: row.initial_weights,
        workload_seed: row.workload_seed, schedule: row.schedule, profile: row.profile,
        constrained_utility: row.constrained_utility,
        aggregate_operational_violation: row.aggregate_operational_violation,
        simulator_transitions: row.simulator_transitions,
    })));
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(gate, null, 2) + "\n");
    console.log(`Phase-11A MPC rate/init factorial evidence written to ${outputDir}`);
    console.log(`  D reproduction: utility=${reproduction.meanMpcUtility.toFixed(6)}; max cell error=${reproduction.maximumAbsoluteCellUtilityError.toExponential(3)}; PASS`);
    for (const label of ["A", "B", "C", "D"]) {
        const contrast = contrasts[`charon_minus_${label}`];
        console.log(`  ${label}: MPC=${branchMeans[label].toFixed(6)}; CHARON-MPC=${contrast.estimate.toFixed(6)} [${contrast.lower.toFixed(6)}, ${contrast.upper.toFixed(6)}]`);
    }
    for (const [name, value] of Object.entries(decomposition)) {
        console.log(`  ${name}: ${value.estimate.toFixed(6)} [${value.lower.toFixed(6)}, ${value.upper.toFixed(6)}]`);
    }
    console.log(`  Branch B classification: ${bClassification}`);
    console.log(`  Decision: ${gate.decision}`);
}

if (require.main === module) {
    try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
}

module.exports = { validateBranchDefinitions, protocolForBranch, relayDisagreement,
    bootstrapTwoWay, classifyMargin, computeFactorialPointEffects };
