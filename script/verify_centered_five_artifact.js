"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const CONFIG = path.join(ROOT, "configs", "centered-five-artifact-acceptance-v1.json");

function readJson(relativePath) {
    return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), "utf8"));
}

function sha256(filePath) {
    const hash = crypto.createHash("sha256");
    hash.update(fs.readFileSync(filePath));
    return hash.digest("hex");
}

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function equalArray(a, b) {
    return Array.isArray(a) && a.length === b.length && a.every((value, index) => value === b[index]);
}

function verifyChecksumManifest(relativeManifest) {
    const manifestPath = path.join(ROOT, relativeManifest);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const base = path.dirname(manifestPath);
    const records = Array.isArray(manifest.files)
        ? manifest.files
        : Object.entries(manifest.files || {}).map(([file, digest]) => ({ path: file, sha256: digest }));
    for (const record of records) {
        const target = path.resolve(base, record.path);
        assert(target.startsWith(base), `Checksum path escapes manifest directory: ${record.path}`);
        assert(fs.existsSync(target), `Checksum target missing: ${target}`);
        assert(sha256(target) === String(record.sha256).toLowerCase(), `Checksum mismatch: ${target}`);
    }
    return records.length;
}

function main() {
    const config = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
    const missing = config.requiredEvidence.filter(relativePath => !fs.existsSync(path.join(ROOT, relativePath)));
    assert(missing.length === 0, `Required evidence missing:\n${missing.join("\n")}`);

    const training = readJson(config.requiredEvidence[0]);
    assert(equalArray(training.federationSeeds, config.actorSeeds), "Frozen centered-five actor seed set changed");
    assert(training.completedModels === config.actorSeeds.length, "Frozen actor ensemble is incomplete");

    const e0 = readJson(config.requiredEvidence[1]);
    const e0Ood = readJson(config.requiredEvidence[2]);
    const e0Feedback = readJson(config.requiredEvidence[3]);
    assert(e0.decision === "CENTERED_FIVE_E0_DECISION_LEVEL_FIXED_POINT_EQUIVALENCE_PASS", "E0 clean gate failed");
    assert(e0Ood.decision === "CENTERED_FIVE_E0_STRESS_EQUIVALENCE_PASS", "E0 OOD gate failed");
    assert(e0Feedback.decision === "CENTERED_FIVE_E0_STRESS_EQUIVALENCE_PASS", "E0 attacked-actor gate failed");

    const ood = readJson(config.requiredEvidence[4]);
    assert(ood.empiricalThresholdsMet === true, "Empirical OOD gate thresholds were not met");
    assert(ood.formalSafetyGuarantee !== true, "Artifact must not claim a formal safety guarantee");

    const independent = readJson(config.requiredEvidence[5]);
    assert(independent.decision === "INDEPENDENT_BASELINES_VALID_RESULTS_REPORTABLE", "Independent baseline gate failed");
    const semantic = readJson(config.requiredEvidence[6]);
    assert(semantic.decision === "CENTERED_FIVE_SIGNAL_BACKDOOR_3_6_9_SWEEP_PASS_LIMITED_SEMANTIC_ROBUSTNESS",
        "Semantic-poisoning gate failed or claim scope changed");

    const validation = readJson(config.requiredEvidence[7]);
    const finalGate = readJson(config.requiredEvidence[8]);
    assert(validation.decision === "CENTERED_FIVE_VALIDATION_PASS_AUTHORIZE_LOCKED_FINAL_REVIEW",
        "Composite validation did not pass");
    assert(finalGate.decision === "CENTERED_FIVE_LOCKED_FINAL_SUPPORTS_PREDECLARED_CLAIMS",
        "Locked final did not support the predeclared claims");
    assert(finalGate.criteria.finalSeedsTouchedExactlyOnce === true && finalGate.noRetuningOrRerun === true,
        "Locked-final immutability conditions changed");

    const scenario3 = readJson(config.requiredEvidence[9]);
    const scenario3Public = readJson(config.requiredEvidence[10]);
    assert(scenario3.modelSize === config.jointAggregationParameterCount && scenario3.verifiedProofs === 120,
        "Current Scenario 3 local proof profile is incomplete");
    assert(scenario3Public.modelSize === config.jointAggregationParameterCount
        && scenario3Public.status === "COMPLETE" && scenario3Public.verifiedProofs === 12,
        "Current Scenario 3 public challenge evidence is incomplete");

    const trustLocal = readJson(config.requiredEvidence[11]);
    assert(trustLocal.decision === "CENTERED_FIVE_E1_E3_TRUST_V3_LOCAL_NEGATIVE_CAMPAIGN_PASS",
        "Trust V3 local negative campaign failed");
    const publicRuns = config.requiredEvidence.slice(12, 15).map(readJson);
    assert(publicRuns[0].decision === "CENTERED_FIVE_V3_PUBLIC_TRUST_AND_HYPERLANE_VERTICAL_SLICE_PASS",
        "Base->Ethereum Hyperlane evidence failed");
    assert(publicRuns[1].decision === "CENTERED_FIVE_V3_PUBLIC_THRESHOLD_ATTESTED_VERTICAL_SLICE_PASS",
        "Base->Ethereum threshold-attested evidence failed");
    assert(publicRuns[2].decision === "CENTERED_FIVE_V3_PUBLIC_TRUST_AND_HYPERLANE_VERTICAL_SLICE_PASS",
        "Arbitrum->Base Hyperlane evidence failed");
    for (const run of publicRuns) {
        assert(run.actor.parameterCount === config.actorParameterCount
            && run.actor.actionCoordinates === config.actionCoordinates, "Public evidence is not centered-five current");
        assert(run.route.status === 5, "Public route did not reach final status 5");
    }

    const systems = readJson(config.requiredEvidence[15]);
    assert(systems.decision === "CENTERED_FIVE_SYSTEMS_CONTRIBUTION_EVIDENCE_CLOSED", "Systems closure gate failed");
    assert(Object.values(systems.checks).every(Boolean), "At least one systems-closure check failed");

    const trace = readJson(config.requiredEvidence[16]);
    const frl = readJson(config.requiredEvidence[17]);
    const broadcast = readJson(config.requiredEvidence[18]);
    assert(trace.decision === "CENTERED_FIVE_TRACE_OPERATIONS_REPORTED_WITH_DA_AND_ECONOMIC_LIMITATIONS",
        "Trace-operations diagnostic scope changed");
    assert(frl.formalConvergenceOrStabilityGuarantee === false, "FRL diagnostic must not claim formal stability");
    assert(broadcast.formalConvergenceOrStabilityGuarantee !== true, "Broadcast probe must not claim formal stability");

    let checksumFiles = 0;
    for (const manifest of config.checksumManifests) checksumFiles += verifyChecksumManifest(manifest);

    const report = {
        schemaVersion: 1,
        protocolVersion: config.protocolVersion,
        verifiedAtUtc: new Date().toISOString(),
        requiredEvidenceFiles: config.requiredEvidence.length,
        checksumManifests: config.checksumManifests.length,
        checksumFiles,
        actorSeeds: config.actorSeeds,
        actorParameterCount: config.actorParameterCount,
        actionCoordinates: config.actionCoordinates,
        jointAggregationParameterCount: config.jointAggregationParameterCount,
        claimBoundaries: config.claimBoundaries,
        decision: "CENTERED_FIVE_ARTIFACT_ACCEPTANCE_PASS",
    };
    const outputArg = process.argv.indexOf("--output");
    if (outputArg >= 0) {
        const output = path.resolve(ROOT, process.argv[outputArg + 1]);
        fs.mkdirSync(path.dirname(output), { recursive: true });
        fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
    }
    console.log(`Centered-five artifact acceptance: ${report.decision}`);
    console.log(`  Required evidence: ${report.requiredEvidenceFiles}/${report.requiredEvidenceFiles}`);
    console.log(`  Checksummed files: ${report.checksumFiles} in ${report.checksumManifests} manifests`);
    console.log(`  Current actor: ${report.actorSeeds.length} seeds; ${report.actorParameterCount} parameters; ${report.actionCoordinates}D action`);
    console.log(`  Current joint aggregation: ${report.jointAggregationParameterCount} parameters`);
}

main();
