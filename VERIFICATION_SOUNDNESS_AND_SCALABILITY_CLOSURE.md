# Verification soundness and scalability closure

## Executive status

| Reviewer concern | Current status | Remaining boundary |
|---|---|---|
| L2-distance soundness link | **Closed for the anchor-v2 circuit and its stated optimistic assumptions** | This remains an optimistic fraud-proof protocol: soundness assumes data availability and at least one honest challenger during the challenge window. |
| Verification scalability | **Substantially closed with canonical intrinsic-four measurements** | Peak proving RAM is now measured locally. The public proposal/finalization receipt is still pending finalization after the 24-hour challenge window. The reported worst-case figure is the largest observed single valid-response dispute, not exhaustive challenge of all 1,851,398 transitions. |

The two concerns therefore no longer require another ML experiment or another public
challenge campaign. One small lifecycle action remains: finalize proposal `0` after
the challenge window and insert the observed finalization gas into the normal-path
decomposition.

## 1. L2-distance soundness link

### 1.1 Exact transition graph

For worker `i`, Weiszfeld iteration `h`, block size `K=16`, live model size
`M=62,218`, and `B=3,889` blocks, the committed trace is:

```text
signed Q1e9 parameter
  -> nearest/ties-away quantization
  -> offset-uint32 encoding x_bar = 2^31 + x
  -> authenticated worker/iterate coordinate leaves
  -> per-coordinate delta (offset cancels)
  -> squared contribution, masked to zero outside M
  -> S[i,0] = 0
  -> S[i,b+1] = S[i,b] + sum_{k in block b} delta[i,k]^2
  -> D2[i] = S[i,B]
  -> d[i] = floor(sqrt(D2[i]))
  -> d_bar[i] = max(1,d[i])
  -> q[i] = floor(2^64 / d_bar[i])
  -> committed inverse-weight leaf q[i]
  -> authenticated coordinate-update transition
```

The deployment profile uses the fixed clamp `epsilon = 1` in the integer
distance domain. It does not expose a proposer-selected epsilon.

### 1.2 Prefix origin and block reduction

`GeometricMedianDistanceTransition` now enforces:

```text
challengedBlock == 0  =>  priorAccumulator == 0.
```

Both `S[i,b]` and `S[i,b+1]` are authenticated under the same
`distanceTraceRoot`, at indices `b` and `b+1`. Every active coordinate in the
challenged block is authenticated against both:

- the selected worker-model root, itself opened under `workerModelRootsRoot`;
- the previous-iterate root for iteration `h`.

The circuit range-constrains encoded parameters to 32 bits and prefix
accumulators to 96 bits. The last partial block masks its six padding
coordinates, so they contribute zero.

The zero-prefix constraint is necessary. Without it, a malicious proposer
could commit `S'[i,b] = S[i,b] + C` for all `b`; every adjacent local transition
would remain valid while the terminal squared distance would be wrong. The
anchor-v2 regression constructs a separately committed trace with `C=1` and
confirms that the circuit rejects it.

### 1.3 Terminal reduction, square root, clamp, and inverse

The inverse-weight proof does not accept a free worker distance. It opens the
leaf at the fixed terminal index `B=3,889` under the same worker
`distanceTraceRoot`, then opens that root under the public
`distanceTraceRootsRoot` using the same `(proofDomain, iteration, worker)`.

It constrains the floor square root by:

```text
d^2 <= D2 < (d+1)^2.
```

The clamp is implemented as:

```text
d_bar = d + IsZero(d) = max(1,d).
```

The inverse-weight floor is constrained by:

```text
q * d_bar <= 2^64 < (q+1) * d_bar.
```

Finally, `(proofDomain, iteration, worker, q)` is authenticated under the
public `inverseWeightRoot`. The coordinate-update proof consumes values opened
from this committed inverse-weight root. Consequently, an inverse proof cannot
correctly invert an unrelated proposer-supplied distance while retaining the
public roots.

### 1.4 Domain separation and Merkle bindings

The Poseidon commitments use distinct domains:

