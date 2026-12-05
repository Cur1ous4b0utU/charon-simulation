"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const evidenceDir = path.join(ROOT, "evidence", "scenario1-v291",
    "v294-locked-final-evaluation-01");
const outputFile = path.join(evidenceDir, "SHA256SUMS.json");

function hashFile(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function walk(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(directory, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
    });
}

function relative(file) { return path.relative(ROOT, file).replace(/\\/g, "/"); }

function main() {
    if (!fs.existsSync(evidenceDir)) throw new Error(`Missing final evidence ${evidenceDir}`);
    if (fs.existsSync(outputFile)) throw new Error(`Final evidence is already frozen: ${outputFile}`);
    const gateFile = path.join(evidenceDir, "gate.json");
    const gate = JSON.parse(fs.readFileSync(gateFile, "utf8").replace(/^\uFEFF/, ""));
    if (gate.decision !== "FINAL_EVIDENCE_SUPPORTS_PREDECLARED_CLAIMS"
        || gate.final !== true || gate.finalSeedsTouched !== true
        || gate.environmentSeeds.join(",") !== Array.from({ length: 20 }, (_, i) => 41 + i).join(",")) {
        throw new Error("Refusing to freeze incomplete or noncanonical V2.9.4 evidence");
    }
    const evidenceFiles = walk(evidenceDir).filter(file => file !== outputFile).sort();
    const sourceFiles = [
        "configs/protocol-v2.7-governance-gate0.json",
        "configs/protocol-v2.9.1-feedback-aware-byzantine-pilot.json",
        "configs/protocol-v2.9.2-byzantine-robustness-ensemble.json",
        "configs/protocol-v2.9.3-byzantine-robustness-validation.json",
        "configs/protocol-v2.9.4-locked-final-evaluation.json",
        "script/evaluate_v291_feedback_byzantine.js",
        "script/lib/v27-governance-gate0.js",
        "script/lib/v28-cumulative-sac-environment.js"
    ].map(file => path.join(ROOT, file));
    const frozen = {
        schemaVersion: 1,
        status: "immutable-checksum-index-for-completed-v2.9.4-final-evidence",
        createdAtUtc: new Date().toISOString(),
        decision: gate.decision,
        evidence: Object.fromEntries(evidenceFiles.map(file => [relative(file), hashFile(file)])),
        sourceAndConfig: Object.fromEntries(sourceFiles.map(file => {
            if (!fs.existsSync(file)) throw new Error(`Missing source file ${file}`);
            return [relative(file), hashFile(file)];
        }))
    };
    fs.writeFileSync(outputFile, JSON.stringify(frozen, null, 2) + "\n");
    console.log(`Frozen V2.9.4 checksum index written to ${outputFile}`);
    console.log(`  Evidence files: ${evidenceFiles.length}`);
    console.log(`  Source/config files: ${sourceFiles.length}`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }

