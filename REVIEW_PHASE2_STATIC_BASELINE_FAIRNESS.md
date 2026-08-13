# CHARON review Phase 2: static-baseline fairness

Date: 2026-08-13

## Purpose

This development-only protocol tests whether the historical spacing-4 static comparator was materially weakened by
its grid resolution. It compares exhaustive bounded-simplex grids at spacing 4, 2, and 1 with a deterministic,
budgeted continuous constrained search. It does not alter the intrinsic-four controller and does not access
validation or final seeds.

## Frozen feasible set and objective

- Five MAUT weights.
- Each weight lies in `[12,38]`.
- The weights sum exactly to `100`.
- Every candidate is evaluated by the same routing simulator and the same constrained-utility endpoint used by the
  intrinsic-four campaign.
- All methods share common-random-number tuning workloads.

The exhaustive candidate counts are:

- spacing 4: 826;
- spacing 2: 9,576;
- spacing 1: 123,851.

The continuous method is deterministic best-improvement pairwise mass transfer. It preserves the simplex and bounds
at every step, uses the fixed step schedule `2, 1, 0.5, 0.25, 0.1`, has no random restarts or gradients, and is capped
at 2,000 unique objective evaluations. This is a strong budgeted comparator, not a proof of global optimality.

## Seed roles

- Static selection/tuning: 1121--1125.
- Frozen development assessment: 1131--1140.
- Smoke only: 1193/1194.
- Protected and unread: validation 901--920 and final 921--940.

## Outputs

The canonical run writes:

- one checkpoint JSONL and completion record per grid shard;
- `search-resolution.csv` with search size, selected weights, tuning/frozen utility, transitions, and measured compute;
- `continuous-search.json` and `continuous-search-trace.csv`;
- `frozen-development-cells.csv` with utility, five raw attribute scores, failures, unserved outcomes, latency/cost/load/
  reliability/security violations, and cost/risk budget violations;
- `frozen-development-summary.csv`;
- `gate.json` with paired bootstrap intervals.

## Verification status

- 20/20 focused intrinsic-four, Phase-2, and V2.7 regression tests pass.
- Canonical preflight passes without simulation.
- End-to-end smoke, checkpoint, resume, parallel-runner, continuous search, and frozen assessment complete.
- Smoke decision: `PHASE2_STATIC_FAIRNESS_SMOKE_COMPLETE_NOT_A_GATE`.

## Compute budget

The exhaustive grids require 134,253 candidate evaluations in total (826 + 9,576 + 123,851). Each canonical
candidate is evaluated on 30 tuning cells x 400 requests = 12,000 simulator
transitions. The total exhaustive budget is 1,611,036,000 simulator transitions. With two independent shards, expect
approximately 2.5--4 hours on the current machine. Resume is safe and does not overwrite completed candidates.

## Canonical command

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase2-static-fairness.ps1 `
  -Stage All `
  -Run `
  -Parallelism 2
```

If interrupted:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase2-static-fairness.ps1 `
  -Stage All `
  -Run `
  -Resume `
  -Parallelism 2
```

## Claim scope

Phase 2 may determine which static comparator is fair and reportable for later intrinsic-four evaluation. It cannot
establish final CHARON superiority, formal safety, federation benefit, or production external validity.
