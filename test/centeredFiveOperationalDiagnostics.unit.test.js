"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateLayout, deterministicChunk, merkleLayers, merkleProof, verifyProof } =
    require("../script/audit_centered_five_trace_operations");
const { replayComposition, summarize } = require("../script/audit_centered_five_frl_state");
const { SACResidualAgentV28 } = require("../script/SACResidualAgentV28");

test("centered-five trace layout covers the exact 62,732-parameter profile", () => {
    const layout = calculateLayout({ numWorkers: 30, iterations: 10, numBlocks: 3921,
        jointVector: { modelSize: 62732 } }, { coordinateBytes: 4, distanceAccumulatorBytes: 16,
        distanceBytes: 16, inverseWeightBytes: 8, commitmentBytes: 32, chunkBytes: 65536 });
    assert.equal(layout.sections[0].bytes, 30 * 62732 * 4);
    assert.ok(layout.totalBytes > 29_000_000);
    assert.equal(layout.chunks, Math.ceil(layout.totalBytes / 65536));
});

test("DA chunk proof authenticates and rejects a mutated chunk", () => {
    const chunks = Array.from({ length: 5 }, (_, index) => deterministicChunk("test", index, 128));
    const layers = merkleLayers(chunks.map(chunk => require("crypto").createHash("sha256").update(chunk).digest()));
    const root = layers[layers.length - 1][0]; const proof = merkleProof(layers, 3);
    const hash = value => require("crypto").createHash("sha256").update(value).digest();
    assert.equal(verifyProof(hash(chunks[3]), 3, proof, root), true);
    chunks[3][0] ^= 1;
    assert.equal(verifyProof(hash(chunks[3]), 3, proof, root), false);
});

test("persistent uniform replay is 95 percent stale at round 20", () => {
    const result = replayComposition(300, 285, 20, 15);
    assert.equal(result.staleFraction, 0.95);
    assert.equal(result.expectedAgeRounds, 9.5);
    assert.equal(result.maximumAgeRounds, 19);
});

test("dispersion summary is finite and sample based", () => {
    const result = summarize([1, 2, 3]);
    assert.equal(result.mean, 2);
    assert.equal(result.sampleStandardDeviation, 1);
});

test("agent reports replay model staleness and deterministic critic probe", () => {
    const agent = new SACResidualAgentV28({ stateSize: 3, actionDimension: 2,
        actorHiddenUnits: [4], criticHiddenUnits: [4], batchSize: 2, warmupTransitions: 2, seed: "probe-test" });
    const item = { state: [0.1, -0.2, 0.3], residualAction: [0.2, -0.1], reward: 0.4,
        nextState: [0.11, -0.18, 0.29], done: false, sourceRound: 1, sourceModelVersion: 0 };
    try {
        agent.remember(item); agent.remember({ ...item, sourceRound: 2, sourceModelVersion: 1 });
        const replay = agent.replayAgeDiagnostics(2, 2);
        assert.equal(replay.staleRoundFraction, 0.5);
        assert.equal(replay.staleModelFraction, 1);
        const probe = agent.criticProbe([item]);
        assert.ok(Number.isFinite(probe.meanMse));
    } finally { agent.dispose(); }
});
