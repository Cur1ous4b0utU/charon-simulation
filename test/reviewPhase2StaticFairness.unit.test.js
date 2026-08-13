"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { enumerateBoundedSimplex } = require("../script/lib/scenario1-v2-audit");
const { generateV27Workload, simulateStaticV27Endpoint, simulateV27Policy } = require("../script/lib/v27-governance-gate0");
const {
    assertFeasible, pairwiseTransferNeighbors, continuousPairwiseSearch, validateSeedFirewall,
} = require("../script/lib/review-phase2-static");

const ROOT = path.resolve(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "review-phase2-static-baseline-fairness-v1.json"), "utf8"));
const protocol = JSON.parse(fs.readFileSync(path.join(ROOT, config.sourceProtocol), "utf8").replace(/^\uFEFF/, ""));

test("Phase-2 grid sizes and seed firewall are exactly predeclared", () => {
    assert.equal(validateSeedFirewall(config), true);
    assert.deepEqual(config.gridSearch.steps, [4, 2, 1]);
    assert.equal(enumerateBoundedSimplex({ ...config.weightSpace, step: 4 }).length, 826);
    assert.equal(enumerateBoundedSimplex({ ...config.weightSpace, step: 2 }).length, 9576);
    assert.equal(enumerateBoundedSimplex({ ...config.weightSpace, step: 1 }).length, 123851);
    assert.equal(config.reporting.formalOptimalityClaim, false);
    assert.equal(config.blocked.validation, true);
    assert.equal(config.blocked.final, true);
});

test("pairwise continuous directions preserve the bounded simplex", () => {
    const weights = [12, 36, 24, 12, 16];
    const neighbors = pairwiseTransferNeighbors(weights, 0.25, config.weightSpace);
    assert.ok(neighbors.length > 0);
    for (const candidate of neighbors) assert.equal(assertFeasible(candidate, config.weightSpace), true);
});

test("budgeted continuous search improves a deterministic constrained objective", () => {
    const target = [12.5, 35.5, 24.5, 12.5, 15.5];
    const evaluate = weights => ({ meanConstrainedUtility: -weights.reduce((sum, value, index) =>
        sum + (value - target[index]) ** 2, 0), constrainedUtility: 0, cells: 1, simulatorTransitions: 1 });
    const result = continuousPairwiseSearch({
        starts: [{ label: "coarse", weights: [12, 36, 24, 12, 16] }], evaluate,
        space: config.weightSpace,
        config: { ...config.continuousSearch, stepSchedule: [0.5], maximumUniqueObjectiveEvaluations: 100 },
    });
    assert.ok(result.winner.meanConstrainedUtility > evaluate([12, 36, 24, 12, 16]).meanConstrainedUtility);
    assert.equal(assertFeasible(result.winner.weights, config.weightSpace), true);
    assert.equal(result.formalOptimalityClaim, false);
});

test("static endpoint reports the five raw attribute scores and operational outcomes", () => {
    const workload = generateV27Workload(protocol, 1193, "persistent_blocks", "trace_grounded", 200, 100);
    const endpoint = simulateStaticV27Endpoint({ protocol, workload, weights: [12, 36, 24, 12, 16] });
    for (const metric of ["meanSecurityScore", "meanLatencyScore", "meanCostScore", "meanLoadScore",
        "meanReliabilityScore", "failureCount", "unservedCount", "costBudgetOvershoot", "riskBudgetExcess"]) {
        assert.equal(Number.isFinite(endpoint[metric]), true, metric);
    }
});

test("fast static endpoint is numerically identical to the canonical static-policy simulator", () => {
    const workload = generateV27Workload(protocol, 1194, "alternating_blocks", "pareto_stress", 200, 100);
    const weights = [12, 36, 24, 12, 16];
    const fast = simulateStaticV27Endpoint({ protocol, workload, weights });
    const canonical = simulateV27Policy({ protocol, workload, policyName: "static", initialWeights: weights });
    for (const metric of ["constrainedUtility", "meanBaseUtility", "aggregateOperationalViolation",
        "meanSecurityScore", "meanLatencyScore", "meanCostScore", "meanLoadScore", "meanReliabilityScore",
        "failureCount", "unservedCount", "p95E2eMs"]) {
        assert.ok(Math.abs(fast[metric] - canonical[metric]) < 1e-12, metric);
    }
});
