"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { parseSeedList } = require("./lib/scenario1-frozen");
const { generateV27Workload, simulateV27Policy } = require("./lib/v27-governance-gate0");
const { validateV28Config, protocolWithActionRate, V28CumulativeSacEnvironment }
    = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const auditConfigPath = path.resolve(argValue("config",
    path.join(ROOT, "configs", "protocol-v2.8.2-representational-gate.json")));
const audit = JSON.parse(fs.readFileSync(auditConfigPath, "utf8").replace(/^\uFEFF/, ""));
const controller = JSON.parse(fs.readFileSync(path.resolve(ROOT, audit.sourceControllerProtocol), "utf8")
    .replace(/^\uFEFF/, ""));
const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, audit.sourceGateProtocol), "utf8")
    .replace(/^\uFEFF/, ""));
const sourceGatePath = path.resolve(ROOT, audit.sourcePassedGate);
const gate = JSON.parse(fs.readFileSync(sourceGatePath, "utf8").replace(/^\uFEFF/, ""));
validateV28Config(controller, v27, gate);
const actionAlignedV27 = protocolWithActionRate(v27, controller.action.maximumCoordinateDeltaPerEpoch);

const shouldRun = process.argv.includes("--run");
const smoke = process.argv.includes("--smoke");
const resume = process.argv.includes("--resume");
const defaultTrainingSeeds = smoke ? audit.seedGovernance.trainingAndModelSeeds.slice(0, 1)
    : audit.seedGovernance.trainingAndModelSeeds;
const defaultEvaluationSeeds = smoke ? audit.seedGovernance.frozenEvaluationSeeds.slice(0, 1)
    : audit.seedGovernance.frozenEvaluationSeeds;
const trainingSeeds = parseSeedList(argValue("training-seeds", defaultTrainingSeeds.join(","))).map(Number);
const evaluationSeeds = parseSeedList(argValue("evaluation-seeds", defaultEvaluationSeeds.join(","))).map(Number);
const demonstrationEpisodes = smoke ? 2 : audit.workload.demonstrationEpisodesPerModel;
const transactions = smoke ? 400 : audit.workload.transactions;
const cloningSteps = smoke ? 25 : audit.behaviorCloning.gradientSteps;
const runId = String(argValue("run-id", smoke
    ? "v282-representational-gate-smoke-01" : "v282-representational-gate-canonical-01"));
const outputDir = path.resolve(argValue("output-dir",
    path.join(ROOT, "evidence", "v282-representational-gate", runId)));

