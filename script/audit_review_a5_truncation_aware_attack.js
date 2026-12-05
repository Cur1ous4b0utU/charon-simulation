#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { deterministicWorkerOrder, applyByzantineAttack } = require("./lib/byzantine-model-attacks");
const { targetedActorBiasAttack } = require("./lib/persistent-frl-closure");
const { aggregateFlat } = require("./lib/tensor-aggregation");
const { actorOutputBiasDirection, oppositeMeanUpdateDirection, colludingRayAttack,
    maximumRadiusAboutCenter, fixedWeiszfeldSnapshots } = require("./lib/review-a5-truncation-aware");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { geometricMedianTrajectory } = require("./audit_review_a4_weiszfeld_convergence");
const { agentOptions, runDetailedEpisode, endpointFields, pairedBehavior,
    rmsDistance, l2Distance, maxAbsDistance, writeCsv } = require("./audit_review_phase4_attack_potency");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-a5-truncation-aware-attack-v1.json");

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256Buffer(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function sha256File(file) { return sha256Buffer(fs.readFileSync(file)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function atomicJson(file, value) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temporary, file);
}

function readMatrix(file, metadata, expectedSha256) {
    const buffer = fs.readFileSync(file);
    const expectedBytes = metadata.rows * metadata.columns * Float64Array.BYTES_PER_ELEMENT;
    if (buffer.length !== expectedBytes || sha256Buffer(buffer) !== expectedSha256) {
        throw new Error("A5 source tensor checkpoint integrity failure");
    }
    const copy = Uint8Array.from(buffer); const flat = new Float64Array(copy.buffer);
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
    const file = path.resolve(ROOT, record.file); const buffer = fs.readFileSync(file);
    if (buffer.length !== record.parameters * Float64Array.BYTES_PER_ELEMENT
        || sha256Buffer(buffer) !== record.sha256) throw new Error(`A5 vector integrity failure: ${record.file}`);
    const copy = Uint8Array.from(buffer);
    return Float64Array.from(new Float64Array(copy.buffer));
}

function profileRecords(trajectory) {
    return [...trajectory.snapshots.entries()].map(([iteration, record]) => ({
        id: `weiszfeld_${iteration}`, requestedIterations: iteration, ...record
    })).concat([{ id: "weiszfeld_converged", requestedIterations: null, ...trajectory.converged }]);
}

function validate(config, phase5, metadata, a4Gate, a4Index, sourceRecord) {
    const pilot = config.protocolVersion === "review-a5-intrinsic-four-truncation-aware-attack-v1"
        && config.status === "predeclared-before-a5-outcomes";
    const extension = config.protocolVersion === "review-a5-intrinsic-four-truncation-aware-attack-extension-v1"
        && config.status === "triggered-by-predeclared-pilot-gate-before-14-outcome";
    const confirmation = config.protocolVersion === "review-a5-intrinsic-four-truncation-aware-attack-confirmation-v1"
        && config.status === "predeclared-after-pilot-trigger-before-held-tensor-outcomes";
    if (!pilot && !extension && !confirmation) throw new Error("Unexpected A5 protocol");
    if (phase5.protocolVersion !== "review-phase5-intrinsic-four-robust-aggregation-v1"
        || metadata.complete !== true || metadata.sha256 !== config.sourceTensorSha256
        || (confirmation ? metadata.diagnosticSeed !== sourceRecord.seed
            : metadata.diagnosticSeed !== phase5.seedGovernance.pilotDiagnosticSeed)) {
        throw new Error("A5 Phase-5 source binding changed");
    }
    if (a4Gate.decision !== "A4_WEISZFELD_ITERATION_SENSITIVITY_COMPLETE_RESULTS_REPORTABLE"
        || a4Index.complete !== true || (!confirmation && a4Index.sourceDiagnosticSeed !== metadata.diagnosticSeed)) {
        throw new Error("A5 A4 source binding changed");
    }
    if (config.architecture.actionMapping !== "intrinsic_four"
        || config.architecture.actorParameters !== metadata.actorParameters
        || config.architecture.fullTensorParameters !== metadata.columns
        || config.architecture.aggregationScope !== phase5.aggregationScopes.primary.id) {
        throw new Error("A5 architecture binding changed");
    }
    const tawa = config.campaign.truncationAwareAttack;
    if ((pilot && config.campaign.maliciousWorkers.join("|") !== "9|12")
        || (extension && config.campaign.maliciousWorkers.join("|") !== "14")
        || (confirmation && config.campaign.maliciousWorkers.join("|") !== "9|12")
        || config.campaign.iterationProfiles.join("|") !== "10|25|50"
        || tawa.optimizationEndpoint !== 10 || tawa.lateEndpointSurrogate !== 50
        || tawa.latePenaltyLambda !== 1 || tawa.searchUsesHeldWorkloadUtility !== false
        || tawa.sameFrozenMaliciousSubmissionsAcrossAllIterationProfiles !== true
        || config.campaign.retrain !== false || config.campaign.persistentFeedback !== false) {
        throw new Error("A5 pilot scope changed");
    }
    if (extension || confirmation) {
        const pilotGate = readJson(path.resolve(ROOT, config.sourcePilotEvidence, "gate.json"));
        if (pilotGate.decision !== "A5_TAWA_PILOT_TRUNCATION_SIGNAL_EXTEND_TO_14") {
            throw new Error("A5 extension trigger is not satisfied");
        }
    }
    if (confirmation) {
        const extensionGate = readJson(path.resolve(ROOT, config.sourceExtensionEvidence, "gate.json"));
        if (extensionGate.decision !== "A5_TAWA_14_EXTENSION_CONFIRMS_TRUNCATION_SIGNAL"
            || sourceRecord.sha256 !== metadata.sha256) throw new Error("A5 held confirmation trigger or tensor binding failed");
    }
}

function buildDirections(honestModels, anchor, actorShapes, config) {
    const names = config.campaign.truncationAwareAttack.directions;
    const target = config.campaign.genericControls.find(row => row.id === "targeted_actor_bias").targetResidualAction;
    const all = {
        targeted_output_bias: actorOutputBiasDirection(actorShapes, target, config.architecture.fullTensorParameters),
        opposed_honest_actor_update: oppositeMeanUpdateDirection(honestModels, anchor, config.architecture.actorParameters),
        opposed_honest_joint_update: oppositeMeanUpdateDirection(honestModels, anchor, null)
    };
    return names.map(name => {
        if (!all[name]) throw new RangeError(`Unsupported A5 direction ${name}`);
        return { id: name, vector: all[name] };
    });
}

function searchTawa({ localModels, anchor, attackerIndices, actorShapes, config, cleanSearch, smoke }) {
    const attackers = new Set(attackerIndices);
    const honestModels = localModels.filter((_, worker) => !attackers.has(worker));
    const honestMean = aggregateFlat(honestModels, "fedavg");
    const control = config.campaign.genericControls.find(row => row.id === "targeted_actor_bias");
    const reference = targetedActorBiasAttack(localModels, actorShapes, attackerIndices,
        control.targetResidualAction, control.biasScale);
    const budget = maximumRadiusAboutCenter(reference, attackerIndices, honestMean);
    const directions = buildDirections(honestModels, anchor, actorShapes, config);
    const fractions = smoke ? config.campaign.truncationAwareAttack.radiusFractions.slice(0, 2)
        : config.campaign.truncationAwareAttack.radiusFractions;
    const rows = []; let best = null;
    for (const direction of directions) for (const fraction of fractions) {
        const radius = budget * fraction;
        const attacked = colludingRayAttack(localModels, attackerIndices, honestMean, direction.vector, radius);
        const snapshots = fixedWeiszfeldSnapshots(attacked, [10, 50],
            config.campaign.convergedProfile.distanceTolerance);
        const d10 = rmsDistance(snapshots.get(10), cleanSearch.get(10), 0, config.architecture.actorParameters);
        const d50 = rmsDistance(snapshots.get(50), cleanSearch.get(50), 0, config.architecture.actorParameters);
        const objective = d10 - config.campaign.truncationAwareAttack.latePenaltyLambda * d50;
        const row = { direction: direction.id, radius_fraction: fraction, radius,
            matched_budget_radius: budget, actor_rms_w10: d10, actor_rms_w50: d50,
            truncation_objective: objective };
        rows.push(row);
        if (!best || objective > best.row.truncation_objective + 1e-18
            || (Math.abs(objective - best.row.truncation_objective) <= 1e-18 && d10 > best.row.actor_rms_w10 + 1e-18)) {
            best = { row, attacked };
        }
    }
    return { rows, selected: best.row, attacked: best.attacked, honestMean, referenceBudget: budget };
}

function summarizePolicy(rows) {
    const groups = new Map();
    for (const row of rows) {
        const key = `${row.attack}|${row.byzantine_workers}|${row.iteration_profile}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    return [...groups.values()].map(group => ({
        attack: group[0].attack, byzantine_workers: Number(group[0].byzantine_workers),
        iteration_profile: group[0].iteration_profile, actual_iterations: Number(group[0].actual_iterations),
        observations: group.length, mean_constrained_utility: mean(group.map(row => row.constrained_utility)),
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
    const config = readJson(configPath); const phase5Path = path.resolve(ROOT, config.sourcePhase5Config);
    const phase5 = readJson(phase5Path); const sourceSeed = argValue("source-seed", null);
    const sourceRecord = Array.isArray(config.confirmationSources)
        ? config.confirmationSources.find(row => String(row.seed) === String(sourceSeed)) : null;
    if (Array.isArray(config.confirmationSources) && !sourceRecord) {
        throw new Error(`A5 confirmation requires --source-seed in ${config.confirmationSources.map(row => row.seed).join(",")}`);
    }
    const sourceDir = path.resolve(ROOT, sourceRecord?.evidence ?? config.sourcePhase5Evidence);
    const metadata = readJson(path.join(sourceDir, "local-tensors.json"));
    if (sourceRecord) config.sourceTensorSha256 = sourceRecord.sha256;
    const priorIndex = readJson(path.join(sourceDir, "aggregate-index.json"));
    const a4Dir = path.resolve(ROOT, config.sourceA4Evidence);
    const a4Gate = readJson(path.join(a4Dir, "gate.json")); const a4Index = readJson(path.join(a4Dir, "aggregate-index.json"));
    validate(config, phase5, metadata, a4Gate, a4Index, sourceRecord);

    const run = process.argv.includes("--run"); const smoke = process.argv.includes("--smoke");
    const runId = argValue("run-id", smoke ? `${config.outputDefaults.runId}-smoke` : config.outputDefaults.runId);
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
    console.log("CHARON A5 truncation-aware Weiszfeld attack preflight");
    console.log(`  Source:      ${sourceDir}`);
    console.log(`  Tensor:      30 workers x ${metadata.columns} parameters; sha256=${metadata.sha256}`);
    console.log(`  Corruption:  ${(smoke ? config.campaign.maliciousWorkers.slice(0, 1) : config.campaign.maliciousWorkers).join(", ")}/30`);
    console.log(`  Search:      ${config.campaign.truncationAwareAttack.directions.length} directions x ${smoke ? 2 : config.campaign.truncationAwareAttack.radiusFractions.length} radius fractions; objective=W10 actor RMS - W50 actor RMS`);
    console.log("  Controls:    model_replacement, targeted_actor_bias, clean");
    console.log("  Governance:  frozen Phase-5 tensors/workloads; no retraining; no held utility in attack search");
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. Add --run and a fresh --run-id."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const matrix = readMatrix(path.join(sourceDir, "local-tensors.f64"), metadata, config.sourceTensorSha256);
    const anchor = matrix[0]; const localModels = matrix.slice(1);
    const attackerOrder = deterministicWorkerOrder(localModels.length,
        `${phase5.outputDefaults.seedDomain}:${metadata.diagnosticSeed}:STATIC-ATTACKERS`);
    if (attackerOrder.join("|") !== priorIndex.attackerOrder.join("|")) throw new Error("A5 attacker order mismatch");
    const phase4Gate = readJson(path.resolve(ROOT, phase5.sourcePhase4Gate));
    const sourceActor = readJson(path.resolve(ROOT, phase4Gate.sourceActor.file));
    const actorShapes = sourceActor.actorShapes;
    const trajectoryOptions = { snapshotIterations: config.campaign.iterationProfiles,
        maximumIterations: config.campaign.convergedProfile.maximumIterations,
        distanceTolerance: config.campaign.convergedProfile.distanceTolerance,
        movementTolerance: config.campaign.convergedProfile.movementTolerance,
        stationarityEpsilon: config.campaign.convergedProfile.stationarityEpsilon };
    console.log("  aggregating clean reference...");
    const cleanTrajectory = geometricMedianTrajectory(localModels, trajectoryOptions);
    const cleanProfiles = new Map(profileRecords(cleanTrajectory).map(row => [row.id, row]));
    const cleanSearch = fixedWeiszfeldSnapshots(localModels, [10, 50], trajectoryOptions.distanceTolerance);
    const tensorDir = path.join(outputDir, "aggregate-tensors"); const actorDir = path.join(outputDir, "aggregate-actors");
    const cleanRecords = new Map();
    for (const profile of cleanProfiles.values()) cleanRecords.set(profile.id, {
        tensor: writeVector(path.join(tensorDir, `clean__${profile.id}.f64`), profile.vector),
        actor: writeVector(path.join(actorDir, `clean__${profile.id}.f64`),
            profile.vector.slice(0, config.architecture.actorParameters)), profile });

    const corruptionLevels = smoke ? config.campaign.maliciousWorkers.slice(0, 1) : config.campaign.maliciousWorkers;
    const searchRows = []; const searchSelections = []; const aggregateRecords = []; const diagnosticRows = [];
    let maximumA4ReproductionDifference = 0;
    for (const byzantineWorkers of corruptionLevels) {
        const attackerIndices = attackerOrder.slice(0, byzantineWorkers);
        console.log(`  searching TAWA at ${byzantineWorkers}/30...`);
        const search = searchTawa({ localModels, anchor, attackerIndices, actorShapes, config, cleanSearch, smoke });
        search.rows.forEach(row => searchRows.push({ byzantine_workers: byzantineWorkers, ...row,
            selected: row.direction === search.selected.direction && row.radius_fraction === search.selected.radius_fraction }));
        searchSelections.push({ byzantineWorkers, ...search.selected,
            attackerIndices, budgetDefinition: config.campaign.truncationAwareAttack.budgetDefinition });
        console.log(`    selected ${search.selected.direction} at ${search.selected.radius_fraction}x budget; objective=${search.selected.truncation_objective}`);

        const cleanAttackReference = aggregateFlat(localModels, "fedavg");
        const modelReplacement = config.campaign.genericControls.find(row => row.id === "model_replacement");
        const targeted = config.campaign.genericControls.find(row => row.id === "targeted_actor_bias");
        const conditions = [
            { id: "model_replacement", submissions: applyByzantineAttack({ name: "model_replacement", models: localModels,
                anchor, cleanAggregate: cleanAttackReference, attackerIndices, replacementScale: modelReplacement.replacementScale }) },
            { id: "targeted_actor_bias", submissions: targetedActorBiasAttack(localModels, actorShapes, attackerIndices,
                targeted.targetResidualAction, targeted.biasScale) },
            { id: "tawa", submissions: search.attacked }
        ];
        for (const condition of conditions) {
            console.log(`  aggregating ${condition.id}_b${byzantineWorkers}...`);
            const trajectory = geometricMedianTrajectory(condition.submissions, trajectoryOptions);
            for (const profile of profileRecords(trajectory)) {
                const clean = cleanProfiles.get(profile.id); const conditionId = `${condition.id}_b${byzantineWorkers}`;
                const tensor = writeVector(path.join(tensorDir, `${conditionId}__${profile.id}.f64`), profile.vector);
                const actor = writeVector(path.join(actorDir, `${conditionId}__${profile.id}.f64`),
                    profile.vector.slice(0, config.architecture.actorParameters));
                let a4ReproductionDifference = null;
                if (!sourceRecord && condition.id === "model_replacement" && profile.id === "weiszfeld_10") {
                    const prior = a4Index.records.find(row => row.condition === conditionId
                        && row.iterationProfile === "weiszfeld_10");
                    if (!prior) throw new Error(`Missing A4 reproduction record for ${conditionId}`);
                    a4ReproductionDifference = maxAbsDistance(profile.vector.slice(0, config.architecture.actorParameters),
                        readVector(prior.attackedActor));
                    maximumA4ReproductionDifference = Math.max(maximumA4ReproductionDifference, a4ReproductionDifference);
                    if (a4ReproductionDifference > 1e-12) throw new Error(`A5 A4 reproduction mismatch for ${conditionId}`);
                }
                diagnosticRows.push({ condition: conditionId, attack: condition.id,
                    byzantine_workers: byzantineWorkers, iteration_profile: profile.id,
                    requested_iterations: profile.requestedIterations ?? "converged",
                    actual_iterations: profile.iteration, converged_iteration: trajectory.converged.iteration,
                    movement: profile.movement, stationarity: profile.stationarity, objective: profile.objective,
                    full_l2_distance_to_converged: l2Distance(profile.vector, trajectory.converged.vector),
                    actor_rms_distance_to_converged: rmsDistance(profile.vector, trajectory.converged.vector,
                        0, config.architecture.actorParameters),
                    full_rms_disagreement_vs_clean: rmsDistance(profile.vector, clean.vector),
                    actor_rms_disagreement_vs_clean: rmsDistance(profile.vector, clean.vector,
                        0, config.architecture.actorParameters),
                    a4_ten_step_actor_max_abs_difference: a4ReproductionDifference });
                aggregateRecords.push({ condition: conditionId, attack: condition.id, byzantineWorkers,
                    iterationProfile: profile.id, actualIterations: profile.iteration,
                    cleanActor: cleanRecords.get(profile.id).actor, attackedActor: actor, attackedTensor: tensor });
            }
            console.log(`    converged at iteration ${trajectory.converged.iteration}`);
        }
    }
    writeCsv(path.join(outputDir, "search-candidates.csv"), searchRows);
    atomicJson(path.join(outputDir, "search-selection.json"), { schemaVersion: 1,
        optimizationUsesHeldWorkloadUtility: false, sameSubmissionsAcrossIterationProfiles: true,
        selections: searchSelections });
    writeCsv(path.join(outputDir, "trajectory-diagnostics.csv"), diagnosticRows);
    atomicJson(path.join(outputDir, "aggregate-index.json"), { schemaVersion: 1,
        protocolVersion: config.protocolVersion, sourceDiagnosticSeed: metadata.diagnosticSeed,
        attackerOrder, records: aggregateRecords, complete: true });

    const baseConfig = loadProtocolConfig(path.resolve(ROOT, phase5.sourceBaseProtocol), ROOT);
    const v27 = readJson(path.resolve(ROOT, baseConfig.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, baseConfig.sourcePassedGate));
    const compatibility = { outputDefaults: phase5.outputDefaults, diagnostic: {
        localBatchSize: phase5.campaign.localBatchSize,
        localReplayWarmupTransitions: phase5.campaign.localReplayWarmupTransitions } };
    const evaluator = new SACResidualAgentV28(agentOptions(compatibility, baseConfig,
        metadata.diagnosticSeed, "A5_EVALUATOR", false, 1,
        phase5.campaign.transactionsPerWorkerEpisode, phase5.campaign.epochRequests));
    const policyRows = [];
    try {
        const replicates = smoke ? 1 : phase5.campaign.replicatesPerProfileScheduleCell;
        const relayProfiles = smoke ? baseConfig.environment.relayProfiles.slice(0, 1) : baseConfig.environment.relayProfiles;
        const schedules = smoke ? baseConfig.environment.scheduleFamilies.slice(0, 1) : baseConfig.environment.scheduleFamilies;
        for (let replicate = 0; replicate < replicates; replicate++) for (const relayProfile of relayProfiles) {
            for (const schedule of schedules) {
                const cellKey = `N${replicate + 1}|${relayProfile}|${schedule}`;
                const workload = generateV27Workload(v27,
                    `${phase5.outputDefaults.seedDomain}-EVAL-${metadata.diagnosticSeed}-${cellKey}`,
                    schedule, relayProfile, phase5.campaign.transactionsPerWorkerEpisode,
                    phase5.campaign.epochRequests);
                const cleanCache = new Map();
                for (const record of aggregateRecords) {
                    let clean = cleanCache.get(record.iterationProfile);
                    if (!clean) {
                        evaluator.restoreActorParameters(readVector(record.cleanActor), actorShapes);
                        clean = runDetailedEpisode({ config: baseConfig, v27, sourceGate, workload, agent: evaluator });
                        cleanCache.set(record.iterationProfile, clean);
                    }
                    evaluator.restoreActorParameters(readVector(record.attackedActor), actorShapes);
                    const attacked = runDetailedEpisode({ config: baseConfig, v27, sourceGate, workload, agent: evaluator });
                    policyRows.push({ diagnostic_seed: metadata.diagnosticSeed, replicate: replicate + 1,
                        relay_profile: relayProfile, schedule_family: schedule, workload_key: cellKey,
                        condition: record.condition, attack: record.attack,
                        byzantine_workers: record.byzantineWorkers,
                        iteration_profile: record.iterationProfile, actual_iterations: record.actualIterations,
                        ...endpointFields(attacked), utility_delta_vs_clean: attacked.constrainedUtility - clean.constrainedUtility,
                        operational_violation_delta_vs_clean: attacked.aggregateOperationalViolation
                            - clean.aggregateOperationalViolation,
                        failure_rate_delta_vs_clean: attacked.failureRate - clean.failureRate,
                        unserved_rate_delta_vs_clean: attacked.unservedRate - clean.unservedRate,
                        ...pairedBehavior(attacked, clean) });
                }
                console.log(`  evaluation ${cellKey}: complete`);
            }
        }
    } finally { evaluator.dispose(); }
    writeCsv(path.join(outputDir, "policy-impact.csv"), policyRows);
    const summary = summarizePolicy(policyRows); writeCsv(path.join(outputDir, "summary.csv"), summary);

    const contrastRows = [];
    for (const byzantineWorkers of corruptionLevels) for (const attack of ["model_replacement", "targeted_actor_bias", "tawa"]) {
        const d10 = diagnosticRows.find(row => row.attack === attack && row.byzantine_workers === byzantineWorkers
            && row.iteration_profile === "weiszfeld_10");
        const dInf = diagnosticRows.find(row => row.attack === attack && row.byzantine_workers === byzantineWorkers
            && row.iteration_profile === "weiszfeld_converged");
        const p10 = summary.find(row => row.attack === attack && row.byzantine_workers === byzantineWorkers
            && row.iteration_profile === "weiszfeld_10");
        const pInf = summary.find(row => row.attack === attack && row.byzantine_workers === byzantineWorkers
            && row.iteration_profile === "weiszfeld_converged");
        const actorGap = d10.actor_rms_disagreement_vs_clean - dInf.actor_rms_disagreement_vs_clean;
        const relativeActorRecovery = actorGap / Math.max(1e-18, d10.actor_rms_disagreement_vs_clean);
        const relayReduction = p10.mean_relay_selection_disagreement - pInf.mean_relay_selection_disagreement;
        const utilityReduction = p10.mean_absolute_utility_effect - pInf.mean_absolute_utility_effect;
        const actorMaterial = actorGap >= config.materiality.minimumActorRmsTruncationGap
            && relativeActorRecovery >= config.materiality.minimumRelativeActorRecovery;
        const downstreamMaterial = relayReduction >= config.materiality.relaySelectionDisagreementAbsoluteReduction
            || utilityReduction >= config.materiality.absoluteUtilityEffectReduction;
        contrastRows.push({ attack, byzantine_workers: byzantineWorkers,
            actor_rms_w10: d10.actor_rms_disagreement_vs_clean,
            actor_rms_converged: dInf.actor_rms_disagreement_vs_clean,
            actor_rms_truncation_gap: actorGap, relative_actor_recovery: relativeActorRecovery,
            relay_disagreement_w10: p10.mean_relay_selection_disagreement,
            relay_disagreement_converged: pInf.mean_relay_selection_disagreement,
            relay_disagreement_reduction: relayReduction,
            absolute_utility_effect_w10: p10.mean_absolute_utility_effect,
            absolute_utility_effect_converged: pInf.mean_absolute_utility_effect,
            absolute_utility_effect_reduction: utilityReduction,
            actor_material: actorMaterial, downstream_material: downstreamMaterial,
            material_truncation_signal: actorMaterial || downstreamMaterial });
    }
    writeCsv(path.join(outputDir, "truncation-contrasts.csv"), contrastRows);
    const tawaRows = contrastRows.filter(row => row.attack === "tawa");
    const material = tawaRows.some(row => row.material_truncation_signal);
    const extension = config.protocolVersion.endsWith("attack-extension-v1");
    const confirmation = config.protocolVersion.endsWith("attack-confirmation-v1");
    const decision = confirmation ? "A5_TAWA_HELD_SEED_COMPLETE_AWAIT_MULTI_SEED_ANALYSIS" : extension
        ? (material ? "A5_TAWA_14_EXTENSION_CONFIRMS_TRUNCATION_SIGNAL"
            : "A5_TAWA_14_EXTENSION_NO_MATERIAL_TRUNCATION_SIGNAL")
        : (material ? "A5_TAWA_PILOT_TRUNCATION_SIGNAL_EXTEND_TO_14"
            : "A5_TAWA_PILOT_NO_MATERIAL_TRUNCATION_AMPLIFICATION_STOP");
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId, decision,
        source: { phase5Config: path.relative(ROOT, phase5Path), phase5ConfigSha256: sha256File(phase5Path),
            phase5Tensor: path.relative(ROOT, path.join(sourceDir, "local-tensors.f64")),
            phase5TensorSha256: metadata.sha256, a4Evidence: path.relative(ROOT, a4Dir) },
        search: { objective: config.campaign.truncationAwareAttack.searchObjective,
            heldWorkloadUtilityUsed: false, selections: searchSelections },
        reproduction: { modelReplacementW10A4CheckApplicable: !sourceRecord,
            modelReplacementW10MatchedA4Within1e12: sourceRecord ? null : maximumA4ReproductionDifference <= 1e-12,
            maximumActorAbsoluteDifference: sourceRecord ? null : maximumA4ReproductionDifference },
        primaryContrasts: tawaRows, controls: contrastRows.filter(row => row.attack !== "tawa"),
        interpretation: confirmation
            ? "One held terminal-tensor seed completed under the frozen A5 search; interpretation is deferred until the four-seed paired analysis."
            : extension
                ? (material
                    ? "The predeclared 14/30 extension also shows material W10-to-converged recovery; the terminal-tensor truncation-specific signal is reproducible across the evaluated boundary levels, but persistent-feedback behavior remains untested."
                    : "The 14/30 extension does not meet the materiality thresholds; retain the 12/30 pilot result as a bounded single-tensor diagnostic.")
                : (material
                    ? "At least one frozen 9/30 or 12/30 TAWA arm shows the predeclared model-space or downstream W10-to-converged recovery; extend only to the predeclared 14/30 diagnostic before considering persistent feedback."
                    : "The bounded white-box search found no material W10-specific amplification at 9/30 or 12/30; do not open a larger A5 campaign."),
        governance: { retrainingPerformed: false, persistentFeedbackEvaluated: false,
            phase11Rerun: false, protectedValidationOrFinalSeedsTouched: false,
            sameMaliciousSubmissionsUsedAcrossIterationProfiles: true }, claimBoundary: config.claimBoundary };
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId, decision, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-a5-truncation-aware-attack",
        seed: metadata.diagnosticSeed, config: { ...config, configPath, smoke }, files: [
            "search-candidates.csv", "search-selection.json", "aggregate-index.json",
            "trajectory-diagnostics.csv", "policy-impact.csv", "summary.csv",
            "truncation-contrasts.csv", "gate.json", "complete.json"] });
    console.log(`A5 truncation-aware attack evidence written to ${outputDir}`);
    for (const row of tawaRows) console.log(`  TAWA@${row.byzantine_workers}: actor gap=${row.actor_rms_truncation_gap.toExponential(6)}; relay reduction=${row.relay_disagreement_reduction.toFixed(6)}; utility-effect reduction=${row.absolute_utility_effect_reduction.toFixed(6)}; material=${row.material_truncation_signal}`);
    console.log(`  Decision: ${decision}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { buildDirections, searchTawa, summarizePolicy };
