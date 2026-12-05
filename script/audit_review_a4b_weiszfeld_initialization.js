#!/usr/bin/env node
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { deterministicWorkerOrder, applyByzantineAttack } = require("./lib/byzantine-model-attacks");
const { aggregateFlat } = require("./lib/tensor-aggregation");
const { targetedActorBiasAttack } = require("./lib/persistent-frl-closure");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { geometricMedianTrajectory } = require("./audit_review_a4_weiszfeld_convergence");
const { agentOptions, runDetailedEpisode, endpointFields, pairedBehavior,
    rmsDistance, writeCsv } = require("./audit_review_phase4_attack_potency");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-a4b-weiszfeld-initialization-v1.json");
const DECISION = "A4B_WEISZFELD_INITIALIZATION_SENSITIVITY_COMPLETE_RESULTS_REPORTABLE";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256Buffer(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function sha256File(file) { return sha256Buffer(fs.readFileSync(file)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function percentile(sorted, probability) {
    const position = (sorted.length - 1) * probability; const low = Math.floor(position); const high = Math.ceil(position);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}
function atomicJson(file, value) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`); fs.renameSync(temporary, file);
}
function readMatrix(source, expectedSha256) {
    const metadata = readJson(path.join(source, "local-tensors.json"));
    const buffer = fs.readFileSync(path.join(source, "local-tensors.f64"));
    if (metadata.complete !== true || metadata.sha256 !== expectedSha256
        || sha256Buffer(buffer) !== expectedSha256
        || buffer.length !== metadata.rows * metadata.columns * Float64Array.BYTES_PER_ELEMENT) {
        throw new Error(`A4-B source tensor integrity failure: ${source}`);
    }
    const copy = Uint8Array.from(buffer); const flat = new Float64Array(copy.buffer);
    return { metadata, matrix: Array.from({ length: metadata.rows }, (_, row) =>
        Float64Array.from(flat.slice(row * metadata.columns, (row + 1) * metadata.columns))) };
}
function writeVector(file, vector) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const typed = Float64Array.from(vector); fs.writeFileSync(file, Buffer.from(typed.buffer));
    return { file: path.relative(ROOT, file), parameters: typed.length, sha256: sha256File(file) };
}
function validate(config, phase5) {
    if (config.protocolVersion !== "review-a4b-intrinsic-four-weiszfeld-initialization-v1"
        || config.status !== "post-review-sensitivity-frozen-before-initializer-outcomes") {
        throw new Error("Unexpected A4-B protocol");
    }
    if (phase5.protocolVersion !== "review-phase5-intrinsic-four-robust-aggregation-v1"
        || config.architecture.actionMapping !== "intrinsic_four"
        || config.architecture.actorParameters !== 21000
        || config.architecture.fullTensorParameters !== 62218
        || config.campaign.initializers.join("|") !== "arithmetic_mean|coordinate_median"
        || config.campaign.primaryMaliciousWorkers.join("|") !== "9|12"
        || config.campaign.developmentOnlyMaliciousWorkers.join("|") !== "14"
        || config.campaign.attacks.map(row => row.id).join("|")
            !== "model_replacement|normalized|min_max|targeted_actor_bias"
        || config.campaign.fixedIterations !== 10 || config.campaign.retrain !== false
        || config.campaign.changeCanonicalImplementation !== false
        || config.campaign.sameAttackedSubmissionsAcrossInitializers !== true) {
        throw new Error("A4-B frozen scope changed");
    }
    if (config.sources.map(row => row.seed).join("|") !== "1181|1182|1183|1184|1185"
        || config.analysis.heldSeeds.join("|") !== "1182|1183|1184|1185") {
        throw new Error("A4-B frozen tensor-seed roles changed");
    }
}
function profileRecords(trajectory) {
    const fixed = trajectory.snapshots.get(10);
    return [{ id: "weiszfeld_10", requestedIterations: 10, ...fixed },
        { id: "weiszfeld_converged", requestedIterations: null, ...trajectory.converged }];
}
function buildSubmissions(config, localModels, anchor, attackerIndices, actorShapes) {
    const cleanAggregate = aggregateFlat(localModels, "fedavg"); const result = [];
    for (const attack of config.campaign.attacks) {
        let submissions;
        if (attack.id === "targeted_actor_bias") {
            submissions = targetedActorBiasAttack(localModels, actorShapes, attackerIndices,
                attack.targetResidualAction, attack.biasScale);
        } else {
            const overrides = attack.id === "model_replacement" ? { replacementScale: attack.replacementScale }
                : attack.id === "normalized" ? { normalizedScale: attack.normalizedScale }
                    : { adaptiveBoundaryFraction: attack.adaptiveBoundaryFraction };
            submissions = applyByzantineAttack({ name: attack.id, models: localModels, anchor,
                cleanAggregate, attackerIndices, ...overrides });
        }
        result.push({ attack: attack.id, role: attack.role, submissions });
    }
    return result;
}
function trajectoryOptions(config, initializer) {
    return { initializer, snapshotIterations: [config.campaign.fixedIterations],
        maximumIterations: config.campaign.convergedProfile.maximumIterations,
        distanceTolerance: config.campaign.convergedProfile.distanceTolerance,
        movementTolerance: config.campaign.convergedProfile.movementTolerance,
        stationarityEpsilon: config.campaign.convergedProfile.stationarityEpsilon };
}
function cellKey(row) { return `${row.replicate}|${row.relay_profile}|${row.schedule_family}|${row.workload_key}`; }
function interval(valuesBySeed, config, label, hierarchical = true) {
    const seeds = [...valuesBySeed.keys()].sort((a, b) => Number(a) - Number(b));
    if (!seeds.length) throw new Error(`No A4-B held values for ${label}`);
    const rng = seedrandom(`${config.analysis.bootstrapSeed}:${label}`); const estimates = [];
    for (let replicate = 0; replicate < config.analysis.bootstrapReplicates; replicate++) {
        const seedMeans = [];
        for (let draw = 0; draw < seeds.length; draw++) {
            const values = valuesBySeed.get(seeds[Math.floor(rng() * seeds.length)]);
            if (!hierarchical) seedMeans.push(values[0]);
            else {
                let sum = 0;
                for (let index = 0; index < values.length; index++) sum += values[Math.floor(rng() * values.length)];
                seedMeans.push(sum / values.length);
            }
        }
        estimates.push(mean(seedMeans));
    }
    estimates.sort((a, b) => a - b);
    return { estimate: mean(seeds.map(seed => mean(valuesBySeed.get(seed)))),
        ci95_low: percentile(estimates, 0.025), ci95_high: percentile(estimates, 0.975),
        seeds: seeds.length, bootstrap_replicates: config.analysis.bootstrapReplicates };
}
function groupedInterval(rows, endpoint, config, label, hierarchical) {
    const values = new Map();
    for (const row of rows) {
        const seed = String(row.seed); if (!values.has(seed)) values.set(seed, []);
        values.get(seed).push(Number(row[endpoint]));
    }
    return interval(values, config, label, hierarchical);
}

async function runSeed({ config, phase5, source, baseConfig, v27, sourceGate, sourceActor, outputDir }) {
    const sourceDir = path.resolve(ROOT, source.evidence); const { metadata, matrix } = readMatrix(sourceDir, source.sha256);
    if (metadata.diagnosticSeed !== source.seed || metadata.actorParameters !== config.architecture.actorParameters
        || metadata.columns !== config.architecture.fullTensorParameters) throw new Error(`A4-B metadata mismatch ${source.seed}`);
    const priorIndex = readJson(path.join(sourceDir, "aggregate-index.json"));
    const anchor = matrix[0]; const localModels = matrix.slice(1);
    const attackerOrder = deterministicWorkerOrder(localModels.length,
        `${phase5.outputDefaults.seedDomain}:${source.seed}:STATIC-ATTACKERS`);
    if (attackerOrder.join("|") !== priorIndex.attackerOrder.join("|")) throw new Error(`A4-B attacker order mismatch ${source.seed}`);
    const corruptionLevels = config.campaign.primaryMaliciousWorkers.concat(
        source.role === "development" ? config.campaign.developmentOnlyMaliciousWorkers : []);
    const attackedByCondition = [];
    for (const byzantineWorkers of corruptionLevels) {
        const submissions = buildSubmissions(config, localModels, anchor,
            attackerOrder.slice(0, byzantineWorkers), sourceActor.actorShapes);
        submissions.forEach(row => attackedByCondition.push({ ...row, byzantineWorkers,
            condition: `${row.attack}_b${byzantineWorkers}` }));
    }
    const seedDir = path.join(outputDir, "per-seed", String(source.seed));
    const actorDir = path.join(seedDir, "aggregate-actors"); fs.mkdirSync(actorDir, { recursive: true });
    const diagnostics = []; const records = []; const cleanRecords = new Map();
    for (const initializer of config.campaign.initializers) {
        console.log(`  seed ${source.seed}: clean ${initializer}`);
        const cleanTrajectory = geometricMedianTrajectory(localModels, trajectoryOptions(config, initializer));
        const cleanProfiles = new Map(profileRecords(cleanTrajectory).map(row => [row.id, row]));
        for (const profile of cleanProfiles.values()) {
            const actor = profile.vector.slice(0, config.architecture.actorParameters);
            const stored = writeVector(path.join(actorDir, `clean__${initializer}__${profile.id}.f64`), actor);
            cleanRecords.set(`${initializer}|${profile.id}`, { profile, actor, stored });
            diagnostics.push({ seed: source.seed, role: source.role, initializer, condition: "clean_b0",
                attack: "clean", attack_role: "clean", byzantine_workers: 0, iteration_profile: profile.id,
                actual_iterations: profile.iteration, converged_iteration: cleanTrajectory.converged.iteration,
                movement: profile.movement, stationarity: profile.stationarity, objective: profile.objective,
                actor_rms_disagreement_vs_clean: 0, actor_rms_distance_to_converged:
                    rmsDistance(profile.vector, cleanTrajectory.converged.vector, 0, config.architecture.actorParameters) });
        }
        for (const condition of attackedByCondition) {
            const trajectory = geometricMedianTrajectory(condition.submissions, trajectoryOptions(config, initializer));
            console.log(`  seed ${source.seed}: ${initializer}/${condition.condition} converged=${trajectory.converged.iteration}`);
            for (const profile of profileRecords(trajectory)) {
                const clean = cleanRecords.get(`${initializer}|${profile.id}`);
                const actor = profile.vector.slice(0, config.architecture.actorParameters);
                const stored = writeVector(path.join(actorDir,
                    `${condition.condition}__${initializer}__${profile.id}.f64`), actor);
                diagnostics.push({ seed: source.seed, role: source.role, initializer,
                    condition: condition.condition, attack: condition.attack, attack_role: condition.role,
                    byzantine_workers: condition.byzantineWorkers, iteration_profile: profile.id,
                    actual_iterations: profile.iteration, converged_iteration: trajectory.converged.iteration,
                    movement: profile.movement, stationarity: profile.stationarity, objective: profile.objective,
                    actor_rms_disagreement_vs_clean: rmsDistance(profile.vector, clean.profile.vector,
                        0, config.architecture.actorParameters),
                    actor_rms_distance_to_converged: rmsDistance(profile.vector, trajectory.converged.vector,
                        0, config.architecture.actorParameters) });
                records.push({ initializer, condition: condition.condition, attack: condition.attack,
                    attackRole: condition.role, byzantineWorkers: condition.byzantineWorkers,
                    iterationProfile: profile.id, actualIterations: profile.iteration, actor, stored,
                    cleanActor: clean.actor });
            }
        }
    }
    writeCsv(path.join(seedDir, "trajectory-diagnostics.csv"), diagnostics);
    const compatibility = { outputDefaults: phase5.outputDefaults, diagnostic: {
        localBatchSize: phase5.campaign.localBatchSize,
        localReplayWarmupTransitions: phase5.campaign.localReplayWarmupTransitions } };
    const evaluator = new SACResidualAgentV28(agentOptions(compatibility, baseConfig,
        source.seed, "A4B_EVALUATOR", false, 1, phase5.campaign.transactionsPerWorkerEpisode,
        phase5.campaign.epochRequests));
    const policyRows = []; const cleanRows = [];
    try {
        for (let replicate = 0; replicate < phase5.campaign.replicatesPerProfileScheduleCell; replicate++) {
            for (const relayProfile of baseConfig.environment.relayProfiles) for (const schedule of baseConfig.environment.scheduleFamilies) {
                const workloadKey = `N${replicate + 1}|${relayProfile}|${schedule}`;
                const workload = generateV27Workload(v27,
                    `${phase5.outputDefaults.seedDomain}-EVAL-${source.seed}-${workloadKey}`,
                    schedule, relayProfile, phase5.campaign.transactionsPerWorkerEpisode,
                    phase5.campaign.epochRequests);
                const cleanCache = new Map();
                for (const record of records) {
                    const cleanKey = `${record.initializer}|${record.iterationProfile}`;
                    let clean = cleanCache.get(cleanKey);
                    if (!clean) {
                        evaluator.restoreActorParameters(record.cleanActor, sourceActor.actorShapes);
                        clean = runDetailedEpisode({ config: baseConfig, v27, sourceGate, workload, agent: evaluator });
                        cleanCache.set(cleanKey, clean);
                        cleanRows.push({ seed: source.seed, role: source.role, replicate: replicate + 1,
                            relay_profile: relayProfile, schedule_family: schedule, workload_key: workloadKey,
                            initializer: record.initializer, iteration_profile: record.iterationProfile,
                            ...endpointFields(clean) });
                    }
                    evaluator.restoreActorParameters(record.actor, sourceActor.actorShapes);
                    const attacked = runDetailedEpisode({ config: baseConfig, v27, sourceGate, workload, agent: evaluator });
                    policyRows.push({ seed: source.seed, role: source.role, replicate: replicate + 1,
                        relay_profile: relayProfile, schedule_family: schedule, workload_key: workloadKey,
                        initializer: record.initializer, condition: record.condition, attack: record.attack,
                        attack_role: record.attackRole, byzantine_workers: record.byzantineWorkers,
                        iteration_profile: record.iterationProfile, actual_iterations: record.actualIterations,
                        ...endpointFields(attacked), utility_delta_vs_clean: attacked.constrainedUtility - clean.constrainedUtility,
                        operational_violation_delta_vs_clean: attacked.aggregateOperationalViolation - clean.aggregateOperationalViolation,
                        ...pairedBehavior(attacked, clean) });
                }
                console.log(`  seed ${source.seed}: evaluation ${workloadKey} complete`);
            }
        }
    } finally { evaluator.dispose(); }
    writeCsv(path.join(seedDir, "clean-policy.csv"), cleanRows);
    writeCsv(path.join(seedDir, "policy-impact.csv"), policyRows);
    atomicJson(path.join(seedDir, "complete.json"), { schemaVersion: 1, seed: source.seed,
        role: source.role, sourceTensorSha256: source.sha256, complete: true });
    return { diagnostics, policyRows, cleanRows };
}

function pairedRows(allDiagnostics, allPolicyRows, allCleanRows, config) {
    const diagnosticContrasts = []; const policyContrasts = []; const cleanContrasts = [];
    const held = new Set(config.analysis.heldSeeds.map(String));
    for (const seed of config.sources.map(row => row.seed)) {
        const seedDiagnostics = allDiagnostics.filter(row => row.seed === seed && row.iteration_profile === "weiszfeld_10");
        for (const meanRow of seedDiagnostics.filter(row => row.initializer === "arithmetic_mean" && row.attack !== "clean")) {
            const coordinate = seedDiagnostics.find(row => row.initializer === "coordinate_median"
                && row.attack === meanRow.attack && row.byzantine_workers === meanRow.byzantine_workers);
            if (!coordinate) throw new Error(`Missing A4-B diagnostic pair ${seed}/${meanRow.condition}`);
            diagnosticContrasts.push({ seed, role: held.has(String(seed)) ? "held" : "development",
                attack: meanRow.attack, attack_role: meanRow.attack_role,
                byzantine_workers: meanRow.byzantine_workers,
                mean_init_actor_rms: meanRow.actor_rms_disagreement_vs_clean,
                coordinate_init_actor_rms: coordinate.actor_rms_disagreement_vs_clean,
                actor_rms_delta_coordinate_minus_mean:
                    coordinate.actor_rms_disagreement_vs_clean - meanRow.actor_rms_disagreement_vs_clean,
                mean_init_converged_iterations: meanRow.converged_iteration,
                coordinate_init_converged_iterations: coordinate.converged_iteration,
                converged_iteration_delta_coordinate_minus_mean:
                    coordinate.converged_iteration - meanRow.converged_iteration });
        }
        const w10 = allPolicyRows.filter(row => row.seed === seed && row.iteration_profile === "weiszfeld_10");
        const means = new Map(w10.filter(row => row.initializer === "arithmetic_mean")
            .map(row => [`${row.attack}|${row.byzantine_workers}|${cellKey(row)}`, row]));
        for (const coordinate of w10.filter(row => row.initializer === "coordinate_median")) {
            const key = `${coordinate.attack}|${coordinate.byzantine_workers}|${cellKey(coordinate)}`;
            const meanRow = means.get(key); if (!meanRow) throw new Error(`Missing A4-B policy pair ${seed}/${key}`);
            policyContrasts.push({ seed, role: held.has(String(seed)) ? "held" : "development",
                attack: coordinate.attack, attack_role: coordinate.attack_role,
                byzantine_workers: coordinate.byzantine_workers, replicate: coordinate.replicate,
                relay_profile: coordinate.relay_profile, schedule_family: coordinate.schedule_family,
                workload_key: coordinate.workload_key,
                relay_disagreement_delta_coordinate_minus_mean:
                    coordinate.relay_selection_disagreement - meanRow.relay_selection_disagreement,
                absolute_utility_effect_delta_coordinate_minus_mean:
                    Math.abs(coordinate.utility_delta_vs_clean) - Math.abs(meanRow.utility_delta_vs_clean),
                signed_utility_delta_coordinate_minus_mean:
                    coordinate.utility_delta_vs_clean - meanRow.utility_delta_vs_clean });
        }
        const cleanW10 = allCleanRows.filter(row => row.seed === seed && row.iteration_profile === "weiszfeld_10");
        const meanClean = new Map(cleanW10.filter(row => row.initializer === "arithmetic_mean").map(row => [cellKey(row), row]));
        for (const coordinate of cleanW10.filter(row => row.initializer === "coordinate_median")) {
            const meanRow = meanClean.get(cellKey(coordinate)); if (!meanRow) throw new Error(`Missing A4-B clean pair ${seed}`);
            cleanContrasts.push({ seed, role: held.has(String(seed)) ? "held" : "development",
                replicate: coordinate.replicate, relay_profile: coordinate.relay_profile,
                schedule_family: coordinate.schedule_family, workload_key: coordinate.workload_key,
                constrained_utility_delta_coordinate_minus_mean:
                    coordinate.constrained_utility - meanRow.constrained_utility });
        }
    }
    return { diagnosticContrasts, policyContrasts, cleanContrasts };
}

function analyze(contrasts, config) {
    const heldDiagnostics = contrasts.diagnosticContrasts.filter(row => row.role === "held");
    const heldPolicy = contrasts.policyContrasts.filter(row => row.role === "held");
    const rows = [];
    const attacks = config.analysis.primaryAttacks.concat(config.analysis.diagnosticAttacks);
    for (const attack of attacks) for (const corruption of config.analysis.primaryCorruptionLevels) {
        const d = heldDiagnostics.filter(row => row.attack === attack && row.byzantine_workers === corruption);
        const p = heldPolicy.filter(row => row.attack === attack && row.byzantine_workers === corruption);
        rows.push({ scope: attack, attack_role: config.analysis.primaryAttacks.includes(attack) ? "primary" : "diagnostic",
            byzantine_workers: corruption, endpoint: "actor_rms_delta_coordinate_minus_mean",
            ...groupedInterval(d, "actor_rms_delta_coordinate_minus_mean", config, `${attack}:b${corruption}:actor`, false) });
        for (const endpoint of ["relay_disagreement_delta_coordinate_minus_mean",
            "absolute_utility_effect_delta_coordinate_minus_mean", "signed_utility_delta_coordinate_minus_mean"]) {
            rows.push({ scope: attack, attack_role: config.analysis.primaryAttacks.includes(attack) ? "primary" : "diagnostic",
                byzantine_workers: corruption, endpoint,
                ...groupedInterval(p, endpoint, config, `${attack}:b${corruption}:${endpoint}`, true) });
        }
    }
    for (const corruption of config.analysis.primaryCorruptionLevels) {
        const d = heldDiagnostics.filter(row => config.analysis.primaryAttacks.includes(row.attack)
            && row.byzantine_workers === corruption);
        const p = heldPolicy.filter(row => config.analysis.primaryAttacks.includes(row.attack)
            && row.byzantine_workers === corruption);
        rows.push({ scope: "primary_attack_macro", attack_role: "primary_macro", byzantine_workers: corruption,
            endpoint: "actor_rms_delta_coordinate_minus_mean",
            ...groupedInterval(d, "actor_rms_delta_coordinate_minus_mean", config, `macro:b${corruption}:actor`, true) });
        for (const endpoint of ["relay_disagreement_delta_coordinate_minus_mean",
            "absolute_utility_effect_delta_coordinate_minus_mean", "signed_utility_delta_coordinate_minus_mean"]) {
            rows.push({ scope: "primary_attack_macro", attack_role: "primary_macro", byzantine_workers: corruption,
                endpoint, ...groupedInterval(p, endpoint, config, `macro:b${corruption}:${endpoint}`, true) });
        }
    }
    const clean = groupedInterval(contrasts.cleanContrasts.filter(row => row.role === "held"),
        "constrained_utility_delta_coordinate_minus_mean", config, "clean:w10:utility", true);
    const macro = corruption => Object.fromEntries(rows.filter(row => row.scope === "primary_attack_macro"
        && row.byzantine_workers === corruption).map(row => [row.endpoint, row]));
    const interpret = corruption => {
        const current = macro(corruption); const relay = current.relay_disagreement_delta_coordinate_minus_mean;
        const utility = current.absolute_utility_effect_delta_coordinate_minus_mean;
        const clearlyImproved = (relay.ci95_high < 0 && relay.estimate <= -config.materiality.relaySelectionDisagreementAbsoluteDifference)
            || (utility.ci95_high < 0 && utility.estimate <= -config.materiality.absoluteUtilityEffectDifference);
        const materiallyChanged = Math.abs(relay.estimate) >= config.materiality.relaySelectionDisagreementAbsoluteDifference
            || Math.abs(utility.estimate) >= config.materiality.absoluteUtilityEffectDifference;
        return clearlyImproved ? "COORDINATE_MEDIAN_INIT_MATERIALLY_IMPROVES_AT_THIS_LEVEL"
            : materiallyChanged ? "INITIALIZER_EFFECT_MIXED_OR_MATERIALLY_CHANGED"
                : "NO_MATERIAL_DOWNSTREAM_INITIALIZER_EFFECT";
    };
    return { rows, clean, q1Boundary12: interpret(12), q2OperatingPoint9: interpret(9) };
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const phase5Path = path.resolve(ROOT, config.sourcePhase5Config); const phase5 = readJson(phase5Path); validate(config, phase5);
    const run = process.argv.includes("--run"); const runId = argValue("run-id", config.outputDefaults.runId);
    const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
    console.log("CHARON A4-B Weiszfeld initialization-sensitivity preflight");
    console.log(`  Sources:     development 1181; held ${config.analysis.heldSeeds.join(",")}`);
    console.log(`  Initializers:${config.campaign.initializers.join(" vs ")}; fixed Weiszfeld-${config.campaign.fixedIterations}`);
    console.log(`  Attacks:     ${config.campaign.attacks.map(row => `${row.id}(${row.role})`).join(", ")}`);
    console.log("  Corruption:  9/30 and 12/30 held; 14/30 development-only");
    console.log("  Governance:  same frozen submissions and workloads; no retraining; canonical mean-init retained");
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. Add --run and a fresh --run-id."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const baseConfig = loadProtocolConfig(path.resolve(ROOT, phase5.sourceBaseProtocol), ROOT);
    const v27 = readJson(path.resolve(ROOT, baseConfig.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, baseConfig.sourcePassedGate));
    const phase4Gate = readJson(path.resolve(ROOT, phase5.sourcePhase4Gate));
    const sourceActor = readJson(path.resolve(ROOT, phase4Gate.sourceActor.file));
    const allDiagnostics = []; const allPolicyRows = []; const allCleanRows = [];
    for (const source of config.sources) {
        const result = await runSeed({ config, phase5, source, baseConfig, v27, sourceGate, sourceActor, outputDir });
        allDiagnostics.push(...result.diagnostics); allPolicyRows.push(...result.policyRows); allCleanRows.push(...result.cleanRows);
    }
    writeCsv(path.join(outputDir, "trajectory-diagnostics.csv"), allDiagnostics);
    writeCsv(path.join(outputDir, "policy-impact.csv"), allPolicyRows);
    writeCsv(path.join(outputDir, "clean-policy.csv"), allCleanRows);
    const contrasts = pairedRows(allDiagnostics, allPolicyRows, allCleanRows, config);
    writeCsv(path.join(outputDir, "initializer-model-contrasts.csv"), contrasts.diagnosticContrasts);
    writeCsv(path.join(outputDir, "initializer-policy-contrasts.csv"), contrasts.policyContrasts);
    writeCsv(path.join(outputDir, "initializer-clean-contrasts.csv"), contrasts.cleanContrasts);
    const analysis = analyze(contrasts, config); writeCsv(path.join(outputDir, "held-bootstrap-contrasts.csv"), analysis.rows);
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId, decision: DECISION,
        researchQuestions: { q1Boundary12: analysis.q1Boundary12, q2OperatingPoint9: analysis.q2OperatingPoint9 },
        cleanRetentionCoordinateMinusMean: analysis.clean, heldAnalysis: analysis.rows,
        development14Only: true, governance: config.governance, claimBoundary: config.claimBoundary };
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId, decision: DECISION, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-a4b-weiszfeld-initialization",
        seed: config.analysis.bootstrapSeed, config: { ...config, configPath }, files: ["trajectory-diagnostics.csv",
            "policy-impact.csv", "clean-policy.csv", "initializer-model-contrasts.csv",
            "initializer-policy-contrasts.csv", "initializer-clean-contrasts.csv",
            "held-bootstrap-contrasts.csv", "gate.json", "complete.json"] });
    console.log(`A4-B initialization-sensitivity evidence written to ${outputDir}`);
    for (const corruption of config.analysis.primaryCorruptionLevels) {
        const macroRows = analysis.rows.filter(row => row.scope === "primary_attack_macro"
            && row.byzantine_workers === corruption);
        for (const row of macroRows) console.log(`  b=${corruption} ${row.endpoint}: ${row.estimate.toFixed(6)} [${row.ci95_low.toFixed(6)}, ${row.ci95_high.toFixed(6)}]`);
    }
    console.log(`  Q1@12: ${analysis.q1Boundary12}`); console.log(`  Q2@9:  ${analysis.q2OperatingPoint9}`);
    console.log(`  Decision: ${DECISION}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { buildSubmissions, interval, pairedRows, analyze };
