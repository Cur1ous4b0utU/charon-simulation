# CHARON V2.8: Autonomous Cumulative SAC Development

V2.8 follows the corrected V2.7.1 Gate 0 pass. It does not use DAO or MPC to
produce operational actions. The initialization vector is the same
development-tuned best-static vector used by the fair comparator. Thereafter,
the SAC actor proposes a bounded residual from the current accepted vector:

`w[k+1] = feasible(w[k] + delta[k])`.

The four-dimensional stochastic action is converted to five coordinates whose
sum is exactly zero. Its desired update is projected onto the bounded simplex
intersected with the per-epoch rate box around the current accepted weights.
This avoids a boundary coordinate cancelling the entire action. Zero action is
an exact hold. The result can move cumulatively across the full bounded simplex
over multiple epochs and is not anchored to `w[0]`.

The safety shield may accept the proposed vector or hold the current vector.
It cannot substitute an MPC, DAO, oracle, or witness action. A veto does not
reset the system to `w[0]`. The actor is deterministic during frozen
evaluation.

Training uses ten independent algorithm/training seeds 141--150. Frozen
development evaluation uses seeds 151--160 crossed with all three schedule
families and both relay-profile families. Causal MPC is a comparator only;
the expected-telemetry witness is a non-deployable ceiling. Validation 61--80,
final 41--60, federation, circuits, proof/testnet work, and the full system
remain locked until the centralized gate passes.

For interrupted runs, `--resume` skips every seed with a valid completion
marker. If a seed directory is incomplete, the runner preserves it under a
timestamped `algorithm-seed-<n>-incomplete-<timestamp>` name and deterministically
restarts only that seed. It never approximates missing optimizer state, deletes
partial traces, or reruns already completed seeds.
