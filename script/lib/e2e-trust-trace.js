"use strict";

const crypto = require("crypto");
const { ethers } = require("ethers");

const TRACE_FORMAT = "charon.e2e-request-trace.v1";
const TRACE_DOMAIN = "CHARON_REQUEST_TRACE_V1";
const EVENT_DOMAIN = "CHARON_REQUEST_EVENT_V1";
const INFERENCE_CONTEXT_DOMAIN = "CHARON_INFERENCE_CONTEXT_V1";
const CANDIDATE_SET_DOMAIN = "CHARON_CANDIDATE_SET_V1";
const CANDIDATE_LEAF_DOMAIN = "CHARON_CANDIDATE_LEAF_V1";
const CANDIDATE_NODE_DOMAIN = "CHARON_CANDIDATE_NODE_V1";
const CANDIDATE_PROOF_DOMAIN = "CHARON_CANDIDATE_PROOF_V1";
const POLICY_GATE_DOMAIN = "CHARON_POLICY_GATE_V1";
const ROUTE_DOMAIN = "CHARON_ROUTE_V1";

const SUCCESS_STATES = [
    "TelemetryAccepted",
    "RoundOpened",
    "WorkerSetFinalized",
    "UpdatesAvailable",
    "ModelProposed",
    "ModelFinalized",
    "ActionProposed",
    "ActionVerified",
    "WeightsAccepted",
    "CandidateSetBound",
    "RouteSelected",
    "MessageDispatched",
    "SourceConfirmed",
    "DestinationExecuted",
    "DestinationFinalized",
];

const REQUIRED_FIELDS = {
    TelemetryAccepted: ["telemetryEpoch", "telemetryBundleHash", "telemetryStatementHash"],
    RoundOpened: ["federationRound"],
    WorkerSetFinalized: ["workerSetRoot"],
    UpdatesAvailable: ["workerUpdateRoot", "submittedWorkerBitmapHash", "dataAvailabilityUriHash"],
    ModelProposed: ["aggregationTraceRoot"],
    ModelFinalized: ["finalizedModelHash"],
    ActionProposed: ["modelHash", "canonicalInferenceHash", "contextualInferenceHash", "observationHash",
        "currentWeightHash", "telemetryEpoch", "policyEpoch", "actionHash", "projectedWeightHash",
        "inferenceSigner", "inferenceSignature"],
    ActionVerified: ["contextualInferenceHash", "verificationMode", "verifiedSigner"],
    WeightsAccepted: ["projectedWeightHash", "previousAcceptedWeightHash", "gateDecision",
        "gateDecisionHash", "acceptedWeightHash"],
    CandidateSetBound: ["candidateSetRoot", "candidateSetVersion", "candidateSetArtifactHash",
        "substrateAdapterId", "validFrom", "validUntil"],
    RouteSelected: ["selectedRelayId", "selectedAdapterId", "candidateInclusionProofHash",
        "routeDecisionHash", "routeEpoch"],
    MessageDispatched: ["sourceTransactionHash", "dispatchMessageId", "adapterId"],
    SourceConfirmed: ["sourceBlock", "confirmations", "confirmationPolicyHash"],
    DestinationExecuted: ["dispatchMessageId", "destinationTransactionHash", "destinationBlock",
        "executionStatus", "receiptHash"],
    DestinationFinalized: ["dispatchMessageId", "destinationReceiptHash", "finalizationPolicyHash",
        "finalizationTimestamp"],
};

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value)
        && Object.getPrototypeOf(value) === Object.prototype;
}

function canonicalize(value) {
    if (value === null || typeof value === "boolean" || typeof value === "string") return value;
    if (typeof value === "number") {
        if (!Number.isSafeInteger(value)) throw new TypeError("Canonical trace numbers must be safe integers");
        return value;
    }
    if (Array.isArray(value)) return value.map(canonicalize);
    if (!isPlainObject(value)) throw new TypeError("Canonical trace values must be JSON primitives, arrays, or plain objects");
    const result = {};
    for (const key of Object.keys(value).sort()) {
        if (value[key] === undefined) throw new TypeError(`Canonical trace field ${key} is undefined`);
        result[key] = canonicalize(value[key]);
    }
    return result;
}

