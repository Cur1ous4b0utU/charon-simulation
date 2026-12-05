"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { ethers } = require("ethers");
const {
    buildCandidates, buildObservation, scoreCandidate, rankCandidates,
} = require("../script/benchmark_intrinsic_four_local_latency");

const adapterId = ethers.id("CHARON_INTRINSIC_FOUR_V1_HYPERLANE_BASE_TO_ETHEREUM_V1");
const weights = [12_000_000_000n, 31_600_000_000n, 24_500_000_000n,
    12_000_000_000n, 19_900_000_000n];

test("microbenchmark retains the exact three-candidate public profile", () => {
    const candidates = buildCandidates(3, adapterId, 10_000);
    assert.deepEqual(candidates.map(candidate => candidate.latencyMs).sort((a, b) => a - b), [95, 170, 430]);
    assert.deepEqual(candidates.map(candidate => candidate.costGwei).sort((a, b) => a - b), [18, 32, 44]);
    assert.equal(buildObservation(candidates).length, 26);
});

test("local fixed-point scoring reproduces the public router formula", () => {
    const candidates = buildCandidates(3, adapterId, 10_000);
    const byLatency = new Map(candidates.map(candidate => [candidate.latencyMs, candidate]));
    assert.equal(scoreCandidate(byLatency.get(170), weights), 889_558_000n);
    assert.equal(scoreCandidate(byLatency.get(95), weights), 885_122_000n);
    assert.equal(scoreCandidate(byLatency.get(430), weights), 854_017_000n);
    assert.equal(rankCandidates(candidates, weights, 10_000, 30).candidate.latencyMs, 170);
});

test("candidate scaling profiles remain valid and deterministic", () => {
    for (const count of [3, 10, 30, 100]) {
        const left = buildCandidates(count, adapterId, 10_000);
        const right = buildCandidates(count, adapterId, 10_000);
        assert.equal(left.length, count);
        assert.deepEqual(left, right);
        assert.ok(left.every(candidate => candidate.eligible && candidate.metricEpoch <= 10_000));
        assert.doesNotThrow(() => rankCandidates(left, weights, 10_000, 30));
    }
});
