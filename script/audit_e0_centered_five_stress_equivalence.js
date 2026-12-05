"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { validateV28Config, residualActionToUpdate, V28CumulativeSacEnvironment }
    = require("./lib/v28-cumulative-sac-environment");
const { convertFrozenActor, inferFixed, projectWeightsFixed }
    = require("./lib/canonical-fixed-actor");
const { parameterErrorStats, relayDifference, canonicalCurrentWeights }
    = require("./audit_e0_fixed_actor_r2");

const ROOT = path.join(__dirname, "..");
const CONFIG_PROTOCOL = "charon-centered-five-e0-stress-equivalence-v1";

function arg(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256Buffer(buffer) { return crypto.createHash("sha256").update(buffer).digest("hex"); }
function sha256File(file) { return sha256Buffer(fs.readFileSync(file)); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function list(value, fallback) {
    if (!value) return [...fallback];
    const output = value.split(",").map(item => item.trim()).filter(Boolean);
    if (!output.length) throw new RangeError("List override cannot be empty");
    return output;
}
function numberList(value, fallback) {
    const output = list(value, fallback.map(String)).map(Number);
    if (!output.every(Number.isInteger)) throw new RangeError("Seed lists must contain integers");
    return output;
}
function csv(rows) {
    if (!rows.length) return "";
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const text = Array.isArray(value) || (value && typeof value === "object")
            ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    return [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))]
        .join("\n") + "\n";
}
function safeName(value) { return String(value).replace(/[^a-zA-Z0-9_.-]/g, "_"); }
function writeChecksums(directory, runId) {
    const files = [];
    const visit = current => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const absolute = path.join(current, entry.name);
            if (entry.isDirectory()) visit(absolute);
            else if (entry.name !== "SHA256SUMS.json") files.push(absolute);
        }
    };
    visit(directory);
    fs.writeFileSync(path.join(directory, "SHA256SUMS.json"), JSON.stringify({ schemaVersion: 1,
        protocolVersion: CONFIG_PROTOCOL, runId, createdAtUtc: new Date().toISOString(),
        files: files.sort().map(file => ({ path: path.relative(directory, file).replace(/\\/g, "/"),
            bytes: fs.statSync(file).size, sha256: sha256File(file) })) }, null, 2) + "\n");
}

function transformWorkload(workload, cell) {
    const output = clone(workload); output.oodCell = cell.id;
    if (cell.kind === "nominal") return output;
    const onset = Math.floor(output.requests.length * (cell.onsetFraction ?? 0));
    for (let requestIndex = onset; requestIndex < output.requests.length; requestIndex++) {
        const request = output.requests[requestIndex];
        for (let relayIndex = 0; relayIndex < request.relays.length; relayIndex++) {
            const relay = request.relays[relayIndex];
            if (cell.kind === "latency_scale" || cell.kind === "joint_unannounced") {
                relay.latencyMs *= cell.factor ?? 1.75;
            }
            if (cell.kind === "fee_scale" || cell.kind === "joint_unannounced") {
                relay.gasGwei *= cell.factor ?? 1.75;
            }
            if (cell.kind === "disable_relays" && relayIndex < cell.count) {
                relay.registered = false; relay.administrativelyEnabled = false; relay.telemetryAvailable = false;
            }
            if (cell.kind === "telemetry_dropout"
                && (requestIndex * 17 + relayIndex * 13) % 100 < cell.fraction * 100) {
                relay.telemetryAvailable = false;
            }
            if (cell.kind === "load_stress" || cell.kind === "joint_unannounced") {
                relay.load = Math.min(1, relay.load * (cell.loadScale ?? 1.35));
                relay.capacity = Math.max(0.05, relay.capacity * (cell.capacityScale ?? 0.75));
            }
        }
    }
    if (cell.kind === "load_stress" || cell.kind === "joint_unannounced") {
        const scale = cell.arrivalScale ?? 0.65; let previous = 0; let transformed = 0;
        for (const request of output.requests) {
            const delta = request.arrivalTimeMs - previous; previous = request.arrivalTimeMs;
            transformed += Math.max(1, delta * scale); request.arrivalTimeMs = transformed;
        }
    }
    return output;
}

