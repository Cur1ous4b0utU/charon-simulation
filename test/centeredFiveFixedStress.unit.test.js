"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { transformWorkload, validateActor, validateCheckpoint }
    = require("../script/audit_e0_centered_five_stress_equivalence");

test("E0 stress workload transformations are deterministic and do not mutate the source", () => {
    const source = { requests: [
        { arrivalTimeMs: 10, relays: [{ latencyMs: 100, gasGwei: 2, load: 0.5, capacity: 1,
            registered: true, administrativelyEnabled: true, telemetryAvailable: true }] },
        { arrivalTimeMs: 30, relays: [{ latencyMs: 200, gasGwei: 3, load: 0.8, capacity: 1,
            registered: true, administrativelyEnabled: true, telemetryAvailable: true }] },
    ] };
    const shifted = transformWorkload(source, { id: "joint", kind: "joint_unannounced",
        onsetFraction: 0.5, factor: 2, loadScale: 1.2, capacityScale: 0.5, arrivalScale: 0.5 });
    assert.equal(source.requests[1].relays[0].latencyMs, 200);
    assert.equal(shifted.requests[0].relays[0].latencyMs, 100);
    assert.equal(shifted.requests[1].relays[0].latencyMs, 400);
    assert.equal(shifted.requests[1].relays[0].gasGwei, 6);
    assert.equal(shifted.requests[1].relays[0].capacity, 0.5);
    assert.deepEqual(shifted.requests.map(row => row.arrivalTimeMs), [5, 15]);
});

test("E0 stress actor integrity binds the centered-five vector hash and shape", () => {
    const flatActor = Array(21_258).fill(0.125);
    const actorSha256 = crypto.createHash("sha256")
        .update(Buffer.from(Float64Array.from(flatActor).buffer)).digest("hex");
    const model = { algorithmSeed: 801, actorParameterCount: 21_258, actorSha256,
        actorShapes: [[26,128],[128],[128,128],[128],[128,10],[10]], flatActor,
        actionSemantics: { mappingId: "centered_five", residualActionDimension: 5 } };
    assert.equal(validateActor(model, 801, { canonicalRuntime: { parameterCount: 21_258 } }), actorSha256);
    assert.throws(() => validateActor({ ...model, actorSha256: "0".repeat(64) }, 801,
        { canonicalRuntime: { parameterCount: 21_258 } }), /corrupted/);
});

test("E0 stress resume checkpoint rejects configuration or source drift", () => {
    const saved = { configSha256: "a", sourceArtifactSha256: "b", branch: "ood",
        condition: "clean", actorSeed: 801, diagnosticSeed: 886, decisions: [], cells: [] };
    assert.equal(validateCheckpoint(saved, { configSha256: "a", sourceArtifactSha256: "b",
        branch: "ood", condition: "clean", actorSeed: 801, diagnosticSeed: 886 }), true);
    assert.throws(() => validateCheckpoint(saved, { configSha256: "changed" }), /configSha256/);
});

