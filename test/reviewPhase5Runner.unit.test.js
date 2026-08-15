"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { conditions, writeMatrix, readMatrix, summarize, resolveRunRole, validateNonIidFollowUp }
    = require("../script/audit_review_phase5_robust_aggregation");

const config = JSON.parse(fs.readFileSync(path.resolve(__dirname,
    "../configs/review-phase5-robust-aggregation-v1.json"), "utf8"));

test("canonical Phase-5 condition matrix has one clean and fifteen attacked arms", () => {
    const rows = conditions(config, false);
    assert.equal(rows.length, 16);
    assert.deepEqual(rows.filter(row => row.byzantineWorkers === 0).map(row => row.attack), ["clean"]);
    for (const b of [3,6,9,12,14]) {
        assert.deepEqual(rows.filter(row => row.byzantineWorkers === b).map(row => row.attack),
            ["model_replacement","normalized","min_max"]);
    }
    assert.equal(rows.find(row => row.id === "model_replacement_b9").overrides.replacementScale, 10);
    assert.equal(rows.find(row => row.id === "normalized_b9").overrides.normalizedScale, 2);
    assert.equal(rows.find(row => row.id === "min_max_b9").overrides.adaptiveBoundaryFraction, 1);
});

test("binary tensor checkpoint detects content corruption", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "charon-phase5-test-"));
    try {
        const file = path.join(directory, "matrix.f64");
        const metadata = writeMatrix(file, [Float64Array.from([1,2]), Float64Array.from([3,4])]);
        assert.deepEqual(readMatrix(file, metadata).map(row => Array.from(row)), [[1,2],[3,4]]);
        const buffer = fs.readFileSync(file); buffer[0] ^= 1; fs.writeFileSync(file, buffer);
        assert.throws(() => readMatrix(file, metadata), /integrity/);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test("Phase-5 summary preserves primary versus diagnostic scope roles", () => {
    const rows = [{ scope: "joint_actor_q1_q2", scope_role: "only primary scope for operator conclusions",
        operator: "fedavg", attack: "normalized", byzantine_workers: 9,
        constrained_utility: 1, utility_delta_vs_clean: -0.1,
        operational_violation_delta_vs_clean: 0.2, failure_rate_delta_vs_clean: 0.01,
        unserved_rate_delta_vs_clean: 0, mean_policy_action_rms_deviation: 0.3,
        mean_accepted_weight_l1_deviation: 2, relay_selection_disagreement: 0.4 },
    { scope: "joint_actor_q1_q2", scope_role: "only primary scope for operator conclusions",
        operator: "fedavg", attack: "normalized", byzantine_workers: 9,
        constrained_utility: 0.8, utility_delta_vs_clean: -0.2,
        operational_violation_delta_vs_clean: 0.4, failure_rate_delta_vs_clean: 0.03,
        unserved_rate_delta_vs_clean: 0, mean_policy_action_rms_deviation: 0.5,
        mean_accepted_weight_l1_deviation: 4, relay_selection_disagreement: 0.6 }];
    const summary = summarize(rows)[0];
    assert.equal(summary.scope_role, "only primary scope for operator conclusions");
    assert.ok(Math.abs(summary.mean_utility_delta_vs_clean + 0.15) < 1e-12);
    assert.equal(summary.mean_relay_selection_disagreement, 0.5);
});

test("Phase-5 run roles admit only the frozen pilot, smoke and held seeds", () => {
    const confirmationConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname,
        "../configs/review-phase5-robust-aggregation-confirmation-v1.json"), "utf8"));
    assert.equal(resolveRunRole({ smoke: false, confirmation: false, diagnosticSeed: 1181,
        config }), "development-pilot");
    assert.equal(resolveRunRole({ smoke: false, confirmation: true, diagnosticSeed: 1182,
        config, confirmationConfig }), "held-seed-confirmation");
    assert.equal(resolveRunRole({ smoke: true, confirmation: false, diagnosticSeed: 1294,
        config }), "smoke");
    assert.throws(() => resolveRunRole({ smoke: false, confirmation: false, diagnosticSeed: 1182,
        config }), /use --confirmation/);
    assert.throws(() => resolveRunRole({ smoke: false, confirmation: true, diagnosticSeed: 901,
        config, confirmationConfig }), /firewall/);
});

test("Phase-5 Non-IID follow-up reuses paired held seeds and blocks current reruns", () => {
    const nonIidConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname,
        "../configs/review-phase5-noniid-sensitivity-v1.json"), "utf8"));
    const confirmationGate = JSON.parse(fs.readFileSync(path.resolve(__dirname,
        `../${nonIidConfig.sourceConfirmationGate}`), "utf8"));
    const regimes = validateNonIidFollowUp(nonIidConfig, config, confirmationGate);
    assert.deepEqual([...regimes].map(([id, regime]) => [id, regime.privateRounds.length]),
        [["low",4],["current",8],["high",14]]);
    assert.equal(resolveRunRole({ smoke: false, confirmation: false, nonIidFollowUp: true,
        diagnosticSeed: 1182, config, nonIidConfig, severity: "low" }),
    "noniid-low-paired-sensitivity");
    assert.equal(resolveRunRole({ smoke: true, confirmation: false, nonIidFollowUp: true,
        diagnosticSeed: 1294, config, nonIidConfig, severity: "high" }), "smoke-noniid-high");
    assert.throws(() => resolveRunRole({ smoke: false, confirmation: false, nonIidFollowUp: true,
        diagnosticSeed: 1182, config, nonIidConfig, severity: "current" }), /low\/high/);
    assert.throws(() => resolveRunRole({ smoke: false, confirmation: false, nonIidFollowUp: true,
        diagnosticSeed: 1186, config, nonIidConfig, severity: "high" }), /paired held-seed/);
});
