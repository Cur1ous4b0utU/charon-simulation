"use strict";

const assert = require("assert");
const { rescore, rankPolicies } = require("../script/audit_review_b9_penalty_sensitivity");

const components = {
    mean_base_utility: 1,
    cost_budget_overshoot: 0.1,
    risk_budget_excess: 0.02,
    soft_violation_area: 0.3,
    hard_shortfall_area: 0.04,
};
assert(Math.abs(rescore(components, {
    lambda_c: 0.25, lambda_r: 3, lambda_soft: 0.35, lambda_hard: 2,
}) - 0.73) < 1e-15);
assert(Math.abs(rescore(components, {
    lambda_c: 0.5, lambda_r: 3, lambda_soft: 0.35, lambda_hard: 2,
}) - 0.705) < 1e-15);
assert.deepStrictEqual(rankPolicies([
    { policy: "low", mean_constrained_utility: -2 },
    { policy: "high", mean_constrained_utility: -1 },
]), ["high", "low"]);
console.log("reviewB9PenaltySensitivity.unit.test.js: PASS");
