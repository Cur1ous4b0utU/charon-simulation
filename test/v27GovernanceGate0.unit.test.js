"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { enumerateBoundedSimplex } = require("../script/lib/scenario1-v2-audit");
const {
    validateV27Protocol, scheduleRegimes, generateV27Workload, simulateV27Policy,
    evaluateCandidateRequests, bestTarget, relaySelectionDisagreement, paretoAudit,
} = require("../script/lib/v27-governance-gate0");

const ROOT = path.join(__dirname, "..");
const protocol = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "protocol-v2.7-governance-gate0.json"), "utf8"));
const initial = [12, 32, 32, 12, 12];
const candidates = enumerateBoundedSimplex({ min: 12, max: 38, total: 100, step: 8 });

test("V2.7 declares disjoint seed roles and keeps downstream evidence locked", () => {
    assert.doesNotThrow(() => validateV27Protocol(protocol));
    const groups = Object.values(protocol.seedGovernance);
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
    assert.equal(protocol.blockedUntilGatePasses.residualSacTraining, true);
    assert.equal(protocol.blockedUntilGatePasses.federation, true);
    assert.equal(protocol.blockedUntilGatePasses.validationSeeds, true);
    assert.equal(protocol.blockedUntilGatePasses.finalSeeds, true);
});

test("V2.7 numeric application contexts are deterministic and contain no target weights", () => {
    const left = generateV27Workload(protocol, 131, "random_persistent", "trace_grounded", 800, 100);
    const right = generateV27Workload(protocol, 131, "random_persistent", "trace_grounded", 800, 100);
    assert.deepEqual(left, right);
    assert.equal(left.contexts.length, 8);
    assert.deepEqual(new Set(left.contexts.map(context => context.regimeLabel)), new Set(protocol.workload.regimes));
    for (const context of left.contexts) {
        assert.equal(Object.prototype.hasOwnProperty.call(context, "weights"), false);
        assert.equal(Object.prototype.hasOwnProperty.call(context, "targetWeights"), false);
        assert.ok(Number.isFinite(context.deadlineMs));
        assert.ok(Number.isFinite(context.maxCostGwei));
    }
    assert.ok(left.requests.every(request => request.securityRequirement === request.v27.requiredSecurity));
});

test("random-persistent schedules preserve two-epoch blocks while covering every regime", () => {
    const labels = scheduleRegimes(protocol, 137, "random_persistent", 16);
    assert.deepEqual(new Set(labels), new Set(protocol.workload.regimes));
    for (let index = 0; index < 8; index += 2) assert.equal(labels[index], labels[index + 1]);
});

test("trace-grounded and Pareto-stress profiles are paired on requests, contexts, and outcome draws", () => {
    const trace = generateV27Workload(protocol, 132, "alternating_blocks", "trace_grounded", 400, 100);
    const stress = generateV27Workload(protocol, 132, "alternating_blocks", "pareto_stress", 400, 100);
    assert.deepEqual(trace.contexts, stress.contexts);
    assert.deepEqual(trace.requests.map(request => request.successDrawByRelay),
        stress.requests.map(request => request.successDrawByRelay));
    assert.deepEqual(trace.requests.map(request => [request.arrivalTimeMs, request.payloadKb, request.v27]),
        stress.requests.map(request => [request.arrivalTimeMs, request.payloadKb, request.v27]));
    assert.notDeepEqual(trace.requests[0].relays, stress.requests[0].relays);
});

test("expected telemetry witness never consumes future success draws", () => {
    const workload = generateV27Workload(protocol, 133, "alternating_blocks", "pareto_stress", 400, 100);
    const before = simulateV27Policy({ protocol, workload, policyName: "witness", initialWeights: initial,
        controllerType: "expected_witness", candidates });
    const mutated = JSON.parse(JSON.stringify(workload));
    for (const request of mutated.requests) for (const relay of Object.keys(request.successDrawByRelay)) {
        request.successDrawByRelay[relay] = 0.999999;
    }
    const after = simulateV27Policy({ protocol, workload: mutated, policyName: "witness", initialWeights: initial,
        controllerType: "expected_witness", candidates });
    assert.deepEqual(before.epochRows.map(row => row.proposalTarget), after.epochRows.map(row => row.proposalTarget));
});

