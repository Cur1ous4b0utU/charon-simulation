# CHARON V2.2 Training-Dynamics Ablation Protocol

Status: development diagnostic only. This protocol cannot unlock or replace
reserved validation or final-test evidence.

## Purpose

The representational-ceiling audits show that tuned ACHERON is close to the
best static MAUT vector, while signed actions still have local temporal value.
This ablation asks whether the current state/action/reward formulation is
learnable without federation, and whether frequent aggregation suppresses a
learnable policy.

## Controlled topologies

All arms use the V2.2 15-dimensional observation, 11 signed/hold actions,
one-request activation delay, ten-request decision cadence, identical DQN
hyperparameters, curriculum generator, initial-network RNG domain, and base
workload RNG domain.

1. `centralized`: one DQN observes the undistorted global curriculum trace; no
   parameter aggregation is performed.
2. `independent_local`: 30 DQNs observe the declared Non-IID worker views; no
   parameter or MAUT aggregation is fed back. Workers remain nested within the
   training seed during analysis.
3. `fedavg_federated`: 30 DQNs with arithmetic coordinate-mean model and MAUT
   aggregation followed by the same Polyak blend used by V2.2.
4. `median_federated`: the current 30-worker coordinate-median tensor and
   circuit-compatible MAUT aggregation followed by the same Polyak blend.

Sensitivity sweeps and adversarial replay are disabled in this diagnostic so
they cannot alter training and do not multiply runtime. Each checkpoint binds
the initial-model hash, workload hash, curriculum hash, topology, and tensor
shapes.

## Frozen evaluation

Training seeds are 1--20. Frozen policies are evaluated on development seeds
21--40, seven independent cells, and 1,000 requests per cell. Request-level
raw CSV is intentionally omitted; sufficient per-trajectory summaries and
per-seed completion checkpoints are retained. For independent-local models,
worker results are averaged within their source training seed before any
confidence interval is calculated. Workers are not treated as independent
replicates.

The primary diagnostic is post-shift cumulative-return delta versus tuned
ACHERON. Constrained-oracle regret is secondary. Confidence intervals use a
paired two-way cluster bootstrap over training seed and evaluation-workload
seed.

## Predeclared advancement gate

A topology passes the broad learnability gate only when:

- the lower 95% bound of its mean post-shift return delta over all six
  disturbed cells is above zero; and
- the lower 95% bound is above zero in at least four of six individual
  disturbed cells.

If centralized or independent-local passes but both federated variants fail,
the next design targets federation cadence/aggregation. If neither
non-federated topology passes, redesign the state/action/reward interface or
narrow the self-healing claim. Passing this development gate does not itself
count as final evidence and does not authorize seeds 61--80 or 41--60.
