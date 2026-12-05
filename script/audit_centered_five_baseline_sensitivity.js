#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload, simulateV27Policy } = require("./lib/v27-governance-gate0");
const { protocolWithActionRate, runFrozenV28ActorEpisode } = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "centered-five-baseline-sensitivity-closure-v1.json");
const METRICS = ["constrainedUtility", "meanBaseUtility", "aggregateOperationalViolation",
    "costBudgetOvershoot", "riskBudgetExcess", "meanLatencyViolation", "meanCostViolation",
    "meanLoadViolation", "meanReliabilityShortfall", "meanSecurityShortfall", "latencyViolationRate",
    "costViolationRate", "loadViolationRate", "reliabilityShortfallRate", "securityShortfallRate",
    "successRate", "failureRate", "unservedRate", "meanCostGwei", "meanE2eMs", "p50E2eMs",
    "p95E2eMs", "p99E2eMs", "maxE2eMs"];
const ATTRIBUTE_FIELDS = Object.freeze({
    security: ["meanSecurityShortfall", "securityShortfallRate"],
    latency: ["meanLatencyViolation", "latencyViolationRate", "meanE2eMs", "p50E2eMs", "p95E2eMs", "p99E2eMs", "maxE2eMs"],
    cost: ["meanCostViolation", "costViolationRate", "meanCostGwei", "costBudgetOvershoot"],
    load: ["meanLoadViolation", "loadViolationRate", "unservedRate"],
    reliability: ["meanReliabilityShortfall", "reliabilityShortfallRate", "successRate", "failureRate", "riskBudgetExcess"]
});