function stableJson(value) {
    return JSON.stringify(canonicalize(value));
}

function sha256(value) {
    return crypto.createHash("sha256").update(value).digest("hex");
}

function hashDomainObject(domain, value) {
    return sha256(Buffer.concat([
        Buffer.from(`${domain}\0`, "utf8"),
        Buffer.from(stableJson(value), "utf8"),
    ]));
}

function assertHash(value, field) {
    if (!/^[0-9a-f]{64}$/.test(String(value ?? ""))) throw new TypeError(`${field} must be a lowercase SHA-256 hash`);
}

function assertAddress(value, field) {
    if (!ethers.isAddress(value)) throw new TypeError(`${field} must be an EVM address`);
}

function validateContext(context) {
    const required = ["requestId", "applicationId", "sourceChainId", "destinationChainId",
        "protocolVersion", "modelFormatVersion", "metricSchemaVersion"];
    for (const field of required) if (context?.[field] === undefined || context[field] === null || context[field] === "") {
        throw new TypeError(`Missing E2E trace context field ${field}`);
    }
    if (![context.sourceChainId, context.destinationChainId].every(Number.isSafeInteger)) {
        throw new TypeError("E2E trace chain IDs must be safe integers");
    }
    if (context.sourceChainId === context.destinationChainId) {
        throw new RangeError("E2E trace source and destination chain IDs must differ");
    }
    return canonicalize(context);
}

function validatePayload(state, payload) {
    if (!isPlainObject(payload)) throw new TypeError(`${state} payload must be a plain object`);
    for (const field of REQUIRED_FIELDS[state]) {
        if (payload[field] === undefined || payload[field] === null || payload[field] === "") {
            throw new TypeError(`${state} is missing ${field}`);
        }
    }
    for (const [field, value] of Object.entries(payload)) if (/Hash$|Root$/.test(field)) assertHash(value, `${state}.${field}`);
    return canonicalize(payload);
}

function contextualInferenceHash(context, canonicalInferenceHash) {
    assertHash(canonicalInferenceHash, "canonicalInferenceHash");
    return hashDomainObject(INFERENCE_CONTEXT_DOMAIN, {
        requestId: context.requestId,
        applicationId: context.applicationId,
        sourceChainId: context.sourceChainId,
        destinationChainId: context.destinationChainId,
        protocolVersion: context.protocolVersion,
        modelFormatVersion: context.modelFormatVersion,
        metricSchemaVersion: context.metricSchemaVersion,
        canonicalInferenceHash,
    });
}

async function signInferenceStatement(wallet, contextualHash) {
    assertHash(contextualHash, "contextualInferenceHash");
    if (!wallet || typeof wallet.signMessage !== "function") throw new TypeError("An ethers signer is required");
    return wallet.signMessage(Buffer.from(contextualHash, "hex"));
}

function recoverInferenceSigner(contextualHash, signature) {
    assertHash(contextualHash, "contextualInferenceHash");
    return ethers.verifyMessage(Buffer.from(contextualHash, "hex"), signature);
}

function candidateLeaf(candidate) {
    const required = ["relayId", "adapterId", "metricCommitment", "eligible"];
    for (const field of required) if (candidate?.[field] === undefined || candidate[field] === null) {
        throw new TypeError(`Candidate is missing ${field}`);
    }
    assertHash(candidate.metricCommitment, "candidate.metricCommitment");
    if (typeof candidate.eligible !== "boolean") throw new TypeError("candidate.eligible must be boolean");
    return hashDomainObject(CANDIDATE_LEAF_DOMAIN, candidate);
}

