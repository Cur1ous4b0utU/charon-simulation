#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { runFrozenV28ActorEpisode } = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "post-final-centered-five-mechanism-ablation-evaluation-v1.json");
const METRICS = ["constrainedUtility", "aggregateOperationalViolation", "costBudgetOvershoot",
    "riskBudgetExcess", "meanLatencyViolation", "meanCostViolation", "meanLoadViolation",
    "successRate", "failureRate", "unservedRate", "p95E2eMs"];

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const escape = value => {
        const text = Array.isArray(value) || (value && typeof value === "object")
            ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function atomicJson(file, value) {
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
    fs.renameSync(temporary, file);
}
function actorSha256(flatActor) {
    return crypto.createHash("sha256").update(Buffer.from(Float64Array.from(flatActor).buffer)).digest("hex");
}
function agentOptions(runtime, seed) {
    const t = runtime.training;
    return { seed, stateSize: runtime.environment.stateDimension,
        actionDimension: runtime.action.stochasticDimension,
        actorHiddenUnits: t.actorHiddenUnits, criticHiddenUnits: t.criticHiddenUnits,
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: t.batchSize,
        replayCapacity: t.replayCapacity, warmupTransitions: t.replayWarmupTransitions,
        targetPolyakTau: t.targetPolyakTau, automaticEntropyTuning: t.automaticEntropyTuning,
        initialAlpha: t.initialTemperatureAlpha, targetEntropy: t.targetEntropy,
        alphaLearningRate: t.alphaLearningRate, logStdMin: t.logStdBounds[0],
        logStdMax: t.logStdBounds[1] };
}
function twoWayBootstrap(rows, modelRoles, replicates, label) {
    const cells = [...new Set(rows.map(row => row.cell_key))].sort();
    const lookup = new Map(rows.map(row => [`${row.model_role}|${row.cell_key}`, row.delta]));
    const rng = seedrandom(`CENTERED-FIVE-MECHANISM-ABLATION:${label}:V1`); const estimates = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        const sampledModels = modelRoles.map(() => modelRoles[Math.floor(rng() * modelRoles.length)]);
        const sampledCells = cells.map(() => cells[Math.floor(rng() * cells.length)]); const values = [];
        for (const model of sampledModels) for (const cell of sampledCells) {
            const value = lookup.get(`${model}|${cell}`);
            if (!Number.isFinite(value)) throw new Error(`Missing paired ablation cell ${model}/${cell}`);
            values.push(value);
        }
        estimates.push(mean(values));
    }
    estimates.sort((left, right) => left - right);
    return { mean: mean(rows.map(row => row.delta)), low: estimates[Math.floor(replicates * 0.025)],
        high: estimates[Math.floor(replicates * 0.975)], models: modelRoles.length,
        cells: cells.length, bootstrapReplicates: replicates };
}
function validateConfig(config, runtime, smoke, evaluationSeeds) {
    if (config.protocolVersion !== "post-final-centered-five-mechanism-ablation-evaluation-v1"
        || config.governance?.developmentOnly !== true || config.governance?.postFinalNoRetuning !== true
        || config.governance?.commonRandomNumbers !== true || config.governance?.oldEvidenceModified !== false) {
        throw new Error("Unexpected mechanism-ablation governance config");
    }
    const runtimeFile = path.resolve(ROOT, config.sourceRuntimeConfig);
    const noDaggerConfig = path.resolve(ROOT, config.noDaggerTrainingConfig);
    if (sha256File(runtimeFile) !== config.sourceRuntimeConfigSha256
        || sha256File(noDaggerConfig) !== config.noDaggerTrainingConfigSha256) {
        throw new Error("Mechanism-ablation source-config checksum mismatch");
    }
    if (runtime.action?.mappingId !== "centered_five" || runtime.action.stochasticDimension !== 5
        || runtime.environment.stateDimension !== 26 || runtime.training.actorHiddenUnits.join(",") !== "128,128") {
        throw new Error("Mechanism ablation requires the frozen centered-five 26-128-128-10 architecture");
    }
    const expectedCentral = [661,662,663,664,665]; const expectedNoDagger = [1051,1052,1053,1054,1055];
    const expectedEvaluation = [1061,1062,1063,1064,1065,1066,1067,1068,1069,1070];
    if (config.centralAlgorithmSeeds.join(",") !== expectedCentral.join(",")
        || config.noDaggerAlgorithmSeeds.join(",") !== expectedNoDagger.join(",")
        || (!smoke && evaluationSeeds.join(",") !== expectedEvaluation.join(","))) {
        throw new Error("Mechanism-ablation seed firewall changed");
    }
    const forbidden = new Set([...(config.governance.lockedValidationSeeds ?? []),
        ...(config.governance.lockedFinalSeeds ?? [])]);
    if (evaluationSeeds.some(seed => forbidden.has(seed))) throw new Error("Validation/final seed leakage");
    for (const item of Object.values(config.reusedEvidence)) {
        const file = path.resolve(ROOT, item.file);
        if (!fs.existsSync(file) || sha256File(file) !== item.sha256) {
            throw new Error(`Reused evidence checksum mismatch: ${item.file}`);
        }
    }
}
function loadModels(config, runtime, smoke, noDaggerTrainingDirectory) {
    const models = []; const count = smoke ? 1 : config.centralAlgorithmSeeds.length;
    for (let index = 0; index < count; index++) {
        const role = index + 1;
        for (const variant of config.variants) {
            const seed = variant.source === "no_dagger"
                ? config.noDaggerAlgorithmSeeds[index] : config.centralAlgorithmSeeds[index];
            const root = variant.source === "no_dagger"
                ? noDaggerTrainingDirectory : config.centralTrainingDirectory;
            const file = path.resolve(ROOT, root, `algorithm-seed-${seed}`, variant.file);
            if (!fs.existsSync(file)) throw new Error(`Missing ${variant.id} actor: ${file}`);
            const model = readJson(file);
            if (model.algorithmSeed !== seed || model.flatActor?.length !== 21258
                || model.actorShapes?.at(-2)?.join(",") !== "128,10"
                || model.actorShapes?.at(-1)?.join(",") !== "10") {
                throw new Error(`Invalid centered-five actor artifact: ${file}`);
            }
            if (model.actorSha256 && actorSha256(model.flatActor) !== model.actorSha256) {
                throw new Error(`Actor payload checksum mismatch: ${file}`);
            }
            if (variant.source === "no_dagger") {
                const complete = readJson(path.join(path.dirname(file), "complete.json"));
                if (model.protocolVersion !== "post-final-centered-five-mechanism-ablation-no-dagger-v1"
                    || model.trainingBudget?.daggerRounds !== 0 || complete.nonFinite !== false
                    || complete.validationSeedsTouched !== false || complete.finalSeedsTouched !== false) {
                    throw new Error(`No-DAgger provenance mismatch: ${file}`);
                }
            } else if (model.protocolVersion !== "post-final-centered-five-dagger-sac-development-v1") {
                throw new Error(`Central source protocol mismatch: ${file}`);
            }
            const agent = new SACResidualAgentV28(agentOptions(runtime,
                `CENTERED-FIVE-ABLATION:${variant.id}:${seed}`));
            agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
            models.push({ role, variant, seed, file, fileSha256: sha256File(file), agent });
        }
    }
    return models;
}
function metricRow(result) {
    const output = {};
    for (const metric of METRICS) {
        const value = Number(result[metric]);
        if (!Number.isFinite(value)) throw new Error(`Non-finite ${metric}`);
        output[metric] = value;
    }
    return output;
}