function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function readJsonLines(file) { return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse); }
function atomicJson(file, value) {
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
    fs.renameSync(temporary, file);
}
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const escape = value => { const text = Array.isArray(value) || (value && typeof value === "object")
        ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function metricFields(result) {
    const fields = Object.fromEntries(METRICS.map(metric => [metric, Number(result[metric])]));
    if (!Object.values(fields).every(Number.isFinite)) throw new Error("Non-finite endpoint metric");
    return fields;
}
function agentOptions(runtime, architecture, seed) {
    const t = runtime.training;
    return { seed, stateSize: runtime.environment.stateDimension,
        actionDimension: runtime.action.stochasticDimension,
        actorHiddenUnits: architecture.slice(1, -1), criticHiddenUnits: architecture.slice(1, -1),
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: t.batchSize, replayCapacity: t.replayCapacity,
        warmupTransitions: t.replayWarmupTransitions, targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning, initialAlpha: t.initialTemperatureAlpha,
        targetEntropy: t.targetEntropy, alphaLearningRate: t.alphaLearningRate,
        logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] };
}
function loadActorPairs(config, runtime, trainingRoot) {
    return config.algorithmSeeds.map((algorithmSeed, index) => {
        const directory = path.join(trainingRoot, `algorithm-seed-${algorithmSeed}`);
        const frozenFile = path.join(directory, "frozen-actor.json");
        const centralizedFile = path.join(directory, "centralized-initialization-actor.json");
        const expected = config.artifactSha256[String(algorithmSeed)];
        if (!expected || sha256File(frozenFile) !== expected.frozen
            || sha256File(centralizedFile) !== expected.centralized) {
            throw new Error(`Frozen artifact checksum mismatch for seed ${algorithmSeed}`);
        }
        const frozen = readJson(frozenFile); const centralized = readJson(centralizedFile);
        const initializationSeed = config.pairedInitializationSeeds[index];
        if (frozen.algorithmSeed !== algorithmSeed || frozen.initializationAlgorithmSeed !== initializationSeed
            || frozen.actionSemantics?.mappingId !== "centered_five"
            || frozen.actorParameterCount !== 21258 || frozen.actorArchitecture?.join(",") !== "26,128,128,10"
            || centralized.algorithmSeed !== algorithmSeed || centralized.initializationAlgorithmSeed !== initializationSeed
            || centralized.actorShapes?.at(-1)?.join(",") !== "10") {
            throw new Error(`Centered-five actor-pair invariant failed for seed ${algorithmSeed}`);
        }
        const federatedAgent = new SACResidualAgentV28(agentOptions(runtime, frozen.actorArchitecture,
            `CENTERED-CLOSURE:FEDERATED:${algorithmSeed}`));
        const centralizedAgent = new SACResidualAgentV28(agentOptions(runtime, frozen.actorArchitecture,
            `CENTERED-CLOSURE:CENTRALIZED:${algorithmSeed}`));
        federatedAgent.restoreActorParameters(Float64Array.from(frozen.flatActor), frozen.actorShapes);
        centralizedAgent.restoreActorParameters(Float64Array.from(centralized.flatActor), centralized.actorShapes);
        return { algorithmSeed, initializationSeed, federatedAgent, centralizedAgent,
            frozenHash: expected.frozen, centralizedHash: expected.centralized };
    });
}
function comparatorCandidates(root, runtime, sourceGate, v27) {
    const rows = readJsonLines(path.join(path.dirname(path.resolve(root, runtime.sourcePassedGate)),
        "static-tuning-checkpoint.jsonl")).sort((a, b) => b.meanConstrainedUtility - a.meanConstrainedUtility);
    const unique = new Map();
    for (const row of rows.slice(0, v27.governance.candidateShortlist)) unique.set(row.weights.join("|"), row.weights);
    unique.set(sourceGate.bestStatic.weights.join("|"), sourceGate.bestStatic.weights);
    for (const row of sourceGate.regimeOptima) unique.set(row.weights.join("|"), row.weights);
    return [...unique.values()];
}
function protocolFor(v27, config, profile) {
    const protocol = structuredClone(v27);
    protocol.governance.onlineMirrorDescentEta = config.onlineMirrorDescentEta;
    if (profile.componentWeights) protocol.evaluation.componentWeights = { ...profile.componentWeights };
    const total = Object.values(protocol.evaluation.componentWeights).reduce((sum, value) => sum + value, 0);
    if (Math.abs(total - 1) > 1e-9) throw new Error(`Objective profile ${profile.id} does not sum to one`);
    if (profile.terminalPenaltyScale) for (const key of Object.keys(protocol.evaluation.terminalPenalties)) {
        protocol.evaluation.terminalPenalties[key] *= profile.terminalPenaltyScale;
    }
    return protocol;
}
function twoWayBootstrap(deltaRows, modelSeeds, replicates, label) {
    const cells = [...new Set(deltaRows.map(row => row.cell_key))];
    const lookup = new Map(deltaRows.map(row => [`${row.algorithm_seed}|${row.cell_key}`, row.delta]));
    const rng = seedrandom(`CENTERED-FIVE-CLOSURE-BOOTSTRAP:${label}:V1`); const estimates = [];
    for (let r = 0; r < replicates; r++) {
        const models = modelSeeds.map(() => modelSeeds[Math.floor(rng() * modelSeeds.length)]);
        const sampledCells = cells.map(() => cells[Math.floor(rng() * cells.length)]); const values = [];
        for (const model of models) for (const cell of sampledCells) {
            const value = lookup.get(`${model}|${cell}`);
            if (!Number.isFinite(value)) throw new Error(`Missing paired value ${model}/${cell}`);
            values.push(value);
        }
        estimates.push(mean(values));
    }
    estimates.sort((a, b) => a - b);
    return { mean: mean(deltaRows.map(row => row.delta)), low: estimates[Math.floor(replicates * 0.025)],
        high: estimates[Math.floor(replicates * 0.975)], models: modelSeeds.length, cells: cells.length };
}
function longAttributeRows(rows) {
    return rows.flatMap(row => Object.entries(ATTRIBUTE_FIELDS).flatMap(([attribute, fields]) =>
        fields.map(metric => ({
            algorithm_seed: row.algorithm_seed, environment_seed: row.environment_seed,
            relay_profile: row.relay_profile, schedule_family: row.schedule_family,
            cell_key: row.cell_key, objective_profile: row.objective_profile,
            policy: row.policy, attribute, metric, value: row[metric]
        }))));
}
function policySummary(rows) {
    const groups = new Map();
    for (const row of rows) {
        const key = `${row.objective_profile}|${row.policy}`;
        if (!groups.has(key)) groups.set(key, []); groups.get(key).push(row);
    }
    return [...groups.entries()].map(([key, selected]) => {
        const [objective_profile, policy] = key.split("|");
        return { objective_profile, policy, observations: selected.length,
            ...Object.fromEntries(METRICS.map(metric => [`mean_${metric}`, mean(selected.map(row => row[metric]))])) };
    });
}
function pairedDeltas(rows, config) {
    const output = [];
    for (const profile of config.objectiveProfiles) {
        const selected = rows.filter(row => row.objective_profile === profile.id);
        const charon = selected.filter(row => row.policy === "CHARON");
        for (const comparator of config.comparators) {
            const candidates = selected.filter(row => row.policy === comparator);
            const byPair = new Map(candidates.map(row => [comparator === "paired_centralized_initialization"
                ? `${row.algorithm_seed}|${row.cell_key}` : row.cell_key, row]));
            for (const row of charon) {
                const reference = byPair.get(comparator === "paired_centralized_initialization"
                    ? `${row.algorithm_seed}|${row.cell_key}` : row.cell_key);
                if (!reference) throw new Error(`Missing comparator ${comparator} for ${row.algorithm_seed}/${row.cell_key}`);
                output.push({ objective_profile: profile.id, comparator, algorithm_seed: row.algorithm_seed,
                    environment_seed: row.environment_seed, relay_profile: row.relay_profile,
                    schedule_family: row.schedule_family, cell_key: row.cell_key,
                    ...Object.fromEntries(METRICS.map(metric => [`delta_${metric}`, row[metric] - reference[metric]])) });
            }
        }
    }
    return output;
}
function deltaSummary(rows) {
    const groups = new Map();
    for (const row of rows) {
        const key = `${row.objective_profile}|${row.comparator}`;
        if (!groups.has(key)) groups.set(key, []); groups.get(key).push(row);
    }
    return [...groups.entries()].map(([key, selected]) => {
        const [objective_profile, comparator] = key.split("|");
        return { objective_profile, comparator, observations: selected.length,
            ...Object.fromEntries(METRICS.map(metric => [`mean_delta_${metric}`,
                mean(selected.map(row => row[`delta_${metric}`]))])) };
    });
}
function validateConfig(config, runtime, smoke, environmentSeeds, configPath) {
    if (config.protocolVersion !== "centered-five-baseline-sensitivity-closure-v1"
        || runtime.protocolVersion !== "post-final-centered-five-geometric-median-federated-pilot-v1") {
        throw new Error("Unexpected centered-five closure protocol");
    }
    const runtimeConfigPath = path.resolve(ROOT, config.sourceRuntimeConfig);
    if (sha256File(runtimeConfigPath) !== config.sourceRuntimeConfigSha256) {
        throw new Error("Centered-five source runtime config checksum mismatch");
    }
    const expectedAlgorithms = Array.from({ length: 10 }, (_, i) => 801 + i);
    const expectedEnvironments = Array.from({ length: 10 }, (_, i) => 891 + i);
    if (config.algorithmSeeds.join(",") !== expectedAlgorithms.join(",")
        || (!smoke && environmentSeeds.join(",") !== expectedEnvironments.join(","))) {
        throw new Error("Centered-five closure seed roles changed");
    }
    const forbidden = new Set([...config.governance.lockedValidationSeeds, ...config.governance.lockedFinalSeeds]);
    if (environmentSeeds.some(seed => forbidden.has(seed)) || config.governance.oldClosureEvidenceModified !== false
        || config.governance.postDevelopmentNoRetuning !== true || config.governance.commonRandomNumbers !== true
        || runtime.action.mappingId !== "centered_five" || runtime.action.maximumCoordinateDeltaPerEpoch !== 4) {
        throw new Error("Centered-five closure governance invariant failed");
    }
    const gateFile = path.resolve(ROOT, config.sourceDevelopmentGate);
    const gate = readJson(gateFile);
    if (sha256File(gateFile) !== config.sourceDevelopmentGateSha256
        || gate.decision !== "ADVANCE_TO_CENTERED_FIVE_GEOMETRIC_MEDIAN_ENSEMBLE_REVIEW") {
        throw new Error("Centered-five development gate provenance mismatch");
    }
    const indexFile = path.resolve(ROOT, config.trainingIndex); const index = readJson(indexFile);
    if (sha256File(indexFile) !== config.trainingIndexSha256 || index.completedModels !== 10
        || index.federationSeeds.join(",") !== expectedAlgorithms.join(",")) {
        throw new Error("Centered-five training index provenance mismatch");
    }
    if (!path.isAbsolute(configPath)) throw new Error("Closure config path must resolve absolutely");
}

