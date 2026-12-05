#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { deterministicWorkerOrder, applyByzantineAttack } = require("./lib/byzantine-model-attacks");
const { aggregateFlat, geometricMedianObjective, geometricMedianStationarity } = require("./lib/tensor-aggregation");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { agentOptions, runDetailedEpisode, endpointFields, pairedBehavior,
    rmsDistance, l2Distance, maxAbsDistance, writeCsv } = require("./audit_review_phase4_attack_potency");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-a4-weiszfeld-convergence-v1.json");
const DECISION = "A4_WEISZFELD_ITERATION_SENSITIVITY_COMPLETE_RESULTS_REPORTABLE";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256Buffer(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function sha256File(file) { return sha256Buffer(fs.readFileSync(file)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function safeKey(value) { return String(value).replace(/[^a-zA-Z0-9_.-]+/g, "_"); }
function atomicJson(file, value) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temporary, file);
}

function readMatrix(file, metadata, expectedSha256) {
    const buffer = fs.readFileSync(file);
    const expectedBytes = metadata.rows * metadata.columns * Float64Array.BYTES_PER_ELEMENT;
    if (buffer.length !== expectedBytes || sha256Buffer(buffer) !== expectedSha256) {
        throw new Error("A4 source tensor checkpoint integrity failure");
    }
    const copy = Uint8Array.from(buffer);
    const flat = new Float64Array(copy.buffer);
    return Array.from({ length: metadata.rows }, (_, row) =>
        Float64Array.from(flat.slice(row * metadata.columns, (row + 1) * metadata.columns)));
}

function writeVector(file, vector) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const typed = Float64Array.from(vector);
    fs.writeFileSync(file, Buffer.from(typed.buffer));
    return { file: path.relative(ROOT, file), parameters: typed.length, sha256: sha256File(file) };
}

function readVector(record) {
    const file = path.resolve(ROOT, record.file);
    const buffer = fs.readFileSync(file);
    if (buffer.length !== record.parameters * Float64Array.BYTES_PER_ELEMENT
        || sha256Buffer(buffer) !== record.sha256) throw new Error(`A4 vector integrity failure: ${record.file}`);
    const copy = Uint8Array.from(buffer);
    return Float64Array.from(new Float64Array(copy.buffer));
}

function validate(config, phase5, metadata, priorIndex) {
    if (config.protocolVersion !== "review-a4-intrinsic-four-weiszfeld-convergence-v1"
        || config.status !== "post-review-diagnostic-frozen-before-a4-downstream-outcomes") {
        throw new Error("Unexpected A4 protocol");
    }
    if (phase5.protocolVersion !== "review-phase5-intrinsic-four-robust-aggregation-v1"
        || config.sourceDiagnosticSeed !== metadata.diagnosticSeed || metadata.complete !== true
        || metadata.sha256 !== config.sourceTensorSha256) throw new Error("A4 Phase-5 source binding changed");
    if (config.architecture.actionMapping !== "intrinsic_four"
        || config.architecture.actorParameters !== metadata.actorParameters
        || config.architecture.fullTensorParameters !== metadata.columns
        || config.architecture.aggregationScope !== phase5.aggregationScopes.primary.id) {
        throw new Error("A4 architecture binding changed");
    }
    if (config.campaign.attacks.map(row => row.id).join("|") !== "model_replacement|normalized|min_max"
        || config.campaign.maliciousWorkers.join("|") !== "9|12|14"
        || config.campaign.iterationProfiles.join("|") !== "10|25|50"
        || config.campaign.retrain !== false || config.campaign.coordinateMedianInitialization !== false) {
        throw new Error("A4 diagnostic scope changed");
    }
    if (priorIndex.protocolVersion !== phase5.protocolVersion
        || priorIndex.diagnosticSeed !== metadata.diagnosticSeed || priorIndex.complete !== true) {
        throw new Error("A4 Phase-5 aggregate index binding changed");
    }
}

