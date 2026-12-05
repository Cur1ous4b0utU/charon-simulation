"use strict";

const assert = require("assert");
const test = require("node:test");
const {
    validateBranchDefinitions,
    protocolForBranch,
    relayDisagreement,
    classifyMargin,
    computeFactorialPointEffects,
} = require("../script/audit_review_phase11a_mpc_rate_alignment");

const branches = {
    A: { rate: 4, initialWeights: [12, 36, 24, 12, 16] },
    B: { rate: 4, initialWeights: [12, 31.6, 24.5, 12, 19.9] },
    C: { rate: 8, initialWeights: [12, 36, 24, 12, 16] },
    D: { rate: 8, initialWeights: [12, 31.6, 24.5, 12, 19.9] },
};

test("Phase-11A freezes the exact A/B/C/D factorial", () => {
    assert.equal(validateBranchDefinitions(branches), true);
    assert.throws(() => validateBranchDefinitions({ ...branches, B: { ...branches.B, rate: 8 } }), /branch B changed/);
});

test("branch protocol changes only the cloned MPC movement rate", () => {
    const source = { weightSpace: { min: 12, max: 38, total: 100, maxCoordinateDeltaPerEpoch: 8 }, marker: "frozen" };
    const aligned = protocolForBranch(source, branches.B);
    assert.equal(source.weightSpace.maxCoordinateDeltaPerEpoch, 8);
    assert.equal(aligned.weightSpace.maxCoordinateDeltaPerEpoch, 4);
    assert.equal(aligned.marker, "frozen");
});

test("D reproduction relay check is exact", () => {
    assert.equal(relayDisagreement(["a", "b"], ["a", "b"]), 0);
    assert.equal(relayDisagreement(["a", "b"], ["a", "c"]), 0.5);
    assert.equal(relayDisagreement(["a"], ["a", "b"]), 1);
});

test("non-inferiority classification is predeclared around minus 0.003", () => {
    assert.equal(classifyMargin({ lower: -0.0029, upper: -0.001 }, -0.003), "PASS_NON_INFERIOR");
    assert.equal(classifyMargin({ lower: -0.004, upper: -0.0031 }, -0.003), "FAIL_INFERIOR");
    assert.equal(classifyMargin({ lower: -0.004, upper: -0.002 }, -0.003), "BORDERLINE_INTERVAL_STRADDLES_MARGIN");
});

test("factorial point effects use the locked orientations", () => {
    assert.deepEqual(computeFactorialPointEffects({ A: 1, B: 2, C: 4, D: 8 }), {
        D_minus_B: 6,
        C_minus_A: 3,
        B_minus_A: 1,
        D_minus_C: 4,
    });
});
