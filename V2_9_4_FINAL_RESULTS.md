# V2.9.4 locked final results

Canonical source: `evidence/scenario1-v291/v294-locked-final-evaluation-01/gate.json`.

The final evaluation used untouched workload seeds 41--60 exactly once. Five
hash-locked federated SAC actors were crossed with 20 seeds, three schedule
families, and two relay profiles. This produced 120 workload cells, 2,400
actor-condition rows, and 480 comparator rows. Architecture, actor artifacts,
thresholds, and comparators were frozen before final seeds were opened.

## Primary clean-policy contrasts

| Contrast | Mean constrained-utility delta | Two-way bootstrap 95% CI |
|---|---:|---:|
| CHARON - tuned static ACHERON | +0.011571 | [+0.009550, +0.013667] |
| CHARON - causal MPC | -0.000290 | [-0.001820, +0.001212] |
| CHARON - periodic DAO (delay 5) | +0.015461 | [+0.012823, +0.018347] |
| CHARON - event DAO (delay 5) | +0.015288 | [+0.012591, +0.018291] |

CHARON exceeded tuned static ACHERON in every one of the six
profile-by-schedule cells. It was non-inferior to causal MPC under the
predeclared 0.003 margin. It also exceeded both five-epoch-delay DAO
comparators with positive aggregate lower confidence bounds.

## Feedback-aware Byzantine training robustness

Every attacked arm used 9/30 Byzantine workers and fed the poisoned geometric-
median aggregate into subsequent federation rounds.

| Attack | Mean delta vs. paired clean | Two-way bootstrap 95% CI | Worst profile/schedule mean |
|---|---:|---:|---:|
| Sign flip | -0.000044 | [-0.000353, +0.000279] | -0.000306 |
| Model replacement | -0.000092 | [-0.000479, +0.000242] | -0.000380 |
| ALIE | -0.000053 | [-0.000410, +0.000331] | -0.000424 |

All clean-performance, subgroup, Byzantine non-inferiority, safety-veto, and
finite-output criteria passed. Final decision:
`FINAL_EVIDENCE_SUPPORTS_PREDECLARED_CLAIMS`.

## Claim boundary

The final evidence supports the claim that, in the frozen controlled routing
simulation, autonomous cumulative federated SAC adaptation improves constrained
utility over tuned static ACHERON and delayed DAO reconfiguration, remains
non-inferior to the causal MPC diagnostic, and is robust to the tested 30%
feedback-aware training attacks.

It does not establish superiority over complete LayerZero or zkBridge protocol
lifecycles, production-chain throughput, physical-latency enforcement, or an
integrated cryptographic proof for the final SAC aggregation operator. Those
claims require their separately scoped experiments and evidence.

