"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { buildModelBinding } = require("./lib/centered-five-trust-v3");

const ROOT = path.join(__dirname, "..");

function argument(name, fallback) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}

function readJson(relative) {
    return JSON.parse(fs.readFileSync(path.resolve(ROOT, relative), "utf8").replace(/^\uFEFF/, ""));
}

function sha256File(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function run(command, args) {
    const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", stdio: "pipe",
        shell: false, windowsHide: true });
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
    process.stdout.write(output);
    if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with exit ${result.status}`);
    return output;
}

function main() {
    const configRelative = argument("config", "configs/centered-five-e1-e3-trust-v3-local-v1.json");
    const configPath = path.resolve(ROOT, configRelative); const config = readJson(configRelative);
    if (config.protocolVersion !== "charon-centered-five-e1-e3-trust-v3-local-v1"
        || config.status !== "local-engineering-preflight-not-public-deployment-not-canonical-evidence") {
        throw new Error("Expected the locked local-only centered-five V3 protocol");
    }
    const clean = readJson(config.source.cleanAdvancementGate);
    if (!clean.canonical || clean.decision !== config.source.requiredCleanAdvancementDecision) {
        throw new Error(`Clean advancement gate is not satisfied: ${clean.decision}`);
    }
    const e0 = readJson(config.source.fixedE0Audit);
    if (!e0.summary?.canonical || e0.decision !== config.source.requiredFixedE0Decision
        || Object.values(e0.checks ?? {}).some(value => value !== true)) {
        throw new Error(`Centered-five E0 gate is not satisfied: ${e0.decision}`);
    }
    const modelPath = path.resolve(ROOT, config.source.fixedModel); const model = readJson(config.source.fixedModel);
    const binding = buildModelBinding(model);
    const auditModel = e0.models.find(item => item.algorithm_seed === config.source.fixedModelAlgorithmSeed);
    if (!auditModel || auditModel.model_commitment_sha256 !== model.modelCommitmentSha256
        || model.parameterCount !== config.architecture.actorParameterCount) {
        throw new Error("Selected V3 model does not match the passed centered-five E0 audit");
    }
    if (!config.governance.historicalE1bRevision2AndE3RemainImmutable
        || config.governance.publicDeploymentAuthorized
        || config.governance.expensiveCanonicalCampaignAuthorized
        || config.governance.lockedSeedsMayBeReadOrRun) throw new Error("V3 governance scope was widened");

    const runId = argument("run-id", config.outputDefaults.runId);
    const outputDir = path.resolve(ROOT, config.outputDefaults.folder, runId);
    console.log(`Centered-five E1/E3 trust V3 local preflight for ${runId}`);
    console.log(`  Actor:       ${config.architecture.actor.join("->")} (${model.parameterCount.toLocaleString("en-US")} parameters)`);
    console.log(`  Action:      five tanh coordinates -> deterministic centered-five projection`);
    console.log(`  Model:       ${binding.canonicalModelCommitment}`);
    console.log(`  V3 binding:  ${binding.modelBindingHash}`);
    console.log(`  Gates:       clean advancement PASS; centered-five E0 PASS`);
    console.log(`  Scope:       local tests only; no public deployment/canonical campaign`);
    console.log(`  Governance:  this local campaign does not read or rerun validation/final seed roles`);
    console.log(`  Output:      ${outputDir}`);
    if (!process.argv.includes("--run")) {
        console.log("Preflight passed. No artifact was generated (add --run). "); return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite existing V3 evidence: ${outputDir}`);

    const unitOutput = run(process.execPath, ["--test", "test/centeredFiveTrustV3.unit.test.js"]);
    const npx = process.platform === "win32" ? "npx.cmd" : "npx";
    const contractOutput = run(npx, ["hardhat", "test", "test/centeredFiveTrustV3.contract.test.js"]);
    fs.mkdirSync(outputDir, { recursive: true });
    const summary = {
        schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        createdAtUtc: new Date().toISOString(), status: "local-engineering-evidence-not-public-deployment",
        config: configRelative.replace(/\\/g, "/"), configSha256: sha256File(configPath),
        source: { cleanAdvancementDecision: clean.decision, fixedE0Decision: e0.decision,
            fixedModel: config.source.fixedModel, fixedModelSha256: sha256File(modelPath),
            canonicalModelCommitment: binding.canonicalModelCommitment,
            modelNeuronRoot: binding.modelNeuronRoot, modelBindingHash: binding.modelBindingHash },
        architecture: config.architecture,
        campaign: { unitTestsPassed: /# fail 0/.test(unitOutput),
            contractTestsPassed: /\b8 passing\b/.test(contractOutput),
            cases: config.localNegativeCampaign },
        governance: config.governance,
        claimBoundary: config.claimBoundary,
        decision: "CENTERED_FIVE_E1_E3_TRUST_V3_LOCAL_NEGATIVE_CAMPAIGN_PASS",
    };
    if (!summary.campaign.unitTestsPassed || !summary.campaign.contractTestsPassed) {
        throw new Error("Centered-five Trust V3 test-count/integrity gate failed");
    }
    fs.writeFileSync(path.join(outputDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
    fs.writeFileSync(path.join(outputDir, "test-output.txt"), `${unitOutput}\n${contractOutput}`);
    const files = ["summary.json", "test-output.txt"].map(name => ({ path: name,
        bytes: fs.statSync(path.join(outputDir, name)).size, sha256: sha256File(path.join(outputDir, name)) }));
    fs.writeFileSync(path.join(outputDir, "SHA256SUMS.json"), JSON.stringify({ schemaVersion: 1,
        runId, files }, null, 2) + "\n");
    console.log(`V3 local evidence written to ${outputDir}`);
    console.log(`  Decision: ${summary.decision}`);
}

main();
