# CHARON E0-r2 Decision-Level Fixed-Point Equivalence Protocol

## Purpose

E0-r2 tests whether conversion of the frozen float64 SAC actor to the canonical
Q1e9 deployment runtime changes system decisions. It preserves E0-v1 and does
not reuse the locked final seeds 41--60.

The paired unit is one actor/workload cell. Two deterministic trajectories see
the same generated requests and outcome draws:

1. the frozen float64 actor with the reference floating projection; and
2. the canonical fixed-point actor with the exact integer projection.

The audit covers actor seeds 351--355, fresh diagnostic seeds 403--407, three
schedule families, two relay profiles, and 1,600 requests per cell.

## Predeclared endpoints

- parameter mean absolute error, RMSE, and maximum absolute error, including a
  per-tensor breakdown;
- action and projected-weight drift on the same float trajectory state;
- accepted-weight trajectory drift;
- safety-gate accept/hold disagreement;
- relay-selection disagreement over all routed requests;
- constrained-utility difference per paired cell; and
- repeated fixed-statement determinism.

The canonical pass requires zero gate disagreements, zero relay-selection
disagreements, no nondeterministic statements, and no paired-cell utility
difference beyond numerical tolerance. All thresholds are stored in
`configs/e2e-canonical-runtime-r2.json` before the first canonical run.

## Claim boundary

A pass establishes decision-level float/fixed equivalence only on the
predeclared diagnostic domain. It does not establish telemetry provenance,
cryptographic correctness of inference, or source/destination consensus
finality. Those properties belong to E1--E3.

## Commands

Preflight:

```powershell
npm run audit:e0-fixed-actor-r2 -- `
  --run-id e0-fixed-actor-decision-equivalence-canonical-01
```

Canonical execution:

```powershell
npm run audit:e0-fixed-actor-r2 -- `
  --run `
  --run-id e0-fixed-actor-decision-equivalence-canonical-01
```

The runner refuses to overwrite an existing output directory and writes an
`audit.json`, paired CSV files, canonical model artifacts, and
`SHA256SUMS.json` under `evidence/e2e-e0/<run-id>`.
