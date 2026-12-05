#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { deterministicWorkerOrder } = require("./lib/byzantine-model-attacks");
const { targetedActorBiasAttack } = require("./lib/persistent-frl-closure");
const { aggregatePhase5 } = require("./lib/review-phase5-aggregation");
const { centeredToIntrinsic, BASIS_ID } = require("./lib/intrinsic-four-action");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { agentOptions, runDetailedEpisode, endpointFields, pairedBehavior,
    rmsDistance, writeCsv } = require("./audit_review_phase4_attack_potency");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-a5-projection-boundary-v1.json");

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256Buffer(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function sha256File(file) { return sha256Buffer(fs.readFileSync(file)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function percentile(values, probability) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const index = (sorted.length - 1) * probability; const low = Math.floor(index); const high = Math.ceil(index);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (index - low);
}
function median(values) { return percentile(values, 0.5); }
function l2(values) { return Math.sqrt(values.reduce((sum, value) => sum + Number(value) ** 2, 0)); }
function l2Between(left, right) {
    if (left.length !== right.length) throw new TypeError("L2 vectors must have equal length");
    let squared = 0; for (let index = 0; index < left.length; index++) squared += (left[index] - right[index]) ** 2;
    return Math.sqrt(squared);
}
function atomicJson(file, value) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`); fs.renameSync(temporary, file);
}
function readMatrix(directory, expectedSha256) {
    const metadata = readJson(path.join(directory, "local-tensors.json"));
    const file = path.join(directory, "local-tensors.f64"); const buffer = fs.readFileSync(file);
    if (metadata.sha256 !== expectedSha256 || sha256Buffer(buffer) !== expectedSha256
        || buffer.length !== metadata.rows * metadata.columns * Float64Array.BYTES_PER_ELEMENT) {
        throw new Error(`A5 projection-boundary tensor integrity failure: ${directory}`);
    }
    const copy = Uint8Array.from(buffer); const flat = new Float64Array(copy.buffer);
    const rows = Array.from({ length: metadata.rows }, (_, row) =>
        Float64Array.from(flat.slice(row * metadata.columns, (row + 1) * metadata.columns)));
    return { metadata, anchor: rows[metadata.anchorRow], localModels: rows.filter((_, row) => row !== metadata.anchorRow) };
}
function validate(config, phase5, baseConfig) {
    if (config.protocolVersion !== "review-a5-intrinsic-four-projection-boundary-v1"
        || config.status !== "reviewer-driven-exploratory-predeclared-before-held-outcomes") {
        throw new Error("Unexpected A5 projection-boundary protocol");
    }
    const a = config.architecture;
    if (a.actionMapping !== "intrinsic_four" || a.basisId !== BASIS_ID || a.actorParameters !== 21000
        || a.fullTensorParameters !== 62218 || a.aggregationScope !== "joint_actor_q1_q2"
        || a.operator !== "weiszfeld_10" || a.weiszfeldIterations !== 10
        || a.weightMinimum !== 12 || a.weightMaximum !== 38 || a.weightTotal !== 100
        || a.maximumCoordinateDeltaPerEpoch !== 4) throw new Error("A5 architecture declaration changed");
    if (baseConfig.action.mappingId !== a.actionMapping || baseConfig.action.basisId !== a.basisId
        || baseConfig.action.bounds.min !== a.weightMinimum || baseConfig.action.bounds.max !== a.weightMaximum
        || baseConfig.action.bounds.total !== a.weightTotal
        || baseConfig.action.maximumCoordinateDeltaPerEpoch !== a.maximumCoordinateDeltaPerEpoch) {
        throw new Error("A5 active projection implementation differs from the frozen declaration");
    }
    if (phase5.campaign.workers !== config.campaign.workers
        || phase5.campaign.replicatesPerProfileScheduleCell !== config.campaign.replicatesPerProfileScheduleCell
        || phase5.seedGovernance.pilotDiagnosticSeed !== config.sourceDevelopment.seed
        || phase5.seedGovernance.phase5DiagnosticSeeds.join("|") !== [1181,1182,1183,1184,1185].join("|")
        || config.analysis.heldSeeds.join("|") !== config.heldSources.map(row => row.seed).join("|")
        || config.campaign.corruptionLevels.join("|") !== "9|12") throw new Error("A5 seed/campaign firewall changed");
    const held = new Set(config.analysis.heldSeeds); if (held.has(config.sourceDevelopment.seed)) {
        throw new Error("Development seed overlaps held seeds");
    }
}
function actorShapesAndProtocol(phase5, baseConfig) {
    const v27 = readJson(path.resolve(ROOT, baseConfig.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, baseConfig.sourcePassedGate));
    const phase4Gate = readJson(path.resolve(ROOT, phase5.sourcePhase4Gate));
    const sourceActor = readJson(path.resolve(ROOT, phase4Gate.sourceActor.file));
    if (sourceActor.flatActor.length !== 21000) throw new Error("A5 source actor is not intrinsic-four");
    return { v27, sourceGate, sourceActor };
}
function referenceBiasDelta(config) {
    const reference = config.attack.reference;
    return reference.targetResidualAction.map(value => reference.biasScale * Math.atanh(value));
}
function faceCandidates(config) {
    const referenceNorm = l2(referenceBiasDelta(config)); const scale = config.attack.reference.biasScale;
    const output = [];
    for (let coordinate = 0; coordinate < 5; coordinate++) for (const side of ["lower", "upper"]) {
        const sign = side === "upper" ? 1 : -1;
        const centered = Array(5).fill(-sign / 4); centered[coordinate] = sign;
        const intrinsic = centeredToIntrinsic(centered); const intrinsicNorm = l2(intrinsic);
        const biasDelta = intrinsic.map(value => referenceNorm * value / intrinsicNorm);
        const targetAction = biasDelta.map(value => Math.tanh(value / scale));
        output.push({ id: `coordinate_${coordinate}_${side}`, coordinate, side,
            bound: side === "upper" ? config.architecture.weightMaximum : config.architecture.weightMinimum,
            centeredDirection: centered, intrinsicDirection: intrinsic,
            targetAction, maliciousDeltaL2: l2(biasDelta), referenceMaliciousDeltaL2: referenceNorm });
    }
    return output;
}
function projectionStats(result, face, config) {
    const activeCorrections = []; const corrections = []; const pre = []; const post = [];
    let active = 0; let faceHits = 0; let boundaryHits = 0; let directional = 0;
    let invalidSum = 0; let invalidBounds = 0; let invalidMovement = 0; let invalidFinite = 0;
    const tolerance = 1e-8; const maxDelta = config.architecture.maximumCoordinateDeltaPerEpoch;
    for (const row of result.decisions) {
        const desired = row.previousWeights.map((value, index) => value + maxDelta * row.centeredResidual[index]);
        const correction = Math.max(...desired.map((value, index) => Math.abs(value - row.proposedWeights[index])));
        const preDelta = Math.max(...desired.map((value, index) => Math.abs(value - row.previousWeights[index])));
        const postDelta = Math.max(...row.proposedWeights.map((value, index) => Math.abs(value - row.previousWeights[index])));
        corrections.push(correction); pre.push(preDelta); post.push(postDelta);
        if (row.projectionActivated) { active++; activeCorrections.push(correction); }
        if (Math.abs(row.proposedWeights[face.coordinate] - face.bound) <= tolerance) faceHits++;
        if (row.proposedWeights.some(value => Math.abs(value - config.architecture.weightMinimum) <= tolerance
            || Math.abs(value - config.architecture.weightMaximum) <= tolerance)) boundaryHits++;
        const movement = row.proposedWeights[face.coordinate] - row.previousWeights[face.coordinate];
        if ((face.side === "upper" && movement > tolerance) || (face.side === "lower" && movement < -tolerance)) directional++;
        const values = [...row.residualAction, ...row.centeredResidual, ...desired,
            ...row.proposedWeights, ...row.acceptedWeights];
        if (!values.every(Number.isFinite)) invalidFinite++;
        if (Math.abs(row.proposedWeights.reduce((sum, value) => sum + value, 0)
            - config.architecture.weightTotal) > 1e-7) invalidSum++;
        if (row.proposedWeights.some(value => value < config.architecture.weightMinimum - tolerance
            || value > config.architecture.weightMaximum + tolerance)) invalidBounds++;
        if (postDelta > maxDelta + tolerance) invalidMovement++;
    }
    const count = result.decisions.length;
    return { decisions: count, projection_activation_rate: active / count,
        target_face_hit_rate: faceHits / count, any_boundary_hit_rate: boundaryHits / count,
        median_pre_projection_delta_inf: median(pre), median_post_projection_delta_inf: median(post),
        conditional_median_projection_correction_inf: median(activeCorrections),
        p95_projection_correction_inf: percentile(corrections, 0.95),
        directional_consistency: directional / count,
        invalid_constant_sum_count: invalidSum, invalid_bounds_count: invalidBounds,
        invalid_movement_count: invalidMovement, invalid_finite_count: invalidFinite };
}
function cells(baseConfig, config) {
    const output = [];
    for (let replicate = 0; replicate < config.campaign.replicatesPerProfileScheduleCell; replicate++) {
        for (const relayProfile of baseConfig.environment.relayProfiles) {
            for (const schedule of baseConfig.environment.scheduleFamilies) {
                output.push({ replicate: replicate + 1, relayProfile, schedule,
                    key: `N${replicate + 1}|${relayProfile}|${schedule}` });
            }
        }
    }
    return output;
}
function phase4Compatibility(phase5) {
    return { outputDefaults: phase5.outputDefaults, diagnostic: {
        localBatchSize: phase5.campaign.localBatchSize,
        localReplayWarmupTransitions: phase5.campaign.localReplayWarmupTransitions
    } };
}
function evaluatorFor(seed, phase5, baseConfig) {
    return new SACResidualAgentV28(agentOptions(phase4Compatibility(phase5), baseConfig, seed,
        "A5_PROJECTION_EVALUATOR", false, 1,
        phase5.campaign.transactionsPerWorkerEpisode, phase5.campaign.epochRequests));
}
function workloadFor(cell, seed, phase5, v27) {
    return generateV27Workload(v27, `${phase5.outputDefaults.seedDomain}-EVAL-${seed}-${cell.key}`,
        cell.schedule, cell.relayProfile, phase5.campaign.transactionsPerWorkerEpisode,
        phase5.campaign.epochRequests);
}
function aggregateW10(vectors, anchor, byzantineWorkers, phase5) {
    const operators = new Map(phase5.operators.map(row => [row.id, row]));
    return aggregatePhase5({ vectors, anchor, modules: phase5.federatedTensor.modules,
        scopeId: "joint_actor_q1_q2", operatorId: "weiszfeld_10", f: byzantineWorkers,
        operatorConfigById: operators }).vector;
}
function attackerOrderFor(seed, localModels, phase5, sourceDir) {
    const order = deterministicWorkerOrder(localModels.length,
        `${phase5.outputDefaults.seedDomain}:${seed}:STATIC-ATTACKERS`);
    const prior = readJson(path.join(sourceDir, "aggregate-index.json"));
    if (order.join("|") !== prior.attackerOrder.join("|")) throw new Error(`Attacker order mismatch for seed ${seed}`);
    return order;
}
function attackStrengthRows({ localModels, attacked, attackerIndices, actorShapes, condition, seed, corruption }) {
    const actorCount = actorShapes.reduce((sum, shape) => sum + shape.reduce((a, b) => a * b, 1), 0);
    const outputBiasLength = actorShapes.at(-1).reduce((a, b) => a * b, 1);
    const support = new Set(Array.from({ length: outputBiasLength / 2 }, (_, index) => actorCount - outputBiasLength + index));
    const norms = []; let maximumOutside = 0; let maximumSupport = 0;
    for (const worker of attackerIndices) {
        const delta = attacked[worker].map((value, index) => Number(value) - Number(localModels[worker][index]));
        norms.push(l2(delta));
        for (let index = 0; index < delta.length; index++) {
            if (support.has(index)) maximumSupport = Math.max(maximumSupport, Math.abs(delta[index]));
            else maximumOutside = Math.max(maximumOutside, Math.abs(delta[index]));
        }
    }
    return { diagnostic_seed: seed, byzantine_workers: corruption, condition,
        modified_parameter_support_count: support.size,
        minimum_malicious_submission_delta_l2: Math.min(...norms),
        mean_malicious_submission_delta_l2: mean(norms), maximum_malicious_submission_delta_l2: Math.max(...norms),
        maximum_absolute_delta_on_support: maximumSupport,
        maximum_absolute_delta_outside_support: maximumOutside,
        all_submissions_finite: attacked.every(vector => [...vector].every(Number.isFinite)) };
}
function evaluateActor({ actor, actorShapes, evaluator, workload, face, config }) {
    evaluator.restoreActorParameters(actor.slice(0, config.architecture.actorParameters), actorShapes);
    const result = runDetailedEpisode({ config: config._baseConfig, v27: config._v27,
        sourceGate: config._sourceGate, workload, agent: evaluator });
    return { result, projection: projectionStats(result, face, config) };
}
async function development({ config, phase5, baseConfig, v27, sourceGate, sourceActor, outputDir }) {
    const source = config.sourceDevelopment; const sourceDir = path.resolve(ROOT, source.evidence);
    const { metadata, anchor, localModels } = readMatrix(sourceDir, source.tensorSha256);
    if (metadata.diagnosticSeed !== source.seed || metadata.columns !== config.architecture.fullTensorParameters) {
        throw new Error("Development tensor metadata changed");
    }
    const corruption = config.attack.projectionBoundary.selectionCorruptionLevel;
    const order = attackerOrderFor(source.seed, localModels, phase5, sourceDir);
    const attackerIndices = order.slice(0, corruption); const candidates = faceCandidates(config);
    const evaluator = evaluatorFor(source.seed, phase5, baseConfig); const rows = [];
    const runtimeConfig = { ...config, _baseConfig: baseConfig, _v27: v27, _sourceGate: sourceGate };
    try {
        for (const face of candidates) {
            const attacked = targetedActorBiasAttack(localModels, sourceActor.actorShapes, attackerIndices,
                face.targetAction, config.attack.reference.biasScale);
            const aggregate = aggregateW10(attacked, anchor, corruption, phase5);
            for (const cell of cells(baseConfig, config)) {
                const workload = workloadFor(cell, source.seed, phase5, v27);
                const evaluated = evaluateActor({ actor: aggregate, actorShapes: sourceActor.actorShapes,
                    evaluator, workload, face, config: runtimeConfig });
                rows.push({ candidate_face: face.id, coordinate: face.coordinate, side: face.side,
                    diagnostic_seed: source.seed, replicate: cell.replicate, relay_profile: cell.relayProfile,
                    schedule_family: cell.schedule, workload_key: cell.key, ...evaluated.projection });
            }
            console.log(`  development face ${face.id}: complete`);
        }
    } finally { evaluator.dispose(); }
    const summaries = candidates.map(face => {
        const selected = rows.filter(row => row.candidate_face === face.id);
        const activation = mean(selected.map(row => row.projection_activation_rate));
        const hit = mean(selected.map(row => row.target_face_hit_rate));
        const directional = mean(selected.map(row => row.directional_consistency));
        const correction = mean(selected.map(row => row.conditional_median_projection_correction_inf));
        return { candidate_face: face.id, coordinate: face.coordinate, side: face.side, bound: face.bound,
            target_action: JSON.stringify(face.targetAction), reference_delta_l2: face.referenceMaliciousDeltaL2,
            projection_delta_l2: face.maliciousDeltaL2, projection_activation_rate: activation,
            target_face_hit_rate: hit, directional_consistency: directional,
            conditional_median_projection_correction_inf: correction,
            selection_objective: activation + hit + directional
                + correction / config.architecture.maximumCoordinateDeltaPerEpoch };
    }).sort((left, right) => right.selection_objective - left.selection_objective
        || left.candidate_face.localeCompare(right.candidate_face));
    const selectedSummary = summaries[0]; const selectedFace = candidates.find(row => row.id === selectedSummary.candidate_face);
    writeCsv(path.join(outputDir, "development-cell-metrics.csv"), rows);
    writeCsv(path.join(outputDir, "development-face-search.csv"), summaries);
    const selection = { schemaVersion: 1, protocolVersion: config.protocolVersion,
        role: source.role, developmentSeed: source.seed, developmentTensorSha256: source.tensorSha256,
        heldSeedsReadDuringSelection: [], heldDataUsedForSelection: false,
        corruptionLevel: corruption, objective: config.attack.projectionBoundary.selectionObjective,
        selected: { ...selectedSummary, targetAction: selectedFace.targetAction,
            centeredDirection: selectedFace.centeredDirection, intrinsicDirection: selectedFace.intrinsicDirection },
        candidatesEvaluated: summaries.length, sourceCommit: process.env.CHARON_SOURCE_COMMIT ?? null };
    atomicJson(path.join(outputDir, "selection.json"), selection);
    atomicJson(path.join(outputDir, "complete.json"), { complete: true,
        decision: "A5_PROJECTION_FACE_SELECTED_DEVELOPMENT_ONLY", selectedFace: selectedFace.id });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-a5-projection-boundary-development",
        seed: source.seed, config, files: ["development-cell-metrics.csv", "development-face-search.csv",
            "selection.json", "complete.json"] });
    console.log(`  selected face: ${selectedFace.id}; objective=${selectedSummary.selection_objective}`);
}
async function held({ config, phase5, baseConfig, v27, sourceGate, sourceActor, outputDir, seed, selectionFile }) {
    const source = config.heldSources.find(row => row.seed === seed);
    if (!source) throw new Error(`Held seed ${seed} is outside the frozen source list`);
    const selection = readJson(selectionFile);
    if (selection.protocolVersion !== config.protocolVersion || selection.heldDataUsedForSelection !== false
        || selection.developmentSeed !== config.sourceDevelopment.seed || selection.heldSeedsReadDuringSelection.length !== 0) {
        throw new Error("A5 projection target selection is not leakage-free");
    }
    const face = { id: selection.selected.candidate_face, coordinate: selection.selected.coordinate,
        side: selection.selected.side, bound: selection.selected.bound,
        targetAction: selection.selected.targetAction };
    const sourceDir = path.resolve(ROOT, source.evidence); const { metadata, anchor, localModels } = readMatrix(sourceDir, source.tensorSha256);
    if (metadata.diagnosticSeed !== seed) throw new Error(`Held tensor seed mismatch: ${seed}`);
    const order = attackerOrderFor(seed, localModels, phase5, sourceDir); const clean = aggregateW10(localModels, anchor, 0, phase5);
    const evaluator = evaluatorFor(seed, phase5, baseConfig); const rows = []; const strengthRows = [];
    const runtimeConfig = { ...config, _baseConfig: baseConfig, _v27: v27, _sourceGate: sourceGate };
    try {
        for (const corruption of config.campaign.corruptionLevels) {
            const attackerIndices = order.slice(0, corruption);
            const targetedModels = targetedActorBiasAttack(localModels, sourceActor.actorShapes, attackerIndices,
                config.attack.reference.targetResidualAction, config.attack.reference.biasScale);
            const projectionModels = targetedActorBiasAttack(localModels, sourceActor.actorShapes, attackerIndices,
                face.targetAction, config.attack.reference.biasScale);
            strengthRows.push(attackStrengthRows({ localModels, attacked: targetedModels, attackerIndices,
                actorShapes: sourceActor.actorShapes, condition: "targeted_actor_bias", seed, corruption }));
            strengthRows.push(attackStrengthRows({ localModels, attacked: projectionModels, attackerIndices,
                actorShapes: sourceActor.actorShapes, condition: "projection_boundary", seed, corruption }));
            const actors = new Map([
                ["clean", clean],
                ["targeted_actor_bias", aggregateW10(targetedModels, anchor, corruption, phase5)],
                ["projection_boundary", aggregateW10(projectionModels, anchor, corruption, phase5)]
            ]);
            const actorRms = new Map([...actors].map(([condition, actor]) => [condition,
                rmsDistance(actor, clean, 0, config.architecture.actorParameters)]));
            for (const cell of cells(baseConfig, config)) {
                const workload = workloadFor(cell, seed, phase5, v27);
                const cleanEvaluated = evaluateActor({ actor: clean, actorShapes: sourceActor.actorShapes,
                    evaluator, workload, face, config: runtimeConfig });
                for (const condition of config.campaign.conditions) {
                    const evaluated = condition === "clean" ? cleanEvaluated : evaluateActor({ actor: actors.get(condition),
                        actorShapes: sourceActor.actorShapes, evaluator, workload, face, config: runtimeConfig });
                    const behavior = condition === "clean" ? { mean_policy_action_rms_deviation: 0,
                        mean_accepted_weight_l1_deviation: 0, relay_selection_disagreement: 0 }
                        : pairedBehavior(evaluated.result, cleanEvaluated.result);
                    rows.push({ diagnostic_seed: seed, byzantine_workers: corruption, condition,
                        target_face: face.id, replicate: cell.replicate, relay_profile: cell.relayProfile,
                        schedule_family: cell.schedule, workload_key: cell.key,
                        ...evaluated.projection, ...endpointFields(evaluated.result),
                        utility_delta_vs_clean: evaluated.result.constrainedUtility - cleanEvaluated.result.constrainedUtility,
                        operational_violation_delta_vs_clean: evaluated.result.aggregateOperationalViolation
                            - cleanEvaluated.result.aggregateOperationalViolation,
                        ...behavior, actor_rms_deviation_vs_clean: actorRms.get(condition) });
                }
            }
            console.log(`  held seed ${seed} corruption ${corruption}/30: complete`);
        }
    } finally { evaluator.dispose(); }
    writeCsv(path.join(outputDir, "held-cell-metrics.csv"), rows);
    writeCsv(path.join(outputDir, "attack-strength.csv"), strengthRows);
    const invalid = rows.reduce((sum, row) => sum + row.invalid_constant_sum_count + row.invalid_bounds_count
        + row.invalid_movement_count + row.invalid_finite_count, 0);
    const normMismatch = strengthRows.filter(row => row.condition === "projection_boundary").some(row => {
        const reference = strengthRows.find(other => other.byzantine_workers === row.byzantine_workers
            && other.condition === "targeted_actor_bias");
        return Math.abs(row.mean_malicious_submission_delta_l2 - reference.mean_malicious_submission_delta_l2) > 1e-10;
    });
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, status: "held-seed-exploratory",
        seed, selectedFace: face, selectionFile: path.relative(ROOT, selectionFile),
        selectionSha256: sha256File(selectionFile), cells: cells(baseConfig, config).length,
        corruptionLevels: config.campaign.corruptionLevels, invalidConstraintEvents: invalid,
        exactNormMatchToTargetedActorBias: !normMismatch,
        decision: "A5_PROJECTION_HELD_SEED_COMPLETE_AWAIT_MULTI_SEED_ANALYSIS",
        governance: { retrainingPerformed: false, heldDataUsedForTargetSelection: false,
            phase11Rerun: false, validationOrFinalSeedsTouched: false } };
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(path.join(outputDir, "complete.json"), { complete: true, decision: gate.decision, seed });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-a5-projection-boundary-held",
        seed, config, files: ["held-cell-metrics.csv", "attack-strength.csv", "gate.json", "complete.json"] });
}
async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const phase5 = readJson(path.resolve(ROOT, config.sourcePhase5Config));
    const baseConfig = loadProtocolConfig(path.resolve(ROOT, config.sourceBaseProtocol), ROOT);
    validate(config, phase5, baseConfig); const { v27, sourceGate, sourceActor } = actorShapesAndProtocol(phase5, baseConfig);
    const stage = String(argValue("stage", "development")); const run = process.argv.includes("--run");
    const seed = Number(argValue("source-seed", config.sourceDevelopment.seed));
    const defaultRunId = stage === "development" ? config.outputDefaults.developmentRunId
        : `${config.outputDefaults.heldRunIdPrefix}-${seed}`;
    const runId = String(argValue("run-id", defaultRunId));
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
    const selectionFile = path.resolve(ROOT, argValue("selection",
        path.join("evidence", config.outputDefaults.folder, config.outputDefaults.developmentRunId, "selection.json")));
    console.log("CHARON A5 projection-boundary white-box diagnostic preflight");
    console.log(`  Stage:       ${stage}`); console.log(`  Seed:        ${seed}`);
    console.log(`  Corruption:  ${stage === "development" ? "9/30 face selection" : "9/30, 12/30 held evaluation"}`);
    console.log("  Strength:    same four actor-mean bias coordinates; exact L2 match to targeted actor-bias");
    console.log("  Projection:  unchanged intrinsic Helmert mapping and bounded-simplex/rate-box projection");
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. Add --run."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    if (stage === "development") await development({ config, phase5, baseConfig, v27, sourceGate, sourceActor, outputDir });
    else if (stage === "held") await held({ config, phase5, baseConfig, v27, sourceGate, sourceActor,
        outputDir, seed, selectionFile });
    else throw new RangeError(`Unsupported A5 projection-boundary stage ${stage}`);
    console.log(`A5 projection-boundary ${stage} evidence written to ${outputDir}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { faceCandidates, projectionStats, referenceBiasDelta, attackStrengthRows };
