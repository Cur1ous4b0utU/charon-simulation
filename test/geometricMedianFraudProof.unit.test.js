"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    DISTANCE_FLOOR,
    MODEL_SIZE, NUM_BLOCKS, NUM_WORKERS, WEIGHT_SCALE,
    buildMerkleTree, distanceTrace, integerSqrt, inverseDistanceWeight,
    merklePath, roundedFedAvg, roundedWeightedCoordinate,
} = require("../script/lib/geometric-median-fraud-proof");
const fs = require("fs");
const path = require("path");

test("fixed-point deployment shape matches the frozen V2.9 federation tensor", () => {
    assert.equal(NUM_WORKERS, 30);
    assert.equal(MODEL_SIZE, 62218);
    assert.equal(NUM_BLOCKS, 3889);
    assert.ok(MODEL_SIZE <= 2 ** 16);
});

test("integer square root and inverse-distance floor relations are exact", () => {
    for (const value of [0n, 1n, 2n, 15n, 16n, 17n, 123456789012345n]) {
        const root = integerSqrt(value);
        assert.ok(root * root <= value);
        assert.ok((root + 1n) * (root + 1n) > value);
        const result = inverseDistanceWeight(value);
        const denominator = result.distance < DISTANCE_FLOOR ? DISTANCE_FLOOR : result.distance;
        assert.ok(result.inverseWeight * denominator <= WEIGHT_SCALE);
        assert.ok((result.inverseWeight + 1n) * denominator > WEIGHT_SCALE);
    }
});

test("rounding rules match the initial and Weiszfeld circuits", () => {
    assert.equal(roundedFedAvg(Array.from({ length: 30 }, () => 100)), 100n);
    assert.equal(roundedFedAvg([...Array(15).fill(100), ...Array(15).fill(101)]), 101n);
    assert.equal(roundedWeightedCoordinate(
        Array.from({ length: 30 }, (_, index) => 100 + index), Array(30).fill(1n),
    ), 115n);
});

test("distance trace covers the padded final block without adding a coordinate", () => {
    const worker = new Uint32Array(MODEL_SIZE);
    const iterate = new Uint32Array(MODEL_SIZE);
    worker.fill(7);
    iterate.fill(5);
    const trace = distanceTrace(worker, iterate);
    assert.equal(trace.length, NUM_BLOCKS + 1);
    assert.equal(trace.at(-1), BigInt(MODEL_SIZE * 4));
    assert.equal(trace.at(-1) - trace.at(-2), BigInt((MODEL_SIZE % 16) * 4));
});

test("distance-transition circuit anchors the first prefix state at zero", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "circuits", "geometric_median_distance.circom"), "utf8");
    assert.match(source, /component firstBlock = IsZero\(\);/);
    assert.match(source, /firstBlock\.in <== challengedBlock;/);
    assert.match(source, /priorAccumulator \* firstBlock\.out === 0;/);
});

test("Merkle authentication paths reconstruct their root", () => {
    const hash = ([left, right]) => (BigInt(left) * 19n + BigInt(right) * 37n + 11n) % 1000003n;
    const tree = buildMerkleTree([1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n], 3, hash);
    const path = merklePath(tree, 5);
    let state = 6n;
    for (let level = 0; level < path.elements.length; level += 1) {
        state = path.bits[level] ? hash([path.elements[level], state]) : hash([state, path.elements[level]]);
    }
    assert.equal(state, tree.root);
});
