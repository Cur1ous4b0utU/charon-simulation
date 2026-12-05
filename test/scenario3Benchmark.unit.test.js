const test = require("node:test");
const assert = require("node:assert/strict");
const {
    VDF_MODULUS,
    bootstrapMeanCi,
    inputCommitment,
    makeFedAvgInput,
    modPow,
    parseArgs,
    summarize,
} = require("../script/lib/scenario3-benchmark");

test("Scenario 3 input generation is reproducible and computes integer FedAvg", () => {
    const first = makeFedAvgInput("seed-1", 7);
    const second = makeFedAvgInput("seed-1", 7);
    const different = makeFedAvgInput("seed-2", 7);
    assert.equal(inputCommitment(first), inputCommitment(second));
    assert.notEqual(inputCommitment(first), inputCommitment(different));
    const expected = Math.floor(first.workerWeights.reduce((sum, worker) => sum + worker[0], 0) / first.workerWeights.length);
    assert.equal(first.globalWeights[0], expected);
});

test("modPow matches small known values and the configured modulus", () => {
    assert.equal(modPow(4n, 13n, 497n), 445n);
    const result = modPow(12345n, 1000n, VDF_MODULUS);
    assert.ok(result >= 0n && result < VDF_MODULUS);
});

test("Scenario 3 CLI is fail-closed for invalid and unknown arguments", () => {
    const parsed = parseArgs(["--run", "--repetitions", "3", "--warmup", "0", "--vdf-delay", "512", "--run-id", "smoke"]);
    assert.equal(parsed.repetitions, 3);
    assert.equal(parsed.vdfDelay, 512);
    assert.throws(() => parseArgs(["--repetitions", "0"]), /positive integer/);
    assert.throws(() => parseArgs(["--vdf-delay", "0"]), /vdf-delay/);
    assert.throws(() => parseArgs(["--unknown"]), /Unknown argument/);
});

test("summary uses sample standard deviation", () => {
    const result = summarize([1, 2, 3]);
    assert.equal(result.mean, 2);
    assert.equal(result.median, 2);
    assert.equal(result.sampleStandardDeviation, 1);
});

test("bootstrap confidence interval is deterministic", () => {
    const first = bootstrapMeanCi([1, 2, 3, 4], 1000, "fixed-seed");
    const second = bootstrapMeanCi([1, 2, 3, 4], 1000, "fixed-seed");
    assert.deepEqual(first, second);
    assert.ok(first[0] <= 2.5 && first[1] >= 2.5);
});
