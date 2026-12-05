# E5 Fixed-runtime Replication Results

Run: `e5-fixed-runtime-replication-canonical-01`  
Evidence: `evidence/e5-fixed-runtime/e5-fixed-runtime-replication-canonical-01`

## Result

The canonical post-final replication completed on the predeclared fresh seeds
521--540. All 26 files listed by `SHA256SUMS.json` match their recorded SHA-256
digests.

The deployment-equivalence result is exact:

- gate disagreement: 0 / 9,000 controller decisions;
- relay-selection disagreement: 0 / 960,000 routed requests;
- maximum absolute fixed-minus-float constrained-utility difference: 0;
- all nine predeclared equivalence checks passed.

Aggregate fixed-runtime performance differences (CHARON minus comparator) were:

| Comparator | Mean | Crossed bootstrap 95% interval |
|---|---:|---:|
| Retuned best static ACHERON | 0.012785 | [0.011292, 0.014356] |
| Causal MPC | -0.001325 | [-0.002636, -0.000016] |
| Periodic DAO, delay 5 | 0.016841 | [0.014792, 0.019025] |
| Event DAO, delay 5 | 0.016263 | [0.014261, 0.018337] |

Seven of eight frozen performance checks passed. The single failure was the
profile/schedule condition requiring every mean CHARON-minus-MPC difference to
be at least -0.005. In `pareto_stress` with `persistent_blocks`, the observed
difference was -0.0050372357, exceeding the permitted loss by 0.0000372357.

Accordingly, the predeclared decision is retained unchanged:

`E5_FIXED_RUNTIME_REPLICATION_NEGATIVE_NO_RETUNING`

## Interpretation

This result closes the numerical deployment concern: replacing float64 policy
execution with the exact Q1e9 runtime did not change a gate decision, selected
relay or measured utility in this campaign. The negative decision instead
records a narrowly missed heterogeneity sub-gate relative to causal MPC. It does
not invalidate the locked V2.9.4 final evidence and must not be converted into a
pass by rounding, relaxing the margin or tuning after observing the result.

For the manuscript, report the locked final campaign as the primary inferential
result and this run as a fresh-seed, post-final deployment-equivalence
replication with a qualified performance outcome.
