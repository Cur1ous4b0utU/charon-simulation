# E5 Post-final Fixed-runtime Replication Protocol

## Purpose

The locked V2.9.4 evaluation used the frozen float64 SAC actors, while the
deployed CHARON control plane uses the canonical Q1e9 actor and bounded-simplex
projection. E0-r2 established decision-level equivalence on diagnostic seeds
403--407, but its governance explicitly forbids reusing final seeds 41--60.

E5 therefore performs a separate post-final replication on fresh seeds
521--540. It does not rerun, overwrite or relabel the one-time final evidence.

## Frozen design

- actors: clean federation seeds 351--355;
- runtime pair: float64 reference and exact Q1e9 actor/projection;
- workload: 1,600 requests per cell, 100 requests per controller epoch;
- cells: three schedule families by two relay profiles;
- comparators: retuned static ACHERON, causal MPC, periodic DAO delay 5 and
  event-triggered DAO delay 5;
- stochastic pairing: both runtimes and all comparators consume the same
  generated workload object for each seed/profile/schedule cell;
- performance criteria: the frozen V2.9.4 clean-performance thresholds, without
  relaxation.

The primary deployment-gap endpoints are gate disagreement, relay-selection
disagreement and fixed-minus-float constrained utility. Secondary replication
endpoints compare fixed CHARON with the four frozen comparators using a crossed
actor/workload two-way bootstrap.

## Claim boundary

A pass supports numerical equivalence and frozen-policy replication on the
declared fresh synthetic workload domain. It is not a second untouched final
test, a public-chain throughput experiment, or evidence of arbitrary-chain
generality. A negative result is retained and cannot authorize post-hoc tuning.

## Commands

Preflight:

```powershell
npm run audit:e5-fixed-runtime
```

Reduced smoke:

```powershell
npm run audit:e5-fixed-runtime -- `
  --run `
  --smoke `
  --run-id e5-fixed-runtime-replication-smoke-01
```

Canonical execution:

```powershell
npm run audit:e5-fixed-runtime -- `
  --run `
  --run-id e5-fixed-runtime-replication-canonical-01
```

The runner is resumable by adding `--resume` and refuses to overwrite an
existing output directory.
