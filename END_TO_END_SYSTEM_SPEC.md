# CHARON End-to-End System Specification

Status: implementation directive, revision 1  
Scope: post-review system redesign; existing V2.0--V2.9.5 evidence remains immutable historical evidence

## 1. Objective and claim boundary

CHARON is an autonomous cross-chain routing control plane. Its deployable claim is an auditable request trace from authenticated telemetry and a finalized federated policy to deterministic relay selection and destination finalization.

The end-to-end system is not complete until one request trace binds every transition below:

```text
AuthenticatedTelemetry
  -> CanonicalWorkerAndUpdateSet
  -> FinalizedFixedPointFederatedModel
  -> VerifiableActorInference
  -> ProjectedAndAcceptedMAUTWeights
  -> AuthorizedCandidateRelaySet
  -> DeterministicRelaySelection
  -> AdapterDispatch
  -> DestinationExecution
  -> ChainSpecificFinalization
```

Passing E0 only establishes deterministic deployment arithmetic. Signed traces in E1A provide auditability, not cryptographic proof of correct inference. A complete trust-closure claim requires E1B and E2.

## 2. Non-goals

- Training is not required to use fixed-point arithmetic. Float64 training remains permitted.
- A VDF is not part of the critical routing path until a separate threat model demonstrates value beyond rate limits, bonds, fees, and nonces.
- Reclaim evidence is described as a witness-attested and signed web statement according to the deployed implementation; it is not generalized as a proof of an entire TLS transcript.
- The policy-update gate is not called a safety shield unless hard safety invariants and violation-specific tests are implemented.
- Local relay chains remain valid stress-test infrastructure but are not evidence of multiple independent cross-chain provider families.

## 3. Threat model

### 3.1 Adversaries

The system considers:

- stale, malformed, replayed, or schema-mismatched telemetry;
- unauthorized workers and replayed or omitted worker updates;
- Byzantine worker updates, including sign flip, model replacement, and ALIE-like attacks;
- a proposer publishing an incorrect aggregation trace;
- an inference submitter proposing an action not produced by the finalized model;
- substitution of current weights, observations, epochs, candidate sets, selected relays, adapters, or receipts;
- unavailable aggregation data or challenge data;
- adapter timeout, destination execution failure, retry, and source/destination reorganization.

### 3.2 Assumptions

- chain consensus and the configured finality rule for each chain are outside CHARON;
- the underlying substrate authorizes candidate adapters/relays;
- data required by an optimistic challenge remains retrievable during the challenge window;
- cryptographic hash, signature, proving-system, and attestation assumptions are stated by concrete deployment profile, not by abstraction alone.

## 4. Canonical identifiers and domain separation

Every commitment includes a protocol version and an explicit domain. Revision 1 reserves:

```text
CHARON_TELEMETRY_V1
CHARON_WORKER_SET_V1
CHARON_UPDATE_V1
CHARON_AGGREGATION_TRACE_V1
CHARON_FIXED_ACTOR_V1
CHARON_OBSERVATION_V1
CHARON_INFERENCE_V1
CHARON_WEIGHT_VECTOR_V1
CHARON_CANDIDATE_SET_V1
CHARON_ROUTE_V1
CHARON_RECEIPT_V1
```

An artifact valid under an older model format or metric schema cannot be reused without an explicit migration transition.

## 5. Canonical deployment arithmetic (E0)

### 5.1 Actor

The deployment actor has architecture `26 -> 128 ReLU -> 128 ReLU -> 8 linear`. The first four output coordinates are deterministic means. The last four stochastic log-standard-deviation coordinates are excluded from deployment inference.

The canonical representation is `charon.fixed-actor.v1`:

- decimal scale: `10^9`;
- signed parameter encoding: int64, big endian, two's complement;
- rounding: nearest, ties away from zero;
- dense products: exact integer accumulation followed by one canonical rescale;
- hidden activation: integer ReLU;
- output action: deterministic integer tanh using the specified range-reduced exponential;
- tanh clamp: `[-8,8]` before saturation;
- model commitment: SHA-256 over domain, arithmetic constants, tensor shapes, and all fixed parameters.

