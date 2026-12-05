"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { generateV27Workload } = require("../script/lib/v27-governance-gate0");
const { V28CumulativeSacEnvironment } = require("../script/lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const audit = JSON.parse(fs.readFileSync(path.join(ROOT,
    "configs", "protocol-v2.8.2-representational-gate.json"), "utf8"));
const controller = JSON.parse(fs.readFileSync(path.join(ROOT, audit.sourceControllerProtocol), "utf8"));
const v27 = JSON.parse(fs.readFileSync(path.join(ROOT, audit.sourceGateProtocol), "utf8"));
const gate = JSON.parse(fs.readFileSync(path.join(ROOT, audit.sourcePassedGate), "utf8"));

function environment(workload) {
    return new V28CumulativeSacEnvironment({
        config: controller, v27Protocol: v27, sourceGate: gate, workload,
    });
}

test("V2.8.2 has disjoint development roles and keeps validation/final locked", () => {
    const groups = [audit.seedGovernance.trainingAndModelSeeds, audit.seedGovernance.frozenEvaluationSeeds,
        audit.seedGovernance.consumedPilotSeeds, audit.seedGovernance.lockedValidationSeeds,
        audit.seedGovernance.lockedFinalSeeds];
    assert.equal(new Set(groups.flat()).size, groups.flat().length);
    assert.equal(audit.blockedUntilGatePasses.validationSeeds, true);
    assert.equal(audit.blockedUntilGatePasses.finalSeeds, true);
    assert.equal(audit.blockedUntilGatePasses.sacRetraining, true);
});

test("relay-aware encoding is finite 116D and preserves aggregate26 as its prefix", () => {
    const workload = generateV27Workload(v27, 181, "persistent_blocks", "trace_grounded", 400, 100);
    const env = environment(workload); env.reset();
    const aggregate = env.stateForRepresentation("aggregate26", audit);
    const relayAware = env.stateForRepresentation("relayAware116", audit);
    assert.equal(aggregate.length, 26);
    assert.equal(relayAware.length, 116);
    assert.deepEqual(relayAware.slice(0, 26), aggregate);
    assert.ok(relayAware.every(Number.isFinite));
    assert.ok(relayAware.every(value => value >= -1 && value <= 1));
});

test("relay-aware state is invariant to relay array ordering", () => {
    const workloadA = generateV27Workload(v27, 182, "alternating_blocks", "pareto_stress", 400, 100);
    const workloadB = structuredClone(workloadA);
    for (const request of workloadB.requests) request.relays.reverse();
    const left = environment(workloadA); const right = environment(workloadB);
    left.reset(); right.reset();
    const a = left.stateForRepresentation("relayAware116", audit);
    const b = right.stateForRepresentation("relayAware116", audit);
    assert.ok(Math.max(...a.map((value, index) => Math.abs(value - b[index]))) < 1e-12);
});

test("relay-aware state cannot observe future relay telemetry or outcome draws", () => {
    const workloadA = generateV27Workload(v27, 183, "random_persistent", "trace_grounded", 400, 100);
    const workloadB = structuredClone(workloadA);
    for (let index = 100; index < workloadB.requests.length; index++) {
        for (const relay of workloadB.requests[index].relays) {
            relay.latencyMs *= 10;
            relay.security = 0;
            relay.reliability = 0;
        }
        for (const name of Object.keys(workloadB.requests[index].successDrawByRelay)) {
            workloadB.requests[index].successDrawByRelay[name] = 1
                - workloadB.requests[index].successDrawByRelay[name];
        }
    }
    const left = environment(workloadA); const right = environment(workloadB);
    left.reset(); right.reset();
    assert.deepEqual(left.stateForRepresentation("relayAware116", audit),
        right.stateForRepresentation("relayAware116", audit));
});
