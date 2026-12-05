# B9 penalty-sensitivity audit

This is a frozen-trajectory re-scoring audit. It does not retrain CHARON, rerun a policy, or retune a comparator.

## Reproduction gate

- Maximum canonical cell error: 0.000e+0
- Replayed trajectories: 5280; requests: 8448000
- Decision: PASS

## Sensitivity results

| Setting | CHARON | Refined static | MPC rate 4 | MPC rate 8 | Objective equal transitions | ByzPG-inspired | CHARON-static | CHARON-MPC4 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| canonical | -0.071176 | -0.085209 | -0.069639 | -0.059710 | -0.065616 | -0.081955 | 0.014033 | -0.001536 |
| lambda_c_half | -0.070961 | -0.085209 | -0.069473 | -0.059523 | -0.065566 | -0.081809 | 0.014247 | -0.001488 |
| lambda_c_double | -0.071604 | -0.085209 | -0.069972 | -0.060083 | -0.065716 | -0.082245 | 0.013605 | -0.001633 |
| lambda_r_half | 0.031314 | 0.017647 | 0.032805 | 0.042671 | 0.036689 | 0.020540 | 0.013667 | -0.001491 |
| lambda_r_double | -0.276155 | -0.290921 | -0.274529 | -0.264471 | -0.270226 | -0.286944 | 0.014766 | -0.001626 |
| lambda_soft_half | 0.009173 | -0.003070 | 0.009512 | 0.014788 | 0.010698 | 0.001912 | 0.012243 | -0.000339 |
| lambda_soft_double | -0.231873 | -0.249485 | -0.227942 | -0.208705 | -0.218244 | -0.249687 | 0.017613 | -0.003930 |
| lambda_hard_half | -0.000588 | -0.014539 | 0.000966 | 0.010897 | 0.005000 | -0.011327 | 0.013950 | -0.001554 |
| lambda_hard_double | -0.212350 | -0.226549 | -0.210849 | -0.200924 | -0.206848 | -0.223209 | 0.014199 | -0.001501 |

## Conclusions

- CHARON exceeds refined static in every setting: **true**.
- MPC rate 4 exceeds CHARON in every setting: **true**.
- Full six-policy point-estimate ranking is identical to canonical in every setting: **false**.
- `lambda_move` is excluded because it is a training regularizer; changing it requires retraining.

See `penalty-setting-summary.csv`, `paired-contrasts.csv`, and `raw-trajectory-components.csv` for exact values and intervals.
