# Phase 5 held-seed confirmation runbook

Methodology and inference were frozen in
`REVIEW_PHASE5_CONFIRMATION_PROTOCOL.md` at commit `22ab146` before any held
seed was run.

## Preflight

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-confirmation-parallel.ps1 `
  -Stage All `
  -Parallelism 2
```

## Full held-seed campaign

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-confirmation-parallel.ps1 `
  -Stage All `
  -Run `
  -Parallelism 2
```

Seeds 1182--1185 run in distinct evidence directories. The runner never runs
more than two seed processes, refuses a second concurrent orchestrator, and
automatically performs the predeclared multi-seed analysis after all four seed
runs complete.

## Resume after interruption

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-confirmation-parallel.ps1 `
  -Stage All `
  -Run `
  -Resume `
  -Parallelism 2
```

Completed seeds are skipped. Incomplete seeds reuse their integrity-checked
local tensor, aggregate and evaluation-cell checkpoints. Do not launch a
second runner while the first is active. If Windows was powered off and no
runner process remains, a stale `.run/review-phase5-confirmation/runner.lock`
may be removed only after checking that no corresponding Node process exists.

## Staged execution

`-Stage Local`, `-Stage Aggregation` and `-Stage Evaluation` are supported.
Use `-Resume` when moving to the next stage because each seed directory already
exists. The final analysis is performed after `All` or `Evaluation`.

## Output

Individual seed evidence is written below
`evidence/review-phase5-robust-aggregation-confirmation/`. The combined result
is `intrinsic-four-robust-aggregation-confirmation-multiseed-01` in that folder.
It contains the primary relay endpoint, paired candidate/control contrasts,
clean-retention gates and all five predeclared secondary endpoints.
Validation 901--920, final 921--940 and low/high Non-IID follow-up remain
blocked until the combined gate is reviewed.
