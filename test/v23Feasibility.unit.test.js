"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { buildAuditWorkload, simulateStaticWeights } = require("../script/lib/scenario1-v2-audit");
const {
    simulateStaticPreference,
    simulateTopKPolicy,
    simulateWeightSchedule,
    projectBoundedSimplex,
} = require("../script/lib/v23-feasibility");

const ROOT = path.join(__dirname, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "protocol-v2.2-development-candidate.json"), "utf8"));
const protocol = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "v23-feasibility-audit.json"), "utf8"));
const acheronProfiles = JSON.parse(fs.readFileSync(
    path.join(ROOT, "configs", "acheron-paper-routing-profiles.json"), "utf8"
));

test("ACHERON paper profiles preserve both reported priorities and disclose the residual assumption", () => {
    assert.deepEqual(acheronProfiles.objectiveOrder, ["security", "latency", "cost", "load", "reliability"]);
    assert.match(acheronProfiles.source.residualWeightAssumption, /does not report/i);
    assert.equal(acheronProfiles.profiles.length, 3);
    const security = acheronProfiles.profiles.find(profile => profile.key === "acheron_paper_security_priority");
    const cost = acheronProfiles.profiles.find(profile => profile.key === "acheron_paper_cost_priority");
    const tuned = acheronProfiles.profiles.find(profile => profile.key === "acheron_dev_tuned");
    assert.deepEqual(security.weights, [70, 7.5, 7.5, 7.5, 7.5]);
    assert.deepEqual(cost.weights, [7.5, 7.5, 70, 7.5, 7.5]);
    assert.deepEqual(tuned.weights, config.baselines.acheronWeights);
    for (const profile of acheronProfiles.profiles) {
        assert.equal(profile.weights.reduce((sum, value) => sum + value, 0), 100);
    }
});

test("V2.3 feasibility protocol keeps validation and final seeds outside development", () => {
    assert.equal(new Set(protocol.allowedSeeds).size, 20);
    assert.ok(protocol.allowedSeeds.every(seed => seed >= 21 && seed <= 40));
    assert.ok(protocol.reservedValidationSeeds.every(seed => !protocol.allowedSeeds.includes(seed)));
    assert.ok(protocol.blockedFinalSeeds.every(seed => !protocol.allowedSeeds.includes(seed)));
    for (const context of Object.values(protocol.contexts)) {
        assert.equal(context.evaluationUtilityWeights.reduce((sum, value) => sum + value, 0), 100);
    }
});

test("relay-aware top-1 exactly reproduces tuned ACHERON routing", () => {
    const workload = buildAuditWorkload(config, 21, 80, "reliability");
    const weights = config.baselines.acheronWeights;
    const acheron = simulateStaticWeights(workload, weights, config);
    const top1 = simulateTopKPolicy({ workload, config, k: 1, baseWeights: weights });
    assert.equal(top1.meanReward, acheron.meanReward);
    assert.equal(top1.successRate, acheron.successRate);
    assert.equal(top1.unservedRate, acheron.unservedRate);
    assert.deepEqual(top1.trace.map(row => row.attemptedRelay ?? "UNSERVED"), acheron.relaySequence);
});

test("external preference changes evaluation but not the immutable workload", () => {
    const workload = buildAuditWorkload(config, 22, 60, "nominal");
    const before = JSON.stringify(workload);
    const weights = config.baselines.acheronWeights;
    const nominal = simulateStaticPreference(workload, weights, protocol.contexts.nominal.evaluationUtilityWeights, config);
    const security = simulateStaticPreference(workload, weights, protocol.contexts.security_critical.evaluationUtilityWeights, config);
    assert.equal(JSON.stringify(workload), before);
    assert.deepEqual(nominal.trace.map(row => row.attemptedRelay), security.trace.map(row => row.attemptedRelay));
    assert.notEqual(nominal.meanReward, security.meanReward);
});

test("one-request delayed schedule activates only after the shifted request", () => {
    const workload = buildAuditWorkload(config, 23, 12, "nominal");
    const nominal = [20, 20, 20, 20, 20];
    const emergency = [12, 36, 16, 12, 24];
    const observed = [];
    simulateWeightSchedule({
        workload, config,
        routingWeightsAt: index => { const weights = index >= 7 ? emergency : nominal; observed.push(weights); return weights; },
        evaluationWeightsAt: () => nominal,
    });
    assert.equal(observed[6], nominal);
    assert.equal(observed[7], emergency);
});

test("continuous SLA projection satisfies the declared bounded simplex", () => {
    for (const context of Object.values(protocol.contexts)) {
        const projected = projectBoundedSimplex(context.evaluationUtilityWeights,
            protocol.weightSpace.min, protocol.weightSpace.max, protocol.weightSpace.total);
        assert.ok(projected.every(value => value >= protocol.weightSpace.min - 1e-9 && value <= protocol.weightSpace.max + 1e-9));
        assert.ok(Math.abs(projected.reduce((sum, value) => sum + value, 0) - protocol.weightSpace.total) < 1e-8);
    }
});
