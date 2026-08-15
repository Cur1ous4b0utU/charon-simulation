#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { deterministicWorkerOrder, applyByzantineAttack } = require("./lib/byzantine-model-attacks");
const { aggregatePhase5, scopeApplicable } = require("./lib/review-phase5-aggregation");
const { aggregateFlat } = require("./lib/tensor-aggregation");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { validateV28Config, V28CumulativeSacEnvironment } = require("./lib/v28-cumulative-sac-environment");
const { agentOptions, loadCandidateTargets, workerCell, runDetailedEpisode,
    endpointFields, pairedBehavior, instrumentAttack, rmsDistance, l2Distance,
    writeCsv } = require("./audit_review_phase4_attack_potency");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase5-robust-aggregation-v1.json");
const DEFAULT_CONFIRMATION_CONFIG = path.join(ROOT, "configs",
    "review-phase5-robust-aggregation-confirmation-v1.json");
const DEFAULT_NONIID_CONFIG = path.join(ROOT, "configs", "review-phase5-noniid-sensitivity-v1.json");
const DECISION = "PHASE5_CORRUPTION_SWEEP_COMPLETE_REVIEW_BEFORE_NONIID";
const CONFIRMATION_DECISION = "PHASE5_HELD_SEED_COMPLETE_AWAIT_MULTI_SEED_ANALYSIS";
const NONIID_DECISION = "PHASE5_NONIID_SEVERITY_SEED_COMPLETE_AWAIT_ANALYSIS";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256Buffer(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function sha256File(file) { return sha256Buffer(fs.readFileSync(file)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function atomicJson(file, value) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temporary, file);
}
function appendJsonLine(file, value) { fs.appendFileSync(file, `${JSON.stringify(value)}\n`); }
function safeKey(value) { return String(value).replace(/[^a-zA-Z0-9_.-]+/g, "_"); }

function writeMatrix(file, rows) {
    if (!rows.length) throw new TypeError("Cannot write an empty tensor matrix");
    const columns = rows[0].length;
    if (rows.some(row => !row || row.length !== columns)) throw new TypeError("Tensor matrix rows must have equal length");
    const flat = new Float64Array(rows.length * columns);
    rows.forEach((row, index) => flat.set(row, index * columns));
    fs.writeFileSync(file, Buffer.from(flat.buffer));
    return { rows: rows.length, columns, bytes: flat.byteLength, sha256: sha256File(file) };
}

function readMatrix(file, metadata) {
    const buffer = fs.readFileSync(file);
    if (buffer.length !== metadata.rows * metadata.columns * Float64Array.BYTES_PER_ELEMENT
        || sha256Buffer(buffer) !== metadata.sha256) throw new Error("Local tensor checkpoint integrity failure");
    const copy = Uint8Array.from(buffer);
    const flat = new Float64Array(copy.buffer);
    return Array.from({ length: metadata.rows }, (_, row) =>
        Float64Array.from(flat.slice(row * metadata.columns, (row + 1) * metadata.columns)));
}

function writeActor(file, actor) {
    const typed = Float64Array.from(actor);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(typed.buffer));
    return { file: path.relative(ROOT, file), parameters: typed.length, sha256: sha256File(file) };
}

function readActor(record) {
    const file = path.resolve(ROOT, record.file); const buffer = fs.readFileSync(file);
    if (buffer.length !== record.parameters * Float64Array.BYTES_PER_ELEMENT
        || sha256Buffer(buffer) !== record.sha256) throw new Error(`Actor checkpoint integrity failure: ${record.file}`);
    const copy = Uint8Array.from(buffer);
    return Float64Array.from(new Float64Array(copy.buffer));
}

function validate(config, baseConfig, v27, sourceGate, phase4Config, phase4Gate) {
    if (config.protocolVersion !== "review-phase5-intrinsic-four-robust-aggregation-v1"
        || config.status !== "predeclared-before-run") throw new Error("Unexpected Phase-5 protocol");
    validateV28Config(baseConfig, v27, sourceGate);
    if (baseConfig.action.mappingId !== "intrinsic_four" || baseConfig.action.stochasticDimension !== 4) {
        throw new Error("Phase 5 requires the intrinsic-four architecture");
    }
    if (phase4Config.protocolVersion !== "review-phase4-intrinsic-four-attack-potency-r3"
        || phase4Gate.decision !== config.requiredPhase4Decision || phase4Gate.smoke !== false
        || phase4Gate.instrumentationPassed !== true || phase4Gate.seedGovernance?.diagnosticSeed !== 1174
        || phase4Gate.seedGovernance?.validationSeedsTouched !== false
        || phase4Gate.seedGovernance?.finalSeedsTouched !== false) throw new Error("Phase-4 predecessor gate is invalid");
    if (phase4Gate.sourceActor?.seed !== config.sourceActorSeed
        || phase4Gate.sourceActor?.actionMapping !== "intrinsic_four"
        || phase4Gate.sourceActor?.actionDimension !== 4
        || phase4Gate.tensorShape?.fullParameters !== config.federatedTensor.parameters) {
        throw new Error("Phase-4 actor/tensor binding changed");
    }
    const operators = new Map(config.operators.map(operator => [operator.id, operator]));
    if (operators.size !== 7 || operators.get("trimmed_mean_20")?.trimFraction !== 0.2
        || operators.get("median_l2_clipped_fedavg")?.clipMultiplier !== 2
        || operators.get("weiszfeld_10")?.iterations !== 10
        || config.aggregationScopes.primary.id !== "joint_actor_q1_q2") {
        throw new Error("Phase-5 frozen operator/scope declaration changed");
    }
    const modules = config.federatedTensor.modules;
    if (modules.map(module => module.parameters).join("|") !== "21000|20609|20609"
        || modules.at(-1).end !== 62218) throw new Error("Phase-5 module layout changed");
    if (config.campaign.attacks.map(attack => attack.id).join("|") !== "model_replacement|normalized|min_max"
        || config.campaign.maliciousWorkerSweep.join("|") !== "0|3|6|9|12|14") {
        throw new Error("Phase-5 corruption sweep changed");
    }
}

