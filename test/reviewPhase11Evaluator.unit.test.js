"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { relayDisagreement, bootstrapTwoWay, mergeJsonLineCheckpoints }
    = require("../script/evaluate_review_phase11_final_statistics");

test("Phase 11 relay disagreement is an exact paired sequence fraction", () => {
    assert.equal(relayDisagreement(["a", "b", "c", "d"], ["a", "x", "c", "y"]), 0.5);
    assert.throws(() => relayDisagreement(["a"], ["a", "b"]), /unequal lengths/);
});

test("Phase 11 two-way bootstrap preserves a fully crossed constant contrast", () => {
    const rows = [];
    for (const actor_seed of [1, 2]) for (const workload_seed of [11, 12]) {
        for (const policy of ["left", "right"]) rows.push({ policy, actor_seed, workload_seed,
            schedule: "s", profile: "p", constrainedUtility: policy === "left" ? 1.25 : 1 });
    }
    const result = bootstrapTwoWay(rows, [1, 2], [11, 12], "left", "right", .95, 200, "unit");
    assert.equal(result.estimate, 0.25);
    assert.equal(result.lower, 0.25);
    assert.equal(result.upper, 0.25);
});

test("Phase 11 shard merge is deterministic, resumable, and rejects conflicting rows", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "charon-phase11-merge-"));
    try {
        const target = path.join(directory, "canonical.jsonl");
        const first = path.join(directory, "first.jsonl");
        const second = path.join(directory, "second.jsonl");
        fs.writeFileSync(target, '{"key":"b","value":2}\n');
        fs.writeFileSync(first, '{"key":"a","value":1}\n{"key":"b","value":2}\n');
        fs.writeFileSync(second, '{"key":"c","value":3}\n');
        const rows = mergeJsonLineCheckpoints(target, [first, second]);
        assert.deepEqual(rows.map(row => row.key), ["a", "b", "c"]);
        assert.equal(fs.readFileSync(target, "utf8"),
            '{"key":"a","value":1}\n{"key":"b","value":2}\n{"key":"c","value":3}\n');
        fs.writeFileSync(second, '{"key":"b","value":999}\n');
        assert.throws(() => mergeJsonLineCheckpoints(target, [second]), /Conflicting checkpoint row/);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
