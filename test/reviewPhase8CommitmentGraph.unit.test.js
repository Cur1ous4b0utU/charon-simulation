"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { fixedPointGeometricMedianSigned, paddedVector, vectorBlockRoot } =
    require("../script/lib/review-phase8-commitment-graph");

test("signed fixed geometric median preserves negative values and ties-away initialization", () => {
    const workers = [BigInt64Array.from([-5n, 2n]), BigInt64Array.from([-4n, 4n]),
        BigInt64Array.from([-3n, 6n])];
    const result = fixedPointGeometricMedianSigned(workers, { iterations: 2, blockSize: 2 });
    assert.equal(result.iterates.length, 3);
    assert.ok(result.iterates[2][0] < 0n);
    assert.ok(result.iterates[2][1] > 0n);
});

test("padding is committed, zero-only, and excluded from live vector coordinates", () => {
    const live = BigInt64Array.from([1n, -2n, 3n]);
    const padded = paddedVector(live, 4);
    const valid = vectorBlockRoot(padded, { liveParameters: 3, allocatedSlots: 4, blockSize: 2, blockCount: 2 });
    assert.equal(valid.paddingCoordinates, 1);
    const mutated = BigInt64Array.from(padded); mutated[3] = 9n;
    assert.throws(() => vectorBlockRoot(mutated,
        { liveParameters: 3, allocatedSlots: 4, blockSize: 2, blockCount: 2 }), /padding/);
});