function merkleRoot(leaves) {
    if (!leaves.length) return sha256(Buffer.from(`${CANDIDATE_NODE_DOMAIN}\0EMPTY`, "utf8"));
    let level = leaves.map(value => { assertHash(value, "candidate leaf"); return value; });
    while (level.length > 1) {
        const next = [];
        for (let index = 0; index < level.length; index += 2) {
            const left = level[index];
            const right = level[index + 1] ?? left;
            next.push(sha256(Buffer.concat([
                Buffer.from(`${CANDIDATE_NODE_DOMAIN}\0`, "utf8"),
                Buffer.from(left, "hex"),
                Buffer.from(right, "hex"),
            ])));
        }
        level = next;
    }
    return level[0];
}

function candidateSetRoot(metadata, candidates) {
    if (!Array.isArray(candidates) || !candidates.length) throw new RangeError("Candidate set cannot be empty");
    const sorted = candidates.map(canonicalize).sort((left, right) => String(left.relayId).localeCompare(String(right.relayId)));
    if (new Set(sorted.map(candidate => String(candidate.relayId))).size !== sorted.length) {
        throw new Error("Candidate relay IDs must be unique");
    }
    const recordRoot = merkleRoot(sorted.map(candidateLeaf));
    return {
        sortedCandidates: sorted,
        recordRoot,
        candidateSetRoot: hashDomainObject(CANDIDATE_SET_DOMAIN, { ...metadata, recordRoot }),
    };
}

function candidateInclusionProofHash(candidate, recordRoot) {
    assertHash(recordRoot, "candidate record root");
    return hashDomainObject(CANDIDATE_PROOF_DOMAIN, { candidate: canonicalize(candidate), recordRoot });
}

function gateDecisionHash(fields) {
    if (!["ACCEPT", "HOLD"].includes(fields.gateDecision)) throw new RangeError("Gate decision must be ACCEPT or HOLD");
    for (const field of ["contextualInferenceHash", "projectedWeightHash", "previousAcceptedWeightHash",
        "acceptedWeightHash"]) assertHash(fields[field], field);
    return hashDomainObject(POLICY_GATE_DOMAIN, fields);
}

function routeDecisionHash(fields) {
    for (const field of ["acceptedWeightHash", "candidateSetRoot"]) assertHash(fields[field], field);
    return hashDomainObject(ROUTE_DOMAIN, fields);
}

class E2ETraceBuilder {
    constructor(context) {
        this.context = validateContext(context);
        this.genesisHash = hashDomainObject(TRACE_DOMAIN, this.context);
        this.events = [];
    }

    advance(state, payload) {
        const expected = SUCCESS_STATES[this.events.length];
        if (state !== expected) throw new Error(`Invalid E2E transition: expected ${expected}, received ${state}`);
        const canonicalPayload = validatePayload(state, payload);
        const previousEventHash = this.events.length
            ? this.events[this.events.length - 1].eventHash : this.genesisHash;
        const event = {
            sequence: this.events.length,
            state,
            previousEventHash,
            payload: canonicalPayload,
        };
        event.eventHash = hashDomainObject(EVENT_DOMAIN, event);
        this.events.push(event);
        return event;
    }

    finalize() {
        if (this.events.length !== SUCCESS_STATES.length) {
            throw new Error(`Cannot finalize incomplete E2E trace at ${this.events.at(-1)?.state ?? "genesis"}`);
        }
        return {
            schemaVersion: 1,
            traceFormat: TRACE_FORMAT,
            claimLevel: "E1A_SIGNED_AUDIT_TRACE_NOT_CRYPTOGRAPHIC_INFERENCE_PROOF",
            context: this.context,
            genesisHash: this.genesisHash,
            events: this.events,
            traceHeadHash: this.events.at(-1).eventHash,
        };
    }
}

function eventByState(manifest, state) {
    return manifest.events.find(event => event.state === state)?.payload;
}

