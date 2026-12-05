"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const sourceRun = path.join(ROOT, "evidence", "scenario5-centered-five",
    "centered-five-dagger-sac-training-pilot-01");
const sourceSeed = path.join(sourceRun, "algorithm-seed-661");
const pilotGateFile = path.join(ROOT, "evidence", "scenario1-centered-five",
    "centered-five-dagger-sac-gate-pilot-02", "gate.json");
const targetRun = path.join(ROOT, "evidence", "scenario5-centered-five",
    "centered-five-dagger-sac-training-ensemble-01");
const targetSeed = path.join(targetRun, "algorithm-seed-661");

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}
function actorHash(model) {
    return crypto.createHash("sha256")
        .update(Buffer.from(Float64Array.from(model.flatActor).buffer)).digest("hex");
}

function main() {
    const gate = readJson(pilotGateFile);
    if (gate.protocolVersion !== "post-final-centered-five-dagger-sac-development-v1"
        || gate.pilot !== true || gate.canonical !== false
        || gate.decision !== "PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE"
        || gate.pilotDecision !== gate.decision) {
        throw new Error("Centered-five pilot gate is absent, stale, or did not authorize ensemble training");
    }
    const completion = readJson(path.join(sourceSeed, "complete.json"));
    const actor = readJson(path.join(sourceSeed, "frozen-actor.json"));
    if (completion.canonical !== true || completion.nonFinite !== false
        || completion.algorithmSeed !== 661 || actor.algorithmSeed !== 661
        || completion.protocolVersion !== gate.protocolVersion
        || actor.protocolVersion !== gate.protocolVersion
        || completion.actorSha256 !== actor.actorSha256
        || actorHash(actor) !== actor.actorSha256
        || actor.actionSemantics?.mappingId !== "centered_five"
        || actor.actionSemantics?.residualActionDimension !== 5) {
        throw new Error("Pilot actor failed promotion integrity checks");
    }
    if (fs.existsSync(targetSeed)) {
        const existing = readJson(path.join(targetSeed, "complete.json"));
        if (existing.actorSha256 !== completion.actorSha256) {
            throw new Error("Target ensemble seed 661 exists with a different actor hash");
        }
        console.log("Centered-five pilot actor is already promoted with the expected hash.");
        return;
    }
    fs.mkdirSync(targetRun, { recursive: true });
    fs.cpSync(sourceSeed, targetSeed, { recursive: true, errorOnExist: true });
    fs.writeFileSync(path.join(targetSeed, "ensemble-promotion.json"), JSON.stringify({
        schemaVersion: 1,
        protocolVersion: gate.protocolVersion,
        algorithmSeed: 661,
        sourcePilotRun: path.relative(ROOT, sourceRun).replace(/\\/g, "/"),
        sourcePilotGate: path.relative(ROOT, pilotGateFile).replace(/\\/g, "/"),
        actorSha256: completion.actorSha256,
        copiedWithoutRetraining: true,
        validationSeedsTouched: false,
        finalSeedsTouched: false,
        promotedAtUtc: new Date().toISOString()
    }, null, 2) + "\n");
    console.log(`Centered-five pilot actor promoted to ${targetSeed}`);
    console.log(`  Actor SHA-256: ${completion.actorSha256}`);
}

main();
