const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ethers } = require("ethers");
const {
    createStageLogger,
    messageCorrelationKey,
    readJsonLines,
    safeToken
} = require("../script/lib/pipeline-stage-log");

test("stage logger writes parseable append-only JSONL", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "charon-stage-log-"));
    try {
        const logger = createStageLogger("prover/test", directory, "trial 1");
        logger.write("proof_started", { batchId: "batch-1" });
        logger.write("proof_completed", { batchId: "batch-1", durationMs: 42 });
        const events = readJsonLines(logger.file);
        assert.equal(events.length, 2);
        assert.equal(events[0].runId, "trial_1");
        assert.equal(events[1].durationMs, 42);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("pipeline correlation uses nonce plus payload hash", () => {
    const data = ethers.toUtf8Bytes("payload");
    assert.equal(messageCorrelationKey(data, 7), messageCorrelationKey(data, 7n));
    assert.notEqual(messageCorrelationKey(data, 7), messageCorrelationKey(data, 8));
});

test("unsafe identifiers become filesystem-safe tokens", () => {
    assert.equal(safeToken("trial 1/a"), "trial_1_a");
});
