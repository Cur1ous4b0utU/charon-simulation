# Scenario 3 — Geometric-Median Federated SAC Proof Protocol

## Status and scope

This protocol replaces the historical DQN coordinate-median proof benchmark for the current CHARON V2.9 federation architecture.

- Runtime federation: 30 workers; geometric median over the concatenated actor, Q1 and Q2 online tensors; 62,218 parameters; 10 Weiszfeld iterations.
- Proof deployment profile: deterministic signed fixed-point values encoded as `uint32`, with inverse-distance weights scaled by `2^64`.
- Proving system: Groth16 over BN254 (`bn128`).
- Verification model: optimistic, commitment-bound fraud proofs under an explicit data-availability assumption.

The proof profile deliberately does **not** claim bit-for-bit equivalence to the JavaScript `float64` training implementation. A model accepted for deployment is the committed fixed-point output. Quantization must therefore occur before the challenge window and before the atomic model swap.

The generated zkeys use the existing Powers of Tau file plus one fresh local phase-2 contribution per circuit. This is adequate for reproducible engineering benchmarks, but it is a development setup—not a production multi-party ceremony. A deployment claim requires a documented MPC ceremony or a proving system without circuit-specific trusted setup.

## Why this is not one monolithic SNARK

One exact proof of 30 × 62,218 floating-point parameters across ten geometric-median iterations would require proving millions of square, square-root, division and update operations, including JavaScript floating-point semantics. That is not a credible Groth16 fast-loop design.

Instead, the proposer commits to the complete trace and any incorrect step can be challenged. The protocol has four circuit types:

1. `geometric_median_initial.circom`: proves one coordinate of the rounded 30-worker FedAvg initialization.
2. `geometric_median_distance.circom`: proves one 16-coordinate transition of a worker's squared-distance accumulator.
3. `geometric_median_inverse.circom`: proves integer square root and `floor(2^64 / max(1,distance))` for one worker.
4. `geometric_median_coordinate.circom`: proves one rounded inverse-distance weighted coordinate transition.

All worker tensors, iterate roots, per-iteration distance-trace roots and inverse-weight roots are bound to the proposal. The reference registry is `contracts/GeometricMedianFraudProofRegistry.sol`.

### Distance-to-weight binding

For a fixed iteration `h` and worker `i`, the distance trace is a committed
prefix reduction, rather than a collection of independent block totals.  Let
`B = ceil(62,218 / 16) = 3,889`; the trace states are bound by a per-worker
Merkle root:

```text
S[i,0] = 0
S[i,b+1] = S[i,b] + sum_{j=16b}^{min(16b+15,62,217)}
                    (q(theta[j]) - q(theta_i[j]))^2
D2[i] = S[i,B]
d[i]  = floor(sqrt(D2[i]))
dbar[i] = max(1, d[i])
omega[i] = floor(2^64 / dbar[i])
```

The distance challenge authenticates both `S[i,b]` and `S[i,b+1]` into the
same trace root and binds each opened parameter to the worker and iterate
Merkle roots.  Crucially, when `b=0` the circuit enforces `S[i,0]=0`; this
prevents a constant offset from being added to every otherwise valid prefix
state.  The inverse challenge authenticates `S[i,B]` under that same trace
root, proves the integer-square-root inequalities and the exact floor
division, and authenticates `omega[i]` into the inverse-weight root.  The
coordinate challenge consumes only weights authenticated under that root.

All values are offset-encoded `uint32` values (the common `2^31` offset
cancels in coordinate differences); block accumulators are range-constrained
to 96 bits, distances to 48 bits, and inverse weights to 65 bits.  The final
partial block has only ten live coordinates; the remaining six slots are
forced to contribute zero.  No real-valued epsilon is used in this deployment
profile: its deterministic zero-distance clamp is exactly `max(1,d[i])`.

This is still an optimistic protocol: soundness of the complete trace requires
data availability and at least one honest challenger to challenge an invalid
transition during the response window.  It is not a monolithic proof that all
3,889 transitions were verified on chain.