| Object | Domain |
|---|---:|
| Worker parameter | 2101 |
| Worker model root | 2102 |
| Iterate parameter | 2103 |
| Distance prefix state | 2104 |
| Inverse weight | 2105 |
| Worker distance-trace root | 2106 |

Every leaf additionally binds the proof domain and its semantic indices. This
prevents reuse across proposals, iterations, workers, blocks, or coordinates.

### 1.5 Evidence

- Full-size anchor regression: `GEOMETRIC_MEDIAN_DISTANCE_PREFIX_ANCHOR_V2_PASS`.
- Honest block-zero Groth16 proof verifies.
- Independently committed constant-offset prefix attack is rejected.
- Fresh Base Sepolia verifier/registry deployment uses the anchor-v2 artifact.
- Public campaign verifies 12/12 challenge-resolution chains, three per class.
- Exact source tensor SHA-256:
  `d333b5c6f9fca6b5ccf3c39edefec8c5c879d10832f670c06aa143f8fb175acb`.

Primary evidence:

- `evidence/scenario3/geometric-median-distance-anchor-v2-audit-01/gate.json`
- `evidence/scenario3/intrinsic-four-geometric-median-anchor-v2-testnet-canonical-01/manifest.json`
- `circuits/geometric_median_distance.circom`
- `circuits/geometric_median_inverse.circom`
- `SCENARIO3_GEOMETRIC_MEDIAN_PROOF_PROTOCOL.md`

### 1.6 Claim boundary

This establishes the consistency of the localized fixed-point transition
graph under the committed roots. It is not:

- a monolithic proof that every transition was executed correctly;
- bit-identical proof of JavaScript float64 training;
- a safety proof without data availability and an honest challenger;
- a production multi-party trusted setup claim.

## 2. Verification scalability

### 2.1 Per-challenge measurements

The following table uses the canonical intrinsic-four anchor-v2 artifacts.
Proving time is the mean of three proofs generated for the public campaign.
Peak RSS comes from a separate no-transaction local run that reconstructed the
exact public commitments and generated one verified proof per class.

| Challenge | Constraints | Prove mean (s) | Peak RSS (GiB) | Proof (B) | PK (MiB) | VK JSON (KiB) | Direct verifier gas | Challenge gas | Resolution gas | Chain response (s) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Initialization | 384,844 | 10.589 | 3.951 | 256 | 164.57 | 3.40 | 238,169 | 75,977 | 258,501 | 4.00 |
| Distance | 316,141 | 9.684 | 3.628 | 256 | 141.02 | 3.93 | 258,798 | 76,064 | 280,866 | 3.33 |
| Inverse weight | 15,224 | 0.871 | 3.410 | 256 | 6.32 | 3.57 | 244,841 | 56,141 | 267,295 | 3.33 |
| Coordinate update | 499,306 | 14.430 | 4.035 | 256 | 204.07 | 3.93 | 259,153 | 76,027 | 283,077 | 4.00 |

`Direct verifier gas` is a read-only `eth_estimateGas` measurement against the
deployed verifier using accepted public proofs. `Resolution gas` is the actual
Base Sepolia receipt and includes registry bookkeeping plus the verifier call.

### 2.2 Proof and calldata semantics

- Groth16 proof payload: 8 BN254 field elements = 256 bytes.
- Challenge transaction calldata: 196 bytes.
- Resolution transaction calldata: 292 bytes, comprising selector, proposal
  ID, and the 256-byte proof.
- Merkle-opening on-chain calldata: **0 bytes**. Merkle paths are private
  Groth16 witness inputs rather than public transaction calldata.

The last point must be stated explicitly in the manuscript; otherwise readers
may incorrectly expect every Merkle sibling to appear in the transaction.

### 2.3 Trace and commitment overhead

Logical fixed-width trace payload:

