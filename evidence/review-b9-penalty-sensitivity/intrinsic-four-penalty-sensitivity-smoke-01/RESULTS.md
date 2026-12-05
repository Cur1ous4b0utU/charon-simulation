# B9 penalty-sensitivity audit

This is a frozen-trajectory re-scoring audit. It does not retrain CHARON, rerun a policy, or retune a comparator.

## Reproduction gate

- Maximum canonical cell error: 0.000e+0
- Replayed trajectories: 6; requests: 9600
- Decision: PASS

## Sensitivity results

| Setting | CHARON | Refined static | MPC rate 4 | MPC rate 8 | Objective equal transitions | ByzPG-inspired | CHARON-static | CHARON-MPC4 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| canonical | 0.558919 | 0.549321 | 0.546781 | 0.575372 | 0.555119 | 0.549668 | 0.009598 | 0.012139 |
| lambda_c_half | 0.558919 | 0.549321 | 0.546781 | 0.575372 | 0.555119 | 0.549668 | 0.009598 | 0.012139 |
| lambda_c_double | 0.558919 | 0.549321 | 0.546781 | 0.575372 | 0.555119 | 0.549668 | 0.009598 | 0.012139 |
| lambda_r_half | 0.558919 | 0.549321 | 0.546781 | 0.575372 | 0.555119 | 0.549668 | 0.009598 | 0.012139 |
| lambda_r_double | 0.558919 | 0.549321 | 0.546781 | 0.575372 | 0.555119 | 0.549668 | 0.009598 | 0.012139 |
| lambda_soft_half | 0.598070 | 0.587315 | 0.590024 | 0.605740 | 0.593412 | 0.587730 | 0.010755 | 0.008046 |
| lambda_soft_double | 0.480619 | 0.473335 | 0.460294 | 0.514638 | 0.478533 | 0.473543 | 0.007284 | 0.020325 |
| lambda_hard_half | 0.559227 | 0.549958 | 0.547187 | 0.575690 | 0.555583 | 0.550182 | 0.009270 | 0.012040 |
| lambda_hard_double | 0.558304 | 0.548048 | 0.545968 | 0.574737 | 0.554191 | 0.548638 | 0.010255 | 0.012336 |

## Conclusions

- CHARON exceeds refined static in every setting: **true**.
- MPC rate 4 exceeds CHARON in every setting: **false**.
- Full six-policy point-estimate ranking is identical to canonical in every setting: **false**.
- `lambda_move` is excluded because it is a training regularizer; changing it requires retraining.

See `penalty-setting-summary.csv`, `paired-contrasts.csv`, and `raw-trajectory-components.csv` for exact values and intervals.