function resolveRunRole({ smoke, confirmation, nonIidFollowUp = false, diagnosticSeed, config,
    confirmationConfig = null, nonIidConfig = null, severity = null }) {
    if (smoke && confirmation) throw new Error("Phase-5 smoke and confirmation roles cannot be combined");
    const protectedSeeds = new Set([...config.seedGovernance.protectedValidationSeeds,
        ...config.seedGovernance.protectedFinalSeeds]);
    if (protectedSeeds.has(diagnosticSeed)) throw new Error("Phase-5 seed firewall blocks validation/final seeds");
    if (smoke && nonIidFollowUp) {
        if (diagnosticSeed !== config.seedGovernance.smokeSeed
            || !nonIidConfig?.executedRegimes?.includes(severity)) {
            throw new Error("Phase-5 Non-IID smoke role changed");
        }
        return `smoke-noniid-${severity}`;
    }
    if (smoke) {
        if (diagnosticSeed !== config.seedGovernance.smokeSeed) throw new Error("Phase-5 smoke seed changed");
        return "smoke";
    }
    if (confirmation) {
        if (!confirmationConfig?.confirmationSeeds?.includes(diagnosticSeed)) {
            throw new Error("Phase-5 confirmation seed is outside the held reserve");
        }
        return "held-seed-confirmation";
    }
    if (nonIidFollowUp) {
        if (!nonIidConfig?.diagnosticSeeds?.includes(diagnosticSeed)) {
            throw new Error("Phase-5 Non-IID seed is outside the paired held-seed set");
        }
        if (!nonIidConfig.executedRegimes.includes(severity)) {
            throw new Error("Only the predeclared low/high Non-IID regimes may be executed");
        }
        return `noniid-${severity}-paired-sensitivity`;
    }
    if (diagnosticSeed !== config.seedGovernance.pilotDiagnosticSeed) {
        throw new Error("Phase-5 pilot seed changed; use --confirmation for held seeds");
    }
    return "development-pilot";
}

function validateConfirmation(confirmation, config, pilotGate) {
    if (confirmation.protocolVersion !== "review-phase5-intrinsic-four-robust-aggregation-confirmation-v1"
        || confirmation.status !== "predeclared-after-pilot-before-held-seed-confirmation") {
        throw new Error("Unexpected Phase-5 confirmation protocol");
    }
    if (sha256File(path.resolve(ROOT, confirmation.sourcePilotConfig))
        !== confirmation.sourcePilotConfigSha256) throw new Error("Phase-5 pilot config hash changed");
    if (pilotGate.decision !== confirmation.requiredPilotDecision || pilotGate.smoke !== false
        || pilotGate.seedGovernance?.diagnosticSeed !== confirmation.sourcePilotSeed
        || pilotGate.seedGovernance?.validationSeedsTouched !== false
        || pilotGate.seedGovernance?.finalSeedsTouched !== false) {
        throw new Error("Phase-5 pilot gate is not eligible for held-seed confirmation");
    }
    if (confirmation.frozenCampaign.operators.join("|") !== config.operators.map(row => row.id).join("|")
        || confirmation.frozenCampaign.attacks.join("|") !== config.campaign.attacks.map(row => row.id).join("|")
        || confirmation.frozenCampaign.corruptionSweep.join("|") !== config.campaign.maliciousWorkerSweep.join("|")
        || confirmation.frozenCampaign.primaryScope !== config.aggregationScopes.primary.id) {
        throw new Error("Phase-5 confirmation changed the frozen campaign");
    }
}