function agentOptions(config, model, seed) {
    const training = config.training;
    return { seed: `E0-STRESS-FLOAT:${seed}`, stateSize: config.environment.stateDimension,
        actionDimension: config.action.stochasticDimension,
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

function validateActor(model, expectedSeed, protocol) {
    const expectedShapes = [[26,128],[128],[128,128],[128],[128,10],[10]];
    const shapeMatch = Array.isArray(model.actorShapes) && model.actorShapes.length === expectedShapes.length
        && model.actorShapes.every((shape, index) => JSON.stringify(shape) === JSON.stringify(expectedShapes[index]));
    const vectorHash = Array.isArray(model.flatActor)
        ? sha256Buffer(Buffer.from(Float64Array.from(model.flatActor).buffer)) : null;
    if (model.algorithmSeed !== expectedSeed || !shapeMatch
        || model.actorParameterCount !== protocol.canonicalRuntime.parameterCount
        || model.flatActor?.length !== protocol.canonicalRuntime.parameterCount
        || model.actionSemantics?.mappingId !== "centered_five"
        || model.actionSemantics?.residualActionDimension !== 5
        || model.actorSha256 !== vectorHash) {
        throw new Error(`Invalid or corrupted centered-five frozen actor seed ${expectedSeed}`);
    }
    return vectorHash;
}

function actorRecords(protocol, branches) {
    const records = []; const missing = [];
    if (branches.includes("ood")) {
        const root = path.resolve(ROOT, protocol.source.cleanTrainingDirectory);
        for (const seed of protocol.source.cleanActorSeeds) {
            const file = path.join(root, `algorithm-seed-${seed}`, "frozen-actor.json");
            if (!fs.existsSync(file)) missing.push({ branch: "ood", condition: "clean", seed, file });
            else records.push({ branch: "ood", condition: "clean", seed, file, completeFile: null });
        }
    }
    if (branches.includes("feedback")) {
        const root = path.resolve(ROOT, protocol.source.feedbackTrainingDirectory);
        for (const condition of protocol.source.feedbackConditions) for (const seed of protocol.source.feedbackTrainingSeeds) {
            const directory = path.join(root, condition, `algorithm-seed-${seed}`);
            const file = path.join(directory, "frozen-actor.json");
            const completeFile = path.join(directory, "complete.json");
            if (!fs.existsSync(file) || !fs.existsSync(completeFile)) {
                missing.push({ branch: "feedback", condition, seed, file });
            } else records.push({ branch: "feedback", condition, seed, file, completeFile });
        }
    }
    return { records, missing };
}

function fixedOptions(runtime) {
    return { actionMapping: "centered_five", minimumWeight: runtime.minimumWeight,
        maximumWeight: runtime.maximumWeight, totalWeight: runtime.totalWeight,
        maximumCoordinateDelta: runtime.maximumCoordinateDeltaPerEpoch };
}
function fixedAction(inference) {
    return { residualAction: [...inference.residualAction], rawLatent: [...inference.residualAction],
        logProbability: 0, deterministic: true };
}
function validateCheckpoint(saved, expected) {
    for (const [field, value] of Object.entries(expected)) {
        if (saved[field] !== value) throw new Error(`Checkpoint integrity mismatch: ${field}`);
    }
    if (!Array.isArray(saved.decisions) || !Array.isArray(saved.cells)) {
        throw new Error("Checkpoint integrity mismatch: rows");
    }
    return true;
}

function auditCell({ protocol, evaluation, v27, sourceGate, record, model, fixedModel, agent,
    diagnosticSeed, schedule, profile, oodCell, transactions }) {
    const workloadDomain = record.branch === "ood"
        ? `E0-STRESS:OOD:${diagnosticSeed}:${oodCell.id}`
        : `E0-STRESS:FEEDBACK:${diagnosticSeed}`;
    const base = generateV27Workload(v27, workloadDomain, schedule, profile,
        transactions, protocol.audit.epochRequests);
    const workload = record.branch === "ood" ? transformWorkload(base, oodCell) : base;
    const floatEnvironment = new V28CumulativeSacEnvironment({ config: evaluation, v27Protocol: v27,
        sourceGate, workload });
    const fixedEnvironment = new V28CumulativeSacEnvironment({ config: evaluation, v27Protocol: v27,
        sourceGate, workload });
    let floatState = floatEnvironment.reset().state; let fixedState = fixedEnvironment.reset().state;
    let relayComparisons = floatEnvironment.accounting.relaySequence.length;
    let relayDisagreements = relayDifference(floatEnvironment.accounting.relaySequence,
        fixedEnvironment.accounting.relaySequence);
    let decision = 0; let gateDisagreements = 0; const decisions = [];
    while (true) {
        const floatCurrent = canonicalCurrentWeights(floatEnvironment.weights);
        const floating = agent.act(floatState, { deterministic: true });
        const fixedOnFloat = inferFixed(fixedModel, floatState);
        const actionErrors = floating.residualAction.map((value, index) =>
            Math.abs(value - fixedOnFloat.residualAction[index]));
        const floatProjection = residualActionToUpdate(floatCurrent, floating.residualAction, evaluation).proposedWeights;
        const fixedCounterfactual = projectWeightsFixed(floatCurrent, fixedOnFloat.quantizedResidualAction,
            fixedOptions(protocol.canonicalRuntime));
        const projectedWeightL1 = floatProjection.reduce((sum, value, index) =>
            sum + Math.abs(value - fixedCounterfactual.weights[index]), 0);

        const fixedCurrent = canonicalCurrentWeights(fixedEnvironment.weights);
        const fixedRuntime = inferFixed(fixedModel, fixedState);
        const fixedProjection = projectWeightsFixed(fixedCurrent, fixedRuntime.quantizedResidualAction,
            fixedOptions(protocol.canonicalRuntime));
        const floatRelayStart = floatEnvironment.accounting.relaySequence.length;
        const fixedRelayStart = fixedEnvironment.accounting.relaySequence.length;
        const floatTransition = floatEnvironment.step(floating);
        const fixedTransition = fixedEnvironment.stepWithProjectedWeights(fixedAction(fixedRuntime),
            fixedProjection.weights);
        if (floatTransition.done !== fixedTransition.done) throw new Error("Float/fixed completion mismatch");
        const floatRelays = floatEnvironment.accounting.relaySequence.slice(floatRelayStart);
        const fixedRelays = fixedEnvironment.accounting.relaySequence.slice(fixedRelayStart);
        const relayMismatch = relayDifference(floatRelays, fixedRelays);
        const gateMismatch = Number(floatTransition.diagnostics.accepted !== fixedTransition.diagnostics.accepted);
        const acceptedL1 = floatEnvironment.weights.reduce((sum, value, index) =>
            sum + Math.abs(value - fixedEnvironment.weights[index]), 0);
        decisions.push({ branch: record.branch, condition: record.condition, actor_seed: record.seed,
            diagnostic_seed: diagnosticSeed, schedule_family: schedule, relay_profile: profile,
            ood_cell: oodCell.id, decision,
            mean_absolute_action_error: mean(actionErrors), maximum_absolute_action_error: Math.max(...actionErrors),
            projected_weight_l1: projectedWeightL1, accepted_weight_trajectory_l1: acceptedL1,
            float_gate_accepted: Number(floatTransition.diagnostics.accepted),
            fixed_gate_accepted: Number(fixedTransition.diagnostics.accepted),
            gate_decision_disagreement: gateMismatch, relay_comparisons: floatRelays.length,
            relay_selection_disagreements: relayMismatch,
            model_commitment_sha256: fixedModel.modelCommitmentSha256 });
        relayComparisons += floatRelays.length; relayDisagreements += relayMismatch;
        gateDisagreements += gateMismatch; decision++;
        floatState = floatTransition.nextState; fixedState = fixedTransition.nextState;
        if (floatTransition.done) break;
    }
    const floating = floatEnvironment.result(); const fixed = fixedEnvironment.result();
    const floatViolation = floating.aggregateOperationalViolation;
    const fixedViolation = fixed.aggregateOperationalViolation;
    const cell = { branch: record.branch, condition: record.condition, actor_seed: record.seed,
        diagnostic_seed: diagnosticSeed, schedule_family: schedule, relay_profile: profile,
        ood_cell: oodCell.id, decisions: decision, requests: relayComparisons,
        gate_decision_disagreements: gateDisagreements,
        relay_selection_disagreements: relayDisagreements,
        float_constrained_utility: floating.constrainedUtility, fixed_constrained_utility: fixed.constrainedUtility,
        fixed_minus_float_utility: fixed.constrainedUtility - floating.constrainedUtility,
        absolute_utility_delta: Math.abs(fixed.constrainedUtility - floating.constrainedUtility),
        float_operational_violation: floatViolation, fixed_operational_violation: fixedViolation,
        fixed_minus_float_violation: fixedViolation - floatViolation,
        absolute_violation_delta: Math.abs(fixedViolation - floatViolation) };
    return { decisions, cell };
}

function main() {
    const shouldRun = process.argv.includes("--run"); const resume = process.argv.includes("--resume");
    const smoke = process.argv.includes("--smoke");
    const configPath = path.resolve(arg("config", path.join(ROOT, "configs",
        "post-final-centered-five-fixed-runtime-stress-equivalence-v1.json")));
    const protocol = readJson(configPath);
    if (protocol.protocolVersion !== CONFIG_PROTOCOL
        || !protocol.status.startsWith("predeclared-before-first")) throw new Error("Invalid E0 stress protocol");
    const configSha256 = sha256File(configPath);
    const evaluation = loadProtocolConfig(path.resolve(ROOT, protocol.source.evaluationConfig), ROOT);
    const v27 = readJson(path.resolve(ROOT, evaluation.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, evaluation.sourcePassedGate));
    validateV28Config(evaluation, v27, sourceGate);
    const architectureGate = readJson(path.resolve(ROOT, protocol.source.architectureGate));
    if (architectureGate.decision !== protocol.source.requiredArchitectureDecision) {
        throw new Error(`Required architecture gate did not pass: ${architectureGate.decision}`);
    }
    const branches = list(arg("branches"), ["ood","feedback"]);
    if (!branches.every(value => ["ood","feedback"].includes(value))) throw new Error("Branches must be ood,feedback");
    const diagnostics = numberList(arg("diagnostic-seeds"), protocol.audit.diagnosticSeeds);
    const reserved = new Set([...protocol.governance.lockedSensitivitySeeds,
        ...protocol.governance.lockedValidationSeeds, ...protocol.governance.lockedFinalSeeds]);
    if (diagnostics.some(seed => reserved.has(seed))) throw new Error("Diagnostic seed overlaps a locked role");
    const schedules = smoke ? protocol.audit.scheduleFamilies.slice(0, 1) : protocol.audit.scheduleFamilies;
    const profiles = smoke ? protocol.audit.relayProfiles.slice(0, 1) : protocol.audit.relayProfiles;
    const oodCells = smoke ? protocol.audit.oodCells.slice(0, 2) : protocol.audit.oodCells;
    const transactions = smoke ? 200 : protocol.audit.transactionsPerCell;
    const availability = actorRecords(protocol, branches);
    const runId = arg("run-id", smoke ? "centered-five-fixed-runtime-stress-smoke-01"
        : protocol.output.canonicalRunId);
    const outputDir = path.resolve(arg("output-dir", path.join(ROOT, "evidence", protocol.output.folder, runId)));
    console.log(`CHARON centered-five E0 stress-equivalence preflight for ${runId}`);
    console.log(`  Branches:     ${branches.join(",")}`);
    console.log(`  Diagnostics:  ${diagnostics.join(",")}`);
    console.log(`  Workload:     ${schedules.length} schedules x ${profiles.length} profiles; ${transactions} requests/cell`);
    console.log(`  OOD cells:    ${branches.includes("ood") ? oodCells.map(cell => cell.id).join(",") : "disabled"}`);
    console.log(`  Actors ready: ${availability.records.length}; missing: ${availability.missing.length}`);
    if (availability.missing.length) {
        const grouped = Object.entries(availability.missing.reduce((map, item) => {
            const key = `${item.branch}:${item.condition}`; map[key] = (map[key] ?? 0) + 1; return map;
        }, {})).map(([key, count]) => `${key}=${count}`).join(", ");
        console.log(`  Waiting for:  ${grouped}`);
    }
    console.log(`  Output:       ${outputDir}`);
    console.log("  Claim scope:  numerical float/fixed equivalence only; not OOD performance or Byzantine robustness");
    if (!shouldRun) { console.log("Preflight complete. No evidence generated (add --run)." ); return; }
    if (availability.missing.length) throw new Error("Selected branch has incomplete frozen actor artifacts; rerun preflight later");
    if (fs.existsSync(path.join(outputDir, "audit.json"))) {
        if (!resume) throw new Error(`Completed output exists: ${outputDir}`);
        console.log(`Completed output already exists: ${outputDir}`); return;
    }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Incomplete output exists; add --resume: ${outputDir}`);
    fs.mkdirSync(path.join(outputDir, "checkpoints"), { recursive: true });
    fs.mkdirSync(path.join(outputDir, "models"), { recursive: true });

    const canonical = !smoke && diagnostics.join(",") === protocol.audit.diagnosticSeeds.join(",")
        && schedules.length === protocol.audit.scheduleFamilies.length
        && profiles.length === protocol.audit.relayProfiles.length;
    const models = []; const parameterRows = []; const allDecisions = []; const allCells = [];
    for (const record of availability.records) {
        const sourceSha256 = sha256File(record.file); const model = readJson(record.file);
        validateActor(model, record.seed, protocol);
        if (record.completeFile) {
            const complete = readJson(record.completeFile);
            if (complete.algorithmSeed !== record.seed || complete.poisonCondition !== record.condition
                || complete.actorSha256 !== model.actorSha256) {
                throw new Error(`Feedback completion integrity mismatch ${record.condition}/${record.seed}`);
            }
        }
        const fixedModel = convertFrozenActor(model, { sourceArtifactSha256: sourceSha256,
            actionMapping: "centered_five" });
        const fixedName = `${record.branch}-${safeName(record.condition)}-${record.seed}.fixed.json`;
        const fixedFile = path.join(outputDir, "models", fixedName);
        if (fs.existsSync(fixedFile)) {
            const existing = readJson(fixedFile);
            if (existing.modelCommitmentSha256 !== fixedModel.modelCommitmentSha256
                || existing.sourceArtifactSha256 !== sourceSha256) throw new Error(`Fixed model resume mismatch ${fixedFile}`);
        } else fs.writeFileSync(fixedFile, JSON.stringify(fixedModel, null, 2) + "\n");
        const parameter = parameterErrorStats(model, fixedModel, record.seed);
        models.push({ branch: record.branch, condition: record.condition, actor_seed: record.seed,
            source_file: path.relative(ROOT, record.file), source_artifact_sha256: sourceSha256,
            source_actor_sha256: model.actorSha256, fixed_file: path.relative(ROOT, fixedFile),
            fixed_artifact_sha256: sha256File(fixedFile), model_commitment_sha256: fixedModel.modelCommitmentSha256,
            parameter_count: parameter.aggregate.count,
            mean_absolute_parameter_error: parameter.aggregate.meanAbsolute,
            parameter_rmse: parameter.aggregate.rmse,
            maximum_absolute_parameter_error: parameter.aggregate.maximumAbsolute });
        parameterRows.push(...parameter.tensorRows.map(row => ({ branch: record.branch,
            condition: record.condition, ...row })));
        const agent = new SACResidualAgentV28(agentOptions(evaluation, model,
            `${record.branch}:${record.condition}:${record.seed}`));
        agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
        try {
            for (const diagnosticSeed of diagnostics) {
                const checkpoint = path.join(outputDir, "checkpoints",
                    `${record.branch}-${safeName(record.condition)}-${record.seed}-diagnostic-${diagnosticSeed}.json`);
                if (fs.existsSync(checkpoint)) {
                    const saved = readJson(checkpoint);
                    validateCheckpoint(saved, { configSha256, sourceArtifactSha256: sourceSha256,
                        branch: record.branch, condition: record.condition, actorSeed: record.seed,
                        diagnosticSeed });
                    allDecisions.push(...saved.decisions); allCells.push(...saved.cells);
                    console.log(`  ${record.branch}/${record.condition}/${record.seed}/${diagnosticSeed}: checkpointed`);
                    continue;
                }
                const unitDecisions = []; const unitCells = [];
                for (const schedule of schedules) for (const profile of profiles) {
                    const cells = record.branch === "ood" ? oodCells : [protocol.audit.oodCells[0]];
                    for (const oodCell of cells) {
                        const audited = auditCell({ protocol, evaluation, v27, sourceGate, record, model,
                            fixedModel, agent, diagnosticSeed, schedule, profile, oodCell, transactions });
                        unitDecisions.push(...audited.decisions); unitCells.push(audited.cell);
                    }
                }
                const saved = { schemaVersion: 1, protocolVersion: protocol.protocolVersion,
                    configSha256, sourceArtifactSha256: sourceSha256, branch: record.branch,
                    condition: record.condition, actorSeed: record.seed, diagnosticSeed,
                    schedules, profiles, transactions, decisions: unitDecisions, cells: unitCells };
                fs.writeFileSync(checkpoint, JSON.stringify(saved) + "\n");
                allDecisions.push(...unitDecisions); allCells.push(...unitCells);
                console.log(`  ${record.branch}/${record.condition}/${record.seed}/${diagnosticSeed}: complete`);
            }
        } finally { agent.dispose(); }
    }
    const thresholds = protocol.audit.thresholds;
    const totalParameters = models.reduce((sum, row) => sum + row.parameter_count, 0);
    const totalRelays = allCells.reduce((sum, row) => sum + row.requests, 0);
    const summary = { canonical, branches, actorArtifacts: models.length,
        diagnosticSeeds: diagnostics.length, workloadCells: allCells.length, decisions: allDecisions.length,
        routedRequests: totalRelays, parametersAudited: totalParameters,
        meanParameterAbsoluteError: models.reduce((sum, row) =>
            sum + row.mean_absolute_parameter_error * row.parameter_count, 0) / totalParameters,
        parameterRmse: Math.sqrt(models.reduce((sum, row) =>
            sum + row.parameter_rmse ** 2 * row.parameter_count, 0) / totalParameters),
        maximumParameterAbsoluteError: Math.max(...models.map(row => row.maximum_absolute_parameter_error)),
        meanAbsoluteActionError: mean(allDecisions.map(row => row.mean_absolute_action_error)),
        maximumAbsoluteActionError: Math.max(...allDecisions.map(row => row.maximum_absolute_action_error)),
        meanProjectedWeightL1: mean(allDecisions.map(row => row.projected_weight_l1)),
        maximumProjectedWeightL1: Math.max(...allDecisions.map(row => row.projected_weight_l1)),
        meanAcceptedWeightTrajectoryL1: mean(allDecisions.map(row => row.accepted_weight_trajectory_l1)),
        maximumAcceptedWeightTrajectoryL1: Math.max(...allDecisions.map(row => row.accepted_weight_trajectory_l1)),
        gateDecisionDisagreements: allDecisions.reduce((sum, row) => sum + row.gate_decision_disagreement, 0),
        relaySelectionDisagreements: allCells.reduce((sum, row) => sum + row.relay_selection_disagreements, 0),
        maximumCellAbsoluteUtilityDelta: Math.max(...allCells.map(row => row.absolute_utility_delta)),
        maximumCellAbsoluteViolationDelta: Math.max(...allCells.map(row => row.absolute_violation_delta)) };
    summary.gateDecisionDisagreementRate = summary.gateDecisionDisagreements / allDecisions.length;
    summary.relaySelectionDisagreementRate = summary.relaySelectionDisagreements / totalRelays;
    const checks = {
        meanParameterAbsoluteError: summary.meanParameterAbsoluteError <= thresholds.maximumMeanParameterAbsoluteError,
        maximumParameterAbsoluteError: summary.maximumParameterAbsoluteError <= thresholds.maximumParameterAbsoluteError,
        parameterRmse: summary.parameterRmse <= thresholds.maximumParameterRmse,
        meanAbsoluteActionError: summary.meanAbsoluteActionError <= thresholds.maximumMeanAbsoluteActionError,
        maximumAbsoluteActionError: summary.maximumAbsoluteActionError <= thresholds.maximumAbsoluteActionError,
        meanProjectedWeightL1: summary.meanProjectedWeightL1 <= thresholds.maximumMeanProjectedWeightL1,
        maximumProjectedWeightL1: summary.maximumProjectedWeightL1 <= thresholds.maximumProjectedWeightL1,
        meanAcceptedWeightTrajectoryL1: summary.meanAcceptedWeightTrajectoryL1
            <= thresholds.maximumMeanAcceptedWeightTrajectoryL1,
        maximumAcceptedWeightTrajectoryL1: summary.maximumAcceptedWeightTrajectoryL1
            <= thresholds.maximumAcceptedWeightTrajectoryL1,
        gateDecisionDisagreementRate: summary.gateDecisionDisagreementRate
            <= thresholds.maximumGateDecisionDisagreementRate,
        relaySelectionDisagreementRate: summary.relaySelectionDisagreementRate
            <= thresholds.maximumRelaySelectionDisagreementRate,
        maximumCellAbsoluteUtilityDelta: summary.maximumCellAbsoluteUtilityDelta
            <= thresholds.maximumCellAbsoluteUtilityDelta,
        maximumCellAbsoluteViolationDelta: summary.maximumCellAbsoluteViolationDelta
            <= thresholds.maximumCellAbsoluteViolationDelta };
    const numericalPassed = Object.values(checks).every(Boolean);
    const decision = canonical
        ? (numericalPassed ? "CENTERED_FIVE_E0_STRESS_EQUIVALENCE_PASS"
            : "CENTERED_FIVE_E0_STRESS_EQUIVALENCE_FAIL_REVIEW")
        : (numericalPassed ? "CENTERED_FIVE_E0_STRESS_NONCANONICAL_COMPLETE"
            : "CENTERED_FIVE_E0_STRESS_NONCANONICAL_FAIL");
    const branchCondition = [];
    for (const branch of branches) {
        const conditions = [...new Set(allCells.filter(row => row.branch === branch).map(row => row.condition))];
        for (const condition of conditions) {
            const selected = allCells.filter(row => row.branch === branch && row.condition === condition);
            branchCondition.push({ branch, condition, cells: selected.length,
                maximum_absolute_utility_delta: Math.max(...selected.map(row => row.absolute_utility_delta)),
                maximum_absolute_violation_delta: Math.max(...selected.map(row => row.absolute_violation_delta)),
                relay_disagreements: selected.reduce((sum, row) => sum + row.relay_selection_disagreements, 0) });
        }
    }
    const report = { schemaVersion: 1, protocolVersion: protocol.protocolVersion, runId,
        createdAtUtc: new Date().toISOString(), config: path.relative(ROOT, configPath), configSha256,
        governance: protocol.governance, source: protocol.source, models, thresholds, summary, checks,
        branchConditionSummary: branchCondition, decision,
        claimBoundary: "This audit measures deterministic Q1e9 float/fixed numerical equivalence under frozen OOD and feedback-attack workloads. It does not establish OOD performance, safe RL, or Byzantine robustness." };
    fs.writeFileSync(path.join(outputDir, "decision-rows.csv"), csv(allDecisions));
    fs.writeFileSync(path.join(outputDir, "cell-rows.csv"), csv(allCells));
    fs.writeFileSync(path.join(outputDir, "models.csv"), csv(models));
    fs.writeFileSync(path.join(outputDir, "parameter-tensor-errors.csv"), csv(parameterRows));
    fs.writeFileSync(path.join(outputDir, "branch-condition-summary.csv"), csv(branchCondition));
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(report, null, 2) + "\n");
    writeChecksums(outputDir, runId);
    console.log(`E0 stress-equivalence evidence written to ${outputDir}`);
    console.log(`  Gate disagreement:  ${summary.gateDecisionDisagreements}/${summary.decisions}`);
    console.log(`  Relay disagreement: ${summary.relaySelectionDisagreements}/${summary.routedRequests}`);
    console.log(`  Max |utility|:       ${summary.maximumCellAbsoluteUtilityDelta.toExponential(3)}`);
    console.log(`  Max |violation|:     ${summary.maximumCellAbsoluteViolationDelta.toExponential(3)}`);
    console.log(`  Decision: ${decision}`);
    if (!numericalPassed) process.exitCode = 2;
}

if (require.main === module) {
    try { main(); } catch (error) {
        console.error(`Centered-five E0 stress-equivalence audit failed: ${error.stack || error.message}`);
        process.exitCode = 1;
    }
}

module.exports = { transformWorkload, validateActor, actorRecords, validateCheckpoint };
