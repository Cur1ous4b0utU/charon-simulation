# Intrinsic-four optimistic-dispute economics

This table is post-processing of the completed Base Sepolia public challenge
run. It sent no new transaction. Gas excludes contract deployment.

| Lifecycle | Marginal challenge gas | Total gas | Ratio to normal |
|---|---:|---:|---:|
| Normal proposal + finalization | 0 | 886,442 | 1.000x |
| Initialization challenge + valid resolution | 334,478 | 1,220,920 | 1.377x |
| Distance challenge + valid resolution | 356,930 | 1,243,372 | 1.403x |
| Inverse challenge + valid resolution | 323,436 | 1,209,878 | 1.365x |
| Coordinate challenge + valid resolution | 359,104 | 1,245,546 | 1.405x |

Equal-class average marginal valid-challenge gas: **343,487**.

Expected gas under an at-most-one-valid-dispute model:

```text
E[G] = 886,442 + p x 343,487.
Expected overhead (%) = 38.749 x p, for p in [0, 1].
```

| Dispute probability `p` | Expected gas | Expected overhead |
|---:|---:|---:|
| 1% | 889,877 | 0.387% |
| 5% | 903,616 | 1.937% |
| 10% | 920,791 | 3.875% |
| 25% | 972,314 | 9.687% |
| 50% | 1,058,186 | 19.374% |
| 100% | 1,229,929 | 38.749% |

These are engineering sensitivities, not a calibrated token-economic or
permissionless-challenger equilibrium. Source evidence:
`evidence/review-e9-dispute-economics/intrinsic-four-dispute-economics-postprocessing-01/`.
