const test = require("node:test");
const assert = require("node:assert/strict");
const {
    computeChallengeBinding,
    computeStatementHash,
    makeMetricsWitness,
    statementNeedle,
} = require("../script/lib/integrated-fast-loop");

test("integrated statement changes with challenge, metrics, and sample commitment", () => {
    const challenge = computeChallengeBinding({
        chainId: 31337,
        registryAddress: "0x0000000000000000000000000000000000000001",
        watchtower: "0x0000000000000000000000000000000000000002",
        relayId: `0x${"11".repeat(32)}`,
        nonce: 1,
        epoch: 2,
    });
    const first = computeStatementHash({
        challengeBinding: challenge,
        latency: 100,
        load: 2000,
        cost: 10,
        successRate: 9900,
        sampleCommitment: 123,
    });
    const second = computeStatementHash({
        challengeBinding: challenge,
        latency: 101,
        load: 2000,
        cost: 10,
        successRate: 9900,
        sampleCommitment: 123,
    });
    assert.notEqual(first, second);
    assert.equal(statementNeedle(first).length, 64);
});

test("metrics witness computes integer means and a deterministic private-sample commitment", async () => {
    const challengeBinding = `0x${"22".repeat(32)}`;
    const relayId = `0x${"33".repeat(32)}`;
    const samples = Array.from({ length: 8 }, (_, index) => [
        1000 + index,
        20 + index,
        100 + index,
        9900 - index,
    ]);
    const first = await makeMetricsWitness({
        challengeBinding, relayId, epoch: 1, samples, salt: 42,
    });
    const second = await makeMetricsWitness({
        challengeBinding, relayId, epoch: 1, samples, salt: 42,
    });
    assert.deepEqual(first.reported, { load: 1003, cost: 23, latency: 103, successRate: 9896 });
    assert.equal(first.sampleCommitment, second.sampleCommitment);
    assert.equal(first.input.sampleCommitment, first.sampleCommitment);
});