function validateCrossBindings(manifest, options) {
    const telemetry = eventByState(manifest, "TelemetryAccepted");
    const finalizedModel = eventByState(manifest, "ModelFinalized");
    const action = eventByState(manifest, "ActionProposed");
    const verified = eventByState(manifest, "ActionVerified");
    const accepted = eventByState(manifest, "WeightsAccepted");
    const candidateSet = eventByState(manifest, "CandidateSetBound");
    const route = eventByState(manifest, "RouteSelected");
    const dispatched = eventByState(manifest, "MessageDispatched");
    const executed = eventByState(manifest, "DestinationExecuted");
    const finalized = eventByState(manifest, "DestinationFinalized");

    if (action.telemetryEpoch !== telemetry.telemetryEpoch) throw new Error("Inference telemetry epoch mismatch");
    if (action.modelHash !== undefined && action.modelHash !== finalizedModel.finalizedModelHash) {
        throw new Error("Inference model binding mismatch");
    }
    const expectedContextual = contextualInferenceHash(manifest.context, action.canonicalInferenceHash);
    if (action.contextualInferenceHash !== expectedContextual) throw new Error("Contextual inference hash mismatch");
    assertAddress(action.inferenceSigner, "ActionProposed.inferenceSigner");
    const recovered = recoverInferenceSigner(action.contextualInferenceHash, action.inferenceSignature);
    if (recovered.toLowerCase() !== action.inferenceSigner.toLowerCase()) throw new Error("Inference signature mismatch");
    if (options.authorizedInferenceSigners?.length
        && !options.authorizedInferenceSigners.some(address => address.toLowerCase() === recovered.toLowerCase())) {
        throw new Error("Inference signer is not authorized");
    }
    if (verified.contextualInferenceHash !== action.contextualInferenceHash
        || verified.verifiedSigner.toLowerCase() !== recovered.toLowerCase()
        || verified.verificationMode !== "signed_audit_v1") {
        throw new Error("Action verification binding mismatch");
    }
    if (accepted.projectedWeightHash !== action.projectedWeightHash
        || accepted.previousAcceptedWeightHash !== action.currentWeightHash) {
        throw new Error("Accepted weight proposal mismatch");
    }
    const expectedGateHash = gateDecisionHash({
        contextualInferenceHash: action.contextualInferenceHash,
        projectedWeightHash: accepted.projectedWeightHash,
        previousAcceptedWeightHash: accepted.previousAcceptedWeightHash,
        gateDecision: accepted.gateDecision,
        acceptedWeightHash: accepted.acceptedWeightHash,
    });
    if (accepted.gateDecisionHash !== expectedGateHash) throw new Error("Policy gate decision hash mismatch");
    if (accepted.gateDecision === "ACCEPT" && accepted.acceptedWeightHash !== accepted.projectedWeightHash) {
        throw new Error("Accepted policy update must adopt the projected weights");
    }
    if (accepted.gateDecision === "HOLD" && accepted.acceptedWeightHash !== accepted.previousAcceptedWeightHash) {
        throw new Error("Held policy update must preserve the previous accepted weights");
    }
    if (candidateSet.candidateSetVersion < 1 || candidateSet.validFrom > candidateSet.validUntil) {
        throw new Error("Candidate-set version or validity interval is invalid");
    }
    if (!options.candidateSet?.metadata || !Array.isArray(options.candidateSet?.candidates)) {
        throw new Error("Candidate-set material is required to validate an E1A route");
    }
    const expectedMetadata = {
        candidateSetVersion: candidateSet.candidateSetVersion,
        substrateAdapterId: candidateSet.substrateAdapterId,
        sourceChainId: manifest.context.sourceChainId,
        destinationChainId: manifest.context.destinationChainId,
        validFrom: candidateSet.validFrom,
        validUntil: candidateSet.validUntil,
    };
    if (stableJson(options.candidateSet.metadata) !== stableJson(expectedMetadata)) {
        throw new Error("Candidate-set metadata binding mismatch");
    }
    const candidateMaterial = candidateSetRoot(options.candidateSet.metadata, options.candidateSet.candidates);
    if (candidateMaterial.candidateSetRoot !== candidateSet.candidateSetRoot) {
        throw new Error("Candidate-set root mismatch");
    }
    const selectedCandidate = candidateMaterial.sortedCandidates
        .find(candidate => String(candidate.relayId) === String(route.selectedRelayId));
    if (!selectedCandidate || selectedCandidate.eligible !== true
        || String(selectedCandidate.adapterId) !== String(route.selectedAdapterId)) {
        throw new Error("Selected route is not an eligible authorized candidate");
    }
    if (route.candidateInclusionProofHash
        !== candidateInclusionProofHash(selectedCandidate, candidateMaterial.recordRoot)) {
        throw new Error("Candidate inclusion proof binding mismatch");
    }
    if (route.routeEpoch !== action.policyEpoch
        || route.routeEpoch < candidateSet.validFrom || route.routeEpoch > candidateSet.validUntil) {
        throw new Error("Route epoch is outside the bound candidate-set interval");
    }
    const expectedRouteHash = routeDecisionHash({
        acceptedWeightHash: accepted.acceptedWeightHash,
        candidateSetRoot: candidateSet.candidateSetRoot,
        candidateSetVersion: candidateSet.candidateSetVersion,
        selectedRelayId: route.selectedRelayId,
        selectedAdapterId: route.selectedAdapterId,
        policyEpoch: route.routeEpoch,
    });
    if (route.routeDecisionHash !== expectedRouteHash) throw new Error("Route decision hash mismatch");
    if (route.selectedAdapterId !== dispatched.adapterId) throw new Error("Selected and dispatched adapter mismatch");
    if (executed.dispatchMessageId !== dispatched.dispatchMessageId
        || finalized.dispatchMessageId !== dispatched.dispatchMessageId) {
        throw new Error("Destination receipt message binding mismatch");
    }
    if (executed.executionStatus !== "SUCCESS") throw new Error("Successful trace requires destination execution success");
}

