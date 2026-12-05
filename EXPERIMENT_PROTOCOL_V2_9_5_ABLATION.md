# CHARON V2.9.5 Secondary Component Ablation Protocol

Date locked: 2026-08-02

## Status and governance

This is post-final secondary/explanatory evidence. It does not reopen, replace,
or retune the V2.9.4 locked-final result. Final workload seeds 41--60 and
validation seeds 61--80 are prohibited. Fresh ablation workloads use seeds
421--440.

The study reuses canonical model/training seeds 351--355 so every altered
training pipeline is paired to the corresponding Full CHARON actor. Existing
Full CHARON clean and attacked actors are reused without modification.

## Clean variants

| ID | Variant | Single change |
|---|---|---|
| A0 | Full CHARON | Frozen canonical V2.9.4 actor |
| A1 | w/o DAgger | Train paired centralized initializers with demonstrations, BC and SAC, but no actor-visited-state relabeling; then run unchanged coverage-aware geometric-median federation |
| A2 | w/o shared coverage | All 20 federation rounds use the private non-IID allocation |
| A3 | FedAvg | Replace ten-iteration geometric median with unclipped arithmetic mean |
| A4 | w/o runtime shield | Reuse A0 frozen actors; retain projection, bounds and rate limit, but accept every feasible proposal at evaluation |

A1 necessarily includes five new centralized initializer runs (seeds 241--245)
before its five federated runs. Treating the existing DAgger initializer as a
no-DAgger policy would be invalid.

## Byzantine variants

Only A0, A2 and A3 are evaluated under persistent feedback-aware sign-flip,
model-replacement and ALIE attacks at 9/30 workers. Attacker identities, local
workload streams, initialization, budgets and federation rounds are paired.
Non-finite FedAvg output is a recorded failure and must not fall back to the
geometric median.

## Estimands

Primary clean estimand:

`J_variant - J_full`.

Primary within-variant robustness estimand:

`D_variant = J_attack - J_clean`.

Attribution contrast:

`D_variant - D_full`.

Uncertainty uses a two-way bootstrap over five model seeds and 120 workload
cells (20 environment seeds x three schedules x two relay profiles). Constrained
utility is primary. Operational violation, safety-veto rate and accepted-weight
L1 churn are explanatory diagnostics.

## Workload

- Five model seeds x 20 environment seeds x six cells = 600 paired clean cells
  per variant.
- New compute: five centralized no-DAgger initializers, 15 clean federated runs,
  and 30 attacked federated runs.
- No full stack, contract redeployment, zkTLS, VDF, proof circuit or testnet run
  is required.

## Commands

Preflight all training arms:

```powershell
.\script\run-v295-component-ablation.ps1
```

Short schema/resume pilot:

```powershell
.\script\run-v295-component-ablation.ps1 -Pilot -Run
```

Full resumable study:

```powershell
.\script\run-v295-component-ablation.ps1 -Run -Resume
```
