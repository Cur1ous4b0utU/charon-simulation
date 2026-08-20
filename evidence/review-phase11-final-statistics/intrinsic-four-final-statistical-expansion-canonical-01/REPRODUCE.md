# Phase 11 local reproducibility runbook

This directory contains the completed local canonical evidence for
`intrinsic-four-final-statistical-expansion-canonical-01`. It is a mutable
local working artifact. It has not been uploaded, assigned a DOI, or deposited
as an immutable public archive.

## Environment and source state

- Windows NT build `10.0.26200`, x64.
- Node.js `v20.11.0`.
- Recorded evaluation/merge source commit:
  `85d9c24bcd22bf2145f88a0704fe32fef2be98a7`.
- The repository was dirty at audit time because it contained unrelated
  pre-existing edits and untracked files. The Phase-11 configs and executable
  scripts pinned in `SHA256SUMS.json` matched that commit.
- Central and federated training manifests recorded commit
  `6624c861a94c9174c204c3ebb927720ec1096ad6`; the learned-baseline manifest
  recorded `fe5be50c7cec4d2369b0291bd6a5900f8363bbbc`.

Run every command below from the `charon-simulation` repository root.

## Verify the checksums

```powershell
$sumFile = "evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/SHA256SUMS.json"
$sums = Get-Content $sumFile -Raw | ConvertFrom-Json
$failed = @()
foreach ($entry in $sums.files) {
  $item = Get-Item -LiteralPath $entry.path
  $actual = (Get-FileHash -LiteralPath $entry.path -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($item.Length -ne $entry.bytes -or $actual -ne $entry.sha256) {
    $failed += $entry.path
  }
}
if ($failed.Count -gt 0) { throw "Checksum mismatch: $($failed -join ', ')" }
"Verified $($sums.files.Count) Phase-11 files."
```

`SHA256SUMS.json` intentionally excludes itself. It covers the final merged
outputs, all three evaluation shards, the three training indexes containing
the 60 actor hashes, and the bound protocol/config/executable files. The
per-seed intermediate training traces and checkpoints are retained locally but
are outside this focused checksum list.

## Run the Phase-11 integrity tests and evaluator preflight

```powershell
node --test `
  test/byzpgInspiredRfa.unit.test.js `
  test/reviewPhase11Protocol.unit.test.js `
  test/reviewPhase11Evaluator.unit.test.js `
  test/reviewPhase11CausalSmoke.unit.test.js

node script/evaluate_review_phase11_final_statistics.js
```

The preflight does not run evaluation without `--run`. It validates the
predeclared source bindings, the three implementation-config hashes, all 20
CHARON actors, all 20 learned actors, their architectures, and their embedded
actor hashes.

## Resume or reproduce the campaign

To reproduce all three training ensembles and the frozen evaluation:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase11-final-statistical-expansion.ps1 `
  -Stage All `
  -Run `
  -Resume `
  -Parallelism 3
```

To recompute only the evaluation from the retained frozen actors and terminal
tensor matrices:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase11-final-statistical-expansion.ps1 `
  -Stage Evaluation `
  -Run `
  -Resume `
  -Parallelism 3
```

Keep `-Resume`; do not delete the canonical evidence to retry a completed or
interrupted run. Parallelism 3 is the recorded canonical setting for this
16-GB host.

## Expected completeness

- 20 central initializers (`7001-7020`).
- 20 CHARON federation replicas (`7031-7050`), paired in order with central
  initializers `7001-7020`.
- 20 independently initialized ByzPG-inspired replicas (`7061-7080`).
- 20 frozen workload seeds (`7091-7110`), each crossed with three schedule
  families and two relay profiles.
- 2,520 merged checkpoint records: 120 shared-comparator records and 2,400
  actor-policy records.
- 14,400 policy-cell rows: 2,400 for each of six policies.
- 180,000 policy-decision rows: 36,000 for each of five dynamic policies.
- 14,400 terminal robustness rows: 2,400 for each operator/attack pair.

The three seed roles are disjoint. Smoke seeds `7191-7194`, historical
centered-five validation/final seeds `901-940`, and development actors
`1101-1105` and `1181-1185` are excluded from the primary claim.

## Expected decision

`gate.json` must report:

```text
PHASE11_FINAL_STATISTICAL_EXPANSION_REPORT_AND_NARROW_NO_RETUNING
```

The finite-MPC non-inferiority rule fails. Static and ByzPG-inspired contrasts
are positive, while the empirical gate and terminal-round Weiszfeld comparison
pass their predeclared rules. This supports reporting and narrowing the claim,
not post-hoc retuning. The empirical gate is not a formal safety guarantee,
and the learned comparator remains ByzPG-inspired rather than an exact or
author-validated reproduction.
