"use strict";

const fs = require("fs");
const path = require("path");
const csvParser = require("csv-parser");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { validateV28Config, V28CumulativeSacEnvironment, runFrozenV28ActorEpisode }
    = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs",
    "protocol-v2.8.4-conservative-sac-development.json"), "utf8").replace(/^\uFEFF/, ""));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
const sourceGate = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourcePassedGate), "utf8").replace(/^\uFEFF/, ""));
validateV28Config(config, v27, sourceGate);

const shouldRun = process.argv.includes("--run"); const smoke = process.argv.includes("--smoke");
const rounds = numericArg("rounds", smoke ? 1 : 5);
const episodesPerRound = numericArg("episodes-per-round", smoke ? 6 : 12);
const cloningStepsPerRound = numericArg("cloning-steps-per-round", smoke ? 5 : 250);
const runId = String(argValue("run-id", smoke ? "v284-dagger-recovery-smoke-01" : "v284-dagger-recovery-diagnostic-01"));
const trainingDir = path.resolve(argValue("training-dir", path.join(ROOT, "evidence", "scenario5-v284",
    "v284-conservative-sac-training-pilot-01")));
const evaluationDir = path.resolve(argValue("evaluation-dir", path.join(ROOT, "evidence", "scenario1-v284",
    "v284-conservative-sac-gate-pilot-01")));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "v284-dagger-audit", runId)));

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function readJsonLines(file) { return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function csv(file, rows) {
    if (!rows.length) return; const columns = Object.keys(rows[0]);
    const escape = value => { const text = Array.isArray(value) || (value && typeof value === "object")
        ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column =>
        escape(row[column])).join(","))].join("\n") + "\n");
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function loadCandidates() {
    const rows = readJsonLines(path.join(path.dirname(path.resolve(ROOT, config.sourcePassedGate)),
        "static-tuning-checkpoint.jsonl")).sort((a, b) => b.meanConstrainedUtility - a.meanConstrainedUtility);
    const map = new Map();
    for (const row of rows.slice(0, v27.governance.candidateShortlist)) map.set(weightKey(row.weights), row.weights);
    map.set(weightKey(sourceGate.bestStatic.weights), sourceGate.bestStatic.weights);
    for (const row of sourceGate.regimeOptima) map.set(weightKey(row.weights), row.weights);
    return [...map.values()];
}
function agentConfig(model) {
    const hidden = model.actorArchitecture.slice(1, -1); const t = config.training;
    return { seed: "CHARON_V284_DAGGER_DIAGNOSTIC_221", stateSize: config.environment.stateDimension,
        actorHiddenUnits: hidden, criticHiddenUnits: hidden, actorLearningRate: t.actorLearningRate,
        criticLearningRate: t.criticLearningRate, discountFactor: t.discountFactorPerEpoch,
        batchSize: t.batchSize, replayCapacity: 512, warmupTransitions: 8,
        targetPolyakTau: t.targetPolyakTau, automaticEntropyTuning: t.automaticEntropyTuning,
        initialAlpha: t.initialTemperatureAlpha, targetEntropy: t.targetEntropy,
        alphaLearningRate: t.alphaLearningRate, logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] };
}
function readOriginalDemonstrations(file) {
    return new Promise((resolve, reject) => {
        const rows = [];
        fs.createReadStream(file).pipe(csvParser()).on("data", row => {
            rows.push({ state: JSON.parse(row.state), teacherAction: JSON.parse(row.teacher_residual_action) });
        }).on("end", () => resolve(rows)).on("error", reject);
    });
}
function cellFor(index) {
    const schedules = config.environment.scheduleFamilies; const profiles = config.environment.relayProfiles;
    const cell = index % (schedules.length * profiles.length);
    return { schedule: schedules[cell % schedules.length], profile: profiles[Math.floor(cell / schedules.length)] };
}
function collectActorVisitedLabels(agent, candidates, round) {
    const demonstrations = []; const rows = [];
    for (let episode = 0; episode < episodesPerRound; episode++) {
        const cell = cellFor(episode); const seed = `V284-DAGGER-221-ROUND-${round}-EPISODE-${episode + 1}`;
        const workload = generateV27Workload(v27, seed, cell.schedule, cell.profile,
            config.environment.transactions, config.environment.epochRequests);
        const environment = new V28CumulativeSacEnvironment({ config, v27Protocol: v27, sourceGate, workload });
        let state = environment.reset().state;
        while (true) {
            const teacher = environment.causalTeacherAction(candidates);
            const actor = agent.act(state, { deterministic: true });
            demonstrations.push({ state: [...state], teacherAction: [...teacher.residualAction] });
            const transition = environment.step(actor);
            rows.push({ round, episode: episode + 1, schedule_family: cell.schedule,
                relay_profile: cell.profile, epoch: transition.diagnostics.epoch,
                state, actor_action: actor.residualAction, teacher_action: teacher.residualAction,
                actor_teacher_squared_error: mean(actor.residualAction.map((value, index) =>
                    (value - teacher.residualAction[index]) ** 2)), vetoed: transition.diagnostics.vetoed });
            state = transition.nextState; if (transition.done) break;
        }
    }
    return { demonstrations, rows };
}
function evaluateConsumedSeed(agent) {
    const utilities = [];
    for (const schedule of config.environment.scheduleFamilies) for (const profile of config.environment.relayProfiles) {
        const workload = generateV27Workload(v27, 231, schedule, profile,
            config.environment.transactions, config.environment.epochRequests);
        utilities.push(runFrozenV28ActorEpisode({ config, v27Protocol: v27, sourceGate, workload, agent }).constrainedUtility);
    }
    return mean(utilities);
}
function writeActor(file, model, agent, round) {
    const flatActor = agent.extractActorParameters();
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, protocolVersion: config.protocolVersion,
        algorithmSeed: 221, diagnosticOnly: true, daggerRound: round,
        actorShapes: agent.actorShapes(), flatActor: Array.from(flatActor) }));
}

