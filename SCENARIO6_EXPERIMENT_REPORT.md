# Scenario 6 Self-Healing Ablation Report

Date: 2026-07-26

## Canonical scope

Canonical evidence is stored in
`evidence/scenario6-ablation/scenario6-self-healing-canonical-01`.

The experiment contains 140 independently seeded runs: seven experimental
cells with 20 seeds per cell, 250 steps per run, and 30 real DQN workers in the
swarm arms. The primary 2 x 2 causal ablation uses one synthetically shifted
Non-IID worker:

1. local DQN without controller;
2. local DQN with controller;
3. coordinate-median swarm without controller; and
4. coordinate-median swarm with controller.

A separate fault-scale sensitivity holds the controller off and evaluates the
coordinate-median swarm with 1, 5, 9, and 15 shifted workers out of 30.

The perturbation is a reproducible synthetic distribution/weight shift. It is
not an adaptive Byzantine attacker, model-poisoning protocol, or public-network
failure trace. All latency values in this scenario are simulated.

## Integrity checks

- 140/140 run summaries, step traces, worker traces, and manifests are present.
- Raw data contain 35,140 step rows and 1,054,200 worker rows.
- Every run has 250 steps and the expected 30 workers.
- MAUT weights sum to 100 within a maximum floating-point residual of
  `5.68e-14`.
- No duplicate or missing seed/cell was detected.
- All manifests identify source commit
  `af94962f845d7e4e8f8e938710d71a6a7014856e`; they also record a dirty
  worktree, so the frozen publication package must include the exact source
  snapshot rather than relying on the commit alone.

## Primary causal ablation

Bootstrap 95% confidence intervals below resample the 20 independent seeds.

| Architecture | Controller | Sustained recovery | Mean final consensus gap (95% CI) | Mean sustained-recovery step | Tail faulty-worker p50 latency (ms) |
|---|---:|---:|---:|---:|---:|
| Local DQN | Off | 0/20 | 19.022 [17.874, 20.096] | not reached | 236.48 |
| Local DQN | On | 20/20 | 0.577 [0.522, 0.637] | 30 | 195.10 |
| Median swarm | Off | 20/20 | 0.273 [0.237, 0.308] | 29 | 198.41 |
| Median swarm | On | 20/20 | 0.190 [0.158, 0.224] | 25 | 195.45 |

At controller-off parity, federation reduces final consensus gap by 18.749
points (paired bootstrap 95% CI 17.597-19.849 in absolute improvement) and
reduces tail median simulated latency by 38.07 ms (95% CI 31.08-45.31 ms).

Adding the controller to the median swarm produces a further 0.083-point
consensus-gap reduction (paired 95% CI 0.052-0.113) and advances sustained
recovery from step 29 to step 25. Its incremental latency difference is -2.96
ms with a 95% CI of [-10.87, 4.50], so no latency benefit from the controller
is supported once federation is already active.

The consensus metric and target metric must not be conflated. The
controller-free median swarm ends with a small within-swarm consensus gap
(0.273) but a larger mean deviation from the original balanced target (8.267).
This indicates collective adaptation toward a new shared operating point, not
automatic restoration of the original target.

## Fault-scale sensitivity

The controller-free median swarm retains 100% per-worker recovery and 100%
sustained-recovery rate for every tested shift ratio.

| Shifted workers | Fraction | Mean final consensus gap (95% CI) | Mean first recovery step | Mean sustained step |
|---:|---:|---:|---:|---:|
| 1 | 3.3% | 0.273 [0.237, 0.308] | 10.00 | 29.00 |
| 5 | 16.7% | 0.292 [0.270, 0.317] | 10.00 | 29.00 |
| 9 | 30.0% | 0.297 [0.277, 0.317] | 10.01 | 29.03 |
| 15 | 50.0% | 0.301 [0.281, 0.321] | 10.01 | 29.04 |

This robustness result is valid for the implemented synthetic Non-IID shift
and the evaluated coordinate-median dynamics. It does not establish Byzantine
robustness at 50%, nor does it justify extrapolation beyond the tested fault
model.

## Publication-safe interpretation

The experiment supports the following claim:

> Under the implemented synthetic Non-IID weight-shift workload, coordinate-
> median federation is sufficient for sustained consensus recovery, while an
> isolated local DQN does not recover. The controller independently restores a
> local DQN and provides a smaller additional consensus and recovery-time
> improvement when combined with the median swarm.

Do not use the broader claim that "FRL autonomously self-heals from Byzantine
failures." The experiment separates two mechanisms--federation and the
controller--and evaluates distribution shift rather than an adversarial
Byzantine model.

## Publication artifacts

- Aggregate statistics:
  `analysis/scenario6_ablation_aggregate_summary.csv`
- Paired causal contrasts:
  `analysis/scenario6_ablation_aggregate_contrasts.csv`
- Per-seed summaries and contrasts:
  `analysis/scenario6_ablation_seed_summary.csv` and
  `analysis/scenario6_ablation_seed_contrasts.csv`
- Causal-ablation figure:
  `analysis/plots/scenario6_causal_ablation.pdf`
- Fault-scale figure:
  `analysis/plots/scenario6_fault_scale.pdf`