async function main() {
    const configPath = path.resolve(argValue("config", DEFAULT_CONFIG));
    const config = readJson(configPath); const runtime = loadProtocolConfig(path.resolve(ROOT, config.sourceRuntimeConfig), ROOT);
    const v27 = readJson(path.resolve(ROOT, runtime.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, runtime.sourcePassedGate));
    const smoke = process.argv.includes("--smoke"); const shouldRun = process.argv.includes("--run");
    const resume = process.argv.includes("--resume");
    const runId = String(argValue("run-id", smoke ? config.outputDefaults.smokeRunId : config.outputDefaults.runId));
    const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", config.outputDefaults.folder, runId)));
    const environmentSeeds = smoke ? [config.environmentSeeds[0]] : config.environmentSeeds;
    const transactions = smoke ? 200 : config.transactions;
    const epochRequests = smoke ? 50 : config.epochRequests;
    const bootstrapReplicates = smoke ? 200 : config.bootstrapReplicates;
    validateConfig(config, runtime, smoke, environmentSeeds, configPath);
    const pairs = loadActorPairs(config, runtime, path.resolve(ROOT, config.trainingDirectory));
    const candidates = comparatorCandidates(ROOT, runtime, sourceGate, v27); const started = process.hrtime.bigint();
    console.log("CHARON centered-five baseline/sensitivity closure preflight");
    console.log(`  Frozen actors: ${config.algorithmSeeds.join(",")} (federated + paired centralized checksums verified)`);
    console.log(`  Fresh diagnostic seeds: ${environmentSeeds.join(",")}`);
    console.log(`  Profiles: ${config.objectiveProfiles.map(profile => profile.id).join(", ")}`);
    console.log(`  Comparators: ${config.comparators.join(", ")}`);
    console.log(`  Workload: ${transactions} requests/cell; common random numbers; one-epoch action activation; +/-4 rate envelope`);
    console.log(`  Output: ${outputDir}`);
    console.log("  Governance: validation 901--920 and final 921--940 remain locked; previous closure evidence is untouched");
    if (!shouldRun) {
        console.log("Preflight passed. No simulation was run (add --run; use --smoke first).");
        pairs.forEach(pair => { pair.federatedAgent.dispose(); pair.centralizedAgent.dispose(); }); return;
    }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume`);
    fs.mkdirSync(outputDir, { recursive: true }); const rows = [];
    try {
        for (const environmentSeed of environmentSeeds) {
            const checkpoint = path.join(outputDir, `seed-${environmentSeed}.json`);
            if (fs.existsSync(checkpoint)) {
                const saved = readJson(checkpoint);
                if (saved.protocolVersion !== config.protocolVersion || saved.environmentSeed !== environmentSeed
                    || saved.configSha256 !== sha256File(configPath) || !saved.rows?.length
                    || !saved.rows.every(row => METRICS.every(metric => Number.isFinite(row[metric])))) {
                    throw new Error(`Invalid checkpoint ${checkpoint}`);
                }
                rows.push(...saved.rows); console.log(`  Seed ${environmentSeed}: already checkpointed`); continue;
            }
            const seedRows = [];
            for (const relayProfile of runtime.environment.relayProfiles) for (const schedule of runtime.environment.scheduleFamilies) {
                const cellKey = `${environmentSeed}|${relayProfile}|${schedule}`;
                const workload = generateV27Workload(v27, `CENTERED-CLOSURE-${cellKey}`, schedule, relayProfile,
                    transactions, epochRequests);
                for (const objective of config.objectiveProfiles) {
                    const protocol = protocolFor(v27, config, objective);
                    const aligned = protocolWithActionRate(protocol, runtime.action.maximumCoordinateDeltaPerEpoch);
                    const baselineResults = [
                        ["retuned_static", simulateV27Policy({ protocol, workload, policyName: "retuned_static",
                            initialWeights: sourceGate.bestStatic.weights })],
                        ["causal_mpc", simulateV27Policy({ protocol: aligned, workload, policyName: "causal_mpc",
                            initialWeights: sourceGate.bestStatic.weights, controllerType: "causal_mpc", candidates })],
                        ["online_mirror_descent", simulateV27Policy({ protocol: aligned, workload,
                            policyName: "online_mirror_descent", initialWeights: sourceGate.bestStatic.weights,
                            controllerType: "online_mirror_descent" })],
                        ["periodic_dao_delay_5", simulateV27Policy({ protocol: aligned, workload,
                            policyName: "periodic_dao_delay_5", initialWeights: sourceGate.bestStatic.weights,
                            controllerType: "periodic_governance", delayEpochs: 5, candidates })],
                        ["event_dao_delay_5", simulateV27Policy({ protocol: aligned, workload,
                            policyName: "event_dao_delay_5", initialWeights: sourceGate.bestStatic.weights,
                            controllerType: "event_governance", delayEpochs: 5, candidates })]
                    ];
                    for (const [policy, result] of baselineResults) seedRows.push({ algorithm_seed: 0,
                        initialization_seed: 0, environment_seed: environmentSeed, relay_profile: relayProfile,
                        schedule_family: schedule, cell_key: cellKey, objective_profile: objective.id, policy,
                        ...metricFields(result) });
                    for (const pair of pairs) {
                        const federated = runFrozenV28ActorEpisode({ config: runtime, v27Protocol: protocol,
                            sourceGate, workload, agent: pair.federatedAgent });
                        const centralized = runFrozenV28ActorEpisode({ config: runtime, v27Protocol: protocol,
                            sourceGate, workload, agent: pair.centralizedAgent });
                        seedRows.push({ algorithm_seed: pair.algorithmSeed, initialization_seed: pair.initializationSeed,
                            environment_seed: environmentSeed, relay_profile: relayProfile, schedule_family: schedule,
                            cell_key: cellKey, objective_profile: objective.id, policy: "CHARON", ...metricFields(federated) });
                        seedRows.push({ algorithm_seed: pair.algorithmSeed, initialization_seed: pair.initializationSeed,
                            environment_seed: environmentSeed, relay_profile: relayProfile, schedule_family: schedule,
                            cell_key: cellKey, objective_profile: objective.id,
                            policy: "paired_centralized_initialization", ...metricFields(centralized) });
                    }
                }
            }
            atomicJson(checkpoint, { schemaVersion: 1, protocolVersion: config.protocolVersion,
                configSha256: sha256File(configPath), environmentSeed, rows: seedRows });
            rows.push(...seedRows); console.log(`  Seed ${environmentSeed}: complete`);
        }
        const summary = policySummary(rows); const deltas = pairedDeltas(rows, config); const deltaMeans = deltaSummary(deltas);
        const comparisons = {};
        for (const profile of config.objectiveProfiles) for (const comparator of config.comparators) {
            const selected = deltas.filter(row => row.objective_profile === profile.id && row.comparator === comparator)
                .map(row => ({ algorithm_seed: row.algorithm_seed, cell_key: row.cell_key,
                    delta: row.delta_constrainedUtility }));
            comparisons[`${profile.id}:CHARON-minus-${comparator}`] = twoWayBootstrap(selected,
                config.algorithmSeeds, bootstrapReplicates, `${profile.id}:${comparator}`);
        }
        const report = { schemaVersion: 1, protocolVersion: config.protocolVersion,
            runId, status: "isolated-centered-five-post-development-diagnostic", canonical: !smoke,
            smoke, transactions, epochRequests, bootstrapReplicates,
            counts: { completedSeeds: environmentSeeds.length, cellRows: rows.length,
                attributeRows: longAttributeRows(rows).length, pairedDeltaRows: deltas.length },
            frozenActors: config.algorithmSeeds, pairedInitializationSeeds: config.pairedInitializationSeeds,
            environmentSeeds, objectiveProfiles: config.objectiveProfiles, comparators: config.comparators,
            policies: {
                CHARON: "checksum-locked centered-five geometric-median federated actors 801--810",
                retuned_static: "previously retuned static vector, frozen before these coefficient-sensitivity seeds",
                causal_mpc: "same causal telemetry, one-epoch activation, and rate envelope",
                online_mirror_descent: "same causal telemetry, one-epoch activation, and rate envelope",
                periodic_dao_delay_5: "causal optimizer plus declared five-epoch governance delay",
                event_dao_delay_5: "event-triggered causal optimizer plus declared five-epoch governance delay",
                paired_centralized_initialization: "exact checksum-locked centralized initializer paired by algorithm seed"
            },
            commonRandomNumbers: true, activationAndRateAlignment: config.governance.sameActivationDelay,
            maximumCoordinateDeltaPerEpoch: config.governance.sameMaximumCoordinateDeltaPerEpoch,
            detailedMetrics: METRICS, attributeFields: ATTRIBUTE_FIELDS,
            pairedTwoWayBootstrap95: comparisons, knownMissingBaselines: config.knownMissingBaselines,
            lockedValidationSeedsTouched: false, lockedFinalSeedsTouched: false, oldClosureEvidenceModified: false,
            artifactProvenance: { config: path.relative(ROOT, configPath).replace(/\\/g, "/"),
                configSha256: sha256File(configPath), sourceDevelopmentGateSha256: config.sourceDevelopmentGateSha256,
                sourceRuntimeConfigSha256: config.sourceRuntimeConfigSha256,
                trainingIndexSha256: config.trainingIndexSha256, runnerSha256: sha256File(__filename),
                frozenActorFileSha256: Object.fromEntries(pairs.map(pair => [pair.algorithmSeed, pair.frozenHash])),
                centralizedActorFileSha256: Object.fromEntries(pairs.map(pair => [pair.algorithmSeed, pair.centralizedHash])),
                node: process.version, platform: `${process.platform}/${process.arch}`,
                operatingSystem: `${os.type()} ${os.release()}`, cpuModel: os.cpus()[0]?.model ?? "unknown",
                logicalCpus: os.cpus().length, totalMemoryBytes: os.totalmem(),
                elapsedSeconds: Number(process.hrtime.bigint() - started) / 1e9 },
            futureCanonicalCommand: "node script/audit_centered_five_baseline_sensitivity.js --config configs/centered-five-baseline-sensitivity-closure-v1.json --run --run-id centered-five-baseline-sensitivity-canonical-01",
            interpretationBoundary: "Empirical controlled-simulation closure only. It is not a formal safe-RL guarantee, and no independently trained safe-RL or published robust-FRL baseline is included." };
        csv(path.join(outputDir, "cell-results.csv"), rows);
        csv(path.join(outputDir, "raw-attribute-metrics.csv"), longAttributeRows(rows));
        csv(path.join(outputDir, "policy-objective-summary.csv"), summary);
        csv(path.join(outputDir, "paired-deltas.csv"), deltas);
        csv(path.join(outputDir, "paired-delta-summary.csv"), deltaMeans);
        atomicJson(path.join(outputDir, "report.json"), report);
        writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "centered_five_baseline_sensitivity_closure",
            seed: environmentSeeds.join("-"), config: { runId, configPath, algorithmSeeds: config.algorithmSeeds,
                environmentSeeds, commonRandomNumbers: true, validationSeedsTouched: false,
                finalSeedsTouched: false, oldClosureEvidenceModified: false },
            files: ["cell-results.csv", "raw-attribute-metrics.csv", "policy-objective-summary.csv",
                "paired-deltas.csv", "paired-delta-summary.csv", "report.json"] });
        console.log(`Centered-five baseline/sensitivity evidence written to ${outputDir}`);
        for (const [key, result] of Object.entries(comparisons).filter(([key]) => key.startsWith("reference:"))) {
            console.log(`  ${key}: ${result.mean.toFixed(6)} (95% [${result.low.toFixed(6)}, ${result.high.toFixed(6)}])`);
        }
    } finally { pairs.forEach(pair => { pair.federatedAgent.dispose(); pair.centralizedAgent.dispose(); }); }
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
module.exports = { ATTRIBUTE_FIELDS, METRICS, deltaSummary, longAttributeRows, pairedDeltas, policySummary };
