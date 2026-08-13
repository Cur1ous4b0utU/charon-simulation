# Phase 3 — Objective-matched causal optimizer

## Status

`OBJECTIVE_MATCHED_CAUSAL_RESULTS_REPORTABLE`

This is a development-only comparator audit. Validation seeds 901–920 and
locked-final seeds 921–940 were not read.

## Frozen inputs

- Static anchor: `[12, 31.6, 24.5, 12, 19.9]`, selected by the Phase-2
  exhaustive/continuous static-baseline audit.
- Historical causal MPC: the original 38-target finite shortlist reconstructed
  from the hashed Gate-0 evidence. Its original, partially matched candidate
  objective is retained unchanged as provenance.
- Workloads: 10 fresh seeds (1151–1160), three schedules, two relay profiles,
  and 1,600 requests per cell with common random numbers.

## New causal objective

At the end of each epoch, the objective-matched optimizer uses only observed
accounting/history and the announced next application context. It does not read
future telemetry or outcome draws. Each candidate is scored by projecting the
causal prototype over the unprocessed portion of the episode and evaluating the
same constrained endpoint used for reporting, including residual cost and risk
budgets and all five violation-area penalties.

The deterministic search uses best-improvement pairwise mass transfers over the
same bounded five-weight simplex and the same per-epoch movement limit.

## Fairness protocols

1. **Equal simulated transitions:** every decision receives the exact number of
   candidate evaluations used by finite MPC and the same 100-request prototype.
   Accounting was exact for every decision.
2. **Equal wall clock:** the measured finite-MPC latency for a decision becomes
   the deadline of the objective-matched search on the same machine/process.
   Candidate evaluations are non-preemptible. There were 3 small deadline
   completions beyond the reference among 900 decisions (0.33%); the maximum
   ratio was 1.099 and the mean budget utilization was 0.894. This comparison is
   an engineering measurement, not a portable complexity claim.

## Canonical development results

| Comparison | Paired mean constrained utility | 95% seed-cluster bootstrap CI |
|---|---:|---:|
| Objective-matched, equal transitions − finite MPC | -0.006057 | [-0.007432, -0.004406] |
| Objective-matched, equal wall − finite MPC | -0.027793 | [-0.032769, -0.022589] |

Absolute means:

| Policy | Constrained utility | Operational violation | Mean decision latency (ms) | Mean candidate evaluations/cell |
|---|---:|---:|---:|---:|
| Continuous refined static | -0.060369 | 0.569610 | 0 | 0 |
| Historical finite causal MPC | -0.032739 | 0.517614 | 38.290 | 577.45 |
| Objective-matched, equal transitions | -0.038796 | 0.528624 | 115.905 | 577.45 |
| Objective-matched, equal wall | -0.060532 | 0.576363 | 34.474 | 167.25 |

## Interpretation and claim boundary

The stronger objective specification does not outperform the historical finite
MPC. Under strictly causal information, projecting one announced context over a
long remaining horizon introduces model error; exact endpoint alignment alone
does not guarantee better control. The finite MPC remains the stronger causal
optimizer comparator for subsequent phases.

This experiment supports the statement that CHARON was compared with both the
historical finite causal search and a newly implemented objective-matched causal
optimizer under two explicit compute budgets. It does **not** support formal,
global, or causal optimality claims.

## Reproduction

Preflight:

```powershell
node script/audit_review_phase3_causal_optimizer.js `
  --config configs/review-phase3-objective-matched-causal-v1.json
```

Canonical development run:

```powershell
node script/audit_review_phase3_causal_optimizer.js `
  --config configs/review-phase3-objective-matched-causal-v1.json `
  --run `
  --run-id intrinsic-four-objective-matched-causal-development-01
```

If interrupted before `gate.json` is written, append `--resume`.

## Evidence files

- `evidence/review-phase3-causal-fairness/intrinsic-four-objective-matched-causal-development-01/gate.json`
- `evidence/review-phase3-causal-fairness/intrinsic-four-objective-matched-causal-development-01/endpoint-cells.csv`
- `evidence/review-phase3-causal-fairness/intrinsic-four-objective-matched-causal-development-01/decision-trace.csv`
- `evidence/review-phase3-causal-fairness/intrinsic-four-objective-matched-causal-development-01/policy-summary.csv`
- `evidence/review-phase3-causal-fairness/intrinsic-four-objective-matched-causal-development-01/cell-checkpoint.jsonl`
