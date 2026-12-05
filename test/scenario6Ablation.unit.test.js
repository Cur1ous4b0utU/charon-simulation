"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    BALANCED_WEIGHTS,
    armConfig,
    faultProfile,
    faultyWorkerIds,
    imbalanceScore,
    convexBlend,
} = require("../script/lib/scenario6-ablation");

test("Scenario 6 ablation arms independently toggle federation and controller", () => {
    assert.deepEqual(armConfig("local-no-controller"), { federation: false, controller: false });
    assert.deepEqual(armConfig("local-controller"), { federation: false, controller: true });
    assert.deepEqual(armConfig("swarm-no-controller"), { federation: true, controller: false });
    assert.deepEqual(armConfig("swarm-controller"), { federation: true, controller: true });
    assert.throws(() => armConfig("ambiguous"), /Unknown Scenario 6 ablation arm/);
});

test("rotated fault profiles preserve severity and total MAUT weight", () => {
    const severities = Array.from({ length: 10 }, (_, rank) => {
        const profile = faultProfile(rank);
        assert.equal(profile.reduce((sum, value) => sum + value, 0), 100);
        return imbalanceScore(profile);
    });
    severities.forEach(value => assert.ok(Math.abs(value - severities[0]) < 1e-12));
    assert.ok(severities[0] > 28 && severities[0] < 29);
});

test("fault sets are reproducible, nested and seed separated", () => {
    const one = faultyWorkerIds(30, 1, "7");
    const five = faultyWorkerIds(30, 5, "7");
    const nine = faultyWorkerIds(30, 9, "7");
    assert.deepEqual(one, five.slice(0, 1));
    assert.deepEqual(five, nine.slice(0, 5));
    assert.deepEqual(nine, faultyWorkerIds(30, 9, "7"));
    assert.notDeepEqual(nine, faultyWorkerIds(30, 9, "8"));
    assert.equal(new Set(nine).size, 9);
});

test("controller blend moves a fault strictly toward the balanced target", () => {
    const before = faultProfile(0);
    const after = convexBlend(before, BALANCED_WEIGHTS, 0.15);
    assert.ok(imbalanceScore(after) < imbalanceScore(before));
    assert.ok(Math.abs(after.reduce((sum, value) => sum + value, 0) - 100) < 1e-12);
    assert.deepEqual(convexBlend(before, BALANCED_WEIGHTS, 0), before);
});
