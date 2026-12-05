"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { modularExponentiation, repeatedSquaringWorkload } = require("../script/lib/sequentialWork");

test("modular exponentiation matches the verifier relation", () => {
    assert.equal(modularExponentiation(7n, 5n, 97n), 26n);
});

test("legacy repeated-squaring workload is not silently treated as the verifier relation", () => {
    assert.notEqual(repeatedSquaringWorkload(7n, 5, 97n), modularExponentiation(7n, 5n, 97n));
});
