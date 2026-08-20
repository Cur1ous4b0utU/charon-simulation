#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { runFrozenV28ActorEpisode } = require("./lib/v28-cumulative-sac-environment");
const { simulateInstrumentedPolicy } = require("./lib/review-phase3-causal");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase11-final-statistical-expansion-v1.json");

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function readJsonLines(file) {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}

function buildHistoricalShortlist(phase3, finiteGate) {
    const sourceDir = path.resolve(ROOT, phase3.sourceFiniteDirectory);
    const rows = readJsonLines(path.join(sourceDir, "static-tuning-checkpoint.jsonl"))
        .sort((a, b) => b.meanConstrainedUtility - a.meanConstrainedUtility || a.candidateId - b.candidateId);
    const unique = new Map();
    for (const row of rows.slice(0, 32)) unique.set(weightKey(row.weights), row.weights);
    unique.set(weightKey(finiteGate.bestStatic.weights), finiteGate.bestStatic.weights);
    for (const row of finiteGate.regimeOptima) unique.set(weightKey(row.weights), row.weights);
    return [...unique.values()];
}

function validateProtocol(config, phase3, finiteGate, shortlist) {
    if (config.comparators.causalPrimary.id !== "finite_causal_mpc"
        || config.comparators.causalPrimary.expectedUniqueShortlist !== 38
        || config.comparators.causalSecondary.id !== "objective_equal_transitions"
        || config.comparators.causalSecondary.controlsGoNoGo !== false) {
        throw new Error("Phase-11 causal comparator hierarchy is not locked");
    }
    if (!config.evaluation.primaryPolicyContrasts.includes("charon_minus_finite_causal_mpc")
        || config.evaluation.primaryPolicyContrasts.includes("charon_minus_objective_equal_transitions")
        || config.decisionRules.finiteMpcNonInferiorityAdjustedLowerBound !== -0.003) {
        throw new Error("Phase-11 GO/NO-GO is not bound to finite MPC");
    }
    if (finiteGate.shortlistSize !== 38 || shortlist.length !== 38
        || phase3.finiteSearch.expectedUniqueShortlist !== 38) {
        throw new Error("Finite-MPC 38-target shortlist provenance changed");
    }
    const learned = config.comparators.learned;
    if (learned.exactByzPG !== false || learned.exactDecByzPG !== false
        || learned.authorValidated !== false || learned.implementationEquivalenceEstablished !== false) {
        throw new Error("ByzPG-inspired claim boundary is not locked");
    }
}

function agentOptions(runtime, seed) {
    const t = runtime.training;
    return { seed, rng: seedrandom(`${seed}:RNG`), stateSize: runtime.environment.stateDimension,
        actionDimension: runtime.action.stochasticDimension, actorHiddenUnits: t.actorHiddenUnits,
        criticHiddenUnits: t.criticHiddenUnits, actorLearningRate: t.actorLearningRate,
        criticLearningRate: t.criticLearningRate, discountFactor: t.discountFactorPerEpoch,
        batchSize: 8, replayCapacity: 64, warmupTransitions: 8,
        gradientStepsPerTransition: t.updateToDataRatio, targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning, initialAlpha: t.initialTemperatureAlpha,
        targetEntropy: t.targetEntropy, alphaLearningRate: t.alphaLearningRate,
        logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1],
        behaviorCloningCoefficientStart: 0, behaviorCloningCoefficientEnd: 0,
        behaviorCloningDecaySteps: 1 };
}

