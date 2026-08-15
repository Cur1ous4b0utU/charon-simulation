# Phase 5 Non-IID Sensitivity Protocol

This follow-up was frozen after the held-seed Phase 5 confirmation and before
running any low/high heterogeneity workload. It is a sensitivity analysis, not
a new operator-selection experiment.

## Fixed comparison

- The same diagnostic seeds `1182--1185` are crossed over all regimes.
- The completed `current` evidence is reused and is not recomputed.
- `low` and `high` change only the fraction of private worker rounds.
- Attacks, strengths, corruption levels, aggregation definitions, the joint
  actor+Q1+Q2 primary scope, and evaluation workloads remain frozen.
- Primary reporting covers FedAvg, Weiszfeld-10 and Multi-Krum. Other Phase 5
  operators may still be emitted by each seed run but cannot change the
  canonical choice.

The exact schedules are:

| Regime | Private rounds | Shared rounds | Private fraction |
|---|---:|---:|---:|
| low | 4 | 16 | 0.20 |
| current | 8 | 12 | 0.40 |
| high | 14 | 6 | 0.70 |

Shared rounds cycle deterministically through the six schedule/profile cells.
Private rounds keep each worker on its deterministic private cell. This makes
severity an explicit schedule property rather than an attack-specific tuning
parameter.

## Analysis and claims

The primary endpoint is the equal-weight macro relay-selection disagreement
over the three attacks and corruption levels 3, 6 and 9 in the joint scope.
Intervals use 20,000 hierarchical paired bootstrap replicates over diagnostic
seeds and common workload cells. Clean constrained utility is checked against
the predeclared `-0.003` non-inferiority margin.

Weiszfeld-10 remains canonical only for continuity with the optimistic proof
stack. This follow-up may establish persistence across the evaluated Non-IID
range, but it cannot establish universal Byzantine robustness or retroactively
select the best operator.

Validation seeds `901--920` and final seeds `921--940` remain untouched.
