# CHARON V2.8.4: Conservative Teacher-Anchored SAC

## Purpose

V2.8.3 established a useful causal diagnosis: the behavior-cloned actor beat
the tuned static policy, whereas subsequent SAC updates erased that gain.
V2.8.4 tests whether SAC can retain the useful autonomous controller while
making conservative critic-driven improvements.

This is a new development protocol. It preserves all V2.8.3 outputs and uses
fresh training seeds 221--230 and frozen development-gate seeds 231--240.
Validation seeds 61--80 and final seeds 41--60 remain untouched.

## Locked changes

- The actor is initialized by the same causal, training-only demonstrations.
- The teacher anchor remains at coefficient 1.0 throughout SAC training.
- The actor learning rate is reduced to `1e-4`; critic learning rate remains
  `3e-4`.
- Actor checkpoints are written every 50 SAC episodes.
- Checkpoint selection uses six fixed training-only workloads. No development,
  validation, or final seed participates in model selection.
- Episode 0 is retained as the paired BC-only comparator but is ineligible to
  be labeled SAC. The selected SAC checkpoint must contain at least 50 SAC
  episodes.
- Frozen evaluation compares the selected checkpoint with tuned static,
  rate-aligned causal MPC, expected witness, and its own same-seed BC actor.

The runtime remains autonomous and cumulative:

`accepted_w[k+1] = feasible(w[k] + delta_w[k])`.

DAO, MPC, and teacher actions are absent at runtime. A rejected update holds
the current accepted weights instead of resetting to the initialization.

## Pilot first

Train only seed 221:

```powershell
npm run train:v284-conservative-sac -- `
  --run `
  --algorithm-seeds 221 `
  --run-id v284-conservative-sac-training-pilot-01
```

Then evaluate only on fresh development seed 231:

```powershell
npm run evaluate:v284-conservative-sac -- `
  --run `
  --pilot `
  --algorithm-seeds 221 `
  --environment-seeds 231 `
  --training-dir evidence/scenario5-v284/v284-conservative-sac-training-pilot-01 `
  --run-id v284-conservative-sac-gate-pilot-01
```

Do not run seeds 222--230 before reviewing this pilot. The pilot requires a
non-negative mean gain over tuned static, no more than 0.003 mean degradation
versus causal MPC, no more than 0.002 mean degradation versus its paired
BC-only actor, and stable nontrivial actions. Passing the pilot authorizes only
the remaining centralized development ensemble; it does not authorize a
federated, validation, final-test, proof, or publication claim.

No full system, blockchain node, contract deployment, or testnet balance is
needed for this controlled simulation.
