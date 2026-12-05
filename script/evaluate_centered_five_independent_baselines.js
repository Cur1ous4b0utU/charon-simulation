#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { runFrozenV28ActorEpisode } = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "post-final-centered-five-independent-baseline-gate-v1.json");
const METRICS = ["constrainedUtility","meanBaseUtility","aggregateOperationalViolation","successRate",
    "failureRate","unservedRate","meanCostGwei","meanE2eMs","p95E2eMs"];

function arg(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`); return index >= 0 ? process.argv[index + 1] : fallback;
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256Buffer(buffer) { return crypto.createHash("sha256").update(buffer).digest("hex"); }
function sha256File(file) { return sha256Buffer(fs.readFileSync(file)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function quantile(sorted, probability) {
    return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor(probability * sorted.length)))];
}
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const encode = value => { const text = Array.isArray(value) || (value && typeof value === "object")
        ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => encode(row[column])).join(","))].join("\n") + "\n");
}
function protocolFor(v27, profile) {
    const protocol = structuredClone(v27);
    if (profile.componentWeights) protocol.evaluation.componentWeights = { ...profile.componentWeights };
    if (profile.terminalPenaltyScale) for (const key of Object.keys(protocol.evaluation.terminalPenalties)) {
        protocol.evaluation.terminalPenalties[key] *= profile.terminalPenaltyScale;
    }
    const total = Object.values(protocol.evaluation.componentWeights).reduce((sum, value) => sum + value, 0);
    if (Math.abs(total - 1) > 1e-9) throw new Error(`Objective profile ${profile.id} does not sum to one`);
    return protocol;
}
function agentOptions(runtime, model, seed) {
    const training = runtime.training;
    return { seed, stateSize: runtime.environment.stateDimension,
        actionDimension: runtime.action.stochasticDimension,
        actorHiddenUnits: model.actorArchitecture.slice(1, -1),
        criticHiddenUnits: model.actorArchitecture.slice(1, -1),
        actorLearningRate: training.actorLearningRate, criticLearningRate: training.criticLearningRate,
        discountFactor: training.discountFactorPerEpoch, batchSize: training.batchSize,
        replayCapacity: training.replayCapacity, warmupTransitions: training.replayWarmupTransitions,
        targetPolyakTau: training.targetPolyakTau,
        automaticEntropyTuning: training.automaticEntropyTuning,
        initialAlpha: training.initialTemperatureAlpha, targetEntropy: training.targetEntropy,
        alphaLearningRate: training.alphaLearningRate,
        logStdMin: training.logStdBounds[0], logStdMax: training.logStdBounds[1] };
}
function validateActorShape(model, seed, contract) {
    const vectorHash = Array.isArray(model.flatActor)
        ? sha256Buffer(Buffer.from(Float64Array.from(model.flatActor).buffer)) : null;
    if (model.algorithmSeed !== seed || model.actorArchitecture?.join(",") !== contract.actorArchitecture.join(",")
        || model.actorParameterCount !== contract.actorParameterCount
        || model.flatActor?.length !== contract.actorParameterCount
        || model.actionSemantics?.mappingId !== contract.actionMapping
        || model.actionSemantics?.residualActionDimension !== contract.actionDimension
        || model.actorSha256 !== vectorHash) throw new Error(`Frozen actor integrity mismatch seed ${seed}`);
    return vectorHash;
}
function validateBaselineArtifact(model, completion, baseline, contract) {
    validateActorShape(model, baseline.seed, contract);
    const metadata = model.baselineMetadata ?? completion.baselineMetadata;
    if (!String(model.protocolVersion ?? "").startsWith(baseline.requiredProtocolPrefix)
        || completion.algorithmSeed !== baseline.seed || completion.actorSha256 !== model.actorSha256
        || completion.baselineId !== baseline.id || metadata?.baselineId !== baseline.id
        || metadata?.trainingSemantics !== baseline.requiredTrainingSemantics
        || metadata?.independentTraining !== contract.independentTraining
        || metadata?.charonInitializationUsed !== contract.charonInitializationUsed
        || metadata?.teacherUsedAtRuntime !== contract.teacherUsedAtRuntime
        || metadata?.runtimeActionSource !== contract.runtimeActionSource) {
        throw new Error(`Independent baseline artifact contract mismatch ${baseline.id}/${baseline.seed}`);
    }
    return true;
}
function discoverArtifacts(config, smoke = false) {
    const ready = []; const missing = [];
    const charonRoot = path.resolve(ROOT, config.source.charonTrainingDirectory);
    const sensitivity = readJson(path.resolve(ROOT, config.source.sensitivityConfig));
    for (const seed of config.source.charonActorSeeds) {
        const file = path.join(charonRoot, `algorithm-seed-${seed}`, "frozen-actor.json");
        const expected = sensitivity.artifactSha256?.[String(seed)]?.frozen;
        if (!fs.existsSync(file)) missing.push({ policy: "CHARON", seed, file });
        else if (sha256File(file) !== expected) throw new Error(`CHARON frozen artifact checksum mismatch ${seed}`);
        else ready.push({ policy: "CHARON", seed, file, completeFile: null });
    }
    for (const definition of config.baselines) {
        const root = path.resolve(ROOT, smoke ? definition.smokeTrainingDirectory : definition.trainingDirectory);
        const seeds = smoke ? [definition.smokeTrainingSeed] : definition.trainingSeeds;
        for (const seed of seeds) {
            const directory = path.join(root, `algorithm-seed-${seed}`);
            const file = path.join(directory, "frozen-actor.json");
            const completeFile = path.join(directory, "complete.json");
            if (!fs.existsSync(file) || !fs.existsSync(completeFile)) {
                missing.push({ policy: definition.id, seed, file });
            } else ready.push({ policy: definition.id, seed, file, completeFile, ...definition });
        }
    }
    return { ready, missing };
}
function metricFields(result) {
    const values = Object.fromEntries(METRICS.map(metric => [metric, Number(result[metric])]));
    if (!Object.values(values).every(Number.isFinite)) throw new Error("Non-finite evaluation endpoint");
    const decisions = result.decisions ?? [];
    values.safetyVetoRate = mean(decisions.map(row => row.vetoed ? 1 : 0));
    values.meanAcceptedDeltaL1 = mean(decisions.map(row => Number(row.acceptedDeltaL1 ?? 0)));
    values.holdActionRate = mean(decisions.map(row =>
        (row.residualAction ?? []).reduce((sum, value) => sum + Math.abs(value), 0) <= 1e-8 ? 1 : 0));
    return values;
}
function twoEnsembleBootstrap(rows, charonSeeds, baselineSeeds, metric, replicates, label, confidence = 0.95) {
    const charon = rows.filter(row => row.policy === "CHARON");
    const baseline = rows.filter(row => row.policy !== "CHARON");
    const cells = [...new Set(charon.map(row => row.cell_key))].filter(cell =>
        baseline.some(row => row.cell_key === cell));
    const lookup = new Map(rows.map(row => [`${row.policy}|${row.actor_seed}|${row.cell_key}`, Number(row[metric])]));
    const baselinePolicy = baseline[0]?.policy;
    if (!cells.length || !baselinePolicy) throw new Error("Bootstrap requires both policy ensembles over common cells");
    const cellDeltas = cells.map(cell => ({ cell,
        delta: mean(charonSeeds.map(seed => lookup.get(`CHARON|${seed}|${cell}`)))
            - mean(baselineSeeds.map(seed => lookup.get(`${baselinePolicy}|${seed}|${cell}`))) }));
    if (!cellDeltas.every(row => Number.isFinite(row.delta))) throw new Error("Incomplete crossed ensemble matrix");
    const rng = seedrandom(`CENTERED-INDEPENDENT-BASELINE:${label}`); const estimates = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        const sampledCharon = charonSeeds.map(() => charonSeeds[Math.floor(rng() * charonSeeds.length)]);
        const sampledBaseline = baselineSeeds.map(() => baselineSeeds[Math.floor(rng() * baselineSeeds.length)]);
        const sampledCells = cells.map(() => cells[Math.floor(rng() * cells.length)]); let sum = 0;
        for (const cell of sampledCells) {
            sum += mean(sampledCharon.map(seed => lookup.get(`CHARON|${seed}|${cell}`)))
                - mean(sampledBaseline.map(seed => lookup.get(`${baselinePolicy}|${seed}|${cell}`)));
        }
        estimates.push(sum / sampledCells.length);
    }
    estimates.sort((a, b) => a - b); const alpha = (1 - confidence) / 2;
    return { mean: mean(cellDeltas.map(row => row.delta)), low: quantile(estimates, alpha),
        high: quantile(estimates, 1 - alpha), confidence, charonModels: charonSeeds.length,
        comparatorModels: baselineSeeds.length, cells: cells.length };
}
function classifyUtility(interval, rules) {
    if (interval.low > rules.superiorityThreshold) return "CHARON_SUPERIOR";
    if (interval.low >= -rules.nonInferiorityMargin) return "CHARON_NONINFERIOR_NOT_SUPERIOR";
    if (interval.high < -rules.nonInferiorityMargin) return "CHARON_INFERIOR_BEYOND_MARGIN";
    return "INCONCLUSIVE";
}
function validateCross(rows, charonSeeds, baselineSeeds, baselineId, cellCount) {
    const selected = rows.filter(row => row.policy === "CHARON" || row.policy === baselineId);
    const expected = (charonSeeds.length + baselineSeeds.length) * cellCount;
    const keys = new Set(selected.map(row => `${row.policy}|${row.actor_seed}|${row.cell_key}`));
    return selected.length === expected && keys.size === expected;
}
function validateProtocol(config, smokeSeed) {
    const validationPhase = config.evaluationPhase === "one_time_validation";
    const finalPhase = config.evaluationPhase === "locked_final";
    const developmentPhase = config.protocolVersion === "post-final-centered-five-independent-baseline-gate-v1"
        && config.status === "predeclared-before-independent-baseline-training-completes";
    if (!developmentPhase && !(validationPhase
        && config.protocolVersion === "centered-five-independent-baseline-validation-v1"
        && config.status === "architecture-frozen-one-time-validation")
        && !(finalPhase
            && config.protocolVersion === "centered-five-independent-baseline-final-v1"
            && config.status === "validation-frozen-one-time-final")) {
        throw new Error("Unexpected independent-baseline gate protocol");
    }
    if (validationPhase) {
        const freezeFile = path.resolve(ROOT, config.validationFreeze.path);
        if (sha256File(freezeFile) !== config.validationFreeze.sha256) {
            throw new Error("Centered-five validation freeze checksum mismatch");
        }
        const freeze = readJson(freezeFile);
        const expected = Array.from({ length: 20 }, (_, index) => 901 + index);
        if (freeze.decision !== "CENTERED_FIVE_ARCHITECTURE_FROZEN_AUTHORIZE_ONE_TIME_VALIDATION"
            || config.validationFreeze.requiredDecision !== freeze.decision
            || config.evaluation.sharedEnvironmentSeeds.join(",") !== expected.join(",")
            || config.governance.sharedEvaluationSeeds.join(",") !== expected.join(",")
            || config.governance.oneTimeEvaluation !== true
            || config.governance.noRetuningAfterValidation !== true
            || config.governance.forbiddenSeeds.join(",")
                !== Array.from({ length: 20 }, (_, index) => 921 + index).join(",")
            || smokeSeed !== null) {
            throw new Error("One-time validation protocol or seed firewall changed");
        }
    }
    if (finalPhase) {
        const freezeFile = path.resolve(ROOT, config.finalFreeze.path);
        if (sha256File(freezeFile) !== config.finalFreeze.sha256) {
            throw new Error("Centered-five final freeze checksum mismatch");
        }
        const freeze = readJson(freezeFile);
        const expected = Array.from({ length: 20 }, (_, index) => 921 + index);
        if (freeze.decision !== "CENTERED_FIVE_FINAL_FREEZE_AUTHORIZE_ONE_TIME_FINAL_EVALUATION"
            || config.finalFreeze.requiredDecision !== freeze.decision
            || config.evaluation.sharedEnvironmentSeeds.join(",") !== expected.join(",")
            || config.governance.sharedEvaluationSeeds.join(",") !== expected.join(",")
            || config.governance.oneTimeEvaluation !== true
            || config.governance.noRetuningAfterFinal !== true
            || config.governance.forbiddenSeeds.length !== 0
            || smokeSeed !== null) {
            throw new Error("One-time final protocol or seed firewall changed");
        }
    }
    for (const [field, hash] of [["runtimeConfig","runtimeConfigSha256"],
        ["sensitivityConfig","sensitivityConfigSha256"], ["sensitivityReport","sensitivityReportSha256"]]) {
        if (sha256File(path.resolve(ROOT, config.source[field])) !== config.source[hash]) {
            throw new Error(`Locked source checksum mismatch ${field}`);
        }
    }
    for (const baseline of config.baselines) {
        if (sha256File(path.resolve(ROOT, baseline.trainingConfig)) !== baseline.trainingConfigSha256) {
            throw new Error(`Locked training config checksum mismatch ${baseline.id}`);
        }
    }
    const training = config.baselines.flatMap(row => row.trainingSeeds);
    const evaluation = config.evaluation.sharedEnvironmentSeeds;
    const all = [...training, ...evaluation];
    if (new Set(all).size !== all.length || all.some(seed => config.governance.forbiddenSeeds.includes(seed))) {
        throw new Error("Independent-baseline seed governance overlap");
    }
    if (training.join(",") !== config.governance.trainingSeeds.join(",")
        || evaluation.join(",") !== config.governance.sharedEvaluationSeeds.join(",")
        || config.governance.commonRandomNumbersAcrossAllPolicies !== true
        || config.governance.allFrozenActorsCrossedOverAllSharedEvaluationSeeds !== true) {
        throw new Error("Independent-baseline governance invariant changed");
    }
    if (smokeSeed !== null && smokeSeed >= 901 && smokeSeed <= 960) {
        throw new Error("Smoke seed must remain outside governed seeds 901--960");
    }
}

function main() {
    const shouldRun = process.argv.includes("--run"); const resume = process.argv.includes("--resume");
    const smoke = process.argv.includes("--smoke");
    const configPath = path.resolve(arg("config", DEFAULT_CONFIG));
    const config = loadProtocolConfig(configPath, ROOT);
    const smokeSeed = smoke ? Number(arg("smoke-seed", 981)) : null; validateProtocol(config, smokeSeed);
    const runtime = loadProtocolConfig(path.resolve(ROOT, config.source.runtimeConfig), ROOT);
    const v27 = readJson(path.resolve(ROOT, runtime.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, runtime.sourcePassedGate));
    const artifacts = discoverArtifacts(config, smoke);
    const environmentSeeds = smoke ? [smokeSeed] : config.evaluation.sharedEnvironmentSeeds;
    const schedules = smoke ? config.evaluation.scheduleFamilies.slice(0, 1) : config.evaluation.scheduleFamilies;
    const relayProfiles = smoke ? config.evaluation.relayProfiles.slice(0, 1) : config.evaluation.relayProfiles;
    const profiles = smoke ? config.evaluation.objectiveProfiles.slice(0, 2) : config.evaluation.objectiveProfiles;
    const transactions = smoke ? 200 : config.evaluation.transactions;
    const epochRequests = smoke ? 100 : config.evaluation.epochRequests;
    const replicates = smoke ? 200 : config.evaluation.bootstrapReplicates;
    const runId = arg("run-id", smoke ? config.output.smokeRunId : config.output.canonicalRunId);
    const outputDir = path.resolve(arg("output-dir", path.join(ROOT, "evidence", config.output.folder, runId)));
    console.log(`CHARON independent-baseline shared gate preflight for ${runId}`);
    console.log(`  CHARON actors: ${config.source.charonActorSeeds.join(",")}`);
    console.log(`  Baselines: ${config.baselines.map(row => `${row.id}[${row.trainingSeeds.join(",")}]`).join("; ")}`);
    console.log(`  Shared evaluation seeds: ${environmentSeeds.join(",")}`);
    console.log(`  Profiles: ${profiles.map(row => row.id).join(",")}`);
    console.log(`  Cross: ${environmentSeeds.length} seeds x ${profiles.length} profiles x ${schedules.length} schedules x ${relayProfiles.length} relay profiles`);
    console.log(`  Artifacts ready: ${artifacts.ready.length}; missing: ${artifacts.missing.length}`);
    if (artifacts.missing.length) console.log(`  Waiting: ${artifacts.missing.map(row => `${row.policy}/${row.seed}`).join(",")}`);
    console.log(`  Output: ${outputDir}`);
    console.log("  Gate semantics: comparator validity and reportability; no requirement that CHARON win");
    if (!shouldRun) { console.log("Preflight complete. No evaluation run (add --run after all artifacts exist)." ); return; }
    if (artifacts.missing.length) throw new Error("Independent baseline frozen artifacts are incomplete");
    if (fs.existsSync(path.join(outputDir, "gate.json"))) {
        if (!resume) throw new Error(`Completed output exists: ${outputDir}`);
        console.log(`Completed output already exists: ${outputDir}`); return;
    }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Incomplete output exists; add --resume: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true }); const configSha256 = sha256File(configPath);
    const actorRecords = artifacts.ready.map(record => {
        const model = readJson(record.file); validateActorShape(model, record.seed, config.artifactContract);
        if (record.policy !== "CHARON") validateBaselineArtifact(model, readJson(record.completeFile),
            { ...record, id: record.policy }, config.artifactContract);
        const agent = new SACResidualAgentV28(agentOptions(runtime, model,
            `INDEPENDENT-BASELINE-EVAL:${record.policy}:${record.seed}`));
        agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
        return { ...record, model, agent, artifactSha256: sha256File(record.file) };
    });
    const rows = [];
    try {
        for (const environmentSeed of environmentSeeds) {
            const checkpoint = path.join(outputDir, `environment-seed-${environmentSeed}.json`);
            if (fs.existsSync(checkpoint)) {
                const saved = readJson(checkpoint);
                if (saved.configSha256 !== configSha256 || saved.environmentSeed !== environmentSeed
                    || saved.actorArtifacts?.join(",") !== actorRecords.map(row => row.artifactSha256).join(",")) {
                    throw new Error(`Checkpoint integrity mismatch ${checkpoint}`);
                }
                rows.push(...saved.rows); console.log(`  Seed ${environmentSeed}: checkpointed`); continue;
            }
            const seedRows = [];
            for (const schedule of schedules) for (const relayProfile of relayProfiles) {
                const workload = generateV27Workload(v27, `INDEPENDENT-BASELINE-GATE:${environmentSeed}`,
                    schedule, relayProfile, transactions, epochRequests);
                for (const profile of profiles) {
                    const protocol = protocolFor(v27, profile);
                    for (const actor of actorRecords) {
                        const result = runFrozenV28ActorEpisode({ config: runtime, v27Protocol: protocol,
                            sourceGate, workload, agent: actor.agent });
                        seedRows.push({ policy: actor.policy, actor_seed: actor.seed,
                            environment_seed: environmentSeed, objective_profile: profile.id,
                            schedule_family: schedule, relay_profile: relayProfile,
                            cell_key: `${environmentSeed}|${profile.id}|${schedule}|${relayProfile}`,
                            ...metricFields(result) });
                    }
                }
            }
            fs.writeFileSync(checkpoint, JSON.stringify({ schemaVersion: 1,
                protocolVersion: config.protocolVersion, configSha256, environmentSeed,
                actorArtifacts: actorRecords.map(row => row.artifactSha256), rows: seedRows }) + "\n");
            rows.push(...seedRows); console.log(`  Seed ${environmentSeed}: complete`);
        }
    } finally { actorRecords.forEach(row => row.agent.dispose()); }

    const baselineReports = [];
    const commonCellCount = environmentSeeds.length * profiles.length * schedules.length * relayProfiles.length;
    for (const baseline of config.baselines) {
        const selected = rows.filter(row => row.policy === "CHARON" || row.policy === baseline.id);
        const baselineSeeds = actorRecords.filter(row => row.policy === baseline.id).map(row => row.seed);
        const primaryUtility = twoEnsembleBootstrap(selected, config.source.charonActorSeeds,
            baselineSeeds, "constrainedUtility", replicates, `${runId}:${baseline.id}:utility`);
        const primaryViolation = twoEnsembleBootstrap(selected, config.source.charonActorSeeds,
            baselineSeeds, "aggregateOperationalViolation", replicates,
            `${runId}:${baseline.id}:violation`);
        const profileIntervals = profiles.map(profile => {
            const profileRows = selected.filter(row => row.objective_profile === profile.id);
            return { objectiveProfile: profile.id,
                utility: twoEnsembleBootstrap(profileRows, config.source.charonActorSeeds,
                    baselineSeeds, "constrainedUtility", replicates,
                    `${runId}:${baseline.id}:${profile.id}:utility`),
                violation: twoEnsembleBootstrap(profileRows, config.source.charonActorSeeds,
                    baselineSeeds, "aggregateOperationalViolation", replicates,
                    `${runId}:${baseline.id}:${profile.id}:violation`) };
        });
        const baselineRows = selected.filter(row => row.policy === baseline.id);
        const dynamics = { holdActionRate: mean(baselineRows.map(row => row.holdActionRate)),
            meanAcceptedDeltaL1: mean(baselineRows.map(row => row.meanAcceptedDeltaL1)),
            safetyVetoRate: mean(baselineRows.map(row => row.safetyVetoRate)) };
        const validity = { finiteCompleteCross: validateCross(rows, config.source.charonActorSeeds,
            baselineSeeds, baseline.id, commonCellCount) && selected.every(row =>
                [...METRICS,"safetyVetoRate","meanAcceptedDeltaL1","holdActionRate"]
                    .every(field => Number.isFinite(row[field]))),
        baselineNotCollapsedToHold: dynamics.holdActionRate <= config.decisionRules.maximumBaselineHoldActionRate,
        baselineAcceptedMovementNontrivial: dynamics.meanAcceptedDeltaL1
            >= config.decisionRules.minimumBaselineMeanAcceptedDeltaL1,
        primaryPrecisionAdequate: primaryUtility.high - primaryUtility.low
            <= config.decisionRules.maximumPrimaryBootstrapCiWidth };
        baselineReports.push({ baselineId: baseline.id, label: baseline.label,
            trainingSeeds: baselineSeeds, sharedEnvironmentSeeds: environmentSeeds,
            primaryUtility, primaryViolation, profileIntervals, dynamics, validity,
            utilityClassification: classifyUtility(primaryUtility, config.decisionRules),
            worstProfileMeanUtilityDelta: Math.min(...profileIntervals.map(row => row.utility.mean)),
            profileFloorWithinDeclaredMargin: Math.min(...profileIntervals.map(row => row.utility.mean))
                >= -config.decisionRules.maximumWorstProfileMeanUtilityDegradation });
    }
    const valid = baselineReports.every(report => Object.values(report.validity).every(Boolean));
    const decision = valid ? config.decisionRules.passDecision : config.decisionRules.failDecision;
    const validationPhase = config.evaluationPhase === "one_time_validation";
    const finalPhase = config.evaluationPhase === "locked_final";
    const report = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        createdAtUtc: new Date().toISOString(), canonical: !smoke,
        evaluationPhase: finalPhase ? "locked-one-time-final"
            : validationPhase ? "one-time-validation" : "development-diagnostic",
        validationSeedsTouched: validationPhase,
        finalSeedsTouched: finalPhase,
        commonRandomNumbersAcrossAllPolicies: true, allFrozenActorsCrossed: true,
        charonActorSeeds: config.source.charonActorSeeds, sharedEnvironmentSeeds: environmentSeeds,
        objectiveProfiles: profiles, baselineReports, decisionRules: config.decisionRules,
        decision, claimBoundaries: config.claimBoundaries,
        interpretation: "A passing gate means both independently trained comparator artifacts and the shared crossed evaluation are valid and reportable. Performance classifications are reported separately and are never a gate precondition." };
    csv(path.join(outputDir, "cell-results.csv"), rows);
    csv(path.join(outputDir, "baseline-summary.csv"), baselineReports.map(row => ({ baseline_id: row.baselineId,
        utility_mean: row.primaryUtility.mean, utility_ci95_low: row.primaryUtility.low,
        utility_ci95_high: row.primaryUtility.high, violation_mean: row.primaryViolation.mean,
        violation_ci95_low: row.primaryViolation.low, violation_ci95_high: row.primaryViolation.high,
        hold_action_rate: row.dynamics.holdActionRate,
        mean_accepted_delta_l1: row.dynamics.meanAcceptedDeltaL1,
        classification: row.utilityClassification, worst_profile_mean_utility_delta: row.worstProfileMeanUtilityDelta,
        valid: Object.values(row.validity).every(Boolean) })));
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(report, null, 2) + "\n");
    const manifestFiles = ["cell-results.csv", "baseline-summary.csv", "gate.json"];
    fs.writeFileSync(path.join(outputDir, "SHA256SUMS.json"), JSON.stringify({ schemaVersion: 1,
        protocolVersion: config.protocolVersion, runId,
        files: Object.fromEntries(manifestFiles.map(file => [file, sha256File(path.join(outputDir, file))]))
    }, null, 2) + "\n");
    console.log(`Independent-baseline gate written to ${outputDir}`);
    for (const row of baselineReports) console.log(`  CHARON - ${row.baselineId}: ${row.primaryUtility.mean.toFixed(6)} `
        + `[${row.primaryUtility.low.toFixed(6)}, ${row.primaryUtility.high.toFixed(6)}] ${row.utilityClassification}`);
    console.log(`  Decision: ${decision}`);
    if (!valid) process.exitCode = 2;
}

if (require.main === module) {
    try { main(); } catch (error) {
        console.error(`Independent-baseline evaluation failed: ${error.stack || error.message}`);
        process.exitCode = 1;
    }
}

module.exports = { validateBaselineArtifact, twoEnsembleBootstrap, classifyUtility, validateCross, validateProtocol };
