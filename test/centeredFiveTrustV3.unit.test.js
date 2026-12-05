"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");
const {
    PARAMETER_COUNT, buildModelBinding, buildInferenceTrace, centeredAction,
    canonicalInferenceHash, candidateSnapshotRoot, buildAvailabilityArtifact, daLeaf, DOMAINS,
} = require("../script/lib/centered-five-trust-v3");

const ROOT = path.join(__dirname, "..");
const MODEL = path.join(ROOT, "evidence", "e2e-e0",
    "centered-five-fixed-runtime-equivalence-canonical-01", "models", "algorithm-seed-801.fixed.json");

function model() { return JSON.parse(fs.readFileSync(MODEL, "utf8")); }

function verifyDa(challenge, root) {
    const abi = ethers.AbiCoder.defaultAbiCoder();
    let computed = daLeaf(challenge.chunkIndex, challenge.chunk); let cursor = challenge.chunkIndex;
    for (const sibling of challenge.proof) {
        computed = cursor % 2 === 0
            ? ethers.sha256(ethers.solidityPacked(["bytes32", "bytes32", "bytes32"],
                [DOMAINS.daNode, computed, sibling]))
            : ethers.sha256(ethers.solidityPacked(["bytes32", "bytes32", "bytes32"],
                [DOMAINS.daNode, sibling, computed]));
        cursor = Math.floor(cursor / 2);
    }
    void abi;
    return computed === root;
}

test("V3 commits exactly the centered-five 21,258-parameter actor and 266 neuron blocks", () => {
    const artifact = model(); const binding = buildModelBinding(artifact);
    assert.equal(artifact.parameterCount, PARAMETER_COUNT);
    assert.deepEqual(artifact.architecture, [26, 128, 128, 10]);
    assert.equal(binding.blocks.length, 266);
    assert.match(binding.modelBindingHash, /^0x[0-9a-f]{64}$/);
});

test("V3 inference binds five tanh coordinates and their deterministic centered lift", () => {
    const trace = buildInferenceTrace(model(), Array.from({ length: 26 }, (_, i) => (i - 13) / 20));
    assert.equal(trace.layerOutputs[2].length, 10);
    assert.equal(trace.rawAction.length, 5);
    assert.equal(trace.centeredAction.length, 5);
    assert.deepEqual(trace.centeredAction, centeredAction(trace.rawAction));
    const rawSum = trace.rawAction.reduce((sum, value) => sum + value, 0n);
    trace.centeredAction.forEach((value, index) => {
        assert.equal(value, require("../script/lib/canonical-fixed-actor").roundDiv(
            5n * trace.rawAction[index] - rawSum, 5n));
    });
});

test("canonical V3 inference hash changes for model, action, weight, candidate and epoch tampering", () => {
    const h = value => ethers.id(value);
    const base = { canonicalModelCommitment: h("model"), modelBindingHash: h("binding"),
        observationHash: h("observation"), layerOutputHashes: [h("l0"), h("l1"), h("l2")],
        rawActionHash: h("raw"), centeredActionHash: h("centered"), currentWeightHash: h("current"),
        projectedWeightHash: h("projected"), acceptedWeightHash: h("accepted"),
        holdExpectedScore: 10n, proposedExpectedScore: 11n, maximumDegradation: 1n,
        accepted: true, candidateSnapshotRoot: h("candidates"), routeEpoch: 10 };
    const original = canonicalInferenceHash(base);
    for (const [field, value] of [
        ["canonicalModelCommitment", h("other-model")], ["rawActionHash", h("other-action")],
        ["projectedWeightHash", h("other-weight")], ["candidateSnapshotRoot", h("other-candidates")],
        ["routeEpoch", 11],
    ]) assert.notEqual(canonicalInferenceHash({ ...base, [field]: value }), original, field);
});

test("V3 candidate and DA roots are ordered, deterministic and tamper evident", () => {
    const adapter = ethers.id("adapter");
    const candidates = [{ relayId: ethers.id("relay"), adapterId: adapter, securityBps: 9000,
        latencyMs: 200, costGwei: 20, loadBps: 3000, reliabilityBps: 9700,
        metricEpoch: 8, eligible: true }];
    const metadata = { substrateAdapterId: adapter, version: 3, sourceChainId: 1,
        destinationChainId: 2, validFrom: 1, validUntil: 100, maximumStaleness: 5 };
    const first = candidateSnapshotRoot(candidates, metadata).root;
    assert.notEqual(candidateSnapshotRoot([{ ...candidates[0], latencyMs: 201 }], metadata).root, first);
    const m = model(); const trace = buildInferenceTrace(m, Array(26).fill(0));
    const decision = { currentWeights: [20n,28n,28n,12n,12n].map(v => v * 1_000_000_000n),
        projectedWeights: [20n,28n,28n,12n,12n].map(v => v * 1_000_000_000n),
        acceptedWeights: [20n,28n,28n,12n,12n].map(v => v * 1_000_000_000n),
        candidateSnapshotRoot: first };
    const artifact = buildAvailabilityArtifact(m, trace, decision);
    for (const index of [0, Math.floor(artifact.chunkCount / 2), artifact.chunkCount - 1]) {
        assert.equal(verifyDa(artifact.challenge(index), artifact.root), true);
    }
    const challenged = artifact.challenge(0); const bytes = Buffer.from(challenged.chunk.slice(2), "hex");
    bytes[0] ^= 1; assert.equal(verifyDa({ ...challenged, chunk: `0x${bytes.toString("hex")}` }, artifact.root), false);
});
