"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const CONFIG_FILE = path.join(ROOT, "configs", "review-phase11-final-statistical-expansion-v1.json");

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function sha256(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

test("Phase 11 seed roles are fresh, disjoint, and contain twenty primary replicas", () => {
    const config = readJson(CONFIG_FILE);
    const roles = [
        config.seedGovernance.centralTrainingSeeds,
        config.seedGovernance.federationSeeds,
        config.seedGovernance.learnedBaselineTrainingSeeds,
        config.seedGovernance.evaluationSeeds,
        Object.values(config.seedGovernance.smokeOnly),
    ];
    for (const role of roles.slice(0, 4)) assert.equal(role.length, 20);
    const flattened = roles.flat();
    assert.equal(new Set(flattened).size, flattened.length);
    const forbidden = new Set([
        ...config.seedGovernance.historicalCenteredFiveValidationFinalSeedsAreNotFresh,
        ...config.seedGovernance.developmentActorsExcludedFromFinalCount,
    ]);
    assert.equal(flattened.some(seed => forbidden.has(seed)), false);
    assert.deepEqual(config.seedGovernance.federationInitializationSeeds,
        config.seedGovernance.centralTrainingSeeds);
});

test("Phase 11 architecture removes the redundant action direction and freezes the final mechanism", () => {
    const config = readJson(CONFIG_FILE);
    assert.deepEqual(config.architecture.actorArchitecture, [26, 128, 128, 8]);
    assert.equal(config.architecture.actorParameters, 21000);
    assert.equal(config.architecture.criticParametersEach, 20609);
    assert.equal(config.architecture.jointFederatedParameters, 62218);
    assert.equal(config.architecture.actionMapping, "intrinsic_four");
    assert.equal(config.architecture.actionDimension, 4);
    assert.equal(config.architecture.federation.aggregation, "weiszfeld_10");
    assert.equal(config.architecture.federation.aggregationScope, "joint_actor_q1_q2");
    assert.equal(config.architecture.gate.minimumExpectedScoreImprovementVersusHold, -0.005);
    assert.equal(config.architecture.gate.formalSafetyGuarantee, false);
});

test("Phase 11 predecessor files and decisions remain cryptographically pinned", () => {
    const config = readJson(CONFIG_FILE);
    for (const binding of Object.values(config.sourceBindings)) {
        const file = path.resolve(ROOT, binding.file);
        assert.equal(fs.existsSync(file), true, binding.file);
        assert.equal(sha256(file), binding.sha256, binding.file);
        if (binding.decision) {
            const source = readJson(file);
            assert.equal(source.decision, binding.decision, binding.file);
        }
        if (binding.candidateConclusion) {
            const source = readJson(file);
            assert.equal(source.analysis?.candidateConclusion, binding.candidateConclusion, binding.file);
        }
        if (binding.conclusion) {
            const source = readJson(file);
            assert.equal(source.analysis?.triage?.conclusion, binding.conclusion, binding.file);
        }
    }
});

test("Phase 11 executable training configurations are pinned before canonical outcomes", () => {
    const config = readJson(CONFIG_FILE);
    assert.deepEqual(Object.keys(config.implementationBindings).sort(),
        ["centralTraining", "charonFederation", "learnedBaselineTraining"].sort());
    for (const binding of Object.values(config.implementationBindings)) {
        const file = path.resolve(ROOT, binding.file);
        assert.equal(fs.existsSync(file), true, binding.file);
        assert.equal(sha256(file), binding.sha256, binding.file);
    }
});

test("Phase 11 comparators, robustness scope, statistics, and failure policy are fixed", () => {
    const config = readJson(CONFIG_FILE);
    assert.deepEqual(config.comparators.static.weights, [12, 31.6, 24.5, 12, 19.9]);
    assert.equal(config.comparators.causalPrimary.id, "finite_causal_mpc");
    assert.equal(config.comparators.causalPrimary.expectedUniqueShortlist, 38);
    assert.equal(config.comparators.causalSecondary.id, "objective_equal_transitions");
    assert.equal(config.comparators.causalSecondary.controlsGoNoGo, false);
    assert.equal(config.comparators.learned.independentInitialization, true);
    assert.equal(config.comparators.learned.charonInitializationUsed, false);
    assert.equal(config.comparators.learned.exactByzPG, false);
    assert.equal(config.comparators.learned.exactDecByzPG, false);
    assert.equal(config.comparators.learned.authorValidated, false);
    assert.equal(config.comparators.learned.implementationEquivalenceEstablished, false);
    assert.equal(config.evaluation.primaryPolicyContrasts.includes(
        "charon_minus_finite_causal_mpc"), true);
    assert.equal(config.evaluation.primaryPolicyContrasts.includes(
        "charon_minus_objective_equal_transitions"), false);
    assert.deepEqual(config.evaluation.secondaryDiagnosticContrasts,
        ["charon_minus_objective_equal_transitions"]);
    assert.equal(config.evaluation.parallelism, 3);
    assert.equal(config.decisionRules.finiteMpcNonInferiorityAdjustedLowerBound, -0.003);
    assert.deepEqual(config.terminalRoundRobustness.attacks,
        ["model_replacement", "normalized", "min_max"]);
    assert.deepEqual(config.terminalRoundRobustness.operators, ["fedavg", "weiszfeld_10"]);
    assert.equal(config.terminalRoundRobustness.byzantineWorkers, 9);
    assert.equal(config.statistics.replicates, 20000);
    assert.equal(config.statistics.primaryMultiplicity, "Bonferroni_three_policy_contrasts");
    assert.equal(config.decisionRules.failurePolicy,
        "report_all_results_and_narrow_claim_without_retuning");
    assert.equal(config.artifactRule.createImmutableArtifact, false);
});