function validateNonIidFollowUp(followUp, config, confirmationGate) {
    if (followUp.protocolVersion !== "review-phase5-intrinsic-four-noniid-sensitivity-v1"
        || followUp.status !== "predeclared-after-confirmation-before-run") {
        throw new Error("Unexpected Phase-5 Non-IID follow-up protocol");
    }
    if (sha256File(path.resolve(ROOT, followUp.sourcePhase5Config)) !== followUp.sourcePhase5ConfigSha256
        || sha256File(path.resolve(ROOT, followUp.sourceConfirmationConfig)) !== followUp.sourceConfirmationConfigSha256
        || sha256File(path.resolve(ROOT, followUp.sourceConfirmationGate)) !== followUp.sourceConfirmationGateSha256) {
        throw new Error("Phase-5 Non-IID predecessor hash changed");
    }
    if (confirmationGate.decision !== followUp.requiredConfirmationDecision
        || confirmationGate.validationSeedsTouched !== false || confirmationGate.finalSeedsTouched !== false
        || confirmationGate.analysis?.candidateConclusion !== "CANDIDATE_DIFFERENCE_INCONCLUSIVE") {
        throw new Error("Phase-5 confirmation gate is not eligible for Non-IID follow-up");
    }
    if (followUp.diagnosticSeeds.join("|") !== confirmationGate.diagnosticSeeds.join("|")
        || followUp.frozenCampaign.attacks.join("|") !== config.campaign.attacks.map(row => row.id).join("|")
        || followUp.frozenCampaign.corruptionSweep.join("|") !== config.campaign.maliciousWorkerSweep.join("|")
        || followUp.frozenCampaign.primaryScope !== config.aggregationScopes.primary.id
        || followUp.frozenCampaign.analyzedOperators.join("|") !== "fedavg|weiszfeld_10|multi_krum") {
        throw new Error("Phase-5 Non-IID follow-up changed the frozen campaign");
    }
    const regimes = new Map(followUp.regimes.map(regime => [regime.id, regime]));
    if (regimes.size !== 3 || !regimes.has("low") || !regimes.has("current") || !regimes.has("high")) {
        throw new Error("Phase-5 Non-IID regimes changed");
    }
    for (const regime of regimes.values()) {
        const rounds = [...regime.privateRounds, ...regime.sharedCoverageRounds].sort((a, b) => a - b);
        if (rounds.join("|") !== Array.from({ length: config.campaign.rounds }, (_, index) => index + 1).join("|")
            || new Set(rounds).size !== config.campaign.rounds
            || regime.sharedCoverageRounds.length !== regime.sharedCoverageCellIndices.length) {
            throw new Error(`Invalid Non-IID round partition: ${regime.id}`);
        }
    }
    if (!(regimes.get("low").privateRoundFraction < regimes.get("current").privateRoundFraction
        && regimes.get("current").privateRoundFraction < regimes.get("high").privateRoundFraction)) {
        throw new Error("Non-IID severity ordering changed");
    }
    return regimes;
}

function conditions(config, smoke) {
    const sweep = smoke ? [0,1,2] : config.campaign.maliciousWorkerSweep;
    const output = [{ id: "clean_b0", attack: "clean", byzantineWorkers: 0, overrides: {} }];
    for (const byzantineWorkers of sweep.filter(value => value > 0)) {
        for (const attack of config.campaign.attacks) {
            const overrides = attack.id === "model_replacement" ? { replacementScale: attack.replacementScale }
                : attack.id === "normalized" ? { normalizedScale: attack.normalizedScale }
                    : { adaptiveBoundaryFraction: attack.adaptiveBoundaryFraction };
            output.push({ id: `${attack.id}_b${byzantineWorkers}`, attack: attack.id,
                byzantineWorkers, overrides });
        }
    }
    return output;
}

function phase4Compatibility(config) {
    return { outputDefaults: config.outputDefaults, diagnostic: {
        localBatchSize: config.campaign.localBatchSize,
        localReplayWarmupTransitions: config.campaign.localReplayWarmupTransitions
    } };
}

function trainLocalTensors({ config, phase4Config, baseConfig, v27, sourceGate, sourceActor,
    diagnosticSeed, smoke, workersCount, rounds, transactions, epochRequests, outputDir,
    partitionDiagnostic = null }) {
    const compatibility = phase4Compatibility(config);
    const candidateTargets = loadCandidateTargets(baseConfig, v27, sourceGate);
    const workers = Array.from({ length: workersCount }, (_, index) => new SACResidualAgentV28(
        agentOptions(compatibility, baseConfig, diagnosticSeed, index, smoke, rounds, transactions, epochRequests)));
    const rows = [];
    try {
        for (const worker of workers) worker.restoreActorParameters(
            Float64Array.from(sourceActor.flatActor), sourceActor.actorShapes);
        const anchor = workers[0].extractFederatedParameters();
        for (const worker of workers) worker.restoreFederatedParameters(anchor, { resetOptimizers: true });
        let localModels = null;
        for (let round = 1; round <= rounds; round++) {
            for (let workerIndex = 0; workerIndex < workers.length; workerIndex++) {
                const worker = workers[workerIndex];
                const cell = workerCell(partitionDiagnostic ? { diagnostic: partitionDiagnostic } : phase4Config,
                    baseConfig, workerIndex, round);
                const workload = generateV27Workload(v27,
                    `${config.outputDefaults.seedDomain}-LOCAL-${diagnosticSeed}-W${workerIndex + 1}-R${round}`,
                    cell.schedule, cell.profile, transactions, epochRequests);
                const environment = new V28CumulativeSacEnvironment({ config: baseConfig,
                    v27Protocol: v27, sourceGate, workload });
                let state = environment.reset().state; let transitions = 0; let updates = 0;
                while (true) {
                    const teacher = environment.causalTeacherAction(candidateTargets);
                    const action = worker.act(state, { deterministic: false });
                    const transition = environment.step(action);
                    const metrics = worker.trainTransition({ state, residualAction: action.residualAction,
                        teacherAction: teacher.residualAction, reward: transition.reward,
                        nextState: transition.nextState, done: transition.done });
                    transitions++; if (metrics) updates++; state = transition.nextState;
                    if (transition.done) break;
                }
                rows.push({ diagnostic_seed: diagnosticSeed, round, worker: workerIndex + 1,
                    schedule_family: cell.schedule, relay_profile: cell.profile,
                    partition_mode: cell.partitionMode, local_examples: transitions,
                    local_sac_updates: updates, cumulative_sac_updates: worker.trainSteps,
                    replay_size: worker.replay.length, alpha: worker.alphaValue() });
            }
            localModels = workers.map(worker => worker.extractFederatedParameters());
            if (round === rounds && localModels.some(model => rmsDistance(model, anchor) <= 1e-15)) {
                throw new Error("INVALID_PHASE5_UNCHANGED_LOCAL_TENSOR");
            }
            if (round < rounds) for (const worker of workers) {
                worker.restoreFederatedParameters(anchor, { resetOptimizers: true });
            }
            console.log(`  local round ${round}/${rounds}: complete`);
        }
        const tensorFile = path.join(outputDir, "local-tensors.f64");
        const matrix = writeMatrix(tensorFile, [anchor, ...localModels]);
        const checkpoint = { schemaVersion: 1, protocolVersion: config.protocolVersion,
            diagnosticSeed, smoke, workers: workersCount, rounds, transactions,
            anchorRow: 0, workerRowStart: 1, ...matrix,
            actorParameters: workers[0].actorParameterCount(),
            criticParametersEach: workers[0].criticParameterCount(), complete: true };
        writeCsv(path.join(outputDir, "worker-episodes.csv"), rows);
        atomicJson(path.join(outputDir, "local-tensors.json"), checkpoint);
        return { anchor, localModels, checkpoint };
    } finally { for (const worker of workers) worker.dispose(); }
}

