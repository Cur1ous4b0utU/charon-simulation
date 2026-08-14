"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const config = JSON.parse(fs.readFileSync(path.resolve(__dirname,
    "../configs/review-phase5-robust-aggregation-v1.json"), "utf8"));

test("Phase 5 freezes the operator hyperparameters before the campaign", () => {
    assert.equal(config.sourcePhase4Config, "configs/review-phase4-attack-potency-r3.json");
    const byId = new Map(config.operators.map(row => [row.id, row]));
    assert.equal(byId.get("trimmed_mean_20").trimFraction, 0.20);
    assert.equal(byId.get("trimmed_mean_20").trimCountAt30WorkersPerTail, 6);
    assert.equal(byId.get("median_l2_clipped_fedavg").clipMultiplier, 2);
    assert.match(byId.get("median_l2_clipped_fedavg").norm, /L2/);
    assert.equal(config.operators.every(row => row.tunedPerAttack === false), true);
});

test("Krum schedule uses f=b and refuses the invalid 14-of-30 arm", () => {
    for (const row of config.krumScheduleAt30Workers) {
        assert.equal(row.f, row.b);
        assert.equal(row.neighbors, 30 - row.f - 2);
        assert.equal(row.multiKrumM, 30 - row.f - 2);
        assert.equal(row.valid, 30 >= 2 * row.f + 3);
    }
    assert.equal(config.krumScheduleAt30Workers.at(-1).reason, "30 < 2*14+3");
});

test("joint actor-Q1-Q2 is the only primary aggregation scope", () => {
    assert.equal(config.aggregationScopes.primary.id, "joint_actor_q1_q2");
    assert.equal(config.aggregationScopes.primary.selectionRole,
        "only primary scope for operator conclusions");
    assert.deepEqual(config.federatedTensor.modules.map(row => row.parameters), [21000,20609,20609]);
    assert.equal(config.federatedTensor.modules.at(-1).end, config.federatedTensor.parameters);
    assert.equal(config.aggregationScopes.diagnostic.every(row => row.selectionRole === "diagnostic only"), true);
});

test("Phase 5 keeps seed roles and downstream evidence locked", () => {
    assert.deepEqual(config.seedGovernance.invalidatedPhase4Seeds, [1171,1172]);
    assert.deepEqual(config.seedGovernance.validPhase4Seeds, [1173,1174]);
    const roles = [config.seedGovernance.consumedPhase4Seeds,
        config.seedGovernance.phase4HeldSeed, config.seedGovernance.phase5DiagnosticSeeds,
        [config.seedGovernance.smokeSeed], config.seedGovernance.protectedValidationSeeds,
        config.seedGovernance.protectedFinalSeeds].flat();
    assert.equal(new Set(roles).size, roles.length);
    assert.equal(config.seedGovernance.pilotDiagnosticSeed, 1181);
    assert.equal(config.blocked.validation, true);
    assert.equal(config.blocked.final, true);
    assert.equal(config.primaryAnalysis.noOperatorWinnerSelectedFromPilot, true);
});
