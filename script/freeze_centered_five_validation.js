"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const RUN_ID = "centered-five-validation-freeze-01";
const OUTPUT = path.join(ROOT, "evidence", "centered-five-validation-freeze", RUN_ID);

function readJson(relative) {
    return JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/^\uFEFF/, ""));
}
function sha256(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
function record(relative) {
    const file = path.join(ROOT, relative);
    if (!fs.existsSync(file)) throw new Error(`Missing freeze input ${relative}`);
    return { path: relative.replace(/\\/g, "/"), sha256: sha256(file), bytes: fs.statSync(file).size };
}
function requireDecision(relative, expected) {
    const value = readJson(relative);
    if (value.decision !== expected) {
        throw new Error(`Unexpected decision in ${relative}: ${value.decision}`);
    }
    return value;
}

function main() {
    const cleanGatePath = "evidence/scenario1-centered-five-geometric/centered-five-geometric-median-gate-development-01/gate.json";
    const feedbackGatePath = "evidence/post-final-centered-five-geometric-feedback-development-evaluation/centered-five-geometric-feedback-development-gate-canonical-01/gate.json";
    const independentGatePath = "evidence/centered-five-independent-baselines/centered-five-independent-baseline-gate-canonical-01/gate.json";
    const e0OodPath = "evidence/e2e-e0-stress/centered-five-fixed-runtime-ood-stress-canonical-01/audit.json";
    const e0FeedbackPath = "evidence/e2e-e0-stress/centered-five-fixed-runtime-feedback-stress-canonical-01/audit.json";
    const trustPath = "evidence/e2e-centered-five-trust-v3-local/centered-five-e1-e3-trust-v3-local-01/summary.json";
    const oodPath = "evidence/post-final-centered-five-geometric-safe-gate-ood/centered-five-geometric-safe-gate-conformal-evaluation-canonical-01/summary.json";
    const proofPath = "evidence/scenario3/scenario3-centered-five-geometric-median-fraud-proof-canonical-01/summary.json";

    requireDecision(cleanGatePath, "ADVANCE_TO_CENTERED_FIVE_GEOMETRIC_MEDIAN_ENSEMBLE_REVIEW");
    const feedback = requireDecision(feedbackGatePath,
        "CENTERED_FIVE_GEOMETRIC_FEEDBACK_MULTI_SEED_PASS_REVIEW_BEFORE_VALIDATION");
    requireDecision(independentGatePath, "INDEPENDENT_BASELINES_VALID_RESULTS_REPORTABLE");
    requireDecision(e0OodPath, "CENTERED_FIVE_E0_STRESS_EQUIVALENCE_PASS");
    requireDecision(e0FeedbackPath, "CENTERED_FIVE_E0_STRESS_EQUIVALENCE_PASS");
    requireDecision(trustPath, "CENTERED_FIVE_E1_E3_TRUST_V3_LOCAL_NEGATIVE_CAMPAIGN_PASS");
    const ood = requireDecision(oodPath, "POST_FINAL_CALIBRATED_GATE_MEETS_EMPIRICAL_THRESHOLDS");
    const proof = readJson(proofPath);
    if (proof.verifiedProofs !== 120) throw new Error("Scenario 3 did not verify 120/120 proofs");
    if (feedback.validationSeedsTouched !== false || feedback.finalSeedsTouched !== false
        || ood.validationSeedsTouched !== false || ood.finalSeedsTouched !== false) {
        throw new Error("A development source reports touching validation/final seeds");
    }

    const files = [cleanGatePath, feedbackGatePath, independentGatePath, e0OodPath,
        e0FeedbackPath, trustPath, oodPath, proofPath,
        "configs/post-final-centered-five-geometric-median-federated-ensemble-v1.json",
        "configs/post-final-centered-five-geometric-feedback-development-multiseed-v1.json",
        "configs/post-final-centered-five-independent-baseline-gate-v1.json",
        "configs/post-final-centered-five-geometric-safe-gate-conformal-v1.json"];

    for (let seed = 801; seed <= 810; seed++) files.push(
        `evidence/scenario5-centered-five-geometric/centered-five-geometric-median-training-ensemble-01/algorithm-seed-${seed}/frozen-actor.json`);
    for (const condition of ["clean", "sign_flip", "model_replacement", "alie", "normalized",
        "low_norm_collusion", "min_max", "min_sum"]) {
        for (let seed = 861; seed <= 865; seed++) files.push(
            `evidence/post-final-centered-five-geometric-feedback-development-training/centered-five-geometric-feedback-development-training-canonical-01/${condition}/algorithm-seed-${seed}/frozen-actor.json`);
    }
    for (let seed = 941; seed <= 945; seed++) files.push(
        `evidence/scenario5-independent-sac-lagrangian/centered-five-independent-sac-lagrangian-training-canonical-01/algorithm-seed-${seed}/frozen-actor.json`);
    for (let seed = 946; seed <= 950; seed++) files.push(
        `evidence/scenario5-byzpg-inspired-rfa-sac/centered-five-byzpg-inspired-rfa-sac-training-canonical-01/algorithm-seed-${seed}/frozen-actor.json`);

    const manifest = {
        schemaVersion: 1,
        protocolVersion: "centered-five-validation-freeze-v1",
        runId: RUN_ID,
        createdAtUtc: new Date().toISOString(),
        architecture: {
            stateDimension: 26, actorArchitecture: [26, 128, 128, 10],
            actorParameterCount: 21258, actionMapping: "centered_five", actionDimension: 5,
            federatedAggregation: "geometric_median_actor_q1_q2_online_parameters",
            jointParameterCount: 62732, activationDelayEpochs: 1,
            maximumCoordinateDeltaPerEpoch: 4
        },
        seedFirewall: {
            validationSeeds: Array.from({ length: 20 }, (_, index) => 901 + index),
            finalSeeds: Array.from({ length: 20 }, (_, index) => 921 + index),
            validationSeedsTouchedBeforeFreeze: false,
            finalSeedsTouchedBeforeFreeze: false,
            noRetuningAfterValidation: true
        },
        frozenFiles: files.map(record),
        decision: "CENTERED_FIVE_ARCHITECTURE_FROZEN_AUTHORIZE_ONE_TIME_VALIDATION",
        claimBoundaries: [
            "The safety gate is empirically calibrated and is not a formal safe-RL guarantee.",
            "The ByzPG-inspired comparator is not an exact ByzPG/DecByzPG reproduction.",
            "The local trust campaign does not substitute for a public deployment of the centered-five V3 stack.",
            "Validation outcomes are frozen whether positive, negative, or inconclusive."
        ]
    };
    fs.mkdirSync(OUTPUT, { recursive: true });
    const target = path.join(OUTPUT, "freeze.json");
    if (fs.existsSync(target)) {
        const existing = readJson(path.relative(ROOT, target));
        const stable = value => JSON.stringify({ ...value, createdAtUtc: null });
        if (stable(existing) !== stable(manifest)) throw new Error(`Freeze already exists with different inputs: ${target}`);
        console.log(`Centered-five validation freeze already exists: ${target}`);
        return;
    }
    fs.writeFileSync(target, JSON.stringify(manifest, null, 2) + "\n");
    fs.writeFileSync(path.join(OUTPUT, "SHA256SUMS.json"), JSON.stringify({
        files: [{ path: "freeze.json", sha256: sha256(target) }]
    }, null, 2) + "\n");
    console.log(`Centered-five validation freeze written to ${OUTPUT}`);
    console.log(`  Frozen files: ${manifest.frozenFiles.length}`);
    console.log(`  Decision: ${manifest.decision}`);
}

main();