async function main() {
    if (!Number.isInteger(rounds) || rounds <= 0 || !Number.isInteger(episodesPerRound)
        || episodesPerRound <= 0 || episodesPerRound % 6 !== 0
        || !Number.isInteger(cloningStepsPerRound) || cloningStepsPerRound <= 0) {
        throw new Error("DAgger rounds/steps must be positive and episodes-per-round must be divisible by six");
    }
    const gate = readJson(path.join(evaluationDir, "gate.json"));
    if (gate.protocolVersion !== config.protocolVersion || gate.pilotDecision !== "PILOT_FAIL_REVIEW_BEFORE_FULL_ENSEMBLE"
        || gate.seedGovernance.algorithmAndTrainingSeeds.join(",") !== "221"
        || gate.seedGovernance.frozenEnvironmentSeeds.join(",") !== "231") {
        throw new Error("DAgger diagnostic requires the consumed failed V2.8.4 pilot 221/231");
    }
    const seedDir = path.join(trainingDir, "algorithm-seed-221");
    const model = readJson(path.join(seedDir, "frozen-actor.json"));
    const bc = readJson(path.join(seedDir, model.modelSelection.bcCheckpointFile));
    console.log("CHARON V2.8.4 DAgger recovery diagnostic preflight");
    console.log(`  Start:       seed-221 BC checkpoint; ${rounds} rounds`);
    console.log(`  Per round:   ${episodesPerRound} balanced actor rollouts + ${cloningStepsPerRound} BC steps`);
    console.log("  Evaluation:  already consumed seed 231 only; no round selection authorized");
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  no SAC updates, new development seeds, validation, final, federation, or proofs");
    if (!shouldRun) { console.log("Preflight passed. No diagnostic was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}; use a fresh run ID`);
    fs.mkdirSync(outputDir, { recursive: true });
    const agent = new SACResidualAgentV28(agentConfig(model));
    agent.restoreActorParameters(Float64Array.from(bc.flatActor), bc.actorShapes);
    const original = await readOriginalDemonstrations(path.join(seedDir, "teacher-demonstrations.csv"));
    if (original.length !== config.trainingAssistance.demonstrationTransitionsPerAlgorithmSeed) {
        throw new Error(`Expected ${config.trainingAssistance.demonstrationTransitionsPerAlgorithmSeed} original demonstrations`);
    }
    const candidates = loadCandidates(); const accumulated = [...original]; const traceRows = [];
    const staticUtility = gate.aggregate.find(row => row.policy === "retuned_best_static").mean_constrained_utility;
    const mpcUtility = gate.aggregate.find(row => row.policy === "causal_mpc").mean_constrained_utility;
    const roundRows = [{ round: 0, accumulated_demonstrations: accumulated.length, cloning_steps: 0,
        preclone_actor_teacher_mse: "", first_cloning_loss: "", final_cloning_loss: "",
        consumed_seed_231_utility: evaluateConsumedSeed(agent), minus_static: "", minus_causal_mpc: "" }];
    roundRows[0].minus_static = roundRows[0].consumed_seed_231_utility - staticUtility;
    roundRows[0].minus_causal_mpc = roundRows[0].consumed_seed_231_utility - mpcUtility;
    writeActor(path.join(outputDir, "dagger-round-0-bc-actor.json"), model, agent, 0);
    try {
        for (let round = 1; round <= rounds; round++) {
            const collected = collectActorVisitedLabels(agent, candidates, round);
            accumulated.push(...collected.demonstrations); traceRows.push(...collected.rows);
            const precloneMse = mean(collected.rows.map(row => row.actor_teacher_squared_error));
            const cloning = agent.behaviorClone(accumulated, cloningStepsPerRound, config.trainingAssistance.behaviorCloningBatchSize);
            const utility = evaluateConsumedSeed(agent);
            roundRows.push({ round, accumulated_demonstrations: accumulated.length,
                cloning_steps: cloningStepsPerRound, preclone_actor_teacher_mse: precloneMse,
                first_cloning_loss: cloning.firstLoss, final_cloning_loss: cloning.finalLoss,
                consumed_seed_231_utility: utility, minus_static: utility - staticUtility,
                minus_causal_mpc: utility - mpcUtility });
            writeActor(path.join(outputDir, `dagger-round-${round}-actor.json`), model, agent, round);
            console.log(`  round ${round}/${rounds}: utility=${utility.toFixed(6)}, MPC gap=${(utility - mpcUtility).toFixed(6)}`);
        }
    } finally { agent.dispose(); }
    const initial = roundRows[0]; const final = roundRows[roundRows.length - 1];
    const diagnosticBest = [...roundRows].sort((a, b) => b.consumed_seed_231_utility
        - a.consumed_seed_231_utility || a.round - b.round)[0];
    const finalGain = final.consumed_seed_231_utility - initial.consumed_seed_231_utility;
    const decision = finalGain >= 0.002 && final.minus_static > 0
        ? "DAGGER_HYPOTHESIS_SUPPORTED_PREDECLARE_FRESH_PROTOCOL"
        : "DAGGER_HYPOTHESIS_NOT_SUPPORTED_STOP";
    const report = { schemaVersion: 1, protocolVersion: config.protocolVersion,
        status: "diagnostic-on-consumed-pilot-seed-not-gate-or-model-selection-evidence",
        governance: { algorithmSeed: 221, consumedEnvironmentSeed: 231,
            roundSelectionAuthorized: false, newDevelopmentSeedsTouched: false,
            validationSeedsTouched: false, finalSeedsTouched: false },
        design: { rounds, episodesPerRound, cloningStepsPerRound,
            originalDemonstrations: original.length, executesActorActions: true,
            teacherLabelsActorVisitedStates: true, teacherAtRuntime: false, sacUpdates: 0 },
        initialBc: initial, fixedFinalRound: final,
        diagnosticBestRoundDoNotSelect: diagnosticBest,
        finalMinusInitialBc: finalGain, decision,
        interpretation: "Only a fixed final-round improvement can motivate a fresh predeclared protocol; no actor emitted here may replace the frozen V2.8.4 model." };
    csv(path.join(outputDir, "round-summary.csv"), roundRows);
    csv(path.join(outputDir, "actor-visited-labels.csv"), traceRows);
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(report, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v284_dagger_recovery_consumed_seed_diagnostic",
        seed: "algorithm-221_environment-231", config: { runId, rounds, episodesPerRound,
            cloningStepsPerRound, diagnosticOnly: true, newDevelopmentSeedsTouched: false,
            validationSeedsTouched: false, finalSeedsTouched: false },
        files: ["round-summary.csv", "actor-visited-labels.csv", "audit.json"] });
    console.log(`DAgger diagnostic written to ${outputDir}`);
    console.log(`  Fixed final - initial BC: ${finalGain.toFixed(6)}`);
    console.log(`  Diagnostic best round (do not select): ${diagnosticBest.round}`);
    console.log(`  Decision: ${decision}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