The one-time float-to-fixed converter records both the source artifact hash and source actor hash. The emitted integer model is authoritative after finalization. Simulator deployment, primary evaluation, prover, challenger, and router consume this artifact.

### 5.2 Action and projection

For actor output `a=(a0,a1,a2,a3)`, CHARON forms:

```text
r = [a0, a1, a2, a3, -(a0+a1+a2+a3)]
```

It normalizes by `max(1,max_i |r_i|)`, applies the per-epoch movement limit, and projects into:

```text
sum(w_i) = 100
12 <= w_i <= 38
|w_i(t+1)-w_i(t)| <= 4
```

Projection, residual correction, relay ordering, and tie-breaking are integer and deterministic. A zero action means hold.

### 5.3 E0 acceptance gate

E0 uses only diagnostic seeds outside training, development, validation, and locked-final sets. Thresholds are frozen in `configs/e2e-canonical-runtime-v1.json` before the first canonical audit. The audit reports pointwise action error, projected-weight L1 error, deterministic statement hashes, and canonical model commitments.

## 6. Worker/update and aggregation lifecycle

An authorized worker update signature binds:

```text
protocolVersion
federationRound
workerId
workerSetRoot
baseModelHash
updateHash
modelFormatVersion
expiry
```

The aggregation lifecycle is implemented in this order:

1. worker membership snapshot;
2. signed update receipt;
3. canonical update root and submitted-worker bitmap;
4. omission challenge;
5. trace publication and retrieval rule;
6. 10-step fixed-point Weiszfeld aggregation-trace commitment;
7. arithmetic challenge;
8. finalization;
9. proposer/challenger bonds and slashing;
10. censorship and timeout fallback.

Until a convergence audit supports a stronger name, the finalized operator is called a `10-step fixed-point Weiszfeld aggregate`, not an exact geometric median.

## 7. Inference verification

The public inference statement binds:

```text
modelHash
observationHash
currentWeightHash
telemetryEpoch
policyEpoch
actionHash
projectedWeightHash
```

### E1A: deterministic and auditable inference

- canonical fixed-point model and observation;
- reproducible inference and projection;
- signed trace with domain-separated hashes;
- replay, mutation, wrong-epoch, wrong-model, and wrong-weight negative tests.

E1A does not establish cryptographic correctness against a dishonest trace signer.

### E1B: cryptographically verifiable inference

One implementation must be selected after a measured feasibility gate:

- a proof of fixed-point actor inference with the public statement above; or
- an optimistic layer/block inference trace with data availability, challenge localization, bonds, timeout, and finalization.

The choice is based on measured proving time, verification cost, trace size, publication cost, and challenge complexity. No complete trust-chain claim is permitted before E1B.

## 8. Policy-update gate

The `CausalPolicyUpdateGate` evaluates a proposed weight vector against hold using only telemetry and queue state available at the decision epoch. It must never receive future outcomes, DAO actions, MPC actions, or a training teacher at runtime.

Revision 1 distinguishes:

- hard constraints: bounds, total, movement, authorized epochs, freshness, candidate availability, and application requirements;
- soft accept-or-hold rule: expected-score degradation versus hold within a configured tolerance.

Only the first category is a safety invariant. The second is a performance-control rule.

## 9. Candidate authorization and deterministic routing

The substrate adapter publishes a versioned candidate snapshot:

```text
candidateSetRoot
candidateSetVersion
substrateAdapterId
sourceChainId
destinationChainId
validFrom
validUntil
relay records and eligibility flags
```

The controller may rank only candidates in this snapshot. `CharonRouter` specifies:

- fixed-point MAUT scoring;
- overflow and saturation behavior;
- stale-telemetry exclusion;
- canonical relay ordering by immutable `relayId`;
- score tie-break by lowest canonical `relayId`;
- empty-set and all-stale fallback;
- application constraints and adapter compatibility.

Names, RPC ordering, process IDs, and local ports are not canonical relay identifiers.

## 10. Cross-chain adapter and receipts

The router calls an `IRelayAdapter` implementation after selection. Each adapter must expose a common request/receipt mapping while retaining provider-specific evidence.

A request progresses through:

