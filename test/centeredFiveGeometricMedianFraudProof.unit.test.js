"use strict";

const assert = require("node:assert/strict");
const path = require("path");
const { spawnSync } = require("child_process");
const test = require("node:test");
const {
    loadProfile, renderSources, validateSourceGate,
} = require("../circuits/centered-five-geometric-median-sources");

const ROOT = path.resolve(__dirname, "..");

test("centered-five Scenario 3 profile binds the exact actor and twin-critic joint vector", () => {
    const profile = loadProfile();
    assert.deepEqual(profile.jointVector.ordering, ["actor", "q1Online", "q2Online"]);
    assert.equal(profile.jointVector.actorParameters, 21258);
    assert.equal(profile.jointVector.q1OnlineParameters, 20737);
    assert.equal(profile.jointVector.q2OnlineParameters, 20737);
    assert.equal(profile.jointVector.modelSize, 62732);
    assert.equal(profile.numBlocks, 3921);
    assert.equal(profile.modelTreeDepth, 16);
    assert.equal(profile.traceTreeDepth, 12);
    assert.equal(profile.iterations, 10);
});

test("centered-five generated circuits use an artifact namespace disjoint from historical artifacts", () => {
    const profile = loadProfile();
    const rendered = renderSources(profile);
    assert.equal(Object.keys(rendered).length, 4);
    for (const [name, source] of Object.entries(rendered)) {
        assert.match(name, /^centered_five_geometric_median_/);
        assert.doesNotMatch(name, /^geometric_median_/);
        assert.match(source, new RegExp(profile.profileId));
    }
    assert.match(rendered.centered_five_geometric_median_initial, /var MODEL_SIZE = 62732;/);
    assert.match(rendered.centered_five_geometric_median_distance, /var MODEL_SIZE = 62732;/);
    assert.match(rendered.centered_five_geometric_median_distance, /var NUM_BLOCKS = 3921;/);
    assert.match(rendered.centered_five_geometric_median_inverse, /var NUM_BLOCKS = 3921;/);
    assert.match(rendered.centered_five_geometric_median_coordinate, /var MODEL_SIZE = 62732;/);
});

test("centered-five Scenario 3 source is authorized only by the passed canonical development gate", () => {
    const { gate, actor } = validateSourceGate();
    assert.equal(gate.canonical, true);
    assert.equal(gate.runtimeArchitecture.aggregation, "geometric_median_actor_q1_q2_online_parameters");
    assert.equal(gate.decision, "ADVANCE_TO_CENTERED_FIVE_GEOMETRIC_MEDIAN_ENSEMBLE_REVIEW");
    assert.equal(actor.actorParameterCount, 21258);
    assert.equal(actor.criticParameterCountEach, 20737);
});

test("centered-five Scenario 3 preflight reports the exact rebuild shape without requiring artifacts", () => {
    const result = spawnSync(process.execPath, [
        "script/run_centered_five_geometric_median_fraud_benchmark.js",
        "--repetitions", "1", "--warmup", "0", "--run-id", "centered-five-scenario3-unit-preflight",
    ], { cwd: ROOT, encoding: "utf8", timeout: 30000 });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /62,732 SAC parameters/);
    assert.match(result.stdout, /actor=21,258, Q1=20,737, Q2=20,737/);
    assert.match(result.stdout, /distance blocks=3921 x 16 coordinates/);
    assert.match(result.stdout, /Preflight only/);
});

test("runtime witness helpers consume the centered-five profile rather than historical constants", () => {
    const profilePath = path.join(ROOT, "configs", "scenario3-centered-five-geometric-median-fraud-proof-v1.json");
    const program = [
        "const m=require('./script/lib/geometric-median-fraud-proof');",
        "const a=new Uint32Array(m.MODEL_SIZE); const b=new Uint32Array(m.MODEL_SIZE);",
        "a.fill(9); b.fill(5); const t=m.distanceTrace(a,b);",
        "console.log(JSON.stringify({profile:m.PROFILE.profileId,size:m.MODEL_SIZE,blocks:m.NUM_BLOCKS,",
        "states:t.length,total:String(t.at(-1)),tail:String(t.at(-1)-t.at(-2))}));",
    ].join("");
    const result = spawnSync(process.execPath, ["-e", program], {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 30000,
        env: { ...process.env, CHARON_GEOMETRIC_MEDIAN_FRAUD_PROFILE: profilePath },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
        profile: "centered-five-geometric-median-fraud-proof-v1",
        size: 62732,
        blocks: 3921,
        states: 3922,
        total: String(62732 * 16),
        tail: String((62732 % 16) * 16),
    });
});
