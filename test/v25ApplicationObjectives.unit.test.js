"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { enumerateBoundedSimplex } = require("../script/lib/scenario1-v2-audit");
const {
    validateV25Protocol, generateV25Workload, simulateV25Policy,
    continuousSlaRuleTarget, v25ExpectedWitnessTarget, v25CausalMpcTarget,
} = require("../script/lib/v25-application-objectives");

const ROOT = path.join(__dirname, "..");
const protocol = JSON.parse(fs.readFileSync(path.join(
    ROOT, "configs", "protocol-v2.5-application-objectives-development.json"), "utf8"));

test("V2.5 uses new development seeds and preserves validation/final firewalls", () => {
    assert.doesNotThrow(() => validateV25Protocol(protocol));
    assert.deepEqual(protocol.seedGovernance.developmentTuningSeeds, Array.from({ length: 10 }, (_, i) => i + 81));
    assert.deepEqual(protocol.seedGovernance.frozenDevelopmentGateSeeds, Array.from({ length: 10 }, (_, i) => i + 91));
    assert.ok(protocol.seedGovernance.lockedFinalSeeds.every(seed => seed >= 41 && seed <= 60));
    assert.ok(protocol.seedGovernance.lockedValidationSeeds.every(seed => seed >= 61 && seed <= 80));
});

test("V2.5 contexts are deterministic continuous constraints without target weights", () => {
    const left = generateV25Workload(protocol, 91, "smooth_tradeoff", 100, 20);
    const right = generateV25Workload(protocol, 91, "smooth_tradeoff", 100, 20);
    assert.deepEqual(left, right);
    assert.equal(left.contexts.length, 5);
    for (const context of left.contexts) {
        assert.equal(Object.prototype.hasOwnProperty.call(context, "weights"), false);
        assert.equal(Object.prototype.hasOwnProperty.call(context, "targetWeights"), false);
        assert.ok(context.deadlineMs > 0 && context.maxCostGwei > 0);
    }
    assert.ok(left.requests.every(request => request.v25 && Number.isFinite(request.v25.riskValue)));
});

test("continuous SLA rule emits only valid bounded-simplex weights", () => {
    const workload = generateV25Workload(protocol, 92, "compound_cycle", 100, 20);
    const weights = continuousSlaRuleTarget({ protocol, nextContext: workload.contexts[1],
        controllerState: { ruleResponseGain: 1 } });
    assert.ok(weights.every(value => value >= 12 && value <= 38));
    assert.ok(Math.abs(weights.reduce((sum, value) => sum + value, 0) - 100) < 1e-9);
});

function contextFor(workload, candidates) {
    const processed = workload.epochRequests;
    return { protocol, workload, epochIndex: 0, currentWeights: [12, 32, 32, 12, 12],
        accounting: { processed, rewards: Array(processed).fill(0.6), costs: Array(processed).fill(25),
            failureProbabilities: Array(processed).fill(0), riskFailures: Array(processed).fill(0),
            latencies: Array(processed).fill(250), latencyViolations: Array(processed).fill(0),
            costViolations: Array(processed).fill(0), reliabilityShortfalls: Array(processed).fill(0),
            securityShortfalls: Array(processed).fill(0), totalCost: processed * 25,
            observedRequests: workload.requests.slice(0, processed) },
        nextAvailableAt: {}, lastRequest: workload.requests[processed - 1], lastEpoch: {},
        nextContext: workload.contexts[1], candidates, controllerState: {} };
}

test("expected V2.5 witness never depends on future outcome draws", () => {
    const workload = generateV25Workload(protocol, 93, "risk_ramp", 80, 20);
    const candidates = enumerateBoundedSimplex({ min: 12, max: 38, total: 100, step: 8 });
    const context = contextFor(workload, candidates);
    const before = v25ExpectedWitnessTarget(context);
    const mutated = JSON.parse(JSON.stringify(workload));
    for (let i = 20; i < mutated.requests.length; i++) for (const name of Object.keys(mutated.requests[i].successDrawByRelay))
        mutated.requests[i].successDrawByRelay[name] = 0.999999;
    const after = v25ExpectedWitnessTarget({ ...contextFor(mutated, candidates), accounting: context.accounting,
        lastRequest: context.lastRequest });
    assert.deepEqual(after, before);
});

test("causal V2.5 MPC is independent of future telemetry", () => {
    const workload = generateV25Workload(protocol, 94, "budget_tightening", 80, 20);
    const candidates = [[12, 32, 32, 12, 12], [12, 28, 32, 12, 16], [12, 32, 28, 12, 16]];
    const context = contextFor(workload, candidates);
    context.controllerState.mpcConfig = { windowRequests: 20, riskPenalty: 0.5, improvementMargin: 0.001 };
    const before = v25CausalMpcTarget(context);
    const mutated = JSON.parse(JSON.stringify(workload));
    for (let i = 20; i < mutated.requests.length; i++) mutated.requests[i].relays = mutated.requests[i].relays
        .map(relay => ({ ...relay, latencyMs: 999999, reliability: 0 }));
    const after = v25CausalMpcTarget({ ...context, workload: mutated,
        controllerState: { mpcConfig: context.controllerState.mpcConfig } });
    assert.deepEqual(after, before);
});

test("V2.5 policy simulation keeps fast-loop outputs finite and activates next epoch", () => {
    const workload = generateV25Workload(protocol, 95, "compound_cycle", 100, 20);
    const initial = [12, 32, 32, 12, 12];
    const result = simulateV25Policy({ protocol, workload, policyName: "rule", initialWeights: initial,
        decideTarget: continuousSlaRuleTarget, initialControllerState: { ruleResponseGain: 1 } });
    assert.ok(Number.isFinite(result.constrainedUtility));
    assert.equal(result.relaySequence.length, 100);
    assert.deepEqual(result.epochRows[0].appliedWeights, initial);
    assert.deepEqual(result.epochRows[1].appliedWeights, result.epochRows[0].nextAppliedWeights);
});