function sha256(buffer) { return crypto.createHash("sha256").update(buffer).digest("hex"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function mse(left, right) {
    return left.reduce((sum, value, index) => sum + (value - right[index]) ** 2, 0) / left.length;
}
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
function readJsonLines(file) {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function loadCandidates() {
    const rows = readJsonLines(path.join(path.dirname(sourceGatePath), "static-tuning-checkpoint.jsonl"))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    const selected = new Map();
    for (const row of rows.slice(0, v27.governance.candidateShortlist)) selected.set(weightKey(row.weights), row.weights);
    selected.set(weightKey(gate.bestStatic.weights), gate.bestStatic.weights);
    for (const row of gate.regimeOptima) selected.set(weightKey(row.weights), row.weights);
    return [...selected.values()];
}
const candidates = loadCandidates();
function representation(name) {
    const item = audit.representations.find(candidate => candidate.name === name);
    if (!item) throw new RangeError(`Unknown representation ${name}`);
    return item;
}
function cellForEpisode(index) {
    const schedules = audit.workload.scheduleFamilies; const profiles = audit.workload.relayProfiles;
    const cycle = index % (schedules.length * profiles.length);
    return { schedule: schedules[cycle % schedules.length], profile: profiles[Math.floor(cycle / schedules.length)] };
}
function agentConfig(modelSeed, item) {
    const hidden = smoke ? [32,32] : audit.behaviorCloning.hiddenUnits;
    return { seed: `CHARON_V282_REPRESENTATION:${item.name}:${modelSeed}`, stateSize: item.dimension,
        actorHiddenUnits: hidden, criticHiddenUnits: hidden,
        actorLearningRate: audit.behaviorCloning.learningRate,
        criticLearningRate: audit.behaviorCloning.learningRate,
        batchSize: smoke ? 8 : audit.behaviorCloning.batchSize,
        warmupTransitions: smoke ? 8 : audit.behaviorCloning.batchSize,
        replayCapacity: smoke ? 128 : 2000, automaticEntropyTuning: false };
}
function validateProtocol() {
    if (audit.protocolVersion !== "2.8.2-relay-aware-representational-gate-development") {
        throw new Error("Expected locked V2.8.2 representational protocol");
    }
    const groups = [audit.seedGovernance.trainingAndModelSeeds, audit.seedGovernance.frozenEvaluationSeeds,
        audit.seedGovernance.consumedPilotSeeds, audit.seedGovernance.lockedValidationSeeds,
        audit.seedGovernance.lockedFinalSeeds];
    if (new Set(groups.flat()).size !== groups.flat().length) throw new Error("V2.8.2 seed roles overlap");
    if (trainingSeeds.some(seed => !audit.seedGovernance.trainingAndModelSeeds.includes(seed))
        || evaluationSeeds.some(seed => !audit.seedGovernance.frozenEvaluationSeeds.includes(seed))) {
        throw new Error("V2.8.2 requested seeds violate the declared development roles");
    }
    const relayAware = representation("relayAware116");
    if (relayAware.dimension !== 26 + audit.relayAwareEncoding.maximumRelays
        * audit.relayAwareEncoding.featuresPerRelay.length) throw new Error("V2.8.2 relay-aware dimension mismatch");
}
function collectDemonstrations(modelSeed) {
    const byRepresentation = Object.fromEntries(audit.representations.map(item => [item.name, []]));
    const summaryRows = [];
    for (let episode = 0; episode < demonstrationEpisodes; episode++) {
        const cell = cellForEpisode(episode);
        const workload = generateV27Workload(v27, `V282-REP-TRAIN-${modelSeed}-EPISODE-${episode + 1}`,
            cell.schedule, cell.profile, transactions, audit.workload.epochRequests);
        const environment = new V28CumulativeSacEnvironment({
            config: controller, v27Protocol: v27, sourceGate: gate, workload,
        });
        environment.reset();
        while (true) {
            const teacher = environment.causalTeacherAction(candidates);
            for (const item of audit.representations) {
                byRepresentation[item.name].push({
                    state: environment.stateForRepresentation(item.name, audit),
                    teacherAction: [...teacher.residualAction],
                });
            }
            const transition = environment.step(teacher);
            summaryRows.push({ model_seed: modelSeed, episode: episode + 1,
                environment_seed: workload.seed, schedule_family: cell.schedule, relay_profile: cell.profile,
                epoch: transition.diagnostics.epoch, teacher_action: teacher.residualAction,
                teacher_next_weights: teacher.nextWeights });
            if (transition.done) break;
        }
    }
    return { byRepresentation, summaryRows };
}
function datasetMse(agent, demonstrations) {
    return mean(demonstrations.map(item =>
        mse(agent.act(item.state, { deterministic: true }).residualAction, item.teacherAction)));
}
function archiveIncomplete(directory) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.renameSync(directory, `${directory}-incomplete-${stamp}`);
}
function trainRepresentation(modelSeed, item, demonstrations) {
    const modelDir = path.join(outputDir, "models", `model-seed-${modelSeed}`, item.name);
    const completeFile = path.join(modelDir, "complete.json");
    if (fs.existsSync(completeFile)) {
        if (!resume) throw new Error(`Refusing to overwrite completed ${modelDir}`);
        return JSON.parse(fs.readFileSync(completeFile, "utf8"));
    }
    if (fs.existsSync(modelDir)) {
        if (!resume) throw new Error(`Refusing to overwrite incomplete ${modelDir}`);
        archiveIncomplete(modelDir);
    }
    fs.mkdirSync(modelDir, { recursive: true });
    const agent = new SACResidualAgentV28(agentConfig(modelSeed, item));
    try {
        const initialMse = datasetMse(agent, demonstrations);
        const cloning = agent.behaviorClone(demonstrations, cloningSteps,
            smoke ? 8 : audit.behaviorCloning.batchSize);
        const finalTrainingMse = datasetMse(agent, demonstrations);
        const flat = agent.extractActorParameters(); const bytes = Buffer.from(flat.buffer);
        const model = { schemaVersion: 1, protocolVersion: audit.protocolVersion,
            modelSeed, representation: item.name, stateDimension: item.dimension,
            actorArchitecture: [item.dimension,
                ...(smoke ? [32,32] : audit.behaviorCloning.hiddenUnits), 8],
            actorShapes: agent.actorShapes(), actorSha256: sha256(bytes), flatActor: Array.from(flat),
            teacherAvailableAtRuntime: false, futureTelemetryVisible: false, futureOutcomeDrawsVisible: false };
        fs.writeFileSync(path.join(modelDir, "frozen-actor.json"), JSON.stringify(model));
        const completion = { schemaVersion: 1, protocolVersion: audit.protocolVersion,
            modelSeed, representation: item.name, canonical: !smoke,
            demonstrationEpisodes, demonstrationTransitions: demonstrations.length,
            cloningSteps, initialMse, finalTrainingMse, cloning,
            actorSha256: model.actorSha256, teacherAvailableAtRuntime: false };
        fs.writeFileSync(completeFile, JSON.stringify(completion, null, 2));
        return completion;
    } finally { agent.dispose(); }
}
function restoreModel(modelSeed, item) {
    const file = path.join(outputDir, "models", `model-seed-${modelSeed}`, item.name, "frozen-actor.json");
    if (!fs.existsSync(file)) throw new Error(`Missing frozen representational actor ${file}`);
    const model = JSON.parse(fs.readFileSync(file, "utf8"));
    const agent = new SACResidualAgentV28(agentConfig(modelSeed, item));
    agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
    return { modelSeed, item, model, agent };
}
function runClone(workload, restored) {
    const environment = new V28CumulativeSacEnvironment({
        config: controller, v27Protocol: v27, sourceGate: gate, workload,
    });
    environment.reset(); const errors = [];
    while (true) {
        const state = environment.stateForRepresentation(restored.item.name, audit);
        const teacher = environment.causalTeacherAction(candidates);
        const action = restored.agent.act(state, { deterministic: true });
        errors.push(mse(action.residualAction, teacher.residualAction));
        const transition = environment.step(action);
        if (transition.done) break;
    }
    return { ...environment.result(), teacherActionMse: mean(errors) };
}
function endpointRow(policy, modelSeed, environmentSeed, schedule, profile, result) {
    return { policy, model_seed: modelSeed ?? "", environment_seed: environmentSeed,
        schedule_family: schedule, relay_profile: profile,
        constrained_utility: result.constrainedUtility,
        aggregate_operational_violation: result.aggregateOperationalViolation,
        teacher_action_mse: result.teacherActionMse ?? "", final_weights: result.finalWeights };
}

async function main() {
    validateProtocol();
    const canonical = !smoke
        && trainingSeeds.length === audit.seedGovernance.trainingAndModelSeeds.length
        && trainingSeeds.every((seed, index) => seed === audit.seedGovernance.trainingAndModelSeeds[index])
        && evaluationSeeds.length === audit.seedGovernance.frozenEvaluationSeeds.length
        && evaluationSeeds.every((seed, index) => seed === audit.seedGovernance.frozenEvaluationSeeds[index]);
    console.log("CHARON V2.8.2 representational gate preflight");
    console.log(`  Training/model seeds: ${trainingSeeds.join(",")}`);
    console.log(`  Frozen evaluation seeds: ${evaluationSeeds.join(",")}`);
    console.log(`  Representations: ${audit.representations.map(item => `${item.name}:${item.dimension}D`).join(", ")}`);
    console.log(`  Demonstrations: ${demonstrationEpisodes} episodes/model; BC steps=${cloningSteps}`);
    console.log(`  Output: ${outputDir}`); console.log(`  Canonical: ${canonical}`);
    console.log("  Governance: validation/final untouched; teacher absent from frozen actors");
    if (!shouldRun) { console.log("Preflight passed. No audit was run (add --run)."); return; }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume`);
    fs.mkdirSync(outputDir, { recursive: true });
    const trainingRows = [];
    for (const modelSeed of trainingSeeds) {
        const allComplete = audit.representations.every(item => fs.existsSync(path.join(outputDir,
            "models", `model-seed-${modelSeed}`, item.name, "complete.json")));
        let collected = null;
        if (!allComplete || !resume) {
            collected = collectDemonstrations(modelSeed);
            csv(path.join(outputDir, `training-demonstrations-seed-${modelSeed}.csv`), collected.summaryRows);
        }
        for (const item of audit.representations) {
            const existing = path.join(outputDir, "models", `model-seed-${modelSeed}`, item.name, "complete.json");
            const completion = fs.existsSync(existing) && resume
                ? JSON.parse(fs.readFileSync(existing, "utf8"))
                : trainRepresentation(modelSeed, item, collected.byRepresentation[item.name]);
            trainingRows.push(completion);
            console.log(`  model=${modelSeed} ${item.name}: train MSE=${completion.finalTrainingMse.toFixed(6)}`);
        }
    }
    const restored = trainingSeeds.flatMap(seed => audit.representations.map(item => restoreModel(seed, item)));
    const activeModelKeys = restored.map(model => `${model.modelSeed}:${model.item.name}`).sort();
    const rows = []; const checkpointFiles = [];
    try {
        for (const environmentSeed of evaluationSeeds) {
            const checkpoint = path.join(outputDir, `evaluation-seed-${environmentSeed}.json`);
            if (fs.existsSync(checkpoint)) {
                if (!resume) throw new Error(`Refusing to overwrite ${checkpoint}`);
                const saved = JSON.parse(fs.readFileSync(checkpoint, "utf8"));
                const savedKeys = [...(saved.activeModelKeys ?? [])].sort();
                if (JSON.stringify(savedKeys) === JSON.stringify(activeModelKeys)) {
                    rows.push(...saved.rows); checkpointFiles.push(path.basename(checkpoint));
                    console.log(`  evaluation seed ${environmentSeed}: already checkpointed`);
                    continue;
                }
                const archived = checkpoint.replace(/\.json$/, `-model-set-${new Date().toISOString()
                    .replace(/[:.]/g, "-")}.json`);
                fs.renameSync(checkpoint, archived);
                console.log(`  evaluation seed ${environmentSeed}: archived checkpoint for a different model set`);
            }
            const seedRows = [];
            for (const schedule of audit.workload.scheduleFamilies) for (const profile of audit.workload.relayProfiles) {
                const workload = generateV27Workload(v27, environmentSeed, schedule, profile,
                    transactions, audit.workload.epochRequests);
                const staticResult = simulateV27Policy({ protocol: v27, workload, policyName: "retuned_best_static",
                    initialWeights: gate.bestStatic.weights });
                const mpcResult = simulateV27Policy({ protocol: actionAlignedV27, workload, policyName: "causal_mpc",
                    initialWeights: gate.bestStatic.weights, controllerType: "causal_mpc", candidates });
                seedRows.push(endpointRow("retuned_best_static", null, environmentSeed, schedule, profile, staticResult));
                seedRows.push(endpointRow("causal_mpc", null, environmentSeed, schedule, profile, mpcResult));
                for (const model of restored) {
                    seedRows.push(endpointRow(`${model.item.name}_clone`, model.modelSeed,
                        environmentSeed, schedule, profile, runClone(workload, model)));
                }
                console.log(`  eval=${environmentSeed} schedule=${schedule} profile=${profile}: complete`);
            }
            fs.writeFileSync(checkpoint, JSON.stringify({
                schemaVersion: 1, environmentSeed, activeModelKeys, rows: seedRows,
            }));
            rows.push(...seedRows); checkpointFiles.push(path.basename(checkpoint));
        }
    } finally { restored.forEach(model => model.agent.dispose()); }
    const baselines = new Map(rows.filter(row => !row.model_seed).map(row =>
        [`${row.policy}|${row.environment_seed}|${row.schedule_family}|${row.relay_profile}`, row]));
    const summaries = audit.representations.map(item => {
        const cloneRows = rows.filter(row => row.policy === `${item.name}_clone`);
        const enriched = cloneRows.map(row => {
            const suffix = `${row.environment_seed}|${row.schedule_family}|${row.relay_profile}`;
            return { ...row, deltaStatic: row.constrained_utility
                - baselines.get(`retuned_best_static|${suffix}`).constrained_utility,
            deltaMpc: row.constrained_utility - baselines.get(`causal_mpc|${suffix}`).constrained_utility };
        });
        const cells = audit.workload.scheduleFamilies.flatMap(schedule => audit.workload.relayProfiles.map(profile => {
            const selected = enriched.filter(row => row.schedule_family === schedule && row.relay_profile === profile);
            return { schedule, profile, deltaStatic: mean(selected.map(row => row.deltaStatic)),
                deltaMpc: mean(selected.map(row => row.deltaMpc)) };
        }));
        return { representation: item.name, observations: enriched.length,
            teacherActionMse: mean(enriched.map(row => Number(row.teacher_action_mse))),
            meanDeltaStatic: mean(enriched.map(row => row.deltaStatic)),
            meanDeltaMpc: mean(enriched.map(row => row.deltaMpc)),
            worstCellDeltaStatic: Math.min(...cells.map(cell => cell.deltaStatic)), cells };
    });
    const aggregate = summaries.find(item => item.representation === "aggregate26");
    const relayAware = summaries.find(item => item.representation === "relayAware116");
    const relativeReduction = 1 - relayAware.teacherActionMse / Math.max(1e-12, aggregate.teacherActionMse);
    const rules = audit.decisionRules;
    const criteria = {
        relayAwareMseAcceptable: relayAware.teacherActionMse <= rules.maximumRelayAwareTeacherActionMse,
        relayAwareReducesAliasing: relativeReduction >= rules.minimumRelativeMseReductionVersusAggregate26,
        relayAwareBeatsStatic: relayAware.meanDeltaStatic >= rules.minimumMeanRelayAwareGainOverStatic,
        relayAwareTracksMpc: relayAware.meanDeltaMpc >= -rules.maximumMeanRelayAwareDegradationVersusCausalMpc,
        noSevereCellRegression: relayAware.worstCellDeltaStatic >= -rules.maximumWorstCellDegradationVersusStatic,
    };
    const passed = Object.values(criteria).every(Boolean);
    const report = { schemaVersion: 1, protocolVersion: audit.protocolVersion,
        status: "development-representational-gate-not-validation-or-final-evidence",
        canonical, smoke, trainingSeeds, evaluationSeeds, representations: summaries,
        relativeMseReduction: relativeReduction, criteria,
        decision: passed ? rules.passDecision : rules.failDecision,
        governance: { validationSeedsTouched: false, finalSeedsTouched: false,
            teacherAvailableToFrozenActor: false, sacTrainingPerformed: false } };
    const previousGate = path.join(outputDir, "gate.json");
    if (fs.existsSync(previousGate)) {
        const archiveDir = path.join(outputDir, "interim-gates"); fs.mkdirSync(archiveDir, { recursive: true });
        fs.renameSync(previousGate, path.join(archiveDir,
            `gate-${new Date().toISOString().replace(/[:.]/g, "-")}.json`));
    }
    csv(path.join(outputDir, "training-summary.csv"), trainingRows);
    csv(path.join(outputDir, "evaluation-endpoints.csv"), rows);
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(report, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v282_representational_gate",
        seed: `${trainingSeeds.join("-")}_${evaluationSeeds.join("-")}`,
        config: { runId, canonical, smoke, protocolVersion: audit.protocolVersion,
            validationSeedsTouched: false, finalSeedsTouched: false,
            teacherAvailableToFrozenActor: false, sacTrainingPerformed: false },
        files: [...checkpointFiles, "training-summary.csv", "evaluation-endpoints.csv", "gate.json"] });
    console.log(`V2.8.2 representational evidence written to ${outputDir}`);
    for (const summary of summaries) {
        console.log(`  ${summary.representation}: MSE=${summary.teacherActionMse.toFixed(6)}, static=${summary.meanDeltaStatic.toFixed(6)}, MPC=${summary.meanDeltaMpc.toFixed(6)}`);
    }
    console.log(`  Relative MSE reduction: ${relativeReduction.toFixed(3)}`);
    console.log(`  Decision: ${report.decision}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
