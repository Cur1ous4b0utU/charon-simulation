# Protocol V2.0 Negative Development Evidence

Status: retained negative development evidence; **not** final-test evidence.  
Training seeds: 1--20. Development workload seeds: 21--40.  
Final-test seeds 41--60 were not run.

V2.0 must not be relabelled as V2.1 and its output directories must not be
overwritten. The nominal analysis is stored under
`evidence/scenario1-v2/scenario1-v2-development-nominal-01/analysis`; its
`analysis.json` SHA-256 is
`3222b6161886d900e289a72bd8c5f0fb9040e3ec6738b0815e3105d9a55ed8e4`.
The disturbance analysis is stored under
`evidence/scenario1-v2/scenario1-v2-development-disturbances-01/analysis`; its
`analysis.json` SHA-256 is
`a2e3d28dcbd2a40a1a92671bc145de18775e91d6f20d0d42edd9304e54ae3101`.

## Nominal development result

CHARON minus tuned ACHERON mean reward was `-0.018167` with two-way cluster
bootstrap 95% CI `[-0.026680, -0.010804]`. CHARON minus the constrained causal
oracle was `-0.007876` with CI `[-0.013818, -0.002885]`.

## Independent disturbance results

CHARON minus tuned ACHERON was negative in every development cell:

| Cell | Mean reward delta | 95% CI |
|---|---:|---:|
| capacity | -0.019410 | [-0.027889, -0.011832] |
| cost | -0.018945 | [-0.026901, -0.011611] |
| eligibility | -0.017818 | [-0.025998, -0.010368] |
| latency | -0.018934 | [-0.027170, -0.011146] |
| reliability | -0.026362 | [-0.036463, -0.016342] |
| simulated security | -0.017642 | [-0.025850, -0.010352] |

The mean post-shift constrained-oracle-minus-CHARON cumulative return gaps were
positive: capacity `5.588`, cost `4.407`, eligibility `3.718`, latency `4.849`,
reliability `11.552`, and simulated security `4.036`.

High threshold-based recovery rates are not accepted as evidence of
self-healing. Raw action diagnostics showed nearly unchanged action
distributions across disturbance types, while independently trained models
frequently saturated different MAUT boundaries. The development diagnosis is
a training/evaluation regime mismatch: Scenario 5 V2.0 used a combined burst,
whereas Scenario 1 evaluated independent disturbances.

## Advancement decision

V2.0 does not advance to final lock. Protocol V2.1 retains the same 15D state,
5,509-parameter DQN and final-test firewall, but replaces Scenario 5 training
with a block-balanced independent-disturbance curriculum. Load sweep and final
seeds remain locked until the V2.1 advancement review.
