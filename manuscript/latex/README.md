# Charon V2.9.4 manuscript package

This directory contains the page-unconstrained IEEEtran revision aligned with
the frozen V2.9.4 architecture and the six canonical experimental scenarios.
The author block is intentionally empty.

## Contents

- `main.tex`: complete revised manuscript.
- `refs.bib`: bibliography, including SAC, DAgger, geometric-median, robust-FL,
  cross-chain, and proof-system primary sources.
- `assets/charon_v294_architecture.pdf`: final architecture diagram.
- `assets/scenario1_...pdf` through `assets/scenario6_...pdf`: canonical figures
  regenerated from checksum-recorded evidence.
- `assets/supplement_zktls_vdf_components.pdf`: standalone historical zkTLS
  and VDF component measurements; explicitly excluded from the V2.9.4 SAC
  control-path cost.
- `main.pdf`: compiled preview after local QA.
- `REVISION_TRACEABILITY.md`: mapping from reviewer/revision requirements to
  the current implementation and evidence.

## Canonical scientific identity

- Control: autonomous cumulative SAC, not DQN.
- Observation: 26 dimensions.
- Action: four stochastic values mapped to a five-dimensional zero-sum MAUT
  residual, projected into weights in `[12,38]`, total 100, with a maximum
  four-point coordinate change per epoch.
- Federation: 30 workers, 20 rounds, geometric median over 62,218 online
  actor/Q1/Q2 parameters.
- Runtime: deterministic frozen actor; no DAO, MPC, or teacher action input.
- Proof profile: four optimistic fixed-point geometric-median transition
  circuits under data availability and honest-challenger assumptions.

## Compile

Upload `main.tex`, `refs.bib`, and the `assets` directory to Overleaf and set
`main.tex` as the main file. The template remains `IEEEtran` conference mode.

## Before submission

1. Add authors, affiliations, email, funding, and acknowledgments.
2. Replace the Zenodo placeholder with an immutable release/DOI.
3. Do not rerun or retune on final seeds 41--60.
4. Keep LayerZero-inspired and zkBridge-inspired values labeled as routing
   simulation abstractions.
5. If page limits later apply, move secondary simulation, detailed proof
   tables, and artifact paths to a supplement without deleting claim limits.

## Claim guardrails

- The final claim is a frozen controlled-routing simulation result.
- Scenario 4 throughput is simulated sensitivity, not production throughput.
- The standalone VDF result supports sequential work, not physical latency,
  and is not combined with zkTLS or aggregation in one SNARK.
- zkTLS tests authenticate the implemented statement boundary, not endpoint
  truth, provider quorum, block-hash binding, or reorg policy.
- The aggregation proof is challengeable fixed-point execution, not a
  monolithic proof of float64 training or local-data honesty.
- Production DA/KZG, omission resistance, privacy, and universal Byzantine
  tolerance are not implemented.
