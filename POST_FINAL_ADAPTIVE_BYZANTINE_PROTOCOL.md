# CHARON post-final adaptive Byzantine protocol

## Scope

This is a development-only operator pilot using fresh seed 761. It does not reuse validation seeds 61--80 or final seeds 41--60, does not retune the frozen actors, and does not modify the proof or public-testnet stacks.

The pilot adds two adaptive model-update attacks:

- `min_max`: moves the colluding update opposite the honest mean-update direction while keeping its maximum squared distance to an honest update within the honest pairwise-distance envelope.
- `min_sum`: uses the same adverse direction while keeping its summed squared distance to honest updates within the maximum honest distance-sum envelope.

Both attacks use 99% of the numerically recovered feasibility boundary. Attacker sets are deterministic and nested at 3, 6, 9, 12, and 15 of 30 workers. The clean and attacked conditions share local models and evaluation workloads. The attacked aggregate is not broadcast in this Stage A operator isolation experiment.

## Gate

The primary supported range is at most 9 of 30 colluding clients. Twelve of 30 is a stress characterization and 15 of 30 is the geometric-median breakdown boundary; neither is a pass condition. Every required attack/fraction cell must satisfy all of:

- paired one-sided 95% lower confidence bound for utility loss at least -0.003;
- worst profile/schedule cell mean loss at least -0.005;
- mean aggregate-parameter NRMSE at most 0.5.

A pass authorizes only Stage B feedback-aware attacks. It does not by itself support backdoor, reward-poisoning, telemetry-poisoning, Sybil-resistance, or unrestricted Byzantine-robustness claims.

## R2 analysis correction

The preserved seed-761 run reported a failure because its implementation averaged parameter NRMSE over all 20 training rounds while utility was evaluated only at rounds 5, 10, 15, and 20. In replay-warmup rounds 1--4, the clean aggregate equalled the anchor; dividing a roughly `3.59e-9` absolute RMS difference by the `1e-12` denominator floor created NRMSE values around 3591. Evaluation-round-aligned NRMSE for seed 761 was approximately 0.443 for both attacks at 9/30, below the locked 0.5 threshold.

The original output and failure decision remain immutable. R2 predeclares the mechanical correction, uses fresh diagnostic seed 762 with paired initialization seed 242, and performs no threshold or policy retuning.