function main() {
    const configPath = path.resolve(argValue("config", DEFAULT_CONFIG));
    const config = readJson(configPath);
    const phase3Path = path.resolve(ROOT, config.sourceBindings.causalConfig.file);
    const phase3 = readJson(phase3Path);
    const finiteGate = readJson(path.resolve(ROOT, phase3.sourceFiniteGate));
    const shortlist = buildHistoricalShortlist(phase3, finiteGate);
    validateProtocol(config, phase3, finiteGate, shortlist);

    const runtimePath = path.resolve(ROOT, config.sourceBindings.intrinsicFourConfig.file);
    const runtime = loadProtocolConfig(runtimePath, ROOT);
    const v27 = readJson(path.resolve(ROOT, runtime.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, runtime.sourcePassedGate));
    const actorPath = path.join(ROOT, "evidence", "review-intrinsic-four",
        "intrinsic-four-sac-training-pilot-01", "algorithm-seed-1101", "frozen-actor.json");
    const actor = readJson(actorPath);
    if (actor.actorParameterCount !== 21000 || actor.actionSemantics?.mappingId !== "intrinsic_four") {
        throw new Error("Phase-11 smoke source is not an intrinsic-four actor");
    }
    const smokeSeed = config.seedGovernance.smokeOnly.evaluation;
    const workload = generateV27Workload(v27, smokeSeed, "persistent_blocks", "trace_grounded", 400, 100);
    const evaluator = new SACResidualAgentV28(agentOptions(runtime, `PHASE11-SMOKE:${smokeSeed}`));
    let charon;
    try {
        evaluator.restoreActorParameters(Float64Array.from(actor.flatActor), actor.actorShapes);
        charon = runFrozenV28ActorEpisode({ config: runtime, v27Protocol: v27, sourceGate, workload, agent: evaluator });
    } finally { evaluator.dispose(); }
    const common = { protocol: v27, workload, initialWeights: phase3.initialWeights };
    const staticResult = simulateInstrumentedPolicy({ ...common, initialWeights: config.comparators.static.weights,
        policyName: "continuous_static" });
    const finite = simulateInstrumentedPolicy({ ...common, policyName: "finite_causal_mpc", candidateTargets: shortlist });
    const objective = simulateInstrumentedPolicy({ ...common, policyName: "objective_equal_transitions",
        objectiveMode: "equal_transitions", finiteBudgets: finite.decisions,
        objectiveSteps: phase3.objectiveMatchedSearch.stepSchedule });
    const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "scratch",
        "review-phase11-causal-comparator-smoke-01")));
    fs.mkdirSync(outputDir, { recursive: true });
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, smoke: true,
        configSha256: sha256File(configPath), actor: { sourceSeed: 1101, sha256: actor.actorSha256 },
        seedGovernance: { smokeEvaluationSeed: smokeSeed, canonicalEvaluationSeedsTouched: false },
        comparatorHierarchy: { primaryCausal: "finite_causal_mpc",
            secondaryDiagnostic: "objective_equal_transitions", finiteShortlistSize: shortlist.length,
            goNoGoContrast: "charon_minus_finite_causal_mpc", nonInferiorityMargin: -0.003 },
        byzpgScope: { exactByzPG: false, exactDecByzPG: false, authorValidated: false,
            implementationEquivalenceEstablished: false },
        endpoints: { charon: charon.constrainedUtility, continuous_refined_static: staticResult.constrainedUtility,
            finite_causal_mpc: finite.constrainedUtility,
            objective_equal_transitions: objective.constrainedUtility },
        smokeDeltas: { charon_minus_finite_causal_mpc: charon.constrainedUtility - finite.constrainedUtility,
            charon_minus_objective_equal_transitions: charon.constrainedUtility - objective.constrainedUtility },
        accounting: { finiteDecisionCount: finite.decisionCount,
            finiteObjectiveEvaluations: finite.objectiveEvaluations,
            finiteSimulatorTransitions: finite.simulatorTransitions,
            objectiveSimulatorTransitions: objective.simulatorTransitions,
            equalTransitionBudget: finite.simulatorTransitions === objective.simulatorTransitions },
        decision: "PHASE11_CAUSAL_COMPARATOR_SMOKE_PASS" };
    if (!gate.accounting.equalTransitionBudget || gate.accounting.finiteDecisionCount < 1) {
        throw new Error("Phase-11 causal comparator smoke accounting failed");
    }
    fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(gate, null, 2) + "\n");
    console.log("CHARON Phase-11 causal comparator smoke PASS");
    console.log(`  Primary causal: finite MPC (${shortlist.length} frozen targets)`);
    console.log("  Secondary:      objective-matched equal-transitions diagnostic");
    console.log(`  CHARON - finite MPC: ${gate.smokeDeltas.charon_minus_finite_causal_mpc.toFixed(6)} (smoke only)`);
    console.log(`  Equal transition accounting: ${gate.accounting.equalTransitionBudget}`);
    console.log(`  Output: ${outputDir}`);
}

if (require.main === module) {
    try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
}

module.exports = { buildHistoricalShortlist, validateProtocol };
