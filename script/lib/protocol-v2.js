"use strict";

const fs = require("fs");
const path = require("path");
const { STATE_DIMENSION, STATE_FEATURES, MODEL_PARAMETER_COUNT, MODEL_TREE_DEPTH } = require("./controller-v2");
const v22 = require("./controller-v22");
const v23 = require("./controller-v23");

const DEFAULT_PROTOCOL_PATH = path.resolve(__dirname, "..", "..", "configs", "experiment-protocol-v2.json");

function loadProtocolV2(file = DEFAULT_PROTOCOL_PATH) {
    const resolved = path.resolve(file);
    const protocol = JSON.parse(fs.readFileSync(resolved, "utf8").replace(/^\uFEFF/, ""));
    validateProtocolV2(protocol);
    return { resolved, protocol };
}

function validateProtocolV2(protocol) {
    if (!protocol || protocol.schemaVersion !== 2) throw new Error("Unsupported Protocol V2 configuration");
    if (protocol.state?.dimension !== STATE_DIMENSION) throw new Error("Protocol state dimension does not match code");
    if (JSON.stringify(protocol.state.features) !== JSON.stringify(STATE_FEATURES)) {
        throw new Error("Protocol state feature order does not match code");
    }
    const version = String(protocol.protocolVersion || "");
    const isV23 = version.startsWith("2.3.");
    const isV22 = version.startsWith("2.2.");
    if (isV23) {
        if (protocol.sac?.federatedModelParameters !== v23.FEDERATED_MODEL_PARAMETER_COUNT) {
            throw new Error("Protocol SAC parameter count does not match code");
        }
        if (protocol.commitment?.status !== "not_rebuilt_until_development_gate_passes") {
            throw new Error("Protocol V2.3 must keep the proof commitment blocked before the development gate");
        }
    } else {
        const expectedParameters = isV22 ? v22.MODEL_PARAMETER_COUNT : MODEL_PARAMETER_COUNT;
        const expectedTreeDepth = isV22 ? v22.MODEL_TREE_DEPTH : MODEL_TREE_DEPTH;
        if (protocol.dqn?.parameterCount !== expectedParameters) throw new Error("Protocol DQN parameter count does not match code");
        if (protocol.commitment?.merkleDepth !== expectedTreeDepth) throw new Error("Protocol Merkle depth does not match code");
        if (protocol.commitment?.maximumLeaves < protocol.commitment?.modelCoordinates) {
            throw new Error("Protocol commitment capacity is smaller than the model");
        }
    }

    const roles = ["training", "development", ...(protocol.seeds?.validation ? ["validation"] : []), "finalTest"];
    const seen = new Set();
    for (const role of roles) {
        const seeds = protocol.seeds?.[role];
        if (!Array.isArray(seeds) || !seeds.length) throw new Error(`Protocol seed role ${role} is empty`);
        for (const seed of seeds) {
            if (!Number.isInteger(seed)) throw new Error(`Protocol seed ${seed} is not an integer`);
            if (seen.has(seed)) throw new Error(`Protocol seed ${seed} appears in more than one role`);
            seen.add(seed);
        }
    }
}

function seedRole(protocol, seed) {
    const numericSeed = Number(seed);
    for (const role of ["training", "development", ...(protocol.seeds?.validation ? ["validation"] : []), "finalTest"]) {
        if (protocol.seeds[role].includes(numericSeed)) return role;
    }
    return "unregistered";
}

function assertRunAllowed(protocol, seeds, requestedRole) {
    const list = Array.isArray(seeds) ? seeds : [seeds];
    for (const seed of list) {
        const role = seedRole(protocol, seed);
        if (role !== requestedRole) {
            throw new Error(`Seed ${seed} is ${role}, not ${requestedRole}`);
        }
        if (role === "finalTest" && !protocol.finalTestLocked) {
            throw new Error("Final-test seeds 41--60 are blocked until the immutable final lock manifest exists");
        }
        if (role === "validation" && !protocol.validationUnlocked) {
            throw new Error("Validation seeds 61--80 are blocked until the V2.3 training bundle is frozen");
        }
    }
}

function assertDevelopmentParametersFrozen(protocol) {
    const missing = Object.entries(protocol.developmentParameters || {})
        .filter(([, value]) => value === null || value === undefined)
        .map(([key]) => key);
    if (missing.length) {
        throw new Error(`Development parameters are not frozen: ${missing.join(", ")}`);
    }
}

module.exports = {
    DEFAULT_PROTOCOL_PATH,
    loadProtocolV2,
    validateProtocolV2,
    seedRole,
    assertRunAllowed,
    assertDevelopmentParametersFrozen,
};
