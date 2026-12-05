#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload, simulateV27Policy } = require("./lib/v27-governance-gate0");
const { protocolWithActionRate, runFrozenV28ActorEpisode } = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.resolve(__dirname, "..");
const config = loadProtocolConfig(path.join(ROOT, "configs", "protocol-v2.9.4-locked-final-evaluation.json"), ROOT);
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
const sourceGate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8").replace(/^\uFEFF/, ""));
const actionAlignedV27 = protocolWithActionRate(v27, config.action.maximumCoordinateDeltaPerEpoch);
const trainingRoot = path.join(ROOT, "evidence", config.outputDefaults.trainingFolder, config.outputDefaults.trainingRunId);

const shouldRun = process.argv.includes("--run");
const runId = String(argValue("run-id", "scenario1-secondary-protocol-baselines-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario1-secondary", runId)));
const environmentSeeds = String(argValue("evaluation-seeds", Array.from({ length: 20 }, (_, index) => index + 81).join(",")))
    .split(",").map(Number);
const transactions = Number(argValue("transactions", "1600"));
const algorithmSeeds = config.seedGovernance.canonicalAlgorithmAndTrainingSeeds;
const ZKBRIDGE_INSPIRED_WEIGHTS = [32, 12, 12, 12, 32];

function mean(values) { return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length); }
function csv(file, rows) {
    const columns = Object.keys(rows[0] || {});
    const escape = value => {
        const text = Array.isArray(value) || (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function agentOptions(model, algorithmSeed) {
    const t = config.training;
    return {
        seed: `SCENARIO1-SECONDARY-FROZEN:${algorithmSeed}`,
        stateSize: config.environment.stateDimension,
        actorHiddenUnits: model.actorArchitecture.slice(1, -1),
        criticHiddenUnits: model.actorArchitecture.slice(1, -1),
        actorLearningRate: t.actorLearningRate,
        criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch,
        batchSize: t.batchSize,
        replayCapacity: t.replayCapacity,
        warmupTransitions: t.replayWarmupTransitions,
        targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning,
        initialAlpha: t.initialTemperatureAlpha,
        targetEntropy: t.targetEntropy,
        alphaLearningRate: t.alphaLearningRate,
        logStdMin: t.logStdBounds[0],
        logStdMax: t.logStdBounds[1],
    };
}
function loadCleanActors() {
    return algorithmSeeds.map(algorithmSeed => {
        const relative = `clean/algorithm-seed-${algorithmSeed}/frozen-actor.json`;
        const file = path.join(trainingRoot, relative);
        if (!fs.existsSync(file)) throw new Error(`Missing frozen CHARON actor: ${file}`);
        const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
        if (config.validationGate.frozenActorSha256[relative] !== hash) {
            throw new Error(`Frozen actor checksum mismatch: ${relative}`);
        }
        const model = JSON.parse(fs.readFileSync(file, "utf8"));
        const agent = new SACResidualAgentV28(agentOptions(model, algorithmSeed));
        agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
        return { algorithmSeed, file, hash, model, agent };
    });
}
function comparatorCandidates() {
    const file = path.join(path.dirname(path.resolve(ROOT, config.sourcePassedGate)), "static-tuning-checkpoint.jsonl");
    const rows = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse)
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    const candidates = new Map();
    for (const row of rows.slice(0, v27.governance.candidateShortlist)) candidates.set(row.weights.join("|"), row.weights);
    candidates.set(sourceGate.bestStatic.weights.join("|"), sourceGate.bestStatic.weights);
    for (const row of sourceGate.regimeOptima) candidates.set(row.weights.join("|"), row.weights);
    return [...candidates.values()];
}
function twoWayBootstrap(rows, models, cells, label) {
    const lookup = new Map(rows.map(row => [`${row.algorithm_seed}|${row.cell_key}`, row.delta]));
    const rng = seedrandom(`SCENARIO1-SECONDARY-BOOTSTRAP:${label}:V1`);
    const estimates = [];
    for (let replicate = 0; replicate < 10000; replicate += 1) {
        const sampledModels = models.map(() => models[Math.floor(rng() * models.length)]);
        const sampledCells = cells.map(() => cells[Math.floor(rng() * cells.length)]);
        const values = [];
        for (const model of sampledModels) for (const cell of sampledCells) values.push(lookup.get(`${model}|${cell}`));
        estimates.push(mean(values));
    }
    estimates.sort((left, right) => left - right);
    return {
        mean: mean(rows.map(row => row.delta)),
        low: estimates[Math.floor(estimates.length * 0.025)],
        high: estimates[Math.floor(estimates.length * 0.975)],
    };
}

async function main() {
    if (environmentSeeds.length !== 20 || environmentSeeds.join(",") !== Array.from({ length: 20 }, (_, i) => i + 81).join(",")) {
        throw new Error("Canonical secondary comparison requires exactly fresh seeds 81--100");
    }
    if (!Number.isInteger(transactions) || transactions !== 1600) throw new Error("Canonical workload requires 1600 requests/cell");
    const actors = loadCleanActors();
    console.log(`Scenario 1 secondary protocol-abstraction preflight for ${runId}`);
    console.log(`  CHARON:      ${actors.length} checksum-verified frozen V2.9.4 clean actors`);
    console.log("  ACHERON:     tuned static MAUT relay selection");
    console.log("  LayerZero*:  operator-reconfigured path-selection abstraction, 5-epoch delay");
    console.log(`  zkBridge*:   fixed proof-aware security/reliability profile ${JSON.stringify(ZKBRIDGE_INSPIRED_WEIGHTS)}`);
    console.log("  * These are routing abstractions, not deployments of the production protocols.");
    console.log(`  Fresh secondary seeds: ${environmentSeeds.join(",")}; 3 schedules x 2 relay profiles`);
    console.log(`  Output: ${outputDir}`);
    console.log("  Governance: post-final secondary evidence; cannot modify or merge with V2.9.4 locked-final results");
    if (!shouldRun) {
        console.log("Preflight passed. No workload was executed (add --run).");
        actors.forEach(item => item.agent.dispose());
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite secondary evidence: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const candidates = comparatorCandidates();
    const actorRows = [];
    const baselineRows = [];
    try {
        for (const environmentSeed of environmentSeeds) {
            for (const profile of config.environment.relayProfiles) {
                for (const schedule of config.environment.scheduleFamilies) {
                    const cellKey = `${environmentSeed}|${profile}|${schedule}`;
                    const workload = generateV27Workload(v27, `SCENARIO1-SECONDARY-${cellKey}`, schedule, profile,
                        transactions, config.environment.epochRequests);
                    const baselineResults = [
                        ["ACHERON", simulateV27Policy({ protocol: v27, workload, policyName: "ACHERON",
                            initialWeights: sourceGate.bestStatic.weights })],
                        ["LayerZero-inspired (simulation)", simulateV27Policy({ protocol: actionAlignedV27, workload,
                            policyName: "LayerZero-inspired (simulation)", initialWeights: sourceGate.bestStatic.weights,
                            controllerType: "periodic_governance", delayEpochs: 5, candidates })],
                        ["zkBridge-inspired (simulation)", simulateV27Policy({ protocol: v27, workload,
                            policyName: "zkBridge-inspired (simulation)", initialWeights: ZKBRIDGE_INSPIRED_WEIGHTS })],
                    ];
                    for (const [policy, result] of baselineResults) baselineRows.push({
                        environment_seed: environmentSeed, relay_profile: profile, schedule_family: schedule,
                        cell_key: cellKey, policy, constrained_utility: result.constrainedUtility,
                        p95_e2e_ms: result.p95E2eMs, success_rate: result.successRate,
                        mean_cost_gwei: result.meanCostGwei,
                    });
                    for (const actor of actors) {
                        const result = runFrozenV28ActorEpisode({ config, v27Protocol: v27, sourceGate, workload, agent: actor.agent });
                        actorRows.push({ algorithm_seed: actor.algorithmSeed, environment_seed: environmentSeed,
                            relay_profile: profile, schedule_family: schedule, cell_key: cellKey, policy: "CHARON",
                            constrained_utility: result.constrainedUtility, p95_e2e_ms: result.p95E2eMs,
                            success_rate: result.successRate, mean_cost_gwei: result.meanCostGwei });
                    }
                }
            }
            console.log(`  Secondary seed ${environmentSeed}: complete`);
        }
        const baselineLookup = new Map(baselineRows.map(row => [`${row.policy}|${row.cell_key}`, row]));
        const cells = [...new Set(actorRows.map(row => row.cell_key))];
        const comparisons = {};
        for (const policy of ["ACHERON", "LayerZero-inspired (simulation)", "zkBridge-inspired (simulation)"]) {
            const deltaRows = actorRows.map(row => ({ algorithm_seed: row.algorithm_seed, cell_key: row.cell_key,
                delta: row.constrained_utility - baselineLookup.get(`${policy}|${row.cell_key}`).constrained_utility }));
            comparisons[`CHARON_minus_${policy}`] = twoWayBootstrap(deltaRows, algorithmSeeds, cells, policy);
        }
        const policySummary = ["CHARON", "ACHERON", "LayerZero-inspired (simulation)", "zkBridge-inspired (simulation)"].map(policy => {
            const rows = policy === "CHARON" ? actorRows : baselineRows.filter(row => row.policy === policy);
            return { policy, observations: rows.length,
                mean_constrained_utility: mean(rows.map(row => row.constrained_utility)),
                mean_p95_e2e_ms: mean(rows.map(row => row.p95_e2e_ms)),
                mean_success_rate: mean(rows.map(row => row.success_rate)),
                mean_cost_gwei: mean(rows.map(row => row.mean_cost_gwei)) };
        });
        const report = {
            schemaVersion: 1,
            status: "post-final-secondary-protocol-abstraction-comparison",
            canonicalForPrimaryClaim: false,
            charonActors: algorithmSeeds,
            environmentSeeds,
            workloadCells: cells.length,
            policies: {
                CHARON: "checksum-verified frozen V2.9.4 actor; deterministic autonomous action",
                ACHERON: "tuned static MAUT baseline",
                LayerZero: "operator-reconfigured routing abstraction with the same causal optimizer and five-epoch activation delay; excludes DVN/executor/protocol lifecycle",
                zkBridge: "fixed security/reliability-weighted routing abstraction; excludes proof generation/verification and protocol lifecycle",
            },
            policySummary,
            pairedTwoWayBootstrap95: comparisons,
            limitation: "LayerZero and zkBridge results are controlled routing abstractions on the common simulator. They are not empirical performance measurements of production LayerZero or zkBridge.",
            lockedFinalEvidenceModified: false,
        };
        csv(path.join(outputDir, "charon-cell-results.csv"), actorRows);
        csv(path.join(outputDir, "baseline-cell-results.csv"), baselineRows);
        csv(path.join(outputDir, "policy-summary.csv"), policySummary);
        fs.writeFileSync(path.join(outputDir, "report.json"), JSON.stringify(report, null, 2));
        writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "scenario1_secondary_protocol_abstractions",
            seed: "81-100", config: { runId, transactions, algorithmSeeds, environmentSeeds,
                provenance: "SYNTHETIC_COMMON_WORKLOAD_AND_PROTOCOL_ABSTRACTIONS",
                frozenFinalEvidenceModified: false },
            files: ["charon-cell-results.csv", "baseline-cell-results.csv", "policy-summary.csv", "report.json"] });
        console.log(`Secondary protocol-abstraction evidence written to ${outputDir}`);
        for (const [label, value] of Object.entries(comparisons)) {
            console.log(`  ${label}: ${value.mean.toFixed(6)} (95% [${value.low.toFixed(6)}, ${value.high.toFixed(6)}])`);
        }
    } finally {
        actors.forEach(item => item.agent.dispose());
    }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
