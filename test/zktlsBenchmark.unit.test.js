"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    DEFAULT_RECLAIM_ADDRESS,
    buildExpectedClaimParams,
    parseArgs,
    validateProofShapeAndBinding,
} = require("../zktls-benchmark/lib/benchmark");

function validProof(options, context) {
    return {
        identifier: `0x${"11".repeat(32)}`,
        claimData: {
            provider: "http",
            parameters: JSON.stringify(buildExpectedClaimParams(options)),
            owner: context.contextAddress,
            timestampS: 1,
            context: JSON.stringify(context),
            identifier: `0x${"11".repeat(32)}`,
            epoch: 1,
        },
        signatures: [`0x${"22".repeat(65)}`],
        witnesses: [],
    };
}

test("ZK-TLS CLI is fail-closed and defaults to non-TEE STWO", () => {
    const options = parseArgs([]);
    assert.equal(options.engine, "stwo");
    assert.equal(options.send, false);
    assert.equal(options.reclaimAddress, DEFAULT_RECLAIM_ADDRESS);
    assert.throws(() => parseArgs(["--send"]), /requires --run/);
    assert.throws(() => parseArgs(["--engine", "tee"]), /stwo or snarkjs/);
    assert.throws(() => parseArgs(["--url", "http:\/\/example.com"]), /HTTPS/);
    assert.throws(() => parseArgs(["--unknown"]), /Unknown argument/);
});

test("proof binding validation accepts only the exact URL, predicate, and context", () => {
    const options = parseArgs(["--count", "1", "--warmup", "0", "--run-id", "smoke"]);
    const expected = buildExpectedClaimParams(options);
    const context = {
        contextAddress: "0x0000000000000000000000000000000000000001",
        contextMessage: "charon-zktls:smoke:measured:1",
    };
    assert.doesNotThrow(() => validateProofShapeAndBinding(validProof(options, context), expected, context));

    const wrongUrl = validProof(options, context);
    const params = JSON.parse(wrongUrl.claimData.parameters);
    params.url = "https://attacker.invalid";
    wrongUrl.claimData.parameters = JSON.stringify(params);
    assert.throws(() => validateProofShapeAndBinding(wrongUrl, expected, context), /do not match/);

    const wrongContext = validProof(options, context);
    wrongContext.claimData.context = JSON.stringify({ ...context, contextMessage: "replay" });
    assert.throws(() => validateProofShapeAndBinding(wrongContext, expected, context), /contextMessage/);
});