async function main() {
    const configPath = path.resolve(argValue("config", DEFAULT_CONFIG));
    const config = readJson(configPath);
    const runtime = loadProtocolConfig(path.resolve(ROOT, config.sourceRuntimeConfig), ROOT);
    const v27 = readJson(path.resolve(ROOT, runtime.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, runtime.sourcePassedGate));
    const shouldRun = process.argv.includes("--run"); const smoke = process.argv.includes("--smoke");
    const resume = process.argv.includes("--resume");
    const evaluationSeeds = smoke ? [config.environmentSeeds[0]] : config.environmentSeeds;
    const transactions = smoke ? 200 : config.transactions;
    const epochRequests = smoke ? 50 : config.epochRequests;
    const bootstrapReplicates = smoke ? 200 : config.bootstrapReplicates;
    const runId = String(argValue("run-id", smoke ? config.outputDefaults.smokeRunId : config.outputDefaults.runId));
    const outputDir = path.resolve(argValue("output-dir",
        path.join(ROOT, "evidence", config.outputDefaults.folder, runId)));
    validateConfig(config, runtime, smoke, evaluationSeeds);
    const noDaggerTrainingDirectory = argValue("no-dagger-training-dir", config.noDaggerTrainingDirectory);
    const models = loadModels(config, runtime, smoke, noDaggerTrainingDirectory); const rows = [];
    console.log("CHARON centered-five central-learning mechanism ablation preflight");
    console.log(`  Variants: ${config.variants.map(item => item.label).join("; ")}`);
    console.log(`  Model roles: ${smoke ? 1 : config.centralAlgorithmSeeds.length}; fresh evaluation seeds: ${evaluationSeeds.join(",")}`);
    console.log(`  Workload: ${transactions} requests x ${runtime.environment.scheduleFamilies.length} schedules x ${runtime.environment.relayProfiles.length} profiles`);
    console.log("  Reuse: federation, gate/no-gate and aggregation-operator evidence are checksum-locked; not rerun here");
    console.log(`  Output: ${outputDir}`);
    console.log("  Governance: development-only; validation 901--920 and final 921--940 remain untouched");
    if (!shouldRun) {
        models.forEach(item => item.agent.dispose());
        console.log("Preflight passed. No evaluation was run (add --run)."); return;
    }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume`);
    fs.mkdirSync(outputDir, { recursive: true });
    try {
        for (const environmentSeed of evaluationSeeds) {
            const checkpoint = path.join(outputDir, `environment-seed-${environmentSeed}.json`);
            if (fs.existsSync(checkpoint)) {
                const saved = readJson(checkpoint);
                if (saved.protocolVersion !== config.protocolVersion || saved.environmentSeed !== environmentSeed
                    || saved.configSha256 !== sha256File(configPath) || !saved.rows?.length) {
                    throw new Error(`Invalid resume checkpoint ${checkpoint}`);
                }
                rows.push(...saved.rows); console.log(`  Environment seed ${environmentSeed}: already checkpointed`); continue;
            }
            const seedRows = [];
            for (const schedule of runtime.environment.scheduleFamilies) for (const profile of runtime.environment.relayProfiles) {
                const workload = generateV27Workload(v27,
                    `CENTERED-FIVE-MECHANISM-ABLATION:${environmentSeed}:${schedule}:${profile}`,
                    schedule, profile, transactions, epochRequests);
                const cellKey = `${environmentSeed}|${schedule}|${profile}`;
                for (const item of models) {
                    const result = runFrozenV28ActorEpisode({ config: runtime, v27Protocol: v27,
                        sourceGate, workload, agent: item.agent });
                    seedRows.push({ variant: item.variant.id, variant_label: item.variant.label,
                        model_role: item.role, algorithm_seed: item.seed, environment_seed: environmentSeed,
                        schedule_family: schedule, relay_profile: profile, cell_key: cellKey,
                        workload_seed: workload.seed, actor_sha256: item.fileSha256,
                        transactions, ...metricRow(result) });
                }
            }
            atomicJson(checkpoint, { schemaVersion: 1, protocolVersion: config.protocolVersion,
                configSha256: sha256File(configPath), environmentSeed, rows: seedRows,
                validationSeedsTouched: false, finalSeedsTouched: false });
            rows.push(...seedRows); console.log(`  Environment seed ${environmentSeed}: complete`);
        }
        const reference = config.referenceVariant;
        const lookup = new Map(rows.filter(row => row.variant === reference)
            .map(row => [`${row.model_role}|${row.cell_key}`, row]));
        const deltas = rows.filter(row => row.variant !== reference).map(row => {
            const base = lookup.get(`${row.model_role}|${row.cell_key}`);
            if (!base) throw new Error(`Missing reference for role ${row.model_role}/${row.cell_key}`);
            return { variant: row.variant, variant_label: row.variant_label, model_role: row.model_role,
                algorithm_seed: row.algorithm_seed, environment_seed: row.environment_seed,
                schedule_family: row.schedule_family, relay_profile: row.relay_profile, cell_key: row.cell_key,
                delta: row.constrainedUtility - base.constrainedUtility,
                violation_delta: row.aggregateOperationalViolation - base.aggregateOperationalViolation };
        });
        const modelRoles = [...new Set(rows.map(row => row.model_role))].sort((a, b) => a - b);
        const contrasts = config.variants.filter(item => item.id !== reference).map(item => ({
            variant: item.id, label: item.label,
            estimand: "J_variant - J_BC+DAgger+SAC",
            ...twoWayBootstrap(deltas.filter(row => row.variant === item.id), modelRoles,
                bootstrapReplicates, item.id),
            meanViolationDelta: mean(deltas.filter(row => row.variant === item.id)
                .map(row => row.violation_delta))
        }));
        const federationReport = readJson(path.resolve(ROOT, config.reusedEvidence.federation.file));
        const gateReport = readJson(path.resolve(ROOT, config.reusedEvidence.empiricalSafetyGate.file));
        const operatorGate = readJson(path.resolve(ROOT, config.reusedEvidence.aggregationOperator.file));
        const summary = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
            canonical: !smoke, status: "development-only-mechanism-analysis-no-retuning",
            referenceVariant: reference, observations: rows.length,
            centralLearningContrasts: contrasts,
            reusedEvidence: {
                federationMinusCentralized: federationReport.pairedTwoWayBootstrap95
                    ["reference:CHARON-minus-paired_centralized_initialization"],
                empiricalGateMinusNoGate: {
                    meanUtilityDelta: gateReport.meanUtilityDeltaGateMinusNoGate,
                    meanViolationDelta: gateReport.meanViolationDeltaGateMinusNoGate,
                    harmfulAcceptanceRate: gateReport.harmfulAcceptanceRate,
                    evidencePhase: gateReport.evaluationPhase
                },
                aggregationOperatorDiagnostic: {
                    canonical: operatorGate.canonical,
                    diagnosticSeeds: operatorGate.diagnosticSeeds,
                    candidates: operatorGate.candidates
                }
            },
            interpretation: {
                noDagger: "single-factor removal; causal demonstrations and BC are retained",
                noSac: "episode-0 BC+DAgger checkpoint; no SAC fine-tuning",
                federation: "reused paired current centered-five evidence; federation is not assumed to increase nominal utility",
                aggregation: "single-seed operator diagnostic only; clipped FedAvg is not a full end-to-end FedAvg ablation",
                empiricalGate: "reused same-actor counterfactual; empirical risk/utility trade-off, not a formal safety guarantee"
            },
            decision: "CENTERED_FIVE_MECHANISM_ABLATION_RESULTS_REPORTABLE",
            validationSeedsTouched: false, finalSeedsTouched: false };
        csv(path.join(outputDir, "cells.csv"), rows);
        csv(path.join(outputDir, "paired-deltas.csv"), deltas);
        atomicJson(path.join(outputDir, "summary.json"), summary);
        writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "centered_five_mechanism_ablation",
            seed: evaluationSeeds.join("-"), config: { runId, smoke, configSha256: sha256File(configPath),
                validationSeedsTouched: false, finalSeedsTouched: false },
            files: ["cells.csv", "paired-deltas.csv", "summary.json"] });
        console.log(`Centered-five mechanism-ablation evidence written to ${outputDir}`);
        for (const result of contrasts) console.log(`  ${result.label}: ${result.mean.toFixed(6)} [${result.low.toFixed(6)}, ${result.high.toFixed(6)}]`);
        console.log(`  Decision: ${summary.decision}`);
    } finally { models.forEach(item => item.agent.dispose()); }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