| Component | Logical size |
|---|---:|
| 30 worker tensors, offset uint32 | 7,466,160 bytes |
| 11 iterates, offset uint32 | 2,737,592 bytes |
| 10 x 30 distance prefix traces, uint96 | 14,004,000 bytes |
| 10 x 30 inverse weights, uint64 | 2,400 bytes |
| **Total** | **24,210,152 bytes = 23.09 MiB** |

The proposal commits 33 public words:

```text
1 worker-root aggregate
+ 11 iterate roots
+ 10 distance-root aggregates
+ 10 inverse-weight roots
+ 1 data-availability commitment
= 33 words = 1,056 bytes
```

The observed proposal calldata is 1,060 bytes including the function selector.
The observed normal-path commitment proposal costs 849,306 gas.

### 2.4 Dispute cost

Mean gas for one challenge plus one valid resolution is:

| Challenge class | Pair gas |
|---|---:|
| Initialization | 334,478 |
| Distance | 356,930 |
| Inverse weight | 323,436 |
| Coordinate update | 359,104 |

The largest observed pair, using the maximum coordinate resolution receipt,
is 359,124 gas. A diagnostic one-of-each four-class bundle totals 1,373,948
gas.

These are operational localized-dispute costs. They must not be described as
the cost of exhaustively challenging every transition. The trace exposes:

- 62,218 initialization-coordinate transitions;
- 1,166,700 distance-block transitions (`10 x 30 x 3,889`);
- 300 inverse-weight transitions (`10 x 30`);
- 622,180 coordinate-update transitions (`10 x 62,218`);
- 1,851,398 challengeable transitions in total.

The protocol relies on optimistic detection and localized challenge, not
exhaustive on-chain enumeration. A fully exhaustive gas number would be
operationally meaningless under a one-day challenge window and is not claimed.

### 2.5 Normal-path lifecycle

Currently observed:

- commitment proposal gas: 849,306;
- proposal calldata: 1,060 bytes;
- bond: 0.01 ETH;
- proposal status: `PENDING` after all 12 valid challenge-resolution chains;
- bond state: retained until finalization.

Public finalization gas is the only missing receipt. It cannot be measured
before the contract's one-day challenge window expires. After finalization,
the scalability table should add:

```text
normal path = proposal gas + finalization gas
```

Do not substitute resolution gas for finalization gas.

### 2.6 Evidence and regeneration

- Canonical public evidence:
  `evidence/scenario3/intrinsic-four-geometric-median-anchor-v2-testnet-canonical-01/`
- Scalability JSON/CSV/Markdown:
  `verification_scalability.json`, `verification_scalability.csv`,
  `verification_scalability.md`
- Local memory profile:
  `evidence/scenario3/intrinsic-four-geometric-median-anchor-v2-local-memory-profile-01/memory_profile.json`
- Regeneration script:
  `script/analyze_geometric_median_verification_scalability.js`
- Local memory profiler:
  `script/profile_geometric_median_anchor_v2_memory.js`

## 3. Final manuscript guidance

The manuscript may now state that:

1. the terminal worker distance is cryptographically linked to the anchored
   full-vector prefix reduction, floor square root, fixed epsilon clamp, and
   committed inverse weight;
2. localized challenge scalability is measured separately for all four proof
   classes using the final intrinsic-four profile;
3. the public routing lifecycle gas figures are separate from fraud-proof
   verifier measurements.

It must not state that:

1. every one of the 1,851,398 transitions is always proven on chain;
2. the four-class bundle is exhaustive worst-case transcript verification;
3. fixed-point execution is bit-identical to float64 training;
4. finalization gas has been observed before `finalization_receipt.json` exists.

## 4. Closure decision

- **L2-distance soundness concern:** `CLOSED_FOR_ANCHOR_V2_OPTIMISTIC_SCOPE`.
- **Scalability measurement concern:**
  `MEASURED_AND_REPORTABLE_FINALIZATION_RECEIPT_PENDING`.

After the public finalization receipt is captured and the normal-path row is
updated, the second status may be promoted to:

```text
VERIFICATION_SCALABILITY_CLOSED_FOR_REPORTED_LOCALIZED_DISPUTE_SCOPE
```
