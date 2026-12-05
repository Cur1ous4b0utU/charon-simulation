"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const SOURCES = Object.freeze({
    lockedFinal: "evidence/centered-five-final/centered-five-final-composite-01/gate.json",
    e0Ood: "evidence/e2e-e0-stress/centered-five-fixed-runtime-ood-stress-canonical-01/audit.json",
    e0Feedback: "evidence/e2e-e0-stress/centered-five-fixed-runtime-feedback-stress-canonical-01/audit.json",
    trustLocal: "evidence/e2e-centered-five-trust-v3-local/centered-five-e1-e3-trust-v3-failure-campaign-03/summary.json",
    aggregationLocal: "evidence/scenario3/scenario3-centered-five-geometric-median-fraud-proof-canonical-02/summary.json",
    aggregationPublic: "evidence/scenario3/scenario3-centered-five-geometric-median-testnet-canonical-01/manifest.json",
    baseEthereum: "evidence/centered-five-public/centered-five-public-base-ethereum-canonical-01/evidence.json",
    baseEthereumAttested: "evidence/centered-five-public/centered-five-public-base-ethereum-attested-canonical-01/evidence.json",
    arbitrumBase: "evidence/centered-five-public/centered-five-public-arbitrum-base-canonical-01/evidence.json",
});
const EXPECTED_MODEL = "0x2b4c843c1fa13dc1929d7f2686e7b7e7600bd05d5c87dcae2bc8abdc5a4735b7";
const EXPECTED_BINDING = "0x4efa7c3cfbc7900441b68f0e5f962c8f2819cdf9330b87f7ecf0d88671a3bf7e";

