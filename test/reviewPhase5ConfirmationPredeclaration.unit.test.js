"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const config = read("configs/review-phase5-robust-aggregation-confirmation-v1.json");
const pilot = read("configs/review-phase5-robust-aggregation-v1.json");

test("confirmation is bound to the frozen Phase-5 pilot protocol", () => {
    const pilotBytes = fs.readFileSync(path.join(root, config.sourcePilotConfig));
    assert.equal(crypto.createHash("sha256").update(pilotBytes).digest("hex"),
        config.sourcePilotConfigSha256);
    assert.deepEqual(config.frozenCampaign.operators, pilot.operators.map(row => row.id));
    assert.deepEqual(config.frozenCampaign.attacks, pilot.campaign.attacks.map(row => row.id));
    assert.deepEqual(config.frozenCampaign.corruptionSweep, pilot.campaign.maliciousWorkerSweep);
    assert.equal(config.frozenCampaign.primaryScope, pilot.aggregationScopes.primary.id);
});

test("held seeds and downstream seed roles remain disjoint", () => {
    assert.deepEqual(config.confirmationSeeds, [1182,1183,1184,1185]);
    assert.equal(config.confirmationSeeds.includes(config.sourcePilotSeed), false);
    const all = [config.sourcePilotSeed, ...config.confirmationSeeds,
        ...config.seedFirewall.protectedValidationSeeds,
        ...config.seedFirewall.protectedFinalSeeds];
    assert.equal(new Set(all).size, all.length);
    assert.equal(config.blocked.validation, true);
    assert.equal(config.blocked.final, true);
});

test("primary endpoint, candidate roles and clean margin are fixed", () => {
    assert.equal(config.analysis.primaryEndpoint, "macro_mean_relay_selection_disagreement");
    assert.deepEqual(config.frozenCampaign.confirmatoryCorruptionLevels, [3,6,9]);
    assert.equal(config.candidateRoles.canonicalCandidate, "weiszfeld_10");
    assert.equal(config.candidateRoles.strongChallenger, "multi_krum");
    assert.equal(config.candidateRoles.undefendedControl, "fedavg");
    assert.equal(config.analysis.cleanNonInferiorityMargin, -0.003);
    assert.equal(config.analysis.bootstrap.replicates, 20000);
    assert.equal(config.frozenCampaign.lowHighNonIidFollowUpOpened, false);
});
