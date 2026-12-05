# CHARON V2.8.3: Rate-Aligned Continuous Residual SAC

## Locked change

V2.8.3 retains the autonomous cumulative CHARON controller:

`accepted_w[k+1] = feasible(w[k] + delta_w[k])`.

The DAO initializes the bootstrap vector but does not supply routine runtime
actions. SAC emits a continuous four-dimensional residual that maps to five
bounded MAUT-weight changes summing to zero.

The sole methodological correction is that the training teacher, actor,
safety shield, causal MPC, and expected witness all use the same maximum
per-coordinate change of four weight points per epoch.

## Why classification was rejected

The consumed V2.8.2.1 diagnostic found 38 active modes among 39 candidate
classes, normalized entropy 0.774, and 73% nearest-neighbor hard-label
disagreement. At least one quarter of decisions had an exact top-action tie,
and 54.5% had a top-1/top-2 expected-score margin no larger than 0.0001.

Hard classification underperformed the tuned static policy. Soft
classification improved on static but captured only about one third of the
rate-aligned MPC headroom. The existing continuous 26D clone captured about
81.35% of that headroom, so V2.8.3 keeps the 26D continuous controller.

## Seed firewall

- Training/model seeds: 201--210.
- Frozen development-gate seeds: 211--220.
- Consumed diagnostics: 141, 151, 161, 171, 181, 191.
- Validation seeds 61--80 remain locked.
- Final seeds 41--60 remain locked.

The first run is a single-model pilot using algorithm seed 201 and environment
seed 211. The remaining seeds must not be run until the pilot review.

## Pilot commands

Train one full-budget actor:

```powershell
npm run train:v283-rate-aligned-sac -- `
  --run `
  --algorithm-seeds 201 `
  --run-id v283-rate-aligned-sac-training-pilot-01
```

Evaluate it on one fresh development seed:

```powershell
npm run evaluate:v283-rate-aligned-sac -- `
  --run `
  --pilot `
  --algorithm-seeds 201 `
  --environment-seeds 211 `
  --training-dir evidence/scenario5-v283/v283-rate-aligned-sac-training-pilot-01 `
  --run-id v283-rate-aligned-sac-gate-pilot-01
```

The pilot advances only if its mean gain over static is non-negative, its mean
degradation versus rate-aligned causal MPC is at most 0.003, and the controller
is finite, active, and within the declared safety-veto limit.

No full stack, testnet, federation, proof, or contract deployment is required
for this centralized development gate.

## Post-pilot BC-only diagnostic

The seed-201 full SAC pilot was stable but inferior to static and causal MPC.
Its behavior-cloning loss increased after SAC fine-tuning, so the next locked
diagnostic freezes the actor immediately after the same 120 demonstration
episodes and 1,000 behavior-cloning steps. It performs zero SAC transitions
or SAC gradient updates.

```powershell
npm run train:v283-rate-aligned-sac -- `
  --run `
  --bc-only `
  --algorithm-seeds 201 `
  --run-id v283-rate-aligned-bc-only-diagnostic-01
```

This output is diagnostic evidence only and cannot replace the predeclared
full-budget SAC model.
