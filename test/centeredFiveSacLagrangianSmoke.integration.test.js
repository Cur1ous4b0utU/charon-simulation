"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");

test("safe-RL smoke checkpoint carries independently trained cost/lambda provenance", { timeout: 30000 }, () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "charon-safe-rl-smoke-"));
    try {
        const result = spawnSync(process.execPath, [
            path.join(ROOT, "script", "train_centered_five_sac_lagrangian.js"),
            "--smoke", "--run", "--output-dir", temporary, "--run-id", "safe-rl-test-smoke",
        ], { cwd: ROOT, encoding: "utf8", timeout: 25000 });
        assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
        const model = JSON.parse(fs.readFileSync(path.join(temporary,
            "algorithm-seed-9961", "frozen-actor.json"), "utf8"));
        const completion = JSON.parse(fs.readFileSync(path.join(temporary,
            "algorithm-seed-9961", "complete.json"), "utf8"));
        assert.equal(model.algorithmSeed, 9961);
        assert.equal(model.empiricalSafeRlComparator.algorithm, "SAC-Lagrangian");
        assert.equal(model.empiricalSafeRlComparator.independentlyTrained, true);
        assert.equal(model.empiricalSafeRlComparator.constraintCostCritics, 2);
        assert.equal(model.empiricalSafeRlComparator.formalSafetyGuarantee, false);
        assert.ok(Number.isFinite(model.empiricalSafeRlComparator.finalLambda));
        assert.equal(model.costCriticParameterCountEach, model.criticParameterCountEach);
        assert.equal(model.baselineMetadata.baselineId, "independent_sac_lagrangian");
        assert.equal(model.baselineMetadata.trainingSemantics,
            "independent_constrained_sac_no_charon_initialization");
        assert.equal(model.baselineMetadata.charonInitializationUsed, false);
        assert.equal(completion.empiricalSafeRlComparator, true);
        assert.equal(completion.baselineId, "independent_sac_lagrangian");
        assert.equal(completion.validationSeedsTouched, false);
        assert.equal(completion.finalSeedsTouched, false);
    } finally {
        fs.rmSync(temporary, { recursive: true, force: true });
    }
});