function validateTrace(manifest, options = {}) {
    if (!manifest || manifest.traceFormat !== TRACE_FORMAT || manifest.schemaVersion !== 1
        || !Array.isArray(manifest.events) || manifest.events.length !== SUCCESS_STATES.length) {
        throw new TypeError("Invalid or incomplete CHARON E2E trace manifest");
    }
    const context = validateContext(manifest.context);
    const genesisHash = hashDomainObject(TRACE_DOMAIN, context);
    if (manifest.genesisHash !== genesisHash) throw new Error("E2E trace genesis hash mismatch");
    let previous = genesisHash;
    manifest.events.forEach((event, index) => {
        if (event.sequence !== index || event.state !== SUCCESS_STATES[index] || event.previousEventHash !== previous) {
            throw new Error(`Invalid E2E event chain at sequence ${index}`);
        }
        const payload = validatePayload(event.state, event.payload);
        const expectedHash = hashDomainObject(EVENT_DOMAIN, {
            sequence: index,
            state: event.state,
            previousEventHash: previous,
            payload,
        });
        if (event.eventHash !== expectedHash) throw new Error(`E2E event hash mismatch at sequence ${index}`);
        previous = event.eventHash;
    });
    if (manifest.traceHeadHash !== previous) throw new Error("E2E trace head mismatch");
    validateCrossBindings(manifest, options);
    return { valid: true, traceHeadHash: previous, claimLevel: manifest.claimLevel };
}

module.exports = {
    TRACE_FORMAT, TRACE_DOMAIN, EVENT_DOMAIN, INFERENCE_CONTEXT_DOMAIN,
    SUCCESS_STATES, stableJson, hashDomainObject, contextualInferenceHash,
    signInferenceStatement, recoverInferenceSigner,
    candidateLeaf, candidateSetRoot, candidateInclusionProofHash,
    gateDecisionHash, routeDecisionHash, E2ETraceBuilder, validateTrace,
};
