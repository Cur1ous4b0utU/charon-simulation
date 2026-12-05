# B9 penalty-sensitivity audit — canonical interpretation

## Scope and method

This audit answers whether the frozen Phase-11/11A ordering of CHARON, the matched-authority finite MPC, and refined static routing changes when each reported evaluation-objective penalty is individually halved or doubled.

- No model was retrained.
- No actor, optimizer, or MPC search was rerun.
- The audit replayed the exact preserved relay sequence for every selected trajectory and reconstructed the raw endpoint components from the original deterministic workloads.
- Coverage: 20 actor seeds, 20 workload seeds, three schedule families, two relay profiles, 1,600 requests/cell.
- Reproduction: 5,280 trajectories and 8,448,000 request outcomes; maximum canonical cell error `0`, against a tolerance of `1e-12`.
- `lambda_move=0.00025` is excluded because it is a training reward regularizer. A valid sensitivity study for it would require retraining.

The four re-scored coefficients are:

| Symbol | Canonical | Endpoint component |
|---|---:|---|
| `lambda_c` | 0.25 | Cost-budget overshoot |
| `lambda_r` | 3.0 | Risk-budget excess |
| `lambda_soft` | 0.35 | Shared coefficient for latency, cost, and load violation areas |
| `lambda_hard` | 2.0 | Shared coefficient for reliability and security shortfall areas |

## Main result

The primary three-policy point-estimate ordering is stable in all nine settings:

```text
finite MPC, rate 4 matched authority > CHARON > refined static
```

| Setting | CHARON | Refined static | MPC rate 4 | CHARON - static | CHARON - MPC4 | Adjusted 98.3333% CI for CHARON - MPC4 |
|---|---:|---:|---:|---:|---:|---:|
| Canonical | -0.071176 | -0.085209 | -0.069639 | +0.014033 | -0.001536 | [-0.002098, -0.000976] |
| `0.5 x lambda_c` | -0.070961 | -0.085209 | -0.069473 | +0.014247 | -0.001488 | [-0.002036, -0.000931] |
| `2 x lambda_c` | -0.071604 | -0.085209 | -0.069972 | +0.013605 | -0.001633 | [-0.002221, -0.001043] |
| `0.5 x lambda_r` | +0.031314 | +0.017647 | +0.032805 | +0.013667 | -0.001491 | [-0.002027, -0.000964] |
| `2 x lambda_r` | -0.276155 | -0.290921 | -0.274529 | +0.014766 | -0.001626 | [-0.002302, -0.000954] |
| `0.5 x lambda_soft` | +0.009173 | -0.003070 | +0.009512 | +0.012243 | -0.000339 | [-0.000740, +0.000058] |
| `2 x lambda_soft` | -0.231873 | -0.249485 | -0.227942 | +0.017613 | -0.003930 | [-0.005008, -0.002892] |
| `0.5 x lambda_hard` | -0.000588 | -0.014539 | +0.000966 | +0.013950 | -0.001554 | [-0.002108, -0.000993] |
| `2 x lambda_hard` | -0.212350 | -0.226549 | -0.210849 | +0.014199 | -0.001501 | [-0.002073, -0.000932] |

Three precise conclusions follow:

1. CHARON remains above refined static under every half/double setting, with point differences from `+0.012243` to `+0.017613`; every adjusted interval remains above zero.
2. MPC rate 4 retains a higher point utility than CHARON in every setting. There is no CHARON/MPC rank reversal.
3. The previously frozen non-inferiority conclusion is sensitive specifically to doubling `lambda_soft`: eight settings pass the `-0.003` margin, while `2 x lambda_soft` is borderline because its adjusted interval `[-0.005008,-0.002892]` straddles the margin. Its point estimate, `-0.003930`, is below the margin.

Across the optional six-policy set, the complete ordering changes only at `2 x lambda_soft`, where refined static narrowly moves above the ByzPG-inspired baseline (`-0.249485` versus `-0.249687`). That secondary swap must not be described as a reversal among CHARON, MPC, and static.

## Allowed manuscript claim

> In a frozen-trajectory one-at-a-time sensitivity audit, halving or doubling each of the four evaluation-objective penalties preserved the point-estimate ordering of the matched-authority finite MPC, CHARON, and refined static routing. CHARON remained above static in all settings, whereas MPC retained a modest utility advantage. The `-0.003` non-inferiority classification passed in eight of nine settings and became borderline when the shared soft-violation coefficient was doubled.

## Claim boundary

This audit supports robustness of the reported policy ordering to the evaluated half/double objective coefficients. It does not establish invariance to arbitrary coefficient combinations, justify the coefficients normatively, or characterize `lambda_move`; the latter changes training and requires a separately predeclared retraining study.

## Files

- Protocol: [`configs/review-b9-penalty-sensitivity-v1.json`](configs/review-b9-penalty-sensitivity-v1.json)
- Audit code: [`script/audit_review_b9_penalty_sensitivity.js`](script/audit_review_b9_penalty_sensitivity.js)
- Unit test: [`test/reviewB9PenaltySensitivity.unit.test.js`](test/reviewB9PenaltySensitivity.unit.test.js)
- Canonical evidence: [`evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/RESULTS.md`](evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/RESULTS.md)
- Exact summary table: [`evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/penalty-setting-summary.csv`](evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/penalty-setting-summary.csv)
- Paired intervals: [`evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/paired-contrasts.csv`](evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/paired-contrasts.csv)
- Reconstructed raw components: [`evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/raw-trajectory-components.csv`](evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/raw-trajectory-components.csv)
- Machine-readable gate: [`evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/gate.json`](evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/gate.json)
