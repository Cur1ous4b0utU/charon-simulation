"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const seedrandom = require("seedrandom");
const { domainSeparatedSeed, canonicalScenario6Seed } = require("../script/lib/experiment-seed");

function fingerprint(seed) {
    const rng = seedrandom(seed);
    return Array.from({ length: 8 }, () => rng());
}

test("Scenario 6 domain separation prevents the observed raw 1/11 collision", () => {
    assert.deepEqual(fingerprint("1"), fingerprint("11"), "dependency regression: raw collision is no longer present");
    const one = canonicalScenario6Seed(1);
    const eleven = canonicalScenario6Seed(11);
    assert.notDeepEqual(fingerprint(one), fingerprint(eleven));
});

test("Scenario 6 preserves every non-colliding legacy stream for reproducibility", () => {
    for (const seed of [1, 2, 10, 12, 20]) assert.equal(canonicalScenario6Seed(seed), String(seed));
});

test("Scenario 6 canonical seeds 1 through 20 have unique streams", () => {
    const signatures = new Set(Array.from({ length: 20 }, (_, i) => fingerprint(canonicalScenario6Seed(i + 1)).join(",")));
    assert.equal(signatures.size, 20);
});
