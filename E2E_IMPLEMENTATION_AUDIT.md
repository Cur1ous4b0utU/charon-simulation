# CHARON E2E Implementation Audit

Audit date: 2026-08-04  
Target specification: `END_TO_END_SYSTEM_SPEC.md` revision 1  
Rule: this audit does not reinterpret historical V2.0--V2.9.5 evidence as full-system evidence.

## Executive finding

The repository contains substantial real implementations: autonomous SAC routing simulation, Byzantine-aware federated aggregation, fixed-step Weiszfeld fraud-proof circuits, Base Sepolia verification receipts, Reclaim-backed telemetry experiments, local and public-testnet request chains, and deployment/process tooling. The remaining problem is composition: no current request trace cryptographically binds all of telemetry, finalized model, actor inference, accepted weights, authorized candidates, selected adapter, and destination finality.

The shortest defensible path is E0 -> E1A -> E1B -> E2. E0 and E1A now pass locally. E1B revision 1 now implements and measures model-root-bound optimistic arithmetic challenges, but data availability and the MAUT projection/gate binding remain open. Re-running publication scenarios before E2 would not address the primary review concern.

## Component mapping

| Required component | Current implementation | Status | Required change |
|---|---|---|---|
| Canonical actor | `script/SACResidualAgentV28.js` float TensorFlow actor | Partial | Convert frozen actor to authoritative fixed integer artifact; use it in deployment evaluation |
| Action/projection | `script/lib/v28-cumulative-sac-environment.js` 4D tanh, zero-sum lift, bounded projection | Implemented in float | Mirror with canonical integer arithmetic and bind hashes |
| Policy-update gate | expected proposal-versus-hold comparison in V2.8 runtime | Implemented as performance gate | Rename; separate hard invariants from soft accept/hold; bind decision inputs |
| Federation | 30-worker SAC and Byzantine-aware geometric-median training pipeline | Implemented experimentally | Bind signed membership/update snapshot to finalized deployment model |
| Aggregation proof | four fixed-point Weiszfeld challenge circuits and registry | Implemented component | Add inclusion/omission, DA, full lifecycle, and canonical model output binding |
| Telemetry proof | Reclaim benchmark and integrated Fast Loop experiments | Implemented component | Define accepted statement schema and bind metric bundle/epoch into routing observation |
| Candidate set | relay registry and simulator eligibility rules | Partial | Add versioned authorized candidate-set root and immutable relay identifiers |
| Deterministic selection | MAUT ranking with name-based tie-break in simulator | Partial | Canonical integer scoring, `relayId` tie-break, stale/empty fallback in router contract |
| Source/relay/destination trace | `collect_real_e2e_evidence.js` and local benchmark | Implemented operationally | Link it to policy/model/candidate commitments and chain-specific finality state |
| Adapter interface | prover scripts and source/destination contracts | Ad hoc | Introduce normalized `IRelayAdapter` and provider-specific adapters |
| Destination receipt | transaction receipts and target receiver events | Partial | Add lifecycle status, message binding, retry/failure code, and finality policy |
| Evidence artifact | numerous run manifests and freeze scripts | Strong component support | Introduce one domain-separated E2E request manifest and immutable release package |

## E0 implementation added by this revision

- `configs/e2e-canonical-runtime-v1.json`: predeclared arithmetic, source artifacts, diagnostic seeds, and equivalence thresholds.
- `script/lib/canonical-fixed-actor.js`: integer actor conversion, model commitment, deterministic inference, projection, and inference-statement commitments.
- `script/audit_e0_fixed_actor.js`: converts the five clean frozen actors and audits them on fresh diagnostic workloads without consuming locked-final seeds.
- `test/canonicalFixedActor.unit.test.js`: arithmetic accuracy, determinism, tamper rejection, projection invariants, and domain-bound statement tests.

E0 deliberately does not modify or overwrite V2.9.4 actors, results, plots, contracts, deployments, or testnet evidence.

## Trust gaps that remain after E0 and E1A

1. The on-chain system does not yet know the canonical fixed actor commitment.
2. E1B revision 1 can challenge dense/ReLU and final-tanh arithmetic, but it does not yet guarantee challenge-data availability or verify the downstream projection/gate.
3. Worker membership, inclusion, omission, and data availability are not closed in one finalization lifecycle.
4. Candidate-set authorization is not bound to a policy decision.
5. Existing cross-chain traces do not bind their relay choice to a verified actor action.
6. Destination success receipts do not yet express adapter-independent execution and finality semantics.

Therefore an E0 pass authorizes E1A engineering only. It does not authorize a full-system or cryptographically verified inference claim.

## E1A trace foundation added by this revision

