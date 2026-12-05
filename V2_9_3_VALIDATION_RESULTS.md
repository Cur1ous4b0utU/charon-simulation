# V2.9.3 locked validation result

Source: `evidence/scenario1-v291/v293-byzantine-robustness-validation-01/gate.json`.

All 20 validation seeds (61--80) completed exactly once. Five frozen training
seeds were crossed with 120 workload cells, yielding 2,400 actor-condition rows
and 240 comparator rows. The 20 actor artifacts matched their predeclared
SHA-256 hashes.

| Contrast | Mean utility delta | Two-way bootstrap 95% lower bound |
|---|---:|---:|
| Clean CHARON - tuned static ACHERON | +0.013112 | +0.011064 |
| Clean CHARON - causal MPC | -0.000610 | -0.001987 |
| Sign-flip training - paired clean | -0.000206 | -0.000655 |
| Model-replacement training - paired clean | -0.000205 | -0.000673 |
| ALIE training - paired clean | -0.000190 | -0.000638 |

Every clean performance, subgroup, Byzantine non-inferiority, safety-veto, and
finite-output criterion passed. Decision:
`ADVANCE_TO_LOCKED_FINAL_EVALUATION_REVIEW`.

This is independent validation evidence, not final evidence. It supports
proceeding without any retuning to a single evaluation on untouched seeds
41--60. It does not convert controlled routing simulation into a claim about
complete LayerZero/zkBridge protocol lifecycles or physical blockchain latency.

