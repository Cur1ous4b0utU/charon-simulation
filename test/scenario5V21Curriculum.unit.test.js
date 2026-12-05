"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createCurriculum, episodeAt, applyRegime, actionEntropy, jensenShannon, REGIMES } = require("../script/lib/scenario5-v21-curriculum");
const { encodeControllerStateV2 } = require("../script/lib/controller-v2");

const config = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "configs", "protocol-v2.1-development-candidate.json"), "utf8"));
const curriculumConfig = config.trainingCurriculum;

function request() {
    return { step: 1, arrivalTimeMs: 0, relays: Array.from({ length: 10 }, (_, index) => ({
        name: `RC${index + 1}`, active: true, telemetryAvailable: true, telemetryStale: false,
        security: 0.99 - index * 0.001, latencyMs: 100 + index, load: 0.2,
        gasGwei: 10 + index, reliability: 0.99, capacity: 10,
    })) };
}

test("V2.1 curriculum is deterministic, exact and block-balanced", () => {
    const left = createCurriculum({ seed: 1, steps: 2700, config: curriculumConfig });
    const right = createCurriculum({ seed: 1, steps: 2700, config: curriculumConfig });
    const other = createCurriculum({ seed: 2, steps: 2700, config: curriculumConfig });
    assert.deepEqual(left, right);
    assert.notDeepEqual(left.episodes, other.episodes);
    assert.equal(left.blocks, 3);
    assert.equal(left.episodes[0].onsetStep, 1);
    assert.equal(left.episodes.at(-1).endStep, 2700);
    for (let block = 1; block <= 3; block++) {
        const episodes = left.episodes.filter(row => row.block === block);
        assert.equal(episodes.length, 12);
        assert.deepEqual(episodes.filter(row => row.regimeLabel !== "nominal_recovery")
            .map(row => row.regimeLabel).sort(), [...REGIMES].sort());
        assert.equal(episodes.filter(row => row.regimeLabel === "nominal_recovery").length, 6);
    }
    for (let step = 1; step <= 2700; step++) assert.ok(episodeAt(left, step));
});

test("V2.1 curriculum applies all registered independent disturbance families", () => {
    const curriculum = createCurriculum({ seed: 3, steps: 2700, config: curriculumConfig });
    for (const regime of REGIMES) {
        const episode = curriculum.episodes.find(row => row.regimeLabel === regime);
        const before = request(); const after = applyRegime(before, episode);
        assert.equal(after.regimeLabel, regime);
        assert.notDeepEqual(after.relays, before.relays);
        assert.deepEqual(before, request(), "application must not mutate its input");
    }
});

test("regime label is diagnostic metadata and is not appended to the 15D observation", () => {
    const base = request();
    const common = { weights: [20, 20, 20, 20, 20], nextAvailableAt: {}, laggedServiceCapacity: 150,
        normalization: config.normalization, telemetryStalenessMs: config.telemetryStalenessMs };
    const a = encodeControllerStateV2({ request: { ...base, regimeLabel: "latency" }, ...common }).state;
    const b = encodeControllerStateV2({ request: { ...base, regimeLabel: "security" }, ...common }).state;
    assert.equal(a.length, 15);
    assert.deepEqual(a, b);
});

test("action entropy and Jensen-Shannon diagnostics are finite and discriminative", () => {
    assert.equal(actionEntropy([10, 0, 0, 0, 0]), 0);
    assert.ok(actionEntropy([2, 2, 2, 2, 2]) > 1.6);
    assert.equal(jensenShannon([1, 1, 1, 1, 1], [1, 1, 1, 1, 1]), 0);
    assert.ok(jensenShannon([10, 0, 0, 0, 0], [0, 10, 0, 0, 0]) > 0.69);
});