test("causal optimizer's first proposal is independent of future relay telemetry", () => {
    const workload = generateV27Workload(protocol, 134, "alternating_blocks", "pareto_stress", 400, 100);
    const before = simulateV27Policy({ protocol, workload, policyName: "mpc", initialWeights: initial,
        controllerType: "causal_mpc", candidates });
    const mutated = JSON.parse(JSON.stringify(workload));
    for (let index = 100; index < mutated.requests.length; index++) {
        mutated.requests[index].relays = mutated.requests[index].relays.map(relay => ({ ...relay,
            latencyMs: relay.latencyMs * 100, gasGwei: relay.gasGwei * 100, reliability: 0.9 }));
    }
    const after = simulateV27Policy({ protocol, workload: mutated, policyName: "mpc", initialWeights: initial,
        controllerType: "causal_mpc", candidates });
    assert.deepEqual(before.epochRows[0].proposalTarget, after.epochRows[0].proposalTarget);
});

test("every optimizer evaluates the exact off-grid current vector as a hold action", () => {
    const workload = generateV27Workload(protocol, 138, "alternating_blocks", "trace_grounded", 200, 100);
    const current = [13, 35, 20, 12, 20];
    const requests = workload.requests.slice(100, 200);
    const holdScore = evaluateCandidateRequests({ requests, currentWeights: current,
        targetWeights: current, queue: {}, protocol });
    const selected = bestTarget({ candidateTargets: [[12, 36, 20, 12, 20], [20, 28, 28, 12, 12]],
        currentWeights: current, requests, queue: {}, protocol });
    assert.ok(selected.score >= holdScore - 1e-12);
});

test("governance delay is applied after proposal and all Gate 0 outputs remain finite", () => {
    const workload = generateV27Workload(protocol, 135, "alternating_blocks", "trace_grounded", 400, 100);
    const result = simulateV27Policy({ protocol, workload, policyName: "periodic", initialWeights: initial,
        controllerType: "periodic_governance", delayEpochs: 1, candidates });
    assert.ok(Number.isFinite(result.constrainedUtility));
    assert.equal(result.relaySequence.length, 400);
    assert.equal(result.epochRows[1].pendingActivationEpoch, 3);
    assert.deepEqual(result.epochRows[2].appliedWeights, initial);
    assert.ok(result.epochRows[3].appliedWeights.every(Number.isFinite));
});

test("relay-selection and Pareto diagnostics are well-defined", () => {
    const workload = generateV27Workload(protocol, 136, "persistent_blocks", "pareto_stress", 400, 100);
    const left = simulateV27Policy({ protocol, workload, policyName: "left", initialWeights: initial });
    const right = simulateV27Policy({ protocol, workload, policyName: "right", initialWeights: [20, 12, 36, 12, 20] });
    const disagreement = relaySelectionDisagreement([left.relaySequence, right.relaySequence]);
    assert.ok(disagreement >= 0 && disagreement <= 1);
    const audit = paretoAudit(workload);
    assert.ok(audit.minimumFrontierRelays >= 1);
    assert.ok(audit.maximumFrontierRelays <= workload.requests[0].relays.length);
});

test("online mirror descent is causal, bounded, and exposes disaggregated endpoint metrics", () => {
    const omdProtocol = JSON.parse(JSON.stringify(protocol));
    omdProtocol.weightSpace.maxCoordinateDeltaPerEpoch = 4;
    omdProtocol.governance.onlineMirrorDescentEta = 2;
    const workload = generateV27Workload(omdProtocol, "v27-omd-unit", "alternating_blocks",
        "trace_grounded", 400, 100);
    const result = simulateV27Policy({ protocol: omdProtocol, workload, policyName: "online_mirror_descent",
        initialWeights: initial, controllerType: "online_mirror_descent" });
    assert.ok(Number.isFinite(result.constrainedUtility));
    for (const key of ["meanE2eMs", "p50E2eMs", "p95E2eMs", "p99E2eMs",
        "meanReliabilityShortfall", "meanSecurityShortfall", "unservedRate"]) {
        assert.ok(Number.isFinite(result[key]), key);
    }
    for (const row of result.epochRows) {
        assert.ok(Math.abs(row.appliedWeights.reduce((sum, value) => sum + value, 0) - 100) < 1e-8);
        assert.ok(row.appliedWeights.every(value => value >= omdProtocol.weightSpace.min - 1e-8
            && value <= omdProtocol.weightSpace.max + 1e-8));
    }
    const proposal = result.epochRows.find(row => row.proposalTarget);
    assert.ok(proposal);
    assert.equal(proposal.pendingActivationEpoch, proposal.epoch + 1);
});