## Soundness assumptions

The claim requires:

- committed worker tensors and intermediate traces remain available during the challenge window;
- at least one honest challenger checks the published trace;
- the fixed-point encoding and quantization policy are part of the deployment specification;
- the trusted setup artifacts and verification keys match the published manifests.

It does not prove that local training data were honest, that the SAC objective was correct, or that the fixed-point result is identical to the prior `float64` result.

## Reproduction

Compile once:

```powershell
npm run compile:geometric-median-fraud-proof
```

Preflight:

```powershell
npm run benchmark:scenario3 -- `
  --repetitions 30 `
  --warmup 3 `
  --run-id scenario3-geometric-median-fraud-proof-canonical-01
```

Canonical local benchmark:

```powershell
npm run benchmark:scenario3 -- `
  --run `
  --repetitions 30 `
  --warmup 3 `
  --seed Charon2026-geometric-median-fraud-proof `
  --run-id scenario3-geometric-median-fraud-proof-canonical-01
```

Build the prefix-anchored 62,218-parameter artifacts without overwriting the
historical proving keys or Solidity verifiers:

```powershell
node circuits/compile.js `
  --circuits geometric_median_initial,geometric_median_distance,geometric_median_inverse,geometric_median_coordinate `
  --out-dir build/zkp/geometric_median_distance_anchor_v2 `
  --verifier-dir contracts/generated/geometric_median_distance_anchor_v2

node script/audit_geometric_median_distance_anchor.js `
  --run-id geometric-median-distance-anchor-v2-audit-01
```

The audit must both verify an honest full-size block-zero proof and reject a
separately committed trace whose every prefix state is shifted by `C=1`.
Historical zkeys, verifier deployments and public receipts generated before
this anchor was added do not demonstrate the anchored transition and remain
historical evidence only.

### Intrinsic-four public migration preflight

The isolated public profile takes the exact frozen Phase-11 terminal worker
tensor file as its source, verifies its SHA-256 before any optional deployment,
and quantizes each value to Q1e9 (nearest, ties away from zero) before applying
the circuit's offset-uint32 encoding.  It does not reuse the historical
deployment namespace.

```powershell
node script/compile_geometric_median_anchor_v2_contracts.js --run

powershell -ExecutionPolicy Bypass `
  -File script/run-intrinsic-four-geometric-median-anchor-v2-testnet.ps1 `
  -Count 3 `
  -RunId intrinsic-four-geometric-median-anchor-v2-testnet-canonical-01
```

The read-only preflight must report profile
`intrinsic-four-geometric-median-distance-anchor-v2`, tensor SHA-256
`d333b5c6f9fca6b5ccf3c39edefec8c5c879d10832f670c06aa143f8fb175acb`,
and either absent contracts or exact anchor-v2 runtime matches.  A paid run is
deliberately opt-in: it additionally requires `-Send -DeployCurrent` and a
fresh run ID.  Preflight alone is not public challenge-resolution evidence.

The canonical public run
`intrinsic-four-geometric-median-anchor-v2-testnet-canonical-01` subsequently
deployed the isolated stack and verified 12/12 challenge-resolution chains.
Its scalability table is regenerated without sending transactions by:

```powershell
node script/analyze_geometric_median_verification_scalability.js --query-public
```

The output files are `verification_scalability.json`, `.csv`, and `.md` inside
the canonical evidence directory.  `--query-public` performs read-only gas
estimation against the deployed verifiers.

One measured repetition is a challenge bundle containing four independent proofs. The reported four-proof gas total is diagnostic: an honest epoch with no dispute pays proposal/finalization costs, while a dispute submits only the challenged transition proof(s), not every possible proof in the trace.

## Relationship to other Scenario 3 components

Wesolowski VDF, Reclaim zkTLS, and the integrated Fast Loop are separate component/integration benchmarks. They are not combined with the geometric-median trace into a single SNARK. Their existing evidence remains valid only for their stated independent scope; it does not substitute for this aggregation proof.
