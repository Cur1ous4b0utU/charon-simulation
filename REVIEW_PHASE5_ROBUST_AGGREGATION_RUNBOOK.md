# Phase 5 robust-aggregation runbook

The frozen methodology is in
`REVIEW_PHASE5_ROBUST_AGGREGATION_PROTOCOL.md` and commit `07d9f87`.
The canonical run must not change the config, seed, operator parameters or
aggregation scopes.

## Preflight

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-robust-aggregation.ps1 `
  -Stage All
```

This is read-only and must report seed 1181, 30 workers, the `0,3,6,9,12,14`
corruption sweep, seven operators, the joint primary scope and three diagnostic
scopes.

## Canonical run

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-robust-aggregation.ps1 `
  -Stage All `
  -Run
```

The canonical output is
`evidence/review-phase5-robust-aggregation/intrinsic-four-robust-aggregation-corruption-sweep-pilot-01`.

## Resume after interruption

Run the same command with `-Resume`:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-robust-aggregation.ps1 `
  -Stage All `
  -Run `
  -Resume
```

Resume verifies the config hash and invocation metadata. It reuses, in order:

1. the binary local-tensor checkpoint;
2. the aggregate actor/index checkpoint;
3. each completed paired evaluation cell.

It refuses an output directory generated with different arguments.

## Optional staged execution

The same campaign can be split without changing evidence semantics:

```powershell
# Generate the common local tensors.
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-robust-aggregation.ps1 `
  -Stage Local `
  -Run

# Build all operator/scope/corruption aggregates.
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-robust-aggregation.ps1 `
  -Stage Aggregation `
  -Run `
  -Resume

# Run paired policy evaluation and finalize the gate.
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-robust-aggregation.ps1 `
  -Stage Evaluation `
  -Run `
  -Resume
```

Do not run two processes against the same run ID. Parallel processes would
race on the binary tensor, actor and evaluation checkpoints.

## Interpretation lock

Only `joint_actor_q1_q2` is primary. `actor_only`, `module_wise` and
`module_normalized_joint` are diagnostic and cannot select an operator.
Krum/Multi-Krum at 14/30 must remain `NOT_APPLICABLE`. Completion of this
development campaign does not authorize a broad Byzantine claim, validation,
final evaluation, proof rebuilding or public deployment.