function geometricMedianTrajectory(vectors, options) {
    const length = vectors[0]?.length ?? 0;
    if (!length || vectors.some(vector => !vector || vector.length !== length)) {
        throw new TypeError("A4 vectors must be non-empty and have equal length");
    }
    const requested = new Set(options.snapshotIterations);
    const maximumIterations = options.maximumIterations;
    const initializer = options.initializer ?? "arithmetic_mean";
    let current;
    if (initializer === "arithmetic_mean") current = aggregateFlat(vectors, "fedavg");
    else if (initializer === "coordinate_median") current = aggregateFlat(vectors, "median");
    else throw new RangeError(`Unsupported Weiszfeld initializer: ${initializer}`);
    const snapshots = new Map();
    let converged = null;
    for (let iteration = 1; iteration <= maximumIterations; iteration++) {
        const distances = new Float64Array(vectors.length);
        const weights = new Float64Array(vectors.length);
        let denominator = 0; let exactWorker = null;
        for (let worker = 0; worker < vectors.length; worker++) {
            let squared = 0; const vector = vectors[worker];
            for (let coordinate = 0; coordinate < length; coordinate++) {
                const delta = Number(vector[coordinate]) - current[coordinate];
                squared += delta * delta;
            }
            distances[worker] = Math.sqrt(squared);
            if (distances[worker] < options.distanceTolerance) { exactWorker = worker; break; }
            weights[worker] = 1 / distances[worker]; denominator += weights[worker];
        }
        let next;
        if (exactWorker !== null) next = Float64Array.from(vectors[exactWorker]);
        else {
            next = new Float64Array(length);
            for (let worker = 0; worker < vectors.length; worker++) {
                const scaled = weights[worker] / denominator; const vector = vectors[worker];
                for (let coordinate = 0; coordinate < length; coordinate++) {
                    next[coordinate] += Number(vector[coordinate]) * scaled;
                }
            }
        }
        let movementSquared = 0;
        for (let coordinate = 0; coordinate < length; coordinate++) {
            const delta = next[coordinate] - current[coordinate]; movementSquared += delta * delta;
        }
        const movement = Math.sqrt(movementSquared); current = next;
        const isConverged = exactWorker !== null || movement < options.movementTolerance;
        const capture = requested.has(iteration) || (isConverged && converged === null);
        if (capture) {
            const record = { iteration, vector: Float64Array.from(current), movement,
                objective: geometricMedianObjective(vectors, current),
                stationarity: geometricMedianStationarity(vectors, current, options.stationarityEpsilon),
                exactWorker, convergenceReason: isConverged
                    ? (exactWorker !== null ? "exact_worker_coincidence" : "movement_tolerance") : null };
            if (requested.has(iteration)) snapshots.set(iteration, record);
            if (isConverged && converged === null) converged = record;
        }
        if (converged !== null && snapshots.size === requested.size) break;
    }
    if (snapshots.size !== requested.size) throw new Error("A4 failed to capture every fixed iteration profile");
    if (converged === null) throw new Error(`A4 failed to converge within ${maximumIterations} iterations`);
    return { snapshots, converged };
}

function attackConditions(config) {
    const rows = [];
    for (const byzantineWorkers of config.campaign.maliciousWorkers) for (const attack of config.campaign.attacks) {
        const overrides = attack.id === "model_replacement" ? { replacementScale: attack.replacementScale }
            : attack.id === "normalized" ? { normalizedScale: attack.normalizedScale }
                : { adaptiveBoundaryFraction: attack.adaptiveBoundaryFraction };
        rows.push({ id: `${attack.id}_b${byzantineWorkers}`, attack: attack.id, byzantineWorkers, overrides });
    }
    return rows;
}

function profileRecords(trajectory) {
    return [...trajectory.snapshots.entries()].map(([iteration, record]) => ({
        id: `weiszfeld_${iteration}`, requestedIterations: iteration, ...record
    })).concat([{ id: "weiszfeld_converged", requestedIterations: null, ...trajectory.converged }]);
}

