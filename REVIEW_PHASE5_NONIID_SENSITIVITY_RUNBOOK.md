# Phase 5 Non-IID Sensitivity Runbook

## Preflight

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-noniid-sensitivity-parallel.ps1 `
  -Stage All `
  -Parallelism 2
```

The preflight must report four paired seeds, only `low` and `high` as newly
executed regimes, and no computation.

## Canonical run

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-noniid-sensitivity-parallel.ps1 `
  -Stage All `
  -Run `
  -Parallelism 2
```

The runner creates eight isolated severity-seed runs. It reuses the completed
`current` held-seed evidence only during final analysis.

If interrupted, use:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase5-noniid-sensitivity-parallel.ps1 `
  -Stage All `
  -Run `
  -Resume `
  -Parallelism 2
```

Do not delete partial evidence. Checkpoint and tensor hashes are validated
before reuse. The runner also verifies completion artifacts when Windows
PowerShell does not expose a child process exit code.

## Expected output

The combined result is written to:

```text
evidence/review-phase5-noniid-sensitivity/
  intrinsic-four-noniid-sensitivity-multiseed-01/
```

The report contains per-regime operator estimates, paired low/current and
high/current contrasts, robust-operator/FedAvg contrasts, clean-retention
checks, raw analysis JSON, a gate, a completion marker and a manifest.

Phase 6 gate triage, validation `901--920`, final `921--940`, proof rebuild and
public deployment remain blocked until this combined result is reviewed.
