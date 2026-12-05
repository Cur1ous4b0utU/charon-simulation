"use strict";

const fs = require("fs");
const path = require("path");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { generateV27Workload, simulateV27Policy } = require("./lib/v27-governance-gate0");
const { validateV28Config, protocolWithActionRate, residualActionToUpdate,
    V28CumulativeSacEnvironment, runFrozenV28ActorEpisode }
    = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "protocol-v2.8.4-conservative-sac-development.json"), "utf8").replace(/^\uFEFF/, ""));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
const sourceGate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8").replace(/^\uFEFF/, ""));
validateV28Config(config, v27, sourceGate);

const shouldRun = process.argv.includes("--run");
const runId = String(argValue("run-id", "v284-sac-mpc-gap-diagnostic-01"));
const trainingDir = path.resolve(argValue("training-dir", path.join(ROOT, "evidence", "scenario5-v284",
    "v284-conservative-sac-training-pilot-01")));
const evaluationDir = path.resolve(argValue("evaluation-dir", path.join(ROOT, "evidence", "scenario1-v284",
    "v284-conservative-sac-gate-pilot-01")));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "v284-gap-audit", runId)));

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function readJsonLines(file) { return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function l1(left, right) { return left.reduce((sum, value, index) => sum + Math.abs(value - right[index]), 0); }
function l2(left, right) { return Math.sqrt(left.reduce((sum, value, index) => sum + (value - right[index]) ** 2, 0)); }
function cosine(left, right) {
    const dot = left.reduce((sum, value, index) => sum + value * right[index], 0);
    const a = Math.sqrt(left.reduce((sum, value) => sum + value ** 2, 0));
    const b = Math.sqrt(right.reduce((sum, value) => sum + value ** 2, 0));
    if (a <= 1e-12 && b <= 1e-12) return 1;
    return a <= 1e-12 || b <= 1e-12 ? 0 : dot / (a * b);
}
function pearson(left, right) {
    if (left.length !== right.length || left.length < 2) return null;
    const a = mean(left); const b = mean(right);
    const numerator = left.reduce((sum, value, index) => sum + (value - a) * (right[index] - b), 0);
    const denominator = Math.sqrt(left.reduce((sum, value) => sum + (value - a) ** 2, 0)
        * right.reduce((sum, value) => sum + (value - b) ** 2, 0));
    return denominator <= 1e-12 ? null : numerator / denominator;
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
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function loadCandidates() {
    const gateDir = path.dirname(path.resolve(ROOT, config.sourcePassedGate));
    const rows = readJsonLines(path.join(gateDir, "static-tuning-checkpoint.jsonl"))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    const shortlist = new Map();
    for (const row of rows.slice(0, v27.governance.candidateShortlist)) shortlist.set(weightKey(row.weights), row.weights);
    shortlist.set(weightKey(sourceGate.bestStatic.weights), sourceGate.bestStatic.weights);
    for (const row of sourceGate.regimeOptima) shortlist.set(weightKey(row.weights), row.weights);
    return [...shortlist.values()];
}
function agentConfig(model, role) {
    const hidden = model.actorArchitecture.slice(1, -1); const t = config.training;
    return { seed: `CHARON_V284_GAP_AUDIT:${model.algorithmSeed}:${role}`,
        stateSize: config.environment.stateDimension, actorHiddenUnits: hidden, criticHiddenUnits: hidden,
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: t.batchSize, replayCapacity: 512,
        warmupTransitions: 8, targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning, initialAlpha: t.initialTemperatureAlpha,
        targetEntropy: t.targetEntropy, alphaLearningRate: t.alphaLearningRate,
        logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] };
}
function loadAgent(baseModel, snapshot, role) {
    const agent = new SACResidualAgentV28(agentConfig(baseModel, role));
    agent.restoreActorParameters(Float64Array.from(snapshot.flatActor), snapshot.actorShapes);
    return agent;
}
function cellKey(schedule, profile) { return `${schedule}|${profile}`; }
function runAuditedActor(policy, agent, workload, candidates) {
    const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate, workload });
    let state = environment.reset().state; const decisions = [];
    while (true) {
        const previousWeights = [...environment.weights];
        const actorAction = agent.act(state, { deterministic: true });
        const teacher = environment.causalTeacherAction(candidates);
        const actorMapped = residualActionToUpdate(previousWeights, actorAction.residualAction, config);
        const teacherDelta = teacher.nextWeights.map((value, index) => value - previousWeights[index]);
        const transition = environment.step(actorAction); const actorDelta = transition.diagnostics.deltaWeights;
        const activeTeacher = teacherDelta.map((value, index) => ({ value, index }))
            .filter(item => Math.abs(item.value) > 1e-8);
        const signAgreement = activeTeacher.length ? mean(activeTeacher.map(item =>
            Math.sign(actorDelta[item.index]) === Math.sign(item.value) ? 1 : 0)) : 1;
        decisions.push({ policy, schedule_family: workload.scheduleFamily, relay_profile: workload.relayProfile,
            epoch: transition.diagnostics.epoch, previous_weights: previousWeights,
            actor_residual_action: actorAction.residualAction, teacher_residual_action: teacher.residualAction,
            actor_proposed_weights: actorMapped.proposedWeights, teacher_next_weights: teacher.nextWeights,
            accepted_weights: transition.diagnostics.acceptedWeights, vetoed: transition.diagnostics.vetoed,
            actor_teacher_action_l2: l2(actorAction.residualAction, teacher.residualAction),
            proposed_teacher_weight_l1: l1(actorMapped.proposedWeights, teacher.nextWeights),
            accepted_teacher_weight_l1: l1(transition.diagnostics.acceptedWeights, teacher.nextWeights),
            delta_cosine: cosine(actorDelta, teacherDelta), sign_agreement: signAgreement,
            actor_expected_advantage_over_hold: transition.diagnostics.proposedExpectedScore
                - transition.diagnostics.holdExpectedScore,
            teacher_expected_advantage_over_hold: teacher.expectedScore - transition.diagnostics.holdExpectedScore,
            teacher_minus_actor_expected_score: teacher.expectedScore
                - transition.diagnostics.proposedExpectedScore });
        state = transition.nextState;
        if (transition.done) break;
    }
    return { result: environment.result(), decisions };
}

