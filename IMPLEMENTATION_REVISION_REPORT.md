# Implementation Revision Report

Date: 2026-08-02  
Canonical version: Charon V2.9.4

## Final architecture used by the manuscript

Charon is an autonomous relay-control layer built on the MAUT relay scoring
inherited from ACHERON. At each controller epoch, a frozen SAC actor observes a
26-dimensional state and proposes a continuous residual for the five MAUT
weights. The residual is converted into a zero-sum five-vector, projected into
the bounded simplex, rate-limited, checked by a safety shield, and accumulated
from the currently accepted weight vector. DAO does not routinely reset or
select weights.

The actor and twin critics use two 128-unit hidden layers. The canonical
controller uses deterministic evaluation, actor learning rate `5e-5`, critic
learning rate `3e-4`, discount `1`, Polyak coefficient `0.005`, automatic
entropy tuning initialized at `0.1`, target entropy `-4`, reward scale `10`, and
an accepted-movement penalty of `0.00025` per L1 unit.

## Federated training

- 30 SAC workers and 20 federation rounds.
- One local episode per worker per round.
- Non-IID private shards interleaved with shared-coverage rounds.
- Behavior cloning and DAgger labels are training-only.
- A ten-iteration geometric median aggregates the 62,218 online parameters of
  actor, Q1, and Q2. Target networks and optimizer state remain local/rebuilt;
  they are not silently counted as aggregated parameters.
- The frozen runtime actor receives no teacher, DAO, or MPC action.

## Cryptographic alignment

The final proof profile matches the geometric-median deployment operator. Four
Groth16/BN254 circuits challenge a fixed-point Weiszfeld transcript:

1. the initial aggregate;
2. a worker-to-center distance block;
3. the inverse-distance term; and
4. a coordinate update.

This is an optimistic transition-fraud proof, not a monolithic proof of all SAC
training. It assumes committed update data are available to an honest
challenger. It does not prove local-data honesty, complete participation,
float64 equivalence, or full DA/KZG.

Canonical Scenario 3 evidence contains 120/120 verified local proofs and 12/12
Base Sepolia challenge-resolution chains. The four local proof types use
385,284, 315,934, 14,702, and 498,912 R1CS constraints respectively. Historical
DQN/FedAvg/coordinate-median and VDF experiments remain provenance only and are
not mixed into the final claims.

## Frozen evaluation protocol

- Development, validation, and final evidence are stored separately.
- Five frozen federated actors are crossed with 20 final workload seeds,
  three schedule families, and two relay profiles.
- Final seeds 41--60 were opened once after architecture and thresholds were
  frozen; they are not available for retuning.
- Comparators use matched telemetry, action bounds, activation delay, outcome
  draws, and workload cells: retuned static ACHERON, causal MPC, periodic DAO
  with five-epoch delay, and event DAO with the same delay.
- Uncertainty uses a two-way bootstrap over actor and environment seeds.

The locked final result is +0.011571 constrained utility over retuned static
ACHERON (95% CI 0.009550--0.013667). Charon is non-inferior to causal MPC under
the predeclared 0.003 margin and improves over periodic/event DAO by 0.015461
and 0.015288.

## Byzantine evidence

The evaluated adversary corrupts 9 of 30 workers persistently and observes
feedback. Under sign-flip, model-replacement, and ALIE attacks, paired utility
degradation relative to clean federation is -0.000044, -0.000092, and -0.000053.
These results support Byzantine-aware robustness within the declared attack
suite. They are not a universal convergence theorem and do not cover Sybil,
backdoor, adaptive-collusion, or 50% Byzantine settings.

## Six canonical scenarios

1. Locked final relay-control utility and secondary LayerZero-/zkBridge-inspired
   routing abstractions.
2. Authenticated telemetry negative tests (114/114).
3. Fixed-point geometric-median fraud proofs locally and on Base Sepolia.
4. Paired dual-loop versus serialized-loop discrete-event sensitivity.
5. Federated SAC training diagnostics.
6. Locked-final feedback-aware Byzantine robustness.

The plots and machine-readable summaries are regenerated from
`metrics/publication_canonical_v294` and frozen evidence listed in
`PUBLICATION_CANONICAL_RESULTS_V294.md`.

## Explicit non-claims

- No physical or geographic latency proof.
- No production LayerZero or zkBridge lifecycle benchmark.
- No production-chain throughput claim from Scenario 4.
- No full DA/KZG, secure aggregation, or differential privacy.
- No endpoint quorum/reorg guarantee.
- No single combined VDF/zkTLS/SAC SNARK.

The final manuscript source is in `manuscript/latex`; reproducibility commands
are in `REPRODUCE.md`.
