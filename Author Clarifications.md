# Author Clarifications

Date: 2026-08-02  
Canonical paper architecture: Charon V2.9.4

This file separates the implementation and evidence used by the revised paper
from historical prototypes. Exact commands and immutable-result governance are
documented in `REPRODUCE.md` and `PUBLICATION_CANONICAL_RESULTS_V294.md`.

## What is actually implemented?

- An autonomous cumulative Soft Actor-Critic controller for five bounded MAUT
  weights. Its observation has 26 dimensions; its action is a four-dimensional
  continuous residual mapped to five zero-sum weight changes.
- Feasible weights remain in `[12,38]`, sum to 100, and change by no more than
  four points per coordinate per control epoch. A rejected update holds the
  currently accepted weights; it does not reset to the initialization vector.
- Deterministic frozen-policy evaluation. DAO initializes the system and may be
  an emergency fallback, but does not set routine runtime actions. MPC and the
  demonstration teacher are comparators/training aids, not runtime inputs.
- Thirty non-IID SAC workers, 20 federation rounds, and a ten-iteration
  geometric median over all 62,218 online actor/Q1/Q2 parameters.
- Coverage-aware federation with private non-IID and shared-coverage rounds.
  Behavior cloning and DAgger are used only during training.
- A feedback-aware Byzantine experiment for persistent sign-flip,
  model-replacement, and ALIE attacks at 9/30 workers.
- Four Groth16/BN254 circuits that make a fixed-point Weiszfeld aggregation
  transcript challengeable: initial-state, distance, inverse, and coordinate
  transition proofs.
- A Solidity fraud-proof registry and four verifier contracts. The canonical
  evidence contains 120/120 verified local proofs and 12/12 Base Sepolia
  challenge-resolution chains.
- Authenticated telemetry statement checks for request identity, context,
  signature, freshness, and replay protection, with 114/114 negative tests.
- Reproducible controlled-routing simulations, paired timing sensitivity,
  frozen seed partitions, bootstrap confidence intervals, checksums, configs,
  scripts, lockfiles, and raw evidence.

## Which components are conceptual or outside the final claim?

- Full data availability, KZG publication, omission resistance, and proof that
  every enrolled worker was included are not implemented. The fraud-proof path
  assumes available committed data and an honest challenger.
- The circuits prove the declared fixed-point transition, not bit-identical
  JavaScript float64 training, honest local datasets, or honest local objectives.
- Strict privacy is not established: raw data remain local, but neither secure
  aggregation nor differential privacy is implemented.
- Endpoint truth, provider quorum, canonical block-hash binding, and reorg policy
  are not guaranteed by the authenticated statement alone.
- Sybil enrollment, backdoors, adaptive collusion, and universal Byzantine
  convergence are outside the evaluated threat model.
- LayerZero-inspired and zkBridge-inspired results are routing abstractions in a
  shared simulator, not production deployments of those protocols.
- Scenario 4 is a discrete-event two-timescale sensitivity experiment, not a
  production throughput measurement.

## What happened to VDF and the old integrated Fast Loop?

The repository retains historical Wesolowski VDF, zkTLS, and atomic-composition
prototypes as engineering evidence. They are not part of the final V2.9.4 paper
architecture. The revised paper makes no physical/geographic-latency claim and
does not claim that VDF, zkTLS, and SAC aggregation are combined in one SNARK.

The paper-facing Fast Loop is the authenticated telemetry and relay-control
path. Its final cryptographic claim is statement checking plus challengeable
fixed-point geometric-median aggregation.

## Can the experiments be rerun?

Yes. The repository contains the commands, configurations, seeds, raw outputs,
plotting scripts, circuit artifacts, deployment receipts, and lockfiles. Heavy
SAC/federated reruns require hours to days depending on hardware; plot and
summary regeneration is substantially faster.

Final seeds 41--60 were opened once under the frozen V2.9.4 protocol. They must
not be used for further tuning or repeated until a favorable outcome appears.
Any new architecture requires a new preregistered seed split and run identity.

## Can the paper claim full DA/KZG?

No. The correct claim is an optimistic, challengeable aggregation prototype
under data-availability and honest-challenger assumptions. Full DA/KZG should be
implemented and evaluated separately before it appears as a completed system.

## Canonical result boundary

The strongest supported result is: in the declared controlled-routing test,
five frozen federated actors crossed with 20 one-time final seeds improve
constrained utility over retuned static ACHERON by 0.011571 (two-way bootstrap
95% CI 0.009550--0.013667), are non-inferior to the causal MPC diagnostic under
the preregistered 0.003 margin, and degrade by at most 0.000092 in paired mean
utility under the three evaluated 9/30 feedback-aware attacks.

This is not a claim of universal superiority, production bridge performance,
or universal Byzantine tolerance.