function loadLocalTensors(outputDir, expected) {
    const checkpoint = readJson(path.join(outputDir, "local-tensors.json"));
    if (checkpoint.protocolVersion !== expected.protocolVersion
        || checkpoint.diagnosticSeed !== expected.diagnosticSeed || checkpoint.smoke !== expected.smoke
        || checkpoint.workers !== expected.workers || checkpoint.rounds !== expected.rounds
        || checkpoint.transactions !== expected.transactions || checkpoint.complete !== true) {
        throw new Error("Local tensor checkpoint arguments do not match this invocation");
    }
    const rows = readMatrix(path.join(outputDir, "local-tensors.f64"), checkpoint);
    return { anchor: rows[0], localModels: rows.slice(1), checkpoint };
}

function aggregateModels({ config, smoke, outputDir, diagnosticSeed, anchor, localModels }) {
    const indexFile = path.join(outputDir, "aggregate-index.json");
    if (fs.existsSync(indexFile)) return readJson(indexFile);
    const operatorConfigById = new Map(config.operators.map(operator => [operator.id, operator]));
    const scopes = [config.aggregationScopes.primary, ...config.aggregationScopes.diagnostic];
    const conditionRows = conditions(config, smoke);
    const attackerOrder = deterministicWorkerOrder(localModels.length,
        `${config.outputDefaults.seedDomain}:${diagnosticSeed}:STATIC-ATTACKERS`);
    const cleanAttackReference = aggregateFlat(localModels, "fedavg");
    const attackedByCondition = new Map();
    const instrumentationRows = [];
    for (const condition of conditionRows.filter(row => row.byzantineWorkers > 0)) {
        const attackerIndices = attackerOrder.slice(0, condition.byzantineWorkers);
        const attacked = applyByzantineAttack({ name: condition.attack, models: localModels,
            anchor, cleanAggregate: cleanAttackReference, attackerIndices, ...condition.overrides });
        attackedByCondition.set(condition.id, attacked);
        const attackedMean = aggregateFlat(attacked, "fedavg");
        const instrumented = instrumentAttack({ condition: { id: condition.id, family: condition.attack },
            localModels, attackedModels: attacked, anchor, attackerIndices,
            cleanAggregate: cleanAttackReference, attackedAggregate: attackedMean,
            actorCount: config.federatedTensor.modules[0].parameters, diagnosticSeed,
            round: config.campaign.rounds });
        if (!instrumented.all_submitted_tensors_finite || !instrumented.all_malicious_tensors_modified
            || !instrumented.aggregate_changed_before_policy_evaluation) {
            throw new Error(`INVALID_PHASE5_ATTACK_INSTRUMENTATION: ${condition.id}`);
        }
        instrumentationRows.push(instrumented);
    }

    const actorsDir = path.join(outputDir, "aggregate-actors");
    const diagnosticsFile = path.join(outputDir, "aggregation-diagnostics.jsonl");
    fs.writeFileSync(diagnosticsFile, "");
    const parameterRows = []; const domainRows = []; const records = [];
    const cleanAggregateCache = new Map();
    for (const condition of conditionRows) {
        const b = condition.byzantineWorkers;
        const attackedVectors = b === 0 ? localModels : attackedByCondition.get(condition.id);
        for (const scope of scopes) for (const operator of config.operators) {
            const domain = scopeApplicable(scope.id, operator.id, localModels.length, b);
            domainRows.push({ condition: condition.id, attack: condition.attack, byzantine_workers: b,
                scope: scope.id, scope_role: scope.selectionRole, operator: operator.id,
                applicable: domain.applicable, reason: domain.reason ?? "" });
            if (!domain.applicable) continue;
            const fSensitive = operator.id === "krum" || operator.id === "multi_krum";
            const cleanCacheKey = `${scope.id}|${operator.id}|f=${fSensitive ? b : 0}`;
            let cleanResult = cleanAggregateCache.get(cleanCacheKey);
            if (!cleanResult) {
                cleanResult = aggregatePhase5({ vectors: localModels, anchor,
                    modules: config.federatedTensor.modules, scopeId: scope.id, operatorId: operator.id,
                    f: b, operatorConfigById,
                    scaleFloor: config.aggregationScopes.diagnostic.find(row => row.id === "module_normalized_joint")?.scaleFloor });
                cleanAggregateCache.set(cleanCacheKey, cleanResult);
            }
            const attackedResult = b === 0 ? cleanResult : aggregatePhase5({ vectors: attackedVectors, anchor,
                modules: config.federatedTensor.modules, scopeId: scope.id, operatorId: operator.id,
                f: b, operatorConfigById,
                scaleFloor: config.aggregationScopes.diagnostic.find(row => row.id === "module_normalized_joint")?.scaleFloor });
            const baseName = `${safeKey(scope.id)}__${safeKey(operator.id)}__${safeKey(condition.id)}`;
            const cleanRecord = writeActor(path.join(actorsDir, `${baseName}__clean.f64`),
                cleanResult.vector.slice(0, config.federatedTensor.modules[0].parameters));
            const attackedRecord = b === 0 ? cleanRecord : writeActor(
                path.join(actorsDir, `${baseName}__attacked.f64`),
                attackedResult.vector.slice(0, config.federatedTensor.modules[0].parameters));
            records.push({ condition: condition.id, attack: condition.attack, byzantineWorkers: b,
                scope: scope.id, scopeRole: scope.selectionRole, operator: operator.id,
                cleanActor: cleanRecord, attackedActor: attackedRecord });
            appendJsonLine(diagnosticsFile, { condition: condition.id, attack: condition.attack,
                byzantineWorkers: b, scope: scope.id, scopeRole: scope.selectionRole,
                operator: operator.id, clean: cleanResult.diagnostics,
                attacked: attackedResult.diagnostics });
            parameterRows.push({ condition: condition.id, attack: condition.attack,
                byzantine_workers: b, scope: scope.id, scope_role: scope.selectionRole,
                operator: operator.id,
                full_parameter_rms_deviation: rmsDistance(attackedResult.vector, cleanResult.vector),
                full_parameter_l2_deviation: l2Distance(attackedResult.vector, cleanResult.vector),
                actor_parameter_rms_deviation: rmsDistance(attackedResult.vector, cleanResult.vector,
                    0, config.federatedTensor.modules[0].parameters),
                actor_parameter_l2_deviation: l2Distance(attackedResult.vector, cleanResult.vector,
                    0, config.federatedTensor.modules[0].parameters) });
        }
        console.log(`  aggregation ${condition.id}: complete`);
    }
    writeCsv(path.join(outputDir, "attack-instrumentation.csv"), instrumentationRows);
    writeCsv(path.join(outputDir, "operator-domain.csv"), domainRows);
    writeCsv(path.join(outputDir, "parameter-deviation.csv"), parameterRows);
    const index = { schemaVersion: 1, protocolVersion: config.protocolVersion,
        diagnosticSeed, smoke, attackerOrder, records,
        nonApplicableOperatorScopeRows: domainRows.filter(row => !row.applicable), complete: true };
    atomicJson(indexFile, index);
    return index;
}

