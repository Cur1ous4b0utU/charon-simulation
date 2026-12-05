"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
    validateProtocol,
    buildConstrainedWorkload,
    moveTowardWeights,
    simulatePolicy,
    simpleRuleTarget,
    primalDualTarget,
    causalOracleTarget,
    hindsightPersistentTarget,
    expectedTelemetryPersistentTarget,
    safeEmpiricalMpcTarget,
} = require("../script/lib/v24-constrained-headroom");
const { enumerateBoundedSimplex } = require("../script/lib/scenario1-v2-audit");

const ROOT = path.join(__dirname, "..");
const protocol = JSON.parse(fs.readFileSync(
    path.join(ROOT, "configs", "protocol-v2.4-constrained-headroom-development.json"), "utf8"));

test("V2.4 seed governance is disjoint and locks validation/final", () => {
    assert.doesNotThrow(() => validateProtocol(protocol));
    assert.deepEqual(protocol.seedGovernance.lockedFinalSeeds, Array.from({ length: 20 }, (_, i) => i + 41));
    assert.deepEqual(protocol.seedGovernance.lockedValidationSeeds, Array.from({ length: 20 }, (_, i) => i + 61));
});

test("V2.4 workload is deterministic and common-outcome", () => {
    const left = buildConstrainedWorkload(protocol, 31, "joint_constraints", 100, 25);
    const right = buildConstrainedWorkload(protocol, 31, "joint_constraints", 100, 25);
    assert.deepEqual(left, right);
    assert.equal(left.contracts.length, 4);
    assert.equal(Object.keys(left.requests[0].successDrawByRelay).length, 10);
    assert.ok(left.requests.every(request => request.v24.deadlineMs > 0));
});

test("V2.4 rate limiter preserves bounded simplex and coordinate delta", () => {
    const current = protocol.baselines.tunedAcheronWeights;
    const target = [12, 38, 12, 12, 26];
    const moved = moveTowardWeights(current, target, protocol.weightSpace.maxCoordinateDeltaPerEpoch, protocol.weightSpace);
    assert.ok(Math.abs(moved.reduce((sum, value) => sum + value, 0) - 100) < 1e-8);
    assert.ok(moved.every(value => value >= 12 && value <= 38));
    assert.ok(moved.every((value, index) => Math.abs(value - current[index]) <= 8 + 1e-9));
});

test("adaptive comparators share the same one-epoch activation boundary", () => {
    const workload = buildConstrainedWorkload(protocol, 31, "sla_mix", 100, 25);
    const initial = protocol.baselines.tunedAcheronWeights;
    const result = simulatePolicy({ protocol, workload, policyName: "rule", initialWeights: initial,
        decideTarget: simpleRuleTarget });
    assert.deepEqual(result.epochRows[0].appliedWeights, initial);
    assert.deepEqual(result.epochRows[1].appliedWeights, result.epochRows[0].nextAppliedWeights);
    assert.equal(result.epochRows.length, 4);
});

test("all V2.4 Gate A controllers produce finite comparable endpoints", () => {
    const workload = buildConstrainedWorkload(protocol, 32, "joint_constraints", 80, 20);
    const initial = protocol.baselines.tunedAcheronWeights;
    const candidates = enumerateBoundedSimplex({ min: 12, max: 38, total: 100, step: 8 });
    const controllers = [
        ["static", null], ["rule", simpleRuleTarget], ["primal", primalDualTarget], ["oracle", causalOracleTarget],
    ];
    for (const [name, decideTarget] of controllers) {
        const result = simulatePolicy({ protocol, workload, policyName: name, initialWeights: initial,
            decideTarget, candidates });
        assert.ok(Number.isFinite(result.constrainedUtility));
        assert.ok(Number.isFinite(result.aggregateOperationalViolation));
        assert.equal(result.relaySequence.length, 80);
    }
});