function argument(name, fallback) {
    const index = process.argv.indexOf(`--${name}`); return index >= 0 ? process.argv[index + 1] : fallback;
}
function read(relative) {
    const file = path.resolve(ROOT, relative); return { relative, file,
        value: JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")),
        sha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") };
}
function safe(value) { return typeof value === "string" && /^[A-Za-z0-9._-]+$/.test(value) ? value : null; }

function main() {
    const missing = Object.entries(SOURCES).filter(([, relative]) => !fs.existsSync(path.resolve(ROOT, relative)));
    console.log("CHARON centered-five systems-contribution closure preflight");
    for (const [name, relative] of Object.entries(SOURCES)) {
        console.log(`  ${name.padEnd(18)} ${fs.existsSync(path.resolve(ROOT, relative)) ? "READY" : "MISSING"}  ${relative}`);
    }
    if (missing.length) {
        console.log(`Decision: WAIT_FOR_CURRENT_PUBLIC_EVIDENCE (${missing.map(([name]) => name).join(", ")})`);
        if (process.argv.includes("--run")) throw new Error("Systems closure cannot be written while required evidence is missing");
        return;
    }
    const sources = Object.fromEntries(Object.entries(SOURCES).map(([name, relative]) => [name, read(relative)]));
    const checks = {
        lockedFinalImmutable: sources.lockedFinal.value.decision === "CENTERED_FIVE_LOCKED_FINAL_SUPPORTS_PREDECLARED_CLAIMS"
            && sources.lockedFinal.value.noRetuningOrRerun === true,
        e0OodExact: sources.e0Ood.value.decision === "CENTERED_FIVE_E0_STRESS_EQUIVALENCE_PASS"
            && sources.e0Ood.value.summary.gateDecisionDisagreements === 0
            && sources.e0Ood.value.summary.relaySelectionDisagreements === 0,
        e0FeedbackExact: sources.e0Feedback.value.decision === "CENTERED_FIVE_E0_STRESS_EQUIVALENCE_PASS"
            && sources.e0Feedback.value.summary.gateDecisionDisagreements === 0
            && sources.e0Feedback.value.summary.relaySelectionDisagreements === 0,
        trustLocalCurrent: sources.trustLocal.value.decision === "CENTERED_FIVE_E1_E3_TRUST_V3_LOCAL_NEGATIVE_CAMPAIGN_PASS"
            && sources.trustLocal.value.campaign.unitTestsPassed === true
            && sources.trustLocal.value.campaign.contractTestsPassed === true
            && sources.trustLocal.value.architecture.actorParameterCount === 21_258
            && sources.trustLocal.value.source.canonicalModelCommitment === EXPECTED_MODEL
            && sources.trustLocal.value.source.modelBindingHash === EXPECTED_BINDING
            && sources.trustLocal.value.campaign.cases.includes("temporarily_unavailable_provider_retry")
            && sources.trustLocal.value.campaign.cases.includes("controlled_local_reorg_rollback_and_replay"),
        aggregationLocalCurrent: sources.aggregationLocal.value.verifiedProofs === 120
            && sources.aggregationLocal.value.profileId === "centered-five-geometric-median-fraud-proof-v1"
            && sources.aggregationLocal.value.modelSize === 62_732
            && sources.aggregationLocal.value.numBlocks === 3_921
            && sources.aggregationLocal.value.registryContract === "CenteredFiveGeometricMedianFraudProofRegistry",
        aggregationPublicCurrent: sources.aggregationPublic.value.profileId === "centered-five-geometric-median-fraud-proof-v1"
            && sources.aggregationPublic.value.modelSize === 62_732
            && sources.aggregationPublic.value.numBlocks === 3_921
            && sources.aggregationPublic.value.registryContract === "CenteredFiveGeometricMedianFraudProofRegistry"
            && sources.aggregationPublic.value.verifiedProofs === sources.aggregationPublic.value.expectedProofs,
        baseEthereumCurrent: sources.baseEthereum.value.decision === "CENTERED_FIVE_V3_PUBLIC_TRUST_AND_HYPERLANE_VERTICAL_SLICE_PASS"
            && sources.baseEthereum.value.actor.canonicalModelCommitment === EXPECTED_MODEL
            && sources.baseEthereum.value.actor.modelBindingHash === EXPECTED_BINDING
            && sources.baseEthereum.value.provider.destinationMatched === true
            && sources.baseEthereum.value.failureCampaign.publicUnderfundedDispatchRejected === true
            && sources.baseEthereum.value.failureCampaign.retryAfterProviderFeeRecoverySucceeded === true
            && sources.baseEthereum.value.failureCampaign.controlledLocalReorgRollbackAndReplayCovered === true
            && sources.baseEthereum.value.failureCampaign.liquiditySemantics
                === "not_applicable_message_transport_no_liquidity_pool",
        baseEthereumAttestedCurrent: sources.baseEthereumAttested.value.decision === "CENTERED_FIVE_V3_PUBLIC_THRESHOLD_ATTESTED_VERTICAL_SLICE_PASS"
            && sources.baseEthereumAttested.value.actor.canonicalModelCommitment === EXPECTED_MODEL
            && sources.baseEthereumAttested.value.actor.modelBindingHash === EXPECTED_BINDING
            && sources.baseEthereumAttested.value.provider.destinationMatched === true
            && sources.baseEthereumAttested.value.negativeLifecycle.insufficientQuorumRejected === true
            && sources.baseEthereumAttested.value.negativeLifecycle.prematureFinalityRejected === true
            && sources.baseEthereumAttested.value.negativeLifecycle.destinationReplayRejected === true
            && sources.baseEthereumAttested.value.negativeLifecycle.destinationExecutionRevertObserved === true
            && sources.baseEthereumAttested.value.negativeLifecycle.retryAfterDestinationRevertSucceeded === true
            && sources.baseEthereumAttested.value.transportSemantics.liquidityConstraints
                === "not_applicable_message_transport_no_liquidity_pool",
        arbitrumBaseCurrent: sources.arbitrumBase.value.decision === "CENTERED_FIVE_V3_PUBLIC_TRUST_AND_HYPERLANE_VERTICAL_SLICE_PASS"
            && sources.arbitrumBase.value.actor.canonicalModelCommitment === EXPECTED_MODEL
            && sources.arbitrumBase.value.actor.modelBindingHash === EXPECTED_BINDING
            && sources.arbitrumBase.value.provider.destinationMatched === true
            && sources.arbitrumBase.value.failureCampaign.publicUnderfundedDispatchRejected === true
            && sources.arbitrumBase.value.failureCampaign.retryAfterProviderFeeRecoverySucceeded === true
            && sources.arbitrumBase.value.failureCampaign.controlledLocalReorgRollbackAndReplayCovered === true
            && sources.arbitrumBase.value.failureCampaign.liquiditySemantics
                === "not_applicable_message_transport_no_liquidity_pool",
        orderedPairsDistinct: sources.baseEthereum.value.deployment.path !== sources.arbitrumBase.value.deployment.path,
        providerModelsDistinct: sources.baseEthereum.value.provider.name === "Hyperlane Mailbox"
            && sources.baseEthereumAttested.value.provider.name === "Fixed 2-of-3 threshold-attested executor",
        negativeLifecyclePublic: sources.baseEthereum.value.negativeLifecycle.badActionRejected === true
            && sources.baseEthereum.value.negativeLifecycle.missedDaSlashed === true
            && sources.arbitrumBase.value.negativeLifecycle.badActionRejected === true
            && sources.arbitrumBase.value.negativeLifecycle.missedDaSlashed === true,
    };
    const passed = Object.values(checks).every(Boolean);
    console.log(`  Checks: ${Object.values(checks).filter(Boolean).length}/${Object.keys(checks).length}`);
    console.log(`Decision: ${passed ? "CENTERED_FIVE_SYSTEMS_CONTRIBUTION_EVIDENCE_CLOSED" : "CENTERED_FIVE_SYSTEMS_CLOSURE_FAILED"}`);
    if (!process.argv.includes("--run")) return;
    const runId = safe(argument("run-id", "centered-five-systems-closure-canonical-01"));
    if (!runId) throw new Error("Invalid --run-id");
    const outputDir = path.join(ROOT, "evidence", "centered-five-systems-closure", runId);
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const audit = { schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(), checks,
        sources: Object.fromEntries(Object.entries(sources).map(([name, source]) =>
            [name, { path: source.relative, sha256: source.sha256 }])),
        contributionScope: "End-to-end systems contribution: frozen federated controller, exact fixed runtime, optimistic adjudication and DA, deterministic route binding, and observed public cross-chain execution.",
        nonClaims: ["No individual SAC, geometric-median, Hyperlane, or MAUT primitive is claimed as novel.",
            "No formal safe-RL guarantee is claimed.", "No destination light-client proof of source consensus is claimed.",
            "Testnet evidence is not a mainnet-economic security result."],
        decision: passed ? "CENTERED_FIVE_SYSTEMS_CONTRIBUTION_EVIDENCE_CLOSED" : "CENTERED_FIVE_SYSTEMS_CLOSURE_FAILED" };
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(audit, null, 2) + "\n");
    if (!passed) throw new Error("Systems closure checks failed");
    console.log(`Systems closure evidence written to ${outputDir}`);
}

main();
