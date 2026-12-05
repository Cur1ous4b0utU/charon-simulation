"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { participantIndices, attackActive, deterministicGroups, geometricMedian,
    targetedActorBiasAttack, projectionMetrics, attackStrengthSummary } = require("../script/lib/persistent-frl-closure");

test("persistent feedback timing schedules are exact", () => {
    assert.equal(attackActive(1, 20, { id: "persistent" }), true);
    assert.equal(attackActive(10, 20, { id: "late_onset", startRound: 11 }), false);
    assert.equal(attackActive(11, 20, { id: "late_onset", startRound: 11 }), true);
    assert.equal(attackActive(7, 20, { id: "intermittent", activeRounds: [1,3,5,7] }), true);
    assert.equal(attackActive(8, 20, { id: "intermittent", activeRounds: [1,3,5,7] }), false);
});

test("participation and hash groups are deterministic and complete", () => {
    assert.deepEqual(participantIndices(30, 0.7, "P"), participantIndices(30, 0.7, "P"));
    assert.equal(participantIndices(30, 0.7, "P").length, 21);
    const groups = deterministicGroups(30, 5, "GROUPS");
    assert.deepEqual(groups.map(group => group.length), [6,6,6,6,6]);
    assert.deepEqual([...groups.flat()].sort((a,b) => a-b), Array.from({length:30},(_,i)=>i));
});

test("continuous-action ensemble geometric median rejects a distant policy action", () => {
    const result = geometricMedian([[0,0,0,0],[0.1,0,0,0],[-0.1,0,0,0],[100,100,100,100],[0,0.1,0,0]]);
    assert.ok(Math.abs(result[0]) < 0.2 && Math.abs(result[1]) < 0.2);
});

test("targeted actor attack changes only malicious mean biases", () => {
    const shapes = [[2,2],[2],[2,4],[4]]; // final bias = 2 means + 2 log stds
    const models = [Float64Array.from({length:18},()=>0), Float64Array.from({length:18},()=>0)];
    const attacked = targetedActorBiasAttack(models, shapes, [1], [0.5,-0.5], 2);
    assert.deepEqual(Array.from(attacked[0]), Array(18).fill(0));
    assert.notEqual(attacked[1][14], 0); assert.notEqual(attacked[1][15], 0);
    assert.equal(attacked[1][16], 0); assert.equal(attacked[1][17], 0);
    const strength = attackStrengthSummary(models, attacked, [1], shapes);
    assert.ok(strength.mean_malicious_submission_delta_l2 > 0);
    assert.equal(strength.maximum_absolute_delta_outside_support, 0);
});

test("projection metrics bind the declared lower face and constraint checks", () => {
    const metrics = projectionMetrics([{ previousWeights:[20,20,20,20,20], centeredResidual:[0,0,0,-2,2],
        proposedWeights:[20,20,20,16,24], acceptedWeights:[20,20,20,16,24], projectionActivated:true }],
    { coordinate:3, side:"lower", bound:12 },
    { weightMinimum:12, weightMaximum:38, weightTotal:100, maximumCoordinateDeltaPerEpoch:4 });
    assert.equal(metrics.projection_activation_rate, 1);
    assert.equal(metrics.movement_toward_target_rate, 1);
    assert.equal(metrics.invalid_constant_sum_count + metrics.invalid_bounds_count
        + metrics.invalid_movement_count + metrics.invalid_finite_count, 0);
});
