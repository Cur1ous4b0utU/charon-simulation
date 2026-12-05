const test = require("node:test");
const assert = require("node:assert/strict");
const { ethers } = require("ethers");
const {
    sanitizeRpcUrl,
    correlationKey,
    toCsv,
    parseJsonText,
    parsePositiveInteger
} = require("../script/lib/e2e-evidence");

test("public RPC credentials and paths are redacted", () => {
    assert.equal(
        sanitizeRpcUrl("https://example-rpc.invalid/v2/secret-token?key=also-secret"),
        "https://example-rpc.invalid/<redacted>"
    );
    assert.equal(sanitizeRpcUrl("http://127.0.0.1:8545"), "http://127.0.0.1:8545");
});

test("correlation key accepts nonce zero and binds data", () => {
    const first = correlationKey(ethers.toUtf8Bytes("message-a"), 0);
    const repeat = correlationKey(ethers.toUtf8Bytes("message-a"), 0n);
    const different = correlationKey(ethers.toUtf8Bytes("message-b"), 0);
    assert.equal(first, repeat);
    assert.notEqual(first, different);
    assert.match(first, /^0:0x[0-9a-f]{64}$/);
});

test("CSV output escapes commas and quotes", () => {
    const csv = toCsv([{ id: 1, note: 'a,"b"' }], ["id", "note"]);
    assert.equal(csv, 'id,note\n1,"a,""b"""\n');
});

test("positive integer CLI validation fails closed", () => {
    assert.equal(parsePositiveInteger("3", "count", 1, 20), 3);
    assert.throws(() => parsePositiveInteger("0", "count", 1, 20));
    assert.throws(() => parsePositiveInteger("1.5", "count", 1, 20));
    assert.throws(() => parsePositiveInteger("21", "count", 1, 20));
});

test("PowerShell UTF-8 BOM JSON is accepted", () => {
    assert.deepEqual(parseJsonText('\uFEFF{"runId":"pilot"}'), { runId: "pilot" });
});
