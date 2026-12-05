# Scenario 1 — Secondary LayerZero/zkBridge Routing Abstractions

This post-final experiment keeps LayerZero and zkBridge in the paper as clearly labelled **simulation abstractions**. It does not modify, repeat or merge with the locked V2.9.4 final result.

## Four displayed policies

- **CHARON**: the five checksum-verified clean actors frozen for V2.9.4, deterministic inference, no online learning.
- **ACHERON**: the previously tuned static MAUT routing policy.
- **LayerZero-inspired (simulation)**: operator-reconfigured path selection using the common causal optimizer, periodic proposals and a five-epoch activation delay.
- **zkBridge-inspired (simulation)**: a fixed proof-aware security/reliability MAUT profile `[32,12,12,12,32]`.

The LayerZero and zkBridge abstractions exclude production protocol lifecycle components such as DVNs/executors, proof generation/verification, source/destination finality and real network congestion. Their latency, success and cost metrics are therefore simulator-level routing outcomes, not measured protocol performance.

## Governance

- Evaluation seeds: fresh secondary seeds 81–100.
- Workload: 1,600 requests per cell; three schedule families × two relay profiles.
- No tuning on seeds 81–100.
- Output is written separately under `evidence/scenario1-secondary/`.
- Results cannot be used to alter the predeclared V2.9.4 primary claim.

## Commands

Preflight:

```powershell
npm run experiment:scenario1-secondary-baselines -- `
  --run-id scenario1-secondary-protocol-baselines-01
```

Run once:

```powershell
npm run experiment:scenario1-secondary-baselines -- `
  --run `
  --run-id scenario1-secondary-protocol-baselines-01
```