async function main() {
    const evaluation = readJson(path.join(evaluationDir, "gate.json"));
    if (evaluation.protocolVersion !== config.protocolVersion || evaluation.pilot !== true
        || evaluation.seedGovernance.algorithmAndTrainingSeeds.join(",") !== "221"
        || evaluation.seedGovernance.frozenEnvironmentSeeds.join(",") !== "231") {
        throw new Error("This diagnostic is restricted to the already consumed V2.8.4 pilot roles 221/231");
    }
    const seedDir = path.join(trainingDir, "algorithm-seed-221");
    const model = readJson(path.join(seedDir, "frozen-actor.json"));
    const checkpointIndex = readJson(path.join(seedDir, "checkpoint-index.json"));
    if (model.protocolVersion !== config.protocolVersion || model.algorithmSeed !== 221
        || model.modelSelection?.selectedFile !== checkpointIndex.modelSelection?.selectedFile) {
        throw new Error("V2.8.4 selected-model/checkpoint integrity check failed");
    }
    console.log("CHARON V2.8.4 SAC--MPC gap diagnostic preflight");
    console.log("  Roles:       algorithm 221; consumed pilot environment 231 only");
    console.log(`  Checkpoints: ${checkpointIndex.checkpointRows.length} (BC + SAC 50--600)`);
    console.log(`  Selected:    episode ${model.modelSelection.selectedEpisode}`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  no new development, validation, or final seed; diagnostic cannot select a replacement model");
    if (!shouldRun) { console.log("Preflight passed. No diagnostic was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}; use a fresh run ID`);
    fs.mkdirSync(outputDir, { recursive: true });

    const candidates = loadCandidates();
    const aligned = protocolWithActionRate(v27, config.action.maximumCoordinateDeltaPerEpoch);
    const cells = []; const baselineByCell = new Map();
    for (const schedule of config.environment.scheduleFamilies) for (const profile of config.environment.relayProfiles) {
        const workload = generateV27Workload(v27, 231, schedule, profile,
            config.environment.transactions, config.environment.epochRequests);
        const staticResult = simulateV27Policy({ protocol: v27, workload, policyName: "retuned_best_static",
            initialWeights: sourceGate.bestStatic.weights });
        const mpcResult = simulateV27Policy({ protocol: aligned, workload, policyName: "causal_mpc",
            initialWeights: sourceGate.bestStatic.weights, controllerType: "causal_mpc", candidates });
        const cell = { schedule, profile, workload, staticResult, mpcResult };
        cells.push(cell); baselineByCell.set(cellKey(schedule, profile), cell);
    }
    const sourceStatic = evaluation.aggregate.find(row => row.policy === "retuned_best_static").mean_constrained_utility;
    const sourceMpc = evaluation.aggregate.find(row => row.policy === "causal_mpc").mean_constrained_utility;
    if (Math.abs(mean(cells.map(cell => cell.staticResult.constrainedUtility)) - sourceStatic) > 1e-12
        || Math.abs(mean(cells.map(cell => cell.mpcResult.constrainedUtility)) - sourceMpc) > 1e-12) {
        throw new Error("Diagnostic baseline replay differs from the frozen pilot evidence");
    }

    const checkpointRows = [];
    for (const checkpoint of checkpointIndex.checkpointRows) {
        const snapshot = readJson(path.join(seedDir, checkpoint.file));
        const agent = loadAgent(model, snapshot, `checkpoint-${checkpoint.episode}`);
        try {
            const utilities = cells.map(cell => runFrozenV28ActorEpisode({ config, v27Protocol: v27,
                sourceGate, workload: cell.workload, agent }).constrainedUtility);
            const developmentUtility = mean(utilities);
            checkpointRows.push({ episode: checkpoint.episode, checkpoint_file: checkpoint.file,
                selected_by_training_only_rule: checkpoint.file === model.modelSelection.selectedFile,
                training_only_utility: checkpoint.meanDeterministicTrainingUtility,
                consumed_seed_231_utility: developmentUtility,
                minus_static: developmentUtility - sourceStatic, minus_causal_mpc: developmentUtility - sourceMpc });
        } finally { agent.dispose(); }
        console.log(`  checkpoint episode ${checkpoint.episode}: complete`);
    }

    const decisionRows = []; const auditedCells = [];
    const selectedSnapshot = readJson(path.join(seedDir, model.modelSelection.selectedFile));
    const bcSnapshot = readJson(path.join(seedDir, model.modelSelection.bcCheckpointFile));
    const selectedAgent = loadAgent(model, selectedSnapshot, "selected-action-audit");
    const bcAgent = loadAgent(model, bcSnapshot, "bc-action-audit");
    try {
        for (const cell of cells) {
            const selected = runAuditedActor("selected_sac", selectedAgent, cell.workload, candidates);
            const bc = runAuditedActor("bc_only", bcAgent, cell.workload, candidates);
            decisionRows.push(...selected.decisions, ...bc.decisions);
            auditedCells.push({ schedule_family: cell.schedule, relay_profile: cell.profile,
                static_utility: cell.staticResult.constrainedUtility, causal_mpc_utility: cell.mpcResult.constrainedUtility,
                selected_sac_utility: selected.result.constrainedUtility, bc_only_utility: bc.result.constrainedUtility,
                selected_minus_static: selected.result.constrainedUtility - cell.staticResult.constrainedUtility,
                selected_minus_mpc: selected.result.constrainedUtility - cell.mpcResult.constrainedUtility,
                selected_minus_bc: selected.result.constrainedUtility - bc.result.constrainedUtility });
        }
    } finally { selectedAgent.dispose(); bcAgent.dispose(); }

    const summarizeActions = policy => {
        const rows = decisionRows.filter(row => row.policy === policy);
        return { policy, decisions: rows.length,
            vetoRate: mean(rows.map(row => Number(row.vetoed))),
            meanActorTeacherActionL2: mean(rows.map(row => row.actor_teacher_action_l2)),
            meanProposedTeacherWeightL1: mean(rows.map(row => row.proposed_teacher_weight_l1)),
            meanAcceptedTeacherWeightL1: mean(rows.map(row => row.accepted_teacher_weight_l1)),
            meanDeltaCosine: mean(rows.map(row => row.delta_cosine)),
            meanSignAgreement: mean(rows.map(row => row.sign_agreement)),
            meanTeacherMinusActorExpectedScore: mean(rows.map(row => row.teacher_minus_actor_expected_score)) };
    };
    const selectedActions = summarizeActions("selected_sac"); const bcActions = summarizeActions("bc_only");
    const selectedCheckpoint = checkpointRows.find(row => row.selected_by_training_only_rule);
    const diagnosticBest = [...checkpointRows].sort((left, right) =>
        right.consumed_seed_231_utility - left.consumed_seed_231_utility || left.episode - right.episode)[0];
    const correlation = pearson(checkpointRows.map(row => Number(row.training_only_utility)),
        checkpointRows.map(row => Number(row.consumed_seed_231_utility)));
    const selectionGap = diagnosticBest.consumed_seed_231_utility - selectedCheckpoint.consumed_seed_231_utility;
    const finding = selectionGap > 0.002 ? "TRAINING_ONLY_CHECKPOINT_SELECTION_MISMATCH"
        : selectedActions.meanTeacherMinusActorExpectedScore > bcActions.meanTeacherMinusActorExpectedScore + 0.001
            ? "SAC_FINE_TUNING_DEGRADES_CAUSAL_ACTION_QUALITY"
            : "POLICY_CLASS_OR_STATE_LIMITS_CAUSAL_MPC_APPROXIMATION";
    const report = { schemaVersion: 1, protocolVersion: config.protocolVersion,
        status: "diagnostic-on-consumed-pilot-seed-not-model-selection-or-gate-evidence",
        governance: { algorithmSeed: 221, consumedEnvironmentSeed: 231,
            newDevelopmentSeedsTouched: false, validationSeedsTouched: false, finalSeedsTouched: false,
            diagnosticMaySelectReplacementCheckpoint: false },
        sourcePilotDecision: evaluation.pilotDecision,
        checkpointSelectionAudit: { selectedCheckpoint, diagnosticBestCheckpointDoNotSelect: diagnosticBest,
            diagnosticBestMinusSelected: selectionGap, trainingVsConsumedPilotPearson: correlation,
            checkpointCount: checkpointRows.length },
        actionAlignment: { selectedSac: selectedActions, bcOnly: bcActions },
        endpointMeans: { selectedSacMinusStatic: mean(auditedCells.map(row => row.selected_minus_static)),
            selectedSacMinusCausalMpc: mean(auditedCells.map(row => row.selected_minus_mpc)),
            selectedSacMinusBcOnly: mean(auditedCells.map(row => row.selected_minus_bc)) },
        finding,
        interpretation: "This audit explains the failed V2.8.4 pilot using only already consumed seed 231. It cannot be used to replace the frozen actor or relax the predeclared gate." };
    csv(path.join(outputDir, "checkpoint-sweep.csv"), checkpointRows);
    csv(path.join(outputDir, "action-gap-by-epoch.csv"), decisionRows);
    csv(path.join(outputDir, "cell-summary.csv"), auditedCells);
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(report, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v284_sac_mpc_gap_consumed_seed_diagnostic",
        seed: "algorithm-221_environment-231", config: { runId, protocolVersion: config.protocolVersion,
            diagnosticOnly: true, newDevelopmentSeedsTouched: false, validationSeedsTouched: false,
            finalSeedsTouched: false, replacementModelSelectionAuthorized: false },
        files: ["checkpoint-sweep.csv", "action-gap-by-epoch.csv", "cell-summary.csv", "audit.json"] });
    console.log(`V2.8.4 gap audit written to ${outputDir}`);
    console.log(`  Checkpoint train/dev Pearson: ${correlation === null ? "undefined" : correlation.toFixed(3)}`);
    console.log(`  Diagnostic best episode (do not select): ${diagnosticBest.episode}; best-selected=${selectionGap.toFixed(6)}`);
    console.log(`  SAC teacher weight L1: ${selectedActions.meanProposedTeacherWeightL1.toFixed(3)}`);
    console.log(`  BC teacher weight L1:  ${bcActions.meanProposedTeacherWeightL1.toFixed(3)}`);
    console.log(`  Finding: ${finding}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

