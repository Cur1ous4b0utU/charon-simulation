"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { ethers } = require("ethers");
const {
    contextualInferenceHash, signInferenceStatement, candidateSetRoot, candidateInclusionProofHash,
    gateDecisionHash, routeDecisionHash,
    E2ETraceBuilder, validateTrace,
} = require("../script/lib/e2e-trust-trace");

const hash = character => character.repeat(64);

function context(overrides = {}) {
    return {
        requestId: "request-0001",
        applicationId: "charon-test-app",
        sourceChainId: 84532,
        destinationChainId: 11155111,
        protocolVersion: "charon-e2e-e1a-v1",
        modelFormatVersion: "charon.fixed-actor.v1",
        metricSchemaVersion: "charon.metrics.v1",
        ...overrides,
    };
}

async function completeTrace(options = {}) {
    const traceContext = options.context ?? context();
    const signedContext = options.signedContext ?? traceContext;
    const signer = options.signer ?? ethers.Wallet.createRandom();
    const modelHash = options.modelHash ?? hash("1");
    const canonicalInferenceHash = hash("2");
    const contextualHash = contextualInferenceHash(signedContext, canonicalInferenceHash);
    const signature = await signInferenceStatement(signer, contextualHash);
    const candidateMetadata = {
        candidateSetVersion: 1, substrateAdapterId: "substrate-A",
        sourceChainId: traceContext.sourceChainId, destinationChainId: traceContext.destinationChainId,
        validFrom: 20, validUntil: 25,
    };
    const candidates = [
        { relayId: "relay-01", adapterId: "adapter-A", metricCommitment: hash("1"), eligible: true },
        { relayId: "relay-02", adapterId: "adapter-B", metricCommitment: hash("2"), eligible: true },
    ];
    const candidateMaterial = candidateSetRoot(candidateMetadata, candidates);
    const gateHash = gateDecisionHash({ contextualInferenceHash: contextualHash,
        projectedWeightHash: hash("d"), previousAcceptedWeightHash: hash("b"),
        gateDecision: "ACCEPT", acceptedWeightHash: hash("d") });
    const routeHash = routeDecisionHash({ acceptedWeightHash: hash("d"),
        candidateSetRoot: candidateMaterial.candidateSetRoot, candidateSetVersion: 1,
        selectedRelayId: "relay-01", selectedAdapterId: "adapter-A", policyEpoch: 20 });
    const builder = new E2ETraceBuilder(traceContext);
    builder.advance("TelemetryAccepted", {
        telemetryEpoch: 7, telemetryBundleHash: hash("3"), telemetryStatementHash: hash("4"),
    });
    builder.advance("RoundOpened", { federationRound: 19 });
    builder.advance("WorkerSetFinalized", { workerSetRoot: hash("5") });
    builder.advance("UpdatesAvailable", {
        workerUpdateRoot: hash("6"), submittedWorkerBitmapHash: hash("7"), dataAvailabilityUriHash: hash("8"),
    });
    builder.advance("ModelProposed", { aggregationTraceRoot: hash("9") });
    builder.advance("ModelFinalized", { finalizedModelHash: hash("1") });
    builder.advance("ActionProposed", {
        modelHash, canonicalInferenceHash, contextualInferenceHash: contextualHash,
        observationHash: hash("a"), currentWeightHash: hash("b"), telemetryEpoch: 7, policyEpoch: 20,
        actionHash: hash("c"), projectedWeightHash: hash("d"),
        inferenceSigner: signer.address, inferenceSignature: signature,
    });
    builder.advance("ActionVerified", {
        contextualInferenceHash: contextualHash, verificationMode: "signed_audit_v1", verifiedSigner: signer.address,
    });
    builder.advance("WeightsAccepted", {
        projectedWeightHash: hash("d"), previousAcceptedWeightHash: hash("b"), gateDecision: "ACCEPT",
        gateDecisionHash: gateHash, acceptedWeightHash: hash("d"),
    });
    builder.advance("CandidateSetBound", {
        candidateSetRoot: candidateMaterial.candidateSetRoot, candidateSetVersion: 1,
        candidateSetArtifactHash: hash("0"), substrateAdapterId: "substrate-A", validFrom: 20, validUntil: 25,
    });
    builder.advance("RouteSelected", {
        selectedRelayId: "relay-01", selectedAdapterId: "adapter-A",
        candidateInclusionProofHash: candidateInclusionProofHash(candidates[0], candidateMaterial.recordRoot),
        routeDecisionHash: routeHash, routeEpoch: 20,
    });
    builder.advance("MessageDispatched", {
        sourceTransactionHash: hash("3"), dispatchMessageId: "message-01", adapterId: "adapter-A",
    });
    builder.advance("SourceConfirmed", {
        sourceBlock: 100, confirmations: 3, confirmationPolicyHash: hash("4"),
    });
    builder.advance("DestinationExecuted", {
        dispatchMessageId: "message-01", destinationTransactionHash: hash("5"), destinationBlock: 200,
        executionStatus: "SUCCESS", receiptHash: hash("6"),
    });
    builder.advance("DestinationFinalized", {
        dispatchMessageId: "message-01", destinationReceiptHash: hash("7"),
        finalizationPolicyHash: hash("8"), finalizationTimestamp: 1_789_000_000,
    });
    return { manifest: builder.finalize(), signer, candidateSet: { metadata: candidateMetadata, candidates } };
}

