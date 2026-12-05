"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    CHUNK_SIZE, buildAvailabilityArtifact, verifyChunk,
} = require("../script/lib/inference-data-availability");

function fixture() {
    const model = { modelCommitmentSha256: "1".repeat(64),
        flatParameters: Array.from({ length: 900 }, (_, index) => String(index - 450)) };
    const trace = { observation: Array(26).fill(1n),
        layerOutputs: [Array(128).fill(2n), Array(128).fill(3n), Array(8).fill(4n)],
        action: Array(4).fill(5n) };
    return buildAvailabilityArtifact(model, trace);
}

test("availability artifact is deterministically chunked and every ordered proof verifies", () => {
    const first = fixture(); const second = fixture();
    assert.equal(first.root, second.root);
    assert.equal(first.artifactHash, second.artifactHash);
    assert.ok(first.chunkCount > 2);
    assert.equal(first.chunkCount, Math.ceil(first.byteLength / CHUNK_SIZE));
    for (const index of [0, Math.floor(first.chunkCount / 2), first.chunkCount - 1]) {
        const challenge = first.challenge(index);
        assert.equal(verifyChunk(index, challenge.chunk, challenge.proof, first.root), true);
    }
});

test("chunk substitution, wrong index and wrong proof fail closed", () => {
    const artifact = fixture(); const challenge = artifact.challenge(1);
    const bytes = Buffer.from(challenge.chunk.slice(2), "hex"); bytes[0] ^= 1;
    assert.equal(verifyChunk(1, `0x${bytes.toString("hex")}`, challenge.proof, artifact.root), false);
    assert.equal(verifyChunk(2, challenge.chunk, challenge.proof, artifact.root), false);
    const proof = [...challenge.proof]; proof[0] = "0x" + "00".repeat(32);
    assert.equal(verifyChunk(1, challenge.chunk, proof, artifact.root), false);
});