```text
DISPATCHED
SOURCE_CONFIRMED
DELIVERED
DESTINATION_EXECUTED
DESTINATION_FINALIZED
```

Terminal alternatives are:

```text
FAILED
TIMED_OUT
RETRIED
```

Receipt evidence includes `messageId`, adapter and relay identifiers, source and destination blocks, confirmation/finality policy, execution status, fee, retries, timestamps, and failure code. Finality is chain-specific; a block timestamp or a single success boolean is insufficient.

## 11. State machine

The protocol state machine is:

```text
TelemetryAccepted
 -> RoundOpened
 -> WorkerSetFinalized
 -> UpdatesAvailable
 -> ModelProposed
 -> ModelFinalized
 -> ActionProposed
 -> ActionVerified
 -> WeightsAccepted
 -> CandidateSetBound
 -> RouteSelected
 -> MessageDispatched
 -> SourceConfirmed
 -> DestinationExecuted
 -> DestinationFinalized
```

Every transition is monotonic for a `(requestId, policyEpoch)` domain and has explicit timeout and failure transitions. Replays across chains, epochs, applications, model formats, or metric schemas are rejected.

## 12. Evidence manifest

One end-to-end request trace emits a manifest binding:

```text
requestId, applicationId, sourceChainId, destinationChainId
telemetryEpoch, telemetryBundleHash, telemetryStatementHash
federationRound, workerSetRoot, workerUpdateRoot, aggregationTraceRoot
finalizedModelHash
observationHash, currentWeightHash, inferenceTraceHash, actionHash
projectedWeightHash, gateDecisionHash, acceptedWeightHash
candidateSetRoot, candidateSetVersion, selectedRelayId, substrateAdapterId
sourceTransactionHash, dispatchMessageId
destinationTransactionHash, destinationReceiptHash
protocolVersion, modelFormatVersion, metricSchemaVersion
```

The manifest is complete only when all required receipts are finalized and all referenced artifacts are retrievable. Mutating any bound field must invalidate verification or a negative test.

## 13. Contracts and implementation boundaries

The target contract set is intentionally modular:

- `TelemetryRegistry`: accepted attestation statements and metric-bundle commitments;
- `FederationRoundRegistry`: membership snapshot, update receipts/root/bitmap, challenge window;
- `ModelFinalizationRegistry`: aggregation trace, challenges, finalized fixed model;
- `PolicyInferenceRegistry`: E1A trace binding and eventual E1B proof/challenge state;
- `CausalPolicyUpdateGate`: hard constraints plus soft accept-or-hold decision;
- `CandidateSetRegistry`: substrate-authorized, versioned relay set;
- `CharonRouter`: deterministic score, tie-break, selection, and dispatch;
- `IRelayAdapter`: provider-specific source dispatch and receipt normalization;
- `DestinationReceiver`: replay-safe application execution and receipt emission.

Existing contracts and collectors are reused only where their state and hashes satisfy this specification. Deployment scripts must refuse stale artifact bytecode and schema mismatches.

## 14. Delivery gates

| Gate | Mandatory exit evidence |
|---|---|
| E0 | canonical fixed model artifacts, equivalence report, determinism and mutation tests |
| E1A | complete signed/hash-bound trace, replay and field-mutation negative tests |
| E1B | proof or optimistic inference verification with measured cost and invalid-trace tests |
| E2 | one real source-to-destination request trace with a complete manifest |
| E3 | invalid telemetry, membership, model, action, weights, candidate set, route, and receipt rejection |
| E4 | at least two chain pairs and two real adapter/provider families, including retry/failure/timeout |
| E5 | strong baselines, OOD and Byzantine campaign, sensitivities, immutable public artifact |

Scenario 1--6 publication experiments are not rerun until E2 passes. Existing evidence is preserved and cannot be relabeled as E2E evidence.

## 15. Publication terminology

Permitted before E1B/E2:

- deterministic fixed-point deployment runtime;
- auditable model/action commitments;
- component-level testnet verification;
- local or simulated routing evaluation.

Permitted only after E1B/E2:

- cryptographically bound policy inference;
- complete decision-chain binding;
- end-to-end auditable cross-chain routing request.

Permitted only after E4:

- real multi-chain, multi-adapter evaluation.
