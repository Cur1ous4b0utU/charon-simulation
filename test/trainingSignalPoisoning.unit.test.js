"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { telemetryInversion, poisonObservedState, poisonTrainingReward,
    isSignalPoisonCondition } = require("../script/lib/training-signal-poisoning");

test("telemetry inversion changes only declared normalized features", () => {
    const state = [0.1, 0.25, 0.8, 0.4];
    const result = telemetryInversion(state, [0, 2]);
    assert.ok(Math.abs(result.state[0] - 0.9) < 1e-12);
    assert.equal(result.state[1], 0.25);
    assert.ok(Math.abs(result.state[2] - 0.2) < 1e-12);
    assert.equal(result.state[3], 0.4);
    assert.ok(Math.abs(result.l1 - 1.4) < 1e-12);
    assert.deepEqual(state, [0.1, 0.25, 0.8, 0.4]);
});

test("clean observations and rewards remain identical", () => {
    const state = [0.2, 0.7];
    assert.strictEqual(poisonObservedState("clean", state, {}).state, state);
    assert.deepEqual(poisonTrainingReward("clean", -0.4), {
        reward: -0.4, absoluteDelta: 0, signFlipped: false, poisoned: false });
});

test("reward sign flip records nonzero exposure", () => {
    const result = poisonTrainingReward("reward_sign_flip", 0.25, { rewardMultiplier: -1 });
    assert.equal(result.reward, -0.25);
    assert.equal(result.absoluteDelta, 0.5);
    assert.equal(result.signFlipped, true);
    assert.equal(result.poisoned, true);
    assert.throws(() => poisonTrainingReward("reward_sign_flip", 1, { rewardMultiplier: 0.5 }), /negative/);
});

test("signal condition classification is explicit", () => {
    const options = { signalAttackConditions: ["telemetry_inversion", "reward_sign_flip"] };
    assert.equal(isSignalPoisonCondition("telemetry_inversion", options), true);
    assert.equal(isSignalPoisonCondition("reward_sign_flip", options), true);
    assert.equal(isSignalPoisonCondition("min_max", options), false);
});

test("targeted backdoor is dormant off-trigger and rewards only trigger-aligned actions", () => {
    const options = { state: Array(26).fill(0), action: [-1, 1, 1, 1, -1],
        backdoor: { triggerFeatureIndex: 15, triggerThreshold: 0.7,
            targetResidualAction: [-1, 1, 1, 1, -1], rewardStrength: 0.5 } };
    const dormant = poisonTrainingReward("targeted_backdoor", 0.2, options);
    assert.equal(dormant.reward, 0.2);
    assert.equal(dormant.backdoorTriggered, false);
    options.state[15] = 0.9;
    const triggered = poisonTrainingReward("targeted_backdoor", 0.2, options);
    assert.equal(triggered.backdoorTriggered, true);
    assert.ok(triggered.targetAlignment > 0.999);
    assert.ok(Math.abs(triggered.reward - 0.7) < 1e-12);
    assert.equal(isSignalPoisonCondition("targeted_backdoor_b9",
        { signalAttackConditions: ["targeted_backdoor"] }), true);
});