function evaluateModels({ config, baseConfig, v27, sourceGate, sourceActor, outputDir,
    diagnosticSeed, smoke, transactions, epochRequests, aggregateIndex, resume }) {
    const compatibility = phase4Compatibility(config);
    const evaluator = new SACResidualAgentV28(agentOptions(compatibility, baseConfig, diagnosticSeed,
        "EVALUATOR", smoke, 1, transactions, epochRequests));
    const checkpointDir = path.join(outputDir, "evaluation-checkpoints");
    fs.mkdirSync(checkpointDir, { recursive: true });
    const profiles = smoke ? baseConfig.environment.relayProfiles.slice(0, 1) : baseConfig.environment.relayProfiles;
    const schedules = smoke ? baseConfig.environment.scheduleFamilies.slice(0, 1) : baseConfig.environment.scheduleFamilies;
    const replicates = smoke ? 1 : config.campaign.replicatesPerProfileScheduleCell;
    const allRows = []; const checkpointFiles = [];
    try {
        for (let replicate = 0; replicate < replicates; replicate++) for (const profile of profiles) for (const schedule of schedules) {
            const cellKey = `N${replicate + 1}|${profile}|${schedule}`;
            const checkpointFile = path.join(checkpointDir, `${safeKey(cellKey)}.json`);
            if (fs.existsSync(checkpointFile)) {
                if (!resume) throw new Error(`Evaluation checkpoint exists; add --resume: ${checkpointFile}`);
                const saved = readJson(checkpointFile);
                if (saved.protocolVersion !== config.protocolVersion || saved.diagnosticSeed !== diagnosticSeed
                    || saved.cellKey !== cellKey || !Array.isArray(saved.rows)) {
                    throw new Error(`Invalid Phase-5 evaluation checkpoint ${checkpointFile}`);
                }
                allRows.push(...saved.rows); checkpointFiles.push(path.relative(outputDir, checkpointFile));
                console.log(`  evaluation ${cellKey}: checkpointed`); continue;
            }
            const workload = generateV27Workload(v27,
                `${config.outputDefaults.seedDomain}-EVAL-${diagnosticSeed}-${cellKey}`,
                schedule, profile, transactions, epochRequests);
            const cleanCache = new Map(); const rows = [];
            for (const record of aggregateIndex.records) {
                const cleanKey = record.cleanActor.sha256;
                let clean = cleanCache.get(cleanKey);
                if (!clean) {
                    evaluator.restoreActorParameters(readActor(record.cleanActor), sourceActor.actorShapes);
                    clean = runDetailedEpisode({ config: baseConfig, v27, sourceGate, workload, agent: evaluator });
                    cleanCache.set(cleanKey, clean);
                }
                evaluator.restoreActorParameters(readActor(record.attackedActor), sourceActor.actorShapes);
                const attacked = record.byzantineWorkers === 0 ? clean
                    : runDetailedEpisode({ config: baseConfig, v27, sourceGate, workload, agent: evaluator });
                rows.push({ diagnostic_seed: diagnosticSeed, replicate: replicate + 1,
                    relay_profile: profile, schedule_family: schedule, workload_key: cellKey,
                    condition: record.condition, attack: record.attack,
                    byzantine_workers: record.byzantineWorkers,
                    scope: record.scope, scope_role: record.scopeRole, operator: record.operator,
                    ...endpointFields(attacked),
                    utility_delta_vs_clean: attacked.constrainedUtility - clean.constrainedUtility,
                    operational_violation_delta_vs_clean: attacked.aggregateOperationalViolation
                        - clean.aggregateOperationalViolation,
                    failure_rate_delta_vs_clean: attacked.failureRate - clean.failureRate,
                    unserved_rate_delta_vs_clean: attacked.unservedRate - clean.unservedRate,
                    ...pairedBehavior(attacked, clean) });
            }
            atomicJson(checkpointFile, { schemaVersion: 1, protocolVersion: config.protocolVersion,
                diagnosticSeed, cellKey, rows });
            allRows.push(...rows); checkpointFiles.push(path.relative(outputDir, checkpointFile));
            console.log(`  evaluation ${cellKey}: complete`);
        }
    } finally { evaluator.dispose(); }
    return { rows: allRows, checkpointFiles };
}