test("causal oracle decision cannot observe future relay telemetry or success draws", () => {
    const workload = buildConstrainedWorkload(protocol, 33, "joint_constraints", 100, 25);
    const candidates = enumerateBoundedSimplex({ min: 12, max: 38, total: 100, step: 8 });
    const baseContext = {
        protocol, workload, epochIndex: 0,
        currentWeights: protocol.baselines.tunedAcheronWeights,
        accounting: {
            processed: 25, totalCost: 600, failures: 0,
            rewards: [], costs: [], failureFlags: [], latencies: [], latencyAreas: [],
            reliabilityShortfalls: [], relaySequence: [], epochRows: [], constraints: workload.constraints,
        },
        nextAvailableAt: {}, lastRequest: workload.requests[24],
        lastEpoch: {}, nextContract: workload.contracts[1], controllerState: {}, candidates,
    };
    const before = causalOracleTarget(baseContext);
    const mutated = JSON.parse(JSON.stringify(workload));
    for (let i = 25; i < mutated.requests.length; i++) {
        mutated.requests[i].successDrawByRelay = Object.fromEntries(
            Object.keys(mutated.requests[i].successDrawByRelay).map(name => [name, 0.999999]));
        mutated.requests[i].relays = mutated.requests[i].relays.map(relay => ({ ...relay, latencyMs: 999999 }));
    }
    const after = causalOracleTarget({ ...baseContext, workload: mutated });
    assert.deepEqual(after, before);
});

test("hindsight feasible witness cannot underperform holding its best-static initialization", () => {
    const workload = buildConstrainedWorkload(protocol, 34, "joint_constraints", 80, 20);
    const initial = [12, 32, 32, 12, 12];
    const candidates = enumerateBoundedSimplex({ min: 12, max: 38, total: 100, step: 8 });
    const baseline = simulatePolicy({ protocol, workload, policyName: "static", initialWeights: initial, decideTarget: null });
    const hindsight = simulatePolicy({ protocol, workload, policyName: "hindsight", initialWeights: initial,
        decideTarget: hindsightPersistentTarget, candidates });
    assert.ok(hindsight.constrainedUtility >= baseline.constrainedUtility - 1e-12);
    assert.equal(hindsight.relaySequence.length, baseline.relaySequence.length);
});

function auditContext(workload, processed, candidates) {
    return {
        protocol, workload, epochIndex: Math.floor(processed / workload.epochRequests) - 1,
        currentWeights: [12, 32, 32, 12, 12],
        accounting: {
            processed, rewards: Array(processed).fill(0.7), costs: Array(processed).fill(25),
            failureFlags: Array(processed).fill(0), failures: 0,
            latencies: Array(processed).fill(250), latencyAreas: Array(processed).fill(0),
            reliabilityShortfalls: Array(processed).fill(0), totalCost: processed * 25,
            relaySequence: Array(processed).fill("RC1"),
            observedRequests: workload.requests.slice(0, processed), epochRows: [], constraints: workload.constraints,
        },
        nextAvailableAt: {}, lastRequest: workload.requests[processed - 1], lastEpoch: {},
        nextContract: workload.contracts[Math.floor(processed / workload.epochRequests)],
        controllerState: {}, candidates,
    };
}

test("expected-telemetry witness integrates out future success draws", () => {
    const workload = buildConstrainedWorkload(protocol, 35, "failure_budget", 80, 20);
    const candidates = enumerateBoundedSimplex({ min: 12, max: 38, total: 100, step: 8 });
    const context = auditContext(workload, 20, candidates);
    const before = expectedTelemetryPersistentTarget(context);
    const mutated = JSON.parse(JSON.stringify(workload));
    for (let i = 20; i < mutated.requests.length; i++) {
        for (const relay of Object.keys(mutated.requests[i].successDrawByRelay)) {
            mutated.requests[i].successDrawByRelay[relay] = 0.999999;
        }
    }
    const after = expectedTelemetryPersistentTarget({ ...auditContext(mutated, 20, candidates),
        accounting: context.accounting, lastRequest: context.lastRequest });
    assert.deepEqual(after, before);
});

test("safe empirical MPC is independent of unobserved future requests", () => {
    const workload = buildConstrainedWorkload(protocol, 36, "joint_constraints", 80, 20);
    const candidates = [[12, 32, 32, 12, 12], [12, 28, 32, 12, 16], [12, 32, 28, 12, 16]];
    const context = auditContext(workload, 20, candidates);
    context.controllerState.empiricalConfig = {
        windowRequests: 20, ensembleBlocks: 4, riskPenalty: 0.5, improvementMargin: 0.001,
    };
    const before = safeEmpiricalMpcTarget(context);
    const mutated = JSON.parse(JSON.stringify(workload));
    for (let i = 20; i < mutated.requests.length; i++) {
        mutated.requests[i].relays = mutated.requests[i].relays.map(relay => ({ ...relay, latencyMs: 999999 }));
    }
    const afterContext = { ...context, workload: mutated, controllerState: {
        empiricalConfig: context.controllerState.empiricalConfig } };
    const after = safeEmpiricalMpcTarget(afterContext);
    assert.deepEqual(after, before);
});
