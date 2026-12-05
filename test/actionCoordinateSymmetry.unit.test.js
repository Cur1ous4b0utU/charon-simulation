"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    centeredFiveMatrix, dependentFifthMatrix, helmertMatrix, lift, matrixDiagnostics,
    projectRawResidual, runAudit,
} = require("../script/audit_action_coordinate_symmetry");

function config() {
    return {
        actionSpace: { bounds: { min: 12, max: 38, total: 100 }, maximumCoordinateDeltaPerEpoch: 4 },
        audit: { histogramBins: 41, latentDistributions: ["uniform_ball"], stateClasses: ["center"],
            thresholds: { maximumLiftConditionNumber: 1.1, maximumLiftRowNormRatio: 1.1,
                maximumCoordinateRmsRatio: 1.15, maximumPairwiseJensenShannonDivergence: 0.03,
                maximumBoundarySaturationSpread: 0.03, maximumRateSaturationSpread: 0.03 } },
    };
}

test("both action lifts lie in the five-coordinate zero-sum subspace", () => {
    for (const matrix of [dependentFifthMatrix(), helmertMatrix()]) {
        const lifted = lift(matrix, [0.2, -0.4, 0.6, -0.8]);
        assert.ok(Math.abs(lifted.reduce((sum, value) => sum + value, 0)) < 1e-12);
    }
});

test("Helmert lift is orthonormal while dependent-fifth lift is conditioned", () => {
    const dependent = matrixDiagnostics(dependentFifthMatrix());
    const helmert = matrixDiagnostics(helmertMatrix());
    assert.ok(Math.abs(dependent.conditionNumber - Math.sqrt(5)) < 1e-12);
    assert.ok(Math.abs(dependent.rowNormRatio - 2) < 1e-12);
    assert.ok(Math.abs(helmert.conditionNumber - 1) < 1e-12);
    assert.ok(Math.abs(helmert.rowNormRatio - 1) < 1e-12);
});

test("centered-five lift is permutation-equivariant with four orthonormal effective directions", () => {
    const centered = centeredFiveMatrix();
    const diagnostics = matrixDiagnostics(centered);
    assert.equal(diagnostics.effectiveRank, 4);
    assert.equal(diagnostics.nullity, 1);
    assert.ok(Math.abs(diagnostics.conditionNumber - 1) < 1e-7);
    assert.ok(Math.abs(diagnostics.rowNormRatio - 1) < 1e-12);
    const action = [0.2, -0.7, 0.5, 0.9, -0.1];
    const permutation = [3, 0, 4, 1, 2];
    const permutedAction = permutation.map(index => action[index]);
    const originalLift = lift(centered, action);
    const permutedLift = lift(centered, permutedAction);
    assert.deepEqual(permutedLift.map(value => Number(value.toFixed(12))),
        permutation.map(index => Number(originalLift[index].toFixed(12))));
});

test("raw-residual projection preserves the bounded simplex and rate limit", () => {
    const actionSpace = config().actionSpace;
    const projected = projectRawResidual([20, 28, 28, 12, 12], [0.5, -0.25, 0.75, -0.5, -0.5], actionSpace);
    assert.ok(Math.abs(projected.proposedWeights.reduce((sum, value) => sum + value, 0) - 100) < 1e-9);
    assert.ok(projected.proposedWeights.every(value => value >= 12 - 1e-9 && value <= 38 + 1e-9));
    assert.ok(projected.deltaWeights.every(value => Math.abs(value) <= 4 + 1e-9));
});

test("deterministic structural audit distinguishes the asymmetric and orthonormal lifts", () => {
    const first = runAudit(config(), 10000, "unit-action-symmetry");
    const second = runAudit(config(), 10000, "unit-action-symmetry");
    assert.deepEqual(first.basisSummary, second.basisSummary);
    assert.equal(first.basisSummary.find(row => row.basis === "dependent_fifth").all_cells_passed, false);
    assert.equal(first.basisSummary.find(row => row.basis === "helmert_orthonormal").all_cells_passed, true);
    assert.equal(first.decision, "CURRENT_ACTION_LIFT_ASYMMETRIC_ORTHONORMAL_REDESIGN_INDICATED");
});