function summarize(rows) {
    const groups = new Map();
    for (const row of rows) {
        const key = [row.scope,row.scope_role,row.operator,row.attack,row.byzantine_workers].join("|");
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    return [...groups.values()].map(group => ({
        scope: group[0].scope, scope_role: group[0].scope_role,
        operator: group[0].operator, attack: group[0].attack,
        byzantine_workers: group[0].byzantine_workers, observations: group.length,
        mean_constrained_utility: mean(group.map(row => row.constrained_utility)),
        mean_utility_delta_vs_clean: mean(group.map(row => row.utility_delta_vs_clean)),
        mean_operational_violation_delta_vs_clean: mean(group.map(row => row.operational_violation_delta_vs_clean)),
        mean_failure_rate_delta_vs_clean: mean(group.map(row => row.failure_rate_delta_vs_clean)),
        mean_unserved_rate_delta_vs_clean: mean(group.map(row => row.unserved_rate_delta_vs_clean)),
        mean_policy_action_rms_deviation: mean(group.map(row => row.mean_policy_action_rms_deviation)),
        mean_accepted_weight_l1_deviation: mean(group.map(row => row.mean_accepted_weight_l1_deviation)),
        mean_relay_selection_disagreement: mean(group.map(row => row.relay_selection_disagreement))
    })).sort((left, right) => left.scope.localeCompare(right.scope)
        || left.operator.localeCompare(right.operator)
        || left.attack.localeCompare(right.attack)
        || left.byzantine_workers - right.byzantine_workers);
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG));
    const config = readJson(configPath);
    const baseConfig = loadProtocolConfig(path.resolve(ROOT, config.sourceBaseProtocol), ROOT);
    const v27 = readJson(path.resolve(ROOT, baseConfig.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, baseConfig.sourcePassedGate));
    const phase4Config = readJson(path.resolve(ROOT, config.sourcePhase4Config));
    const phase4Gate = readJson(path.resolve(ROOT, config.sourcePhase4Gate));
    validate(config, baseConfig, v27, sourceGate, phase4Config, phase4Gate);

    const smoke = process.argv.includes("--smoke"); const run = process.argv.includes("--run");
    const resume = process.argv.includes("--resume");
    const confirmation = process.argv.includes("--confirmation");
    const nonIidFollowUp = process.argv.includes("--noniid-followup");
    const confirmationConfigPath = path.resolve(ROOT,
        argValue("confirmation-config", DEFAULT_CONFIRMATION_CONFIG));
    const confirmationConfig = confirmation ? readJson(confirmationConfigPath) : null;
    const pilotGate = confirmation ? readJson(path.resolve(ROOT, confirmationConfig.sourcePilotGate)) : null;
    if (confirmation) validateConfirmation(confirmationConfig, config, pilotGate);
    const nonIidConfigPath = path.resolve(ROOT, argValue("noniid-config", DEFAULT_NONIID_CONFIG));
    const nonIidConfig = nonIidFollowUp ? readJson(nonIidConfigPath) : null;
    const nonIidConfirmationGate = nonIidFollowUp
        ? readJson(path.resolve(ROOT, nonIidConfig.sourceConfirmationGate)) : null;
    const nonIidRegimes = nonIidFollowUp
        ? validateNonIidFollowUp(nonIidConfig, config, nonIidConfirmationGate) : null;
    const severity = nonIidFollowUp ? String(argValue("severity", "")) : null;
    const stage = String(argValue("stage", "all")).toLowerCase();
    if (!new Set(["all","local","aggregation","evaluation"]).has(stage)) throw new Error("--stage must be all, local, aggregation or evaluation");
    const diagnosticSeed = Number(argValue("diagnostic-seed", smoke
        ? config.seedGovernance.smokeSeed : confirmation
            ? confirmationConfig.confirmationSeeds[0] : nonIidFollowUp
                ? nonIidConfig.diagnosticSeeds[0] : config.seedGovernance.pilotDiagnosticSeed));
    const runRole = resolveRunRole({ smoke, confirmation, nonIidFollowUp, diagnosticSeed, config,
        confirmationConfig, nonIidConfig, severity });
    const workersCount = numericArg("workers", smoke ? 6 : config.campaign.workers);
    const rounds = numericArg("rounds", smoke ? 2 : config.campaign.rounds);
    const transactions = numericArg("transactions", smoke ? 200 : config.campaign.transactionsPerWorkerEpisode);
    const epochRequests = config.campaign.epochRequests;
    const runId = String(argValue("run-id", smoke ? "intrinsic-four-robust-aggregation-smoke-01"
        : confirmation ? `${confirmationConfig.output.seedRunIdPrefix}-${diagnosticSeed}`
            : nonIidFollowUp ? `${nonIidConfig.output.seedRunIdPrefix}-${severity}-seed-${diagnosticSeed}`
            : config.outputDefaults.pilotRunId));
    const outputDir = path.join(ROOT, smoke ? "scratch" : "evidence",
        confirmation ? confirmationConfig.output.folder : nonIidFollowUp
            ? nonIidConfig.output.folder : config.outputDefaults.folder, runId);
    const actorFile = path.join(ROOT, config.sourceActorTrainingDir,
        `algorithm-seed-${config.sourceActorSeed}`, "frozen-actor.json");
    const sourceActor = readJson(actorFile);
    if (sourceActor.algorithmSeed !== config.sourceActorSeed || sourceActor.flatActor?.length !== 21000) {
        throw new Error("Invalid Phase-5 intrinsic-four source actor");
    }

    console.log("CHARON Phase-5 intrinsic-four robust-aggregation preflight");
    console.log(`  Source actor: ${config.sourceActorSeed}; tensor=${config.federatedTensor.parameters}; action=4D intrinsic`);
    console.log(`  Diagnostic:   seed=${diagnosticSeed}; workers=${workersCount}; rounds=${rounds}`);
    console.log(`  Sweep:        ${(smoke ? [0,1,2] : config.campaign.maliciousWorkerSweep).join(",")}/30-equivalent; attacks=${config.campaign.attacks.map(row => row.id).join(",")}`);
    console.log(`  Operators:    ${config.operators.map(row => row.id).join(",")}`);
    console.log(`  Primary:      ${config.aggregationScopes.primary.id}`);
    console.log(`  Diagnostics:  ${config.aggregationScopes.diagnostic.map(row => row.id).join(",")}`);
    console.log(`  Stage:        ${stage}; resume=${resume}; smoke=${smoke}`);
    console.log(`  Run role:     ${runRole}`);
    if (nonIidFollowUp) {
        const regime = nonIidRegimes.get(severity);
        console.log(`  Non-IID:      ${severity}; private=${regime.privateRounds.length}/${config.campaign.rounds}; shared=${regime.sharedCoverageRounds.length}/${config.campaign.rounds}`);
    }
    console.log(`  Output:       ${outputDir}`);
    console.log("  Governance:   validation 901--920 and final 921--940 remain untouched");
    if (!run) { console.log("Preflight passed. No Phase-5 computation was run (add --run)."); return; }

    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; add --resume only for the same incomplete run`);
    if (!fs.existsSync(outputDir) && resume) throw new Error(`No resumable Phase-5 run exists at ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const metaFile = path.join(outputDir, "checkpoint-meta.json");
    const metadata = { schemaVersion: 1, protocolVersion: config.protocolVersion,
        configSha256: sha256File(configPath), predeclarationCommit: confirmation ? "22ab146"
            : nonIidFollowUp ? "43c22a9" : "07d9f87",
        runRole, confirmationProtocolVersion: confirmationConfig?.protocolVersion ?? null,
        confirmationConfigSha256: confirmation ? sha256File(confirmationConfigPath) : null,
        nonIidProtocolVersion: nonIidConfig?.protocolVersion ?? null,
        nonIidConfigSha256: nonIidFollowUp ? sha256File(nonIidConfigPath) : null,
        nonIidSeverity: severity,
        diagnosticSeed, smoke, workers: workersCount, rounds, transactions, epochRequests };
    if (fs.existsSync(metaFile)) {
        if (JSON.stringify(readJson(metaFile)) !== JSON.stringify(metadata)) {
            throw new Error("Phase-5 checkpoint metadata does not match this invocation");
        }
    } else atomicJson(metaFile, metadata);

    let local;
    const localCheckpoint = path.join(outputDir, "local-tensors.json");
    if (fs.existsSync(localCheckpoint)) {
        local = loadLocalTensors(outputDir, { ...metadata });
        console.log("  Local tensors: checkpointed");
    } else {
        if (stage === "aggregation" || stage === "evaluation") throw new Error("Requested stage requires local-tensors checkpoint");
        local = trainLocalTensors({ config, phase4Config, baseConfig, v27, sourceGate, sourceActor,
            diagnosticSeed, smoke, workersCount, rounds, transactions, epochRequests, outputDir,
            partitionDiagnostic: nonIidFollowUp ? nonIidRegimes.get(severity) : null });
    }
    if (stage === "local") { console.log(`Phase-5 local tensor checkpoint written to ${outputDir}`); return; }

    let aggregateIndex;
    const aggregateIndexFile = path.join(outputDir, "aggregate-index.json");
    if (fs.existsSync(aggregateIndexFile)) {
        aggregateIndex = readJson(aggregateIndexFile); console.log("  Aggregates: checkpointed");
    } else {
        if (stage === "evaluation") throw new Error("Requested evaluation stage requires aggregate-index checkpoint");
        aggregateIndex = aggregateModels({ config, smoke, outputDir, diagnosticSeed,
            anchor: local.anchor, localModels: local.localModels });
    }
    if (stage === "aggregation") { console.log(`Phase-5 aggregate checkpoint written to ${outputDir}`); return; }

    const evaluated = evaluateModels({ config, baseConfig, v27, sourceGate, sourceActor,
        outputDir, diagnosticSeed, smoke, transactions, epochRequests, aggregateIndex, resume });
    const summaries = summarize(evaluated.rows);
    writeCsv(path.join(outputDir, "policy-impact.csv"), evaluated.rows);
    writeCsv(path.join(outputDir, "robust-aggregation-summary.csv"), summaries);
    const primary = summaries.filter(row => row.scope_role === "only primary scope for operator conclusions");
    const decision = confirmation ? CONFIRMATION_DECISION : nonIidFollowUp ? NONIID_DECISION : DECISION;
    const gate = { schemaVersion: 1,
        protocolVersion: confirmationConfig?.protocolVersion ?? nonIidConfig?.protocolVersion ?? config.protocolVersion,
        baseCampaignProtocolVersion: config.protocolVersion,
        status: runRole, runId, smoke,
        predeclarationCommit: confirmation ? "22ab146" : nonIidFollowUp ? "43c22a9" : "07d9f87",
        sourcePhase4Decision: phase4Gate.decision,
        sourcePilotDecision: pilotGate?.decision ?? null,
        sourceActor: { seed: config.sourceActorSeed, file: path.relative(ROOT, actorFile),
            sha256: phase4Gate.sourceActor.sha256, parameters: 21000,
            actionMapping: "intrinsic_four", actionDimension: 4 },
        tensorShape: { actorParameters: 21000, criticParametersEach: 20609, fullParameters: 62218 },
        seedGovernance: { diagnosticSeed, reusedForPairedNonIidSensitivity: nonIidFollowUp,
            validationSeedsTouched: false, finalSeedsTouched: false },
        nonIidRegime: nonIidFollowUp ? nonIidRegimes.get(severity) : null,
        primaryScope: config.aggregationScopes.primary,
        diagnosticScopes: config.aggregationScopes.diagnostic,
        operators: config.operators, corruptionSweep: smoke ? [0,1,2] : config.campaign.maliciousWorkerSweep,
        attacks: config.campaign.attacks, recordsEvaluated: aggregateIndex.records.length,
        policyRows: evaluated.rows.length, primarySummaries: primary,
        nonApplicableOperatorScopeRows: aggregateIndex.nonApplicableOperatorScopeRows ?? [],
        noOperatorWinnerSelected: true, validationSeedsTouched: false, finalSeedsTouched: false,
        decision,
        interpretation: nonIidFollowUp
            ? "One paired Non-IID severity seed is complete. Do not interpret it alone; wait for the predeclared multi-seed sensitivity analysis."
            : confirmation
            ? "One held diagnostic seed is complete. Do not interpret it alone; wait for the predeclared four-seed analysis."
            : "The corruption sweep is complete and reportable. Review primary joint-scope patterns before opening any non-IID follow-up; diagnostic scopes cannot select a winner." };
    atomicJson(path.join(outputDir, "gate.json"), gate);
    atomicJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId,
        diagnosticSeed, smoke, runRole, nonIidSeverity: severity, decision, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-phase5-robust-aggregation",
        seed: diagnosticSeed, config: { ...config, configPath,
            confirmation: confirmationConfig ? { ...confirmationConfig,
                configPath: confirmationConfigPath } : null,
            nonIidFollowUp: nonIidConfig ? { ...nonIidConfig, configPath: nonIidConfigPath,
                severity } : null }, files: ["checkpoint-meta.json",
            "local-tensors.json", "local-tensors.f64", "aggregate-index.json",
            "aggregation-diagnostics.jsonl", "attack-instrumentation.csv", "operator-domain.csv",
            "parameter-deviation.csv", "policy-impact.csv", "robust-aggregation-summary.csv",
            "gate.json", "complete.json", ...evaluated.checkpointFiles] });
    console.log(`Phase-5 robust-aggregation evidence written to ${outputDir}`);
    for (const row of primary.filter(row => row.attack !== "clean" && row.byzantine_workers === (smoke ? 1 : 9))) {
        console.log(`  ${row.operator}/${row.attack}@${row.byzantine_workers}: utility=${row.mean_utility_delta_vs_clean.toFixed(6)} relay=${row.mean_relay_selection_disagreement.toFixed(4)}`);
    }
    console.log(`  Decision: ${decision}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { validate, validateConfirmation, validateNonIidFollowUp, resolveRunRole, conditions,
    writeMatrix, readMatrix, summarize };