test("E1A trace validates an ordered, signed and cross-bound success path", async () => {
    const { manifest, signer, candidateSet } = await completeTrace();
    const result = validateTrace(manifest, { authorizedInferenceSigners: [signer.address], candidateSet });
    assert.equal(result.valid, true);
    assert.equal(result.traceHeadHash, manifest.traceHeadHash);
    assert.match(result.claimLevel, /NOT_CRYPTOGRAPHIC_INFERENCE_PROOF/);
});

test("E1A trace rejects skipped transitions and incomplete finalization", () => {
    const builder = new E2ETraceBuilder(context());
    assert.throws(() => builder.advance("RoundOpened", { federationRound: 1 }), /expected TelemetryAccepted/);
    builder.advance("TelemetryAccepted", {
        telemetryEpoch: 1, telemetryBundleHash: hash("1"), telemetryStatementHash: hash("2"),
    });
    assert.throws(() => builder.finalize(), /incomplete/);
});

test("E1A trace rejects mutation, wrong model and unauthorized signer", async () => {
    const valid = await completeTrace();
    const mutated = structuredClone(valid.manifest);
    mutated.events[0].payload.telemetryEpoch = 8;
    assert.throws(() => validateTrace(mutated,
        { authorizedInferenceSigners: [valid.signer.address], candidateSet: valid.candidateSet }), /event hash mismatch/);

    const wrongModel = await completeTrace({ modelHash: hash("2") });
    assert.throws(() => validateTrace(wrongModel.manifest,
        { authorizedInferenceSigners: [wrongModel.signer.address], candidateSet: wrongModel.candidateSet }), /model binding mismatch/);

    assert.throws(() => validateTrace(valid.manifest,
        { authorizedInferenceSigners: [ethers.Wallet.createRandom().address], candidateSet: valid.candidateSet }), /not authorized/);
});

test("E1A signature cannot be replayed across application or chain context", async () => {
    const original = context();
    const replay = await completeTrace({
        context: context({ applicationId: "different-application" }),
        signedContext: original,
    });
    assert.throws(() => validateTrace(replay.manifest,
        { authorizedInferenceSigners: [replay.signer.address], candidateSet: replay.candidateSet }), /Contextual inference hash mismatch/);
});

test("candidate-set commitment is order-independent but binds every candidate field", () => {
    const metadata = {
        candidateSetVersion: 1, substrateAdapterId: "substrate-A",
        sourceChainId: 84532, destinationChainId: 11155111, validFrom: 100, validUntil: 200,
    };
    const candidates = [
        { relayId: "relay-02", adapterId: "adapter-B", metricCommitment: hash("2"), eligible: true },
        { relayId: "relay-01", adapterId: "adapter-A", metricCommitment: hash("1"), eligible: true },
    ];
    const first = candidateSetRoot(metadata, candidates);
    const second = candidateSetRoot(metadata, [...candidates].reverse());
    assert.equal(first.candidateSetRoot, second.candidateSetRoot);
    const changed = structuredClone(candidates);
    changed[0].eligible = false;
    assert.notEqual(first.candidateSetRoot, candidateSetRoot(metadata, changed).candidateSetRoot);
    assert.throws(() => candidateSetRoot(metadata, [candidates[0], candidates[0]]), /unique/);
});