- `script/lib/e2e-trust-trace.js` defines the ordered success state machine, canonical event hashing, application/chain/version-bound inference signatures, candidate-set commitments, and full trace validation.
- `test/e2eTrustTrace.unit.test.js` verifies the success path and rejects skipped transitions, incomplete traces, field mutation, wrong-model binding, unauthorized signers, cross-application replay, and candidate-set mutation.

This is deliberately labeled `E1A_SIGNED_AUDIT_TRACE_NOT_CRYPTOGRAPHIC_INFERENCE_PROOF`. It provides deterministic auditability and replay protection. E1B is still required to establish that the signed action was computed correctly by the finalized model.

## E1B revision-1 arithmetic verifier added by this revision

- `script/lib/optimistic-fixed-inference.js` derives a 264-neuron ordered Merkle commitment from the authoritative 21,000-parameter E0 actor and constructs localized neuron/action challenges.
- `contracts/FixedPointInferenceVerifier.sol` enforces the canonical `26->128->128->8` dimensions and adjudicates fixed dense/ReLU and canonical integer-tanh claims.
- `contracts/OptimisticInferenceRegistry.sol` binds an owner-authorized model commitment to its neuron root and implements proposer/challenger bonds, replay protection, challenge deadlines, rejection, finalization, and pull-payment settlement.
- `test/optimisticFixedInference.unit.test.js` and `test/optimisticInference.contract.test.js` cover commitment integrity, arithmetic fraud, invalid proofs, truncated vectors, replay, bonds, and finalization.
- `evidence/e2e-e1b/e1b-optimistic-inference-local-02/evidence.json` is the hardened local result. It uses frozen actor seed 351, not a toy reporting model: 21,000 parameters, 264 neuron blocks, Merkle depth 9, and successful injected neuron/action fraud detection.

Measured local-EVM adjudication gas was 174,428, 302,712, and 257,766 gas for valid layer-0/1/2 neuron challenges; 116,196 gas for a valid action challenge; 324,810 gas for an accepted neuron-fraud challenge; and 103,797 gas for an accepted action-fraud challenge. These are local engineering measurements, not public-testnet cost claims.

The decision is `E1B_OPTIMISTIC_FIXED_INFERENCE_ARITHMETIC_PASS`. It is intentionally narrower than an E1B trust-closure pass: the registry currently records a DA artifact hash but does not force availability, and it does not adjudicate residual lifting, bounded MAUT projection, or the causal accept/hold gate.

## E1B revision-2 implementation status

Revision 2 is implemented locally in `FixedPointPolicyVerifier.sol` and
`OptimisticInferenceRegistryV2.sol`. It adds exact Solidity parity for the E0
residual lift and bounded-simplex projection, verifies accept/hold consistency,
and provides reveal-or-slash availability challenges. Availability can target
the observation, any layer output, action, current/projected/accepted weights,
or an individual model-neuron preimage; generic artifact chunks are supplementary.

The revision-2 unit suite passes 6/6 and its contract suite passes 6/6. The full
cryptographic contract regression suite passes 28/28. Canonical local evidence is
stored at `evidence/e2e-e1b/e1b-revision2-local-canonical-01/evidence.json`.
It uses frozen actor seed 351 (21,000 parameters), a 249,843-byte canonical
artifact split into 244 chunks, and records successful projection-fraud detection
and unavailable-observation slashing.

Measured local-EVM gas is 223,435 for a valid policy challenge, 223,008 for a
successful projection-fraud challenge, 51,452 for action-preimage revelation,
142,840 for model-neuron revelation, 78,976 for the last generic artifact chunk,
and 45,456 to settle an expired unavailable-observation challenge.

The committed hold/proposal scores are still scalar inputs: E2 must derive them
from authenticated telemetry, queue state, and the bound candidate snapshot.

## Reuse decisions

### Reuse

- SAC frozen-actor artifact format as the source of one-time float-to-fixed conversion;
- current 26-dimensional observation layout;
- current 4D action and cumulative accepted-weight semantics;
- existing relay metrics and eligibility logic as test vectors;
- current geometric-median proof modules as arithmetic challenge components;
- receipt collection, checkpointing, RPC sanitization, and freeze-script patterns.

### Refactor behind a new interface

- relay registries into candidate authorization versus metric storage;
- policy-update gate into hard checks and soft accept/hold;
- source/prover/destination scripts behind `IRelayAdapter` lifecycle events;
- evidence collection into a single request manifest builder and validator.

### Do not place on the critical path

- VDF verification;
- combined Fast Loop claims;
- re-running Scenarios 1--6;
- additional SAC tuning;
- paid multi-chain campaigns before E2 local/state-machine negative tests pass.

## Completed E0 command

Run E0 with:

