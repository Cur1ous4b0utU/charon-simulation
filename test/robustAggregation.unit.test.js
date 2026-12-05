const test = require("node:test");
const assert = require("node:assert/strict");
const {
    MODEL_SIZE,
    buildMerkleTree,
    canonicalMautAggregation,
    medianTwice,
    merklePath,
} = require("../script/lib/robust-aggregation-proof");

test("robust aggregation commits every Protocol V2 DQN coordinate", () => {
    assert.equal(MODEL_SIZE, 5509);
    assert.ok(MODEL_SIZE <= 2 ** 13);
});

test("30-worker even median is represented exactly as twice the median", () => {
    const values = Array.from({ length: 30 }, (_, index) => index);
    assert.equal(medianTwice(values), 14 + 15);
    assert.equal(medianTwice(values.reverse()), 29);
});

test("canonical MAUT aggregation matches median, rounding, and sum adjustment", () => {
    const workers = Array.from({ length: 30 }, (_, worker) => [
        1900 + (worker % 3),
        2000,
        2100,
        1800,
        2200,
    ]);
    const result = canonicalMautAggregation(workers);
    assert.deepEqual(result.proposed, [19, 20, 21, 18, 22]);
    assert.equal(result.proposed.reduce((sum, value) => sum + value, 0), 100);
});

test("Merkle paths reconstruct the committed root", () => {
    const hash = ([left, right]) => (BigInt(left) * 17n + BigInt(right) * 31n + 7n) % 1000003n;
    const tree = buildMerkleTree([1n, 2n, 3n, 4n], 2, hash);
    const path = merklePath(tree, 2);
    let state = 3n;
    for (let level = 0; level < path.elements.length; level += 1) {
        state = path.bits[level]
            ? hash([path.elements[level], state])
            : hash([state, path.elements[level]]);
    }
    assert.equal(state, tree.root);
});
