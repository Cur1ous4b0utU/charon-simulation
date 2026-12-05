"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { loadProtocolConfig } = require("../script/lib/protocol-config");
const { splitConformalUpperQuantile, validateProtocolSources } = require("../script/audit_post_final_safe_gate_ood");

const ROOT = path.resolve(__dirname, "..");
const calibrationFile = path.join(ROOT, "configs", "post-final-centered-five-geometric-safe-gate-calibration-v1.json");
const evaluationFile = path.join(ROOT, "configs", "post-final-centered-five-geometric-safe-gate-conformal-v1.json");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));

describe("centered-five geometric-median safe-gate/OOD protocol", function () {
    it("uses disjoint frozen actor, calibration, and evaluation seed roles", function () {
        const calibration = read(calibrationFile); const evaluation = read(evaluationFile);
        const actor = new Set(calibration.source.algorithmSeeds);
        const stage1 = new Set(calibration.campaign.freshSeeds);
        const stage2 = new Set(evaluation.campaign.freshSeeds);
        assert.deepStrictEqual([...stage1], evaluation.calibration.calibrationSeeds);
        assert.strictEqual([...actor].some(seed => stage1.has(seed) || stage2.has(seed)), false);
        assert.strictEqual([...stage1].some(seed => stage2.has(seed)), false);
        assert.deepStrictEqual([...stage1], [821,822,823,824,825,826,827,828,829,830]);
        assert.deepStrictEqual([...stage2], [831,832,833,834,835,836,837,838,839,840]);
    });

    it("binds every OOD run to the passed canonical centered-five geometric-median ensemble", function () {
        const protocol = read(calibrationFile);
        const resolved = loadProtocolConfig(path.resolve(ROOT, protocol.source.evaluationConfig), ROOT);
        assert.strictEqual(resolved.environment.stateDimension, 26);
        assert.strictEqual(resolved.action.mappingId, "centered_five");
        assert.doesNotThrow(() => validateProtocolSources(protocol, resolved));
    });

    it("uses the finite-sample split-conformal upper order statistic", function () {
        const result = splitConformalUpperQuantile([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20], 0.90);
        assert.strictEqual(result.rank, 19);
        assert.strictEqual(result.value, 19);
        assert.strictEqual(result.finiteSampleCoverage, 19 / 21);
    });
});
