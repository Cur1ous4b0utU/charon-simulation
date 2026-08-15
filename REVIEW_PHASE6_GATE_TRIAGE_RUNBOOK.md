# Phase 6 empirical gate triage

Phase 6 compares the same four frozen intrinsic-four Weiszfeld actors under
three closed-loop mechanisms:

- `no_gate`: always accept the feasible projected proposal;
- `current_gate`: retain the current `epsilon = -0.005` rule;
- `explicit_hold`: compare proposal with exact hold causally at `epsilon = 0`.

This is an empirical mechanism ablation, not a formal safe-RL guarantee. The
protocol and selection rules were frozen in commit `d73dbd8` before any
Phase-6 evaluation was run.

## Preflight

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase6-gate-triage-parallel.ps1 `
  -Parallelism 2
```

## Canonical run

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase6-gate-triage-parallel.ps1 `
  -Run `
  -Parallelism 2
```

The runner isolates one frozen actor per process and uses at most two
processes concurrently. It automatically runs the predeclared multi-actor
analysis after all four actors finish.

## Resume after interruption

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase6-gate-triage-parallel.ps1 `
  -Run `
  -Resume `
  -Parallelism 2
```

Resume validates completed actor and evaluation-seed checkpoints before
skipping them. Do not delete or rename partial output directories.

## Canonical outputs

The per-actor runs and summary are written below:

```text
evidence/review-phase6-gate-triage/
  intrinsic-four-gate-triage-actor-1182/
  intrinsic-four-gate-triage-actor-1183/
  intrinsic-four-gate-triage-actor-1184/
  intrinsic-four-gate-triage-actor-1185/
  intrinsic-four-gate-triage-multiactor-01/
```

The summary contains mean endpoints, paired contrasts, tail contrasts,
bootstrap intervals, the predeclared mechanism-triage conclusion and explicit
`formalSafetyGuarantee: false` metadata. Validation seeds 901--920 and final
seeds 921--940 are not read or modified.
