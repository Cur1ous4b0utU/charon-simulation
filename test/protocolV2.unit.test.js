"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
    loadProtocolV2,
    seedRole,
    assertRunAllowed,
    assertDevelopmentParametersFrozen,
} = require("../script/lib/protocol-v2");

test("Protocol V2 machine-readable configuration matches implementation constants", () => {
    const { protocol } = loadProtocolV2();
    assert.equal(protocol.state.dimension, 15);
    assert.equal(protocol.dqn.parameterCount, 5509);
    assert.equal(protocol.scenario6Cells.length, 10);
    assert.equal(seedRole(protocol, 1), "training");
    assert.equal(seedRole(protocol, 21), "development");
    assert.equal(seedRole(protocol, 41), "finalTest");
});

test("development controller declares one shared semi-MDP cadence for training and evaluation", () => {
    const config = JSON.parse(fs.readFileSync(
        path.join(__dirname, "..", "configs", "protocol-v2-development-candidate.json"),
        "utf8"
    ).replace(/^\uFEFF/, ""));
    assert.equal(config.controller.updateCadenceRequests, 10);
    assert.equal(config.controller.activationDelayRequests, 1);
    assert.equal(config.controller.decisionRewardAggregation, "mean_over_cadence");
});

test("development runs are allowed while final-test seeds remain firewalled", () => {
    const { protocol } = loadProtocolV2();
    assert.doesNotThrow(() => assertRunAllowed(protocol, [21, 40], "development"));
    assert.throws(() => assertRunAllowed(protocol, 41, "finalTest"), /blocked/);
    assert.throws(() => assertRunAllowed(protocol, 21, "training"), /development, not training/);
    assert.throws(() => assertDevelopmentParametersFrozen(protocol), /not frozen/);
});

test("Protocol V2.1 preserves the 15D/5,509 model and locks load sweep and final test", () => {
    const protocolFile = path.join(__dirname, "..", "configs", "experiment-protocol-v2.1.json");
    const { protocol } = loadProtocolV2(protocolFile);
    const candidate = JSON.parse(fs.readFileSync(
        path.join(__dirname, "..", "configs", "protocol-v2.1-development-candidate.json"), "utf8"
    ).replace(/^\uFEFF/, ""));
    assert.equal(protocol.protocolVersion, "2.1.0-pre-final-lock");
    assert.equal(protocol.state.dimension, 15);
    assert.equal(protocol.dqn.parameterCount, 5509);
    assert.equal(protocol.loadSweepLocked, true);
    assert.equal(protocol.finalTestLocked, false);
    assert.equal(protocol.gateB.stage, "training-reevaluation");
    assert.equal(candidate.trainingCurriculum.rngDomain, "CHARON_V2_1_TRAINING_CURRICULUM_ONLY");
    assert.equal(candidate.trainingCurriculum.regimes.length, 6);
    assert.doesNotThrow(() => assertRunAllowed(protocol, [1, 20], "training"));
    assert.doesNotThrow(() => assertRunAllowed(protocol, [21, 40], "development"));
    assert.throws(() => assertRunAllowed(protocol, 41, "finalTest"), /blocked/);
});

test("Protocol V2.2 expands only the controller output and keeps the seed firewall", () => {
    const protocolFile = path.join(__dirname, "..", "configs", "experiment-protocol-v2.2.json");
    const { protocol } = loadProtocolV2(protocolFile);
    const candidate = JSON.parse(fs.readFileSync(
        path.join(__dirname, "..", "configs", "protocol-v2.2-development-candidate.json"), "utf8"
    ).replace(/^\uFEFF/, ""));
    assert.equal(protocol.protocolVersion, "2.2.0-pre-final-lock");
    assert.equal(protocol.state.dimension, 15);
    assert.equal(protocol.dqn.actions, 11);
    assert.equal(protocol.dqn.parameterCount, 5899);
    assert.equal(protocol.commitment.merkleDepth, 13);
    assert.equal(protocol.loadSweepLocked, true);
    assert.equal(candidate.controller.actionSpace, "signed-five-plus-hold");
    assert.equal(candidate.controller.decisionRewardAggregation, "mean_after_activation");
    assert.equal(candidate.trainingCurriculum.rngDomain, "CHARON_V2_2_TRAINING_CURRICULUM_ONLY");
    assert.doesNotThrow(() => assertRunAllowed(protocol, [1, 20], "training"));
    assert.doesNotThrow(() => assertRunAllowed(protocol, [21, 40], "development"));
    assert.throws(() => assertRunAllowed(protocol, 41, "finalTest"), /blocked/);
});

test("Protocol V2.3 declares federated SAC while validation and final roles remain blocked", () => {
    const { protocol } = loadProtocolV2(path.join(__dirname, "..", "configs", "experiment-protocol-v2.3.json"));
    assert.equal(protocol.sac.federatedModelParameters, 16842);
    assert.equal(protocol.commitment.status, "not_rebuilt_until_development_gate_passes");
    assert.equal(seedRole(protocol, 61), "validation");
    assert.doesNotThrow(() => assertRunAllowed(protocol, [1,20], "training"));
    assert.throws(() => assertRunAllowed(protocol, 61, "validation"), /blocked/);
    assert.throws(() => assertRunAllowed(protocol, 41, "finalTest"), /blocked/);
});
