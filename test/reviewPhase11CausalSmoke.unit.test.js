"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { buildHistoricalShortlist, validateProtocol }
    = require("../script/smoke_review_phase11_causal_comparators");

const ROOT = path.resolve(__dirname, "..");
const read = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));

test("Phase 11 finite MPC primary comparator retains its exact 38-target provenance", () => {
    const config = read(path.join(ROOT, "configs", "review-phase11-final-statistical-expansion-v1.json"));
    const phase3 = read(path.resolve(ROOT, config.sourceBindings.causalConfig.file));
    const gate = read(path.resolve(ROOT, phase3.sourceFiniteGate));
    const shortlist = buildHistoricalShortlist(phase3, gate);
    assert.equal(shortlist.length, 38);
    assert.doesNotThrow(() => validateProtocol(config, phase3, gate, shortlist));
});

test("Phase 11 refuses to move objective-matched search back into the causal GO/NO-GO slot", () => {
    const config = read(path.join(ROOT, "configs", "review-phase11-final-statistical-expansion-v1.json"));
    const phase3 = read(path.resolve(ROOT, config.sourceBindings.causalConfig.file));
    const gate = read(path.resolve(ROOT, phase3.sourceFiniteGate));
    const shortlist = buildHistoricalShortlist(phase3, gate);
    config.comparators.causalPrimary.id = "objective_equal_transitions";
    assert.throws(() => validateProtocol(config, phase3, gate, shortlist), /hierarchy/);
});