```powershell
npm run audit:e0-fixed-actor -- --run --run-id e0-fixed-actor-canonical-01
```

Expected output:

```text
evidence/e2e-e0/e0-fixed-actor-canonical-01/
  audit.json
  equivalence_rows.csv
  models.csv
  models/algorithm-seed-351.fixed.json
  ...
```

If E0 fails a predeclared threshold, the fixed arithmetic or activation must be redesigned under a new config version and run ID. Thresholds must not be relaxed in place.

E0 passed under the frozen thresholds. E1B revision-1 local evidence can be reproduced with:

```powershell
$runtime = Join-Path (Get-Location) '.run\hardhat-vdf-development\AppData'
$env:APPDATA = Join-Path $runtime 'Roaming'
$env:LOCALAPPDATA = Join-Path $runtime 'Local'
npm run evidence:e1b-inference -- --run --run-id <fresh-run-id>
```

## Immediate next gate

E1B revision-2 local evidence now passes. E2 must derive the committed gate scores from authenticated inputs and connect
the verified accepted weights to candidate authorization, deterministic route
selection, an adapter dispatch, and destination finality.

## E2 local vertical slice

`CanonicalCandidateRouter.sol` now authorizes a complete versioned candidate
snapshot, recomputes current/proposed gate scores from the full committed material,
requires a finalized E1B-r2 decision, selects the highest fixed-point MAUT score,
and applies the lowest immutable relay ID as the exact-score tie break. Candidate
mutation, omission, staleness, ineligibility, and ungrounded gate scores fail closed.

The same contract binds a selected route to an authorized adapter and enforces the
ordered lifecycle `Selected -> Dispatched -> SourceConfirmed -> DestinationExecuted
-> DestinationFinalized`, with a terminal failure alternative. The mock adapter is
an interface/state-machine implementation only, not an independent provider claim.

Canonical local evidence is stored at
`evidence/e2e-e2/e2-vertical-slice-local-canonical-01/evidence.json`. It uses the
frozen 21,000-parameter actor and ten trace-grounded candidate records generated
from diagnostic workload seed 501. The run selected one authorized relay, produced
a bound message ID, and reached final status 5 (`DestinationFinalized`). Measured
local gas was 501,622 for gate recomputation plus deterministic selection, 125,867
for adapter dispatch, and approximately 63.4k for each receipt/finality transition.

The full contract regression suite passed 32/32 before E2C was added. The current decision is
`E2_LOCAL_VERTICAL_SLICE_PASS`. The remaining system gap is a real provider adapter
and chain-specific public-network confirmation/finality evidence; the local mock
cannot substantiate an independent cross-chain transport claim.

## E2C threshold-attested adapter implementation

`CanonicalAttestedSourceAdapter.sol` and `CanonicalDestinationReceiver.sol` now
implement the next deployable profile. A fixed reporter quorum binds source
confirmation, destination execution, and a 12-confirmation destination policy to
the E2 route and message ID. The receiver executes real destination calldata,
commits return data, and rejects replay. The adapter can advance only through the
ordered `CanonicalCandidateRouter` lifecycle.

The focused E2C contract suite passes 3/3, including real target execution,
insufficient/unauthorized/duplicate/cross-stage signature rejection, replay
rejection, and finality-depth rejection. `deploy_e2c_attested_profile.js` defaults
to read-only preflight; paid deployment requires the explicit pair
`--send --deploy-current` plus a fresh run ID.

This closes the adapter interface and local lifecycle implementation gap, but not
the public evidence gap. The reporter quorum is an explicit trust assumption and
is not equivalent to a destination light client. No public deployment or paid
message was sent during this implementation step.

After adding E2C to `run-contract-tests.js`, the complete contract regression
suite passes 35/35 in 337.2 seconds. This includes the legacy and Wesolowski VDF
verifiers, integrated Fast Loop, robust/geometric-median registries, E1B revisions
1 and 2, E2 candidate routing, and all E2C attestation/receiver tests.

The E2C deployment path can now either reuse an owner-controlled frozen router or
deploy the complete current source stack: fixed inference verifier, policy
verifier, E1B-r2 registry, E2 router, canonical model authorization, source
adapter, destination receiver, and destination application. The separate
`collect_e2c_attested_evidence.js` collector constructs the canonical actor trace
and ten-candidate snapshot, waits out the 300-block inference challenge window,
selects and dispatches the bound route, executes real destination application
state, waits for 12 confirmations, and closes the source lifecycle. Both scripts
are read-only by default and refuse paid writes without explicit flags/fresh IDs.

The implementation is ready for public preflight, but this environment could not
reach the configured public RPC endpoints during the read-only check. The request
timed out before any write branch. Public contract addresses and transaction
receipts therefore remain genuinely absent and must not be claimed yet.
