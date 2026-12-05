# CHARON V2.9 Byzantine-update robustness protocol

V2.8.9 is frozen as positive canonical development evidence. V2.9 does not overwrite that run and does not open validation seeds 61--80 or final seeds 41--60.

## Stage A: paired aggregation-operator audit

The audit trains 30 real local SAC workers from the same paired V2.8.5 initialization. At each audited round, every condition receives the exact same local full-model tensors. The clean and attacked tensors are aggregated with the V2.8.9 runtime operator: a geometric median with 10 Weiszfeld iterations and tolerance `1e-6`.

The predeclared attacks are sign flip, model replacement, and ALIE. A deterministic shuffled worker order creates nested Byzantine subsets of 1, 5, 9, and 15 workers. The 1/30, 5/30, and 9/30 conditions are required to pass. The 15/30 condition is reported only as the exact 50% breakdown boundary; it is not covered by the geometric-median guarantee and cannot be used as a required pass condition.

Attack outputs are never broadcast to workers and never fed into the next round. This makes Stage A an operator-level paired causal audit: it isolates the server aggregation rule from training-path feedback.

The primary endpoint is attacked minus clean constrained utility on paired workloads. Below 50%, every attack/count cell must have a one-sided 95% lower confidence bound of at least -0.003, a worst schedule/profile mean of at least -0.005, and mean parameter drift no greater than 0.5 times the clean aggregate's update RMS.

## Stage B remains blocked

A Stage A pass authorizes only a fresh end-to-end poisoned-federation pilot, where poisoned aggregates are broadcast and affect subsequent rounds. Validation, final evaluation, cryptographic-circuit rebuild, full-stack deployment, and publication robustness claims remain blocked until that second stage passes.

The current robust-aggregation circuit proves coordinate-wise median, not geometric median. It must not be described as verifying the V2.8.9 runtime aggregation operator.

## Stage A result and V2.9.1 authorization

Seed 341 passed every required Stage A condition. V2.9.1 is therefore authorized as a single fresh feedback-aware pilot. It runs four paired branches: clean, sign flip, model replacement, and ALIE. Each attacked branch uses 9/30 Byzantine clients, broadcasts every poisoned geometric-median aggregate, and continues training from that aggregate in later rounds.

All branches use the same worker, model-initialization, action-RNG, workload, and attacker-order seeds. The only intervention is the submitted client tensor. Evaluation is locked to the final federation round, with five paired replicates for each of the six schedule/profile cells on fresh development seed 361.

A V2.9.1 pass authorizes only a multi-seed robustness ensemble review. It still does not authorize validation, final evaluation, a self-healing publication claim, or rebuilding the coordinate-median proof as though it verified geometric median.
