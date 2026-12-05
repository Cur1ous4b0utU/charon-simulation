# Scenario 1 Frozen-FRL Held-out Report

Date: 2026-07-26

## Canonical design

The revised publication result uses:

- 20 independently trained global FRL models from Scenario 5 seeds 1-20;
- 30 Non-IID DQN clients per model, 2,700 observations/client, 200 full-tensor
  federation rounds, and coordinate median over all 4,869 DQN parameters;
- 20 disjoint held-out workload seeds 21-40;
- a crossed 20-model x 20-workload design (400 Charon cells per offered load);
- 1,000 transactions per cell; and
- frozen neural tensors, epsilon zero, and no replay/local training during
  evaluation.

Canonical roots are:

- `evidence/scenario1-training/scenario1-frl-frozen-ensemble-robust-v1`;
- `evidence/scenario1-heldout/scenario1-frl-heldout-robust-v1`; and
- `evidence/scenario1-heldout/scenario1-frl-load-sweep-robust-v1`.

Inference resamples the training-model and held-out-workload axes separately;
the 400 crossed cells are not treated as 400 independent training runs.

## Nominal workload

The nominal workload offers approximately 5.12 simulated tx/s.

| Policy | Balanced utility | Median latency (ms) | p95 latency (ms) | Synthetic cost (gwei) |
|---|---:|---:|---:|---:|
| Charon frozen FRL | 0.79470 | 146.30 | 331.63 | 29.05 |
| Acheron static MAUT | 0.79605 | 185.48 | 397.86 | 22.81 |
| LayerZero static abstraction | 0.67978 | 56.90 | 417.80 | 58.07 |
| zkBridge fixed-path abstraction | 0.67978 | 56.90 | 417.80 | 58.07 |

The revised publication figures should show these four named systems. Other
policies remain in raw evidence as diagnostic controls but need not appear in
the main comparison figure.

Compared with Acheron, Charon's primary balanced-utility difference is -0.00135
with crossed 95% CI [-0.00966, 0.00563]; no utility advantage is supported.
Median latency is 39.18 ms lower, crossed 95% CI [21.24, 58.06] in absolute
reduction and Holm-adjusted p=0.00141. The p95 reduction is 66.23 ms, but its
Holm-adjusted p=0.0794, so the revised nominal claim should emphasize median
rather than statistically significant tail superiority. Synthetic cost is
6.25 gwei higher (95% CI 3.25-9.22; Holm p=0.00168).

LayerZero and zkBridge are deliberately labeled routing abstractions. Their
fixed-path rows are numerically identical because they share the same
implemented abstraction. Charon has higher median route latency but lower p95
latency, lower synthetic cost, and higher balanced utility in this model. This
is not a comparison against production LayerZero DVNs or a production zkBridge
prover/finality lifecycle.

## Offered-load sweep

| Offered load (tx/s) | Charon utility | Median (ms) | p95 (ms) | Delivered tx/s | Sustainable-cell rate |
|---:|---:|---:|---:|---:|---:|
| 1 | 0.8157 | 153.79 | 261.10 | 1.001 | 1.000 |
| 2 | 0.8095 | 148.08 | 281.93 | 2.002 | 1.000 |
| 5 | 0.7951 | 145.99 | 330.96 | 5.003 | 1.000 |
| 10 | 0.7661 | 152.11 | 379.59 | 9.999 | 1.000 |
| 20 | 0.7175 | 170.26 | 475.39 | 19.94 | 0.9475 |
| 40 | 0.4669 | 203.24 | 1,970.61 | 37.83 | 0.8800 |
| 50 | 0.1513 | 230.25 | 3,639.53 | 45.76 | 0.8700 |
| 60 | -0.1901 | 261.73 | 5,041.48 | 53.66 | 0.8350 |
| 80 | -0.8553 | 367.87 | 7,425.59 | 66.19 | 0.6050 |

Under the declared 80%-of-cells rule, the maximum tested sustainable simulated
load is 60 tx/s for both Charon and Acheron. Oracle and contextual-bandit
controls still pass at the 80 tx/s upper boundary. Therefore Charon has no
sustainable-throughput advantage in this simulation, and the result is not a
public-chain TPS measurement.

## Reviewer-safe conclusion

Across 20 independent robust-FRL training runs and 20 disjoint held-out
workloads, Charon preserves balanced utility relative to Acheron and reduces
median routing latency at the nominal simulated workload, with a measurable
synthetic-cost premium. Results against LayerZero/zkBridge abstractions and at
high loads are mixed by metric. Charon is an adaptive routing trade-off, not a
universally dominant router.