function summarizePolicy(rows) {
    const groups = new Map();
    for (const row of rows) {
        const key = `${row.attack}|${row.byzantine_workers}|${row.iteration_profile}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    return [...groups.values()].map(group => ({
        attack: group[0].attack, byzantine_workers: group[0].byzantine_workers,
        iteration_profile: group[0].iteration_profile,
        actual_iterations: group[0].actual_iterations, observations: group.length,
        mean_constrained_utility: mean(group.map(row => row.constrained_utility)),
        mean_utility_delta_vs_clean: mean(group.map(row => row.utility_delta_vs_clean)),
        mean_absolute_utility_effect: mean(group.map(row => Math.abs(row.utility_delta_vs_clean))),
        mean_operational_violation_delta_vs_clean: mean(group.map(row => row.operational_violation_delta_vs_clean)),
        mean_policy_action_rms_deviation: mean(group.map(row => row.mean_policy_action_rms_deviation)),
        mean_accepted_weight_l1_deviation: mean(group.map(row => row.mean_accepted_weight_l1_deviation)),
        mean_relay_selection_disagreement: mean(group.map(row => row.relay_selection_disagreement))
    })).sort((left, right) => left.byzantine_workers - right.byzantine_workers
        || left.attack.localeCompare(right.attack) || left.iteration_profile.localeCompare(right.iteration_profile));
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG));
    const config = readJson(configPath);
    const phase5Path = path.resolve(ROOT, config.sourcePhase5Config);
    const phase5 = readJson(phase5Path);
    const sourceDir = path.resolve(ROOT, config.sourcePhase5Evidence);
    const metadata = readJson(path.join(sourceDir, "local-tensors.json"));
    const priorIndex = readJson(path.join(sourceDir, "aggregate-index.json"));
    validate(config, phase5, metadata, priorIndex);

    const run = process.argv.includes("--run");
    const runId = argValue("run-id", config.outputDefaults.runId);
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
    console.log("CHARON A4 frozen-tensor Weiszfeld iteration-sensitivity preflight");
    console.log(`  Source:      ${sourceDir}`);
    console.log(`  Tensor:      30 workers x ${metadata.columns} parameters; sha256=${metadata.sha256}`);
    console.log(`  Attacks:     ${config.campaign.attacks.map(row => row.id).join(", ")}`);
    console.log(`  Corruption:  ${config.campaign.maliciousWorkers.join(", ")}/30`);
    console.log(`  Profiles:    ${config.campaign.iterationProfiles.join(", ")}, converged (movement < ${config.campaign.convergedProfile.movementTolerance})`);
    console.log("  Init/scope:  arithmetic mean; joint actor+Q1+Q2");
    console.log("  Governance:  frozen Phase-5 tensors/workloads; no retraining; no Phase-11 rerun");
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. Add --run and a fresh --run-id."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const matrix = readMatrix(path.join(sourceDir, "local-tensors.f64"), metadata, config.sourceTensorSha256);
    const anchor = matrix[0]; const localModels = matrix.slice(1);
    const attackerOrder = deterministicWorkerOrder(localModels.length,
        `${phase5.outputDefaults.seedDomain}:${metadata.diagnosticSeed}:STATIC-ATTACKERS`);
    if (attackerOrder.join("|") !== priorIndex.attackerOrder.join("|")) throw new Error("A4 attacker order mismatch");
    const cleanAttackReference = aggregateFlat(localModels, "fedavg");
    const trajectoryOptions = {
        snapshotIterations: config.campaign.iterationProfiles,
        maximumIterations: config.campaign.convergedProfile.maximumIterations,
        distanceTolerance: config.campaign.convergedProfile.distanceTolerance,
        movementTolerance: config.campaign.convergedProfile.movementTolerance,
        stationarityEpsilon: config.campaign.convergedProfile.stationarityEpsilon
    };

    console.log("  aggregating clean trajectory...");
    const cleanTrajectory = geometricMedianTrajectory(localModels, trajectoryOptions);
    const cleanProfiles = new Map(profileRecords(cleanTrajectory).map(row => [row.id, row]));
    const tensorDir = path.join(outputDir, "aggregate-tensors");
    const actorDir = path.join(outputDir, "aggregate-actors");
    const cleanRecords = new Map();
    for (const profile of cleanProfiles.values()) {
        cleanRecords.set(profile.id, {
            tensor: writeVector(path.join(tensorDir, `clean__${profile.id}.f64`), profile.vector),
            actor: writeVector(path.join(actorDir, `clean__${profile.id}.f64`),
                profile.vector.slice(0, config.architecture.actorParameters)), profile
        });
    }

    const diagnosticRows = []; const aggregateRecords = [];
    for (const clean of cleanProfiles.values()) diagnosticRows.push({
        condition: "clean_b0", attack: "clean", byzantine_workers: 0,
        iteration_profile: clean.id, requested_iterations: clean.requestedIterations ?? "converged",
        actual_iterations: clean.iteration, converged_iteration: cleanTrajectory.converged.iteration,
        movement: clean.movement, stationarity: clean.stationarity, objective: clean.objective,
        full_l2_distance_to_converged: l2Distance(clean.vector, cleanTrajectory.converged.vector),
        full_rms_distance_to_converged: rmsDistance(clean.vector, cleanTrajectory.converged.vector),
        actor_l2_distance_to_converged: l2Distance(clean.vector, cleanTrajectory.converged.vector,
            0, config.architecture.actorParameters),
        actor_rms_distance_to_converged: rmsDistance(clean.vector, cleanTrajectory.converged.vector,
            0, config.architecture.actorParameters),
        full_l2_disagreement_vs_clean: 0, full_rms_disagreement_vs_clean: 0,
        actor_l2_disagreement_vs_clean: 0, actor_rms_disagreement_vs_clean: 0
    });

    for (const condition of attackConditions(config)) {
        const attackerIndices = attackerOrder.slice(0, condition.byzantineWorkers);
        const attacked = applyByzantineAttack({ name: condition.attack, models: localModels,
            anchor, cleanAggregate: cleanAttackReference, attackerIndices, ...condition.overrides });
        console.log(`  aggregating ${condition.id}...`);
        const trajectory = geometricMedianTrajectory(attacked, trajectoryOptions);
        for (const profile of profileRecords(trajectory)) {
            const clean = cleanProfiles.get(profile.id);
            const tensor = writeVector(path.join(tensorDir, `${condition.id}__${profile.id}.f64`), profile.vector);
            const actor = writeVector(path.join(actorDir, `${condition.id}__${profile.id}.f64`),
                profile.vector.slice(0, config.architecture.actorParameters));
            const prior = profile.id === "weiszfeld_10" ? priorIndex.records.find(row =>
                row.condition === condition.id && row.scope === config.architecture.aggregationScope
                && row.operator === "weiszfeld_10") : null;
            let phase5ActorMaxAbsDifference = null;
            if (prior) {
                phase5ActorMaxAbsDifference = maxAbsDistance(
                    profile.vector.slice(0, config.architecture.actorParameters),
                    readVector(prior.attackedActor));
                if (phase5ActorMaxAbsDifference > 1e-12) {
                    throw new Error(`A4 ten-step reproduction mismatch for ${condition.id}: ${phase5ActorMaxAbsDifference}`);
                }
            }
            diagnosticRows.push({ condition: condition.id, attack: condition.attack,
                byzantine_workers: condition.byzantineWorkers, iteration_profile: profile.id,
                requested_iterations: profile.requestedIterations ?? "converged",
                actual_iterations: profile.iteration, converged_iteration: trajectory.converged.iteration,
                convergence_reason: trajectory.converged.convergenceReason,
                movement: profile.movement, stationarity: profile.stationarity, objective: profile.objective,
                full_l2_distance_to_converged: l2Distance(profile.vector, trajectory.converged.vector),
                full_rms_distance_to_converged: rmsDistance(profile.vector, trajectory.converged.vector),
                actor_l2_distance_to_converged: l2Distance(profile.vector, trajectory.converged.vector,
                    0, config.architecture.actorParameters),
                actor_rms_distance_to_converged: rmsDistance(profile.vector, trajectory.converged.vector,
                    0, config.architecture.actorParameters),
                full_l2_disagreement_vs_clean: l2Distance(profile.vector, clean.vector),
                full_rms_disagreement_vs_clean: rmsDistance(profile.vector, clean.vector),
                actor_l2_disagreement_vs_clean: l2Distance(profile.vector, clean.vector,
                    0, config.architecture.actorParameters),
                actor_rms_disagreement_vs_clean: rmsDistance(profile.vector, clean.vector,
                    0, config.architecture.actorParameters),
                phase5_ten_step_actor_max_abs_difference: phase5ActorMaxAbsDifference });
            aggregateRecords.push({ condition: condition.id, attack: condition.attack,
                byzantineWorkers: condition.byzantineWorkers, iterationProfile: profile.id,
                actualIterations: profile.iteration, cleanActor: cleanRecords.get(profile.id).actor,
                attackedActor: actor, attackedTensor: tensor });
        }
        console.log(`  ${condition.id}: converged at iteration ${trajectory.converged.iteration}`);
    }
    writeCsv(path.join(outputDir, "trajectory-diagnostics.csv"), diagnosticRows);
    atomicJson(path.join(outputDir, "aggregate-index.json"), { schemaVersion: 1,
        protocolVersion: config.protocolVersion, sourceDiagnosticSeed: metadata.diagnosticSeed,
        attackerOrder, records: aggregateRecords, complete: true });

    const baseConfig = loadProtocolConfig(path.resolve(ROOT, phase5.sourceBaseProtocol), ROOT);
    const v27 = readJson(path.resolve(ROOT, baseConfig.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, baseConfig.sourcePassedGate));
    const sourceActor = readJson(path.resolve(ROOT,
        readJson(path.resolve(ROOT, phase5.sourcePhase4Gate)).sourceActor.file));
    const compatibility = { outputDefaults: phase5.outputDefaults, diagnostic: {
        localBatchSize: phase5.campaign.localBatchSize,
        localReplayWarmupTransitions: phase5.campaign.localReplayWarmupTransitions
    } };
    const evaluator = new SACResidualAgentV28(agentOptions(compatibility, baseConfig,
        metadata.diagnosticSeed, "A4_EVALUATOR", false, 1,
        phase5.campaign.transactionsPerWorkerEpisode, phase5.campaign.epochRequests));
    const policyRows = [];
    try {
        for (let replicate = 0; replicate < phase5.campaign.replicatesPerProfileScheduleCell; replicate++) {
            for (const relayProfile of baseConfig.environment.relayProfiles) {
                for (const schedule of baseConfig.environment.scheduleFamilies) {
                    const cellKey = `N${replicate + 1}|${relayProfile}|${schedule}`;
                    const workload = generateV27Workload(v27,
                        `${phase5.outputDefaults.seedDomain}-EVAL-${metadata.diagnosticSeed}-${cellKey}`,
                        schedule, relayProfile, phase5.campaign.transactionsPerWorkerEpisode,
                        phase5.campaign.epochRequests);
                    const cleanCache = new Map();
                    for (const record of aggregateRecords) {
                        let clean = cleanCache.get(record.iterationProfile);
                        if (!clean) {
                            evaluator.restoreActorParameters(readVector(record.cleanActor), sourceActor.actorShapes);
                            clean = runDetailedEpisode({ config: baseConfig, v27, sourceGate, workload, agent: evaluator });
                            cleanCache.set(record.iterationProfile, clean);
                        }
                        evaluator.restoreActorParameters(readVector(record.attackedActor), sourceActor.actorShapes);
                        const attacked = runDetailedEpisode({ config: baseConfig, v27, sourceGate, workload, agent: evaluator });
                        policyRows.push({ diagnostic_seed: metadata.diagnosticSeed, replicate: replicate + 1,
                            relay_profile: relayProfile, schedule_family: schedule, workload_key: cellKey,
                            condition: record.condition, attack: record.attack,
                            byzantine_workers: record.byzantineWorkers,
                            iteration_profile: record.iterationProfile, actual_iterations: record.actualIterations,
                            ...endpointFields(attacked),
                            utility_delta_vs_clean: attacked.constrainedUtility - clean.constrainedUtility,
                            operational_violation_delta_vs_clean: attacked.aggregateOperationalViolation
                                - clean.aggregateOperationalViolation,
                            failure_rate_delta_vs_clean: attacked.failureRate - clean.failureRate,
                            unserved_rate_delta_vs_clean: attacked.unservedRate - clean.unservedRate,
                            ...pairedBehavior(attacked, clean) });
                    }
                    console.log(`  evaluation ${cellKey}: complete`);
                }
            }
        }
    } finally { evaluator.dispose(); }
    writeCsv(path.join(outputDir, "policy-impact.csv"), policyRows);
    const summary = summarizePolicy(policyRows);
    writeCsv(path.join(outputDir, "summary.csv"), summary);

    const boundaryRows = [];
    for (const attack of config.campaign.attacks.map(row => row.id)) {
        const baseline = summary.find(row => row.attack === attack && row.byzantine_workers === 12
            && row.iteration_profile === "weiszfeld_10");
        for (const profile of ["weiszfeld_25", "weiszfeld_50", "weiszfeld_converged"]) {
            const candidate = summary.find(row => row.attack === attack && row.byzantine_workers === 12
                && row.iteration_profile === profile);
            const relayReduction = baseline.mean_relay_selection_disagreement
                - candidate.mean_relay_selection_disagreement;
            const absoluteUtilityEffectReduction = baseline.mean_absolute_utility_effect
                - candidate.mean_absolute_utility_effect;
            boundaryRows.push({ attack, from_profile: "weiszfeld_10", to_profile: profile,
                relay_disagreement_reduction: relayReduction,
                absolute_utility_effect_reduction: absoluteUtilityEffectReduction,
                relay_material: relayReduction >= config.materiality.relaySelectionDisagreementAbsoluteReduction,
                utility_material: absoluteUtilityEffectReduction >= config.materiality.absoluteUtilityEffectReduction,
                materially_iteration_sensitive: relayReduction >= config.materiality.relaySelectionDisagreementAbsoluteReduction
                    || absoluteUtilityEffectReduction >= config.materiality.absoluteUtilityEffectReduction });
        }
    }
    writeCsv(path.join(outputDir, "boundary-12of30-analysis.csv"), boundaryRows);
    const material = boundaryRows.some(row => row.materially_iteration_sensitive);
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        decision: DECISION, source: { phase5Config: path.relative(ROOT, phase5Path),
            phase5ConfigSha256: sha256File(phase5Path), tensor: path.relative(ROOT,
                path.join(sourceDir, "local-tensors.f64")), tensorSha256: config.sourceTensorSha256,
            diagnosticSeed: metadata.diagnosticSeed },
        reproduction: { allNineTenStepAttackedActorsMatchedPhase5Within1e12:
            diagnosticRows.filter(row => row.attack !== "clean" && row.iteration_profile === "weiszfeld_10")
                .every(row => row.phase5_ten_step_actor_max_abs_difference <= 1e-12),
            maximumTenStepActorAbsoluteDifference: Math.max(...diagnosticRows
                .filter(row => row.attack !== "clean" && row.iteration_profile === "weiszfeld_10")
                .map(row => row.phase5_ten_step_actor_max_abs_difference)) },
        convergence: { everyConditionConvergedWithinMaximum: diagnosticRows
            .filter(row => row.attack !== "clean").every(row => row.converged_iteration <= trajectoryOptions.maximumIterations),
            maximumObservedConvergedIteration: Math.max(...diagnosticRows.map(row => row.converged_iteration)) },
        boundary12of30: { materiality: config.materiality,
            anyNamedAttackMateriallyIterationSensitive: material,
            conclusion: material ? "ITERATION_COUNT_MATERIALLY_CHANGES_AT_LEAST_ONE_12_OF_30_DIAGNOSTIC"
                : "NO_MATERIAL_12_OF_30_SHIFT_FROM_ADDITIONAL_WEISZFELD_ITERATIONS",
            rows: boundaryRows },
        governance: { retrainingPerformed: false, phase11Rerun: false,
            coordinateMedianInitializationEvaluated: false,
            protectedValidationOrFinalSeedsTouched: false },
        claimBoundary: config.claimBoundary };
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId,
        decision: DECISION, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-a4-weiszfeld-convergence",
        seed: metadata.diagnosticSeed, config: { ...config, configPath }, files: [
            "aggregate-index.json", "trajectory-diagnostics.csv", "policy-impact.csv", "summary.csv",
            "boundary-12of30-analysis.csv", "gate.json", "complete.json"] });
    console.log(`A4 Weiszfeld iteration-sensitivity evidence written to ${outputDir}`);
    for (const row of boundaryRows.filter(row => row.to_profile === "weiszfeld_converged")) {
        console.log(`  ${row.attack}@12: relay reduction=${row.relay_disagreement_reduction.toFixed(6)}; absolute utility-effect reduction=${row.absolute_utility_effect_reduction.toFixed(6)}; material=${row.materially_iteration_sensitive}`);
    }
    console.log(`  Conclusion: ${gate.boundary12of30.conclusion}`);
    console.log(`  Decision:   ${DECISION}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { geometricMedianTrajectory, attackConditions, summarizePolicy };
