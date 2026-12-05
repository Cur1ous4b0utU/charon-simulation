# CHARON V2.8.5: DAgger-Assisted Conservative SAC

## Locked motivation

The V2.8.4 pilot produced a positive mean gain over tuned static ACHERON but
failed its causal-MPC non-inferiority condition. The consumed-seed audit found
two mechanisms: six-workload checkpoint selection had train/development
correlation 0.205, and SAC shifted actions farther from the causal teacher than
the BC actor.

A separately predeclared five-round DAgger diagnostic improved the fixed final
actor by 0.005072 over BC and reduced its causal-MPC gap from -0.009190 to
-0.004119. That actor is diagnostic only and is not reused by V2.8.5.

## Frozen architecture

Each fresh actor is trained from scratch using:

1. 120 causal-teacher episodes and 1,000 initial BC steps.
2. Five DAgger rounds. Each round executes the deterministic actor for 12
   balanced training-domain episodes, labels the visited states with the causal
   teacher, and applies 250 BC steps to the accumulated dataset.
3. 200 SAC episodes with actor learning rate `5e-5` and a constant teacher
   anchor coefficient of 5.0.
4. Checkpoints every 25 SAC episodes.
5. Selection by the one-sided 95% lower confidence score over 60 fixed
   training-only workloads (10 replicates for each schedule/profile cell).

Episode 0 is the DAgger-only comparator and cannot be selected or relabeled as
SAC. A selected model must be at or after episode 25 and must contain at least
one actual SAC gradient update after replay warm-up.

At runtime, only the deterministic actor proposes cumulative MAUT updates:

`accepted_w[k+1] = feasible(w[k] + delta_w[k])`.

DAO, MPC, and teacher actions are absent. The teacher is training-only.

## Seed firewall

- Training/model seeds: 241--250.
- Frozen development-gate seeds: 251--260.
- Prior diagnostic roles through 221/231 are consumed.
- Validation seeds 61--80 remain locked.
- Final seeds 41--60 remain locked.

## Pilot only

Train seed 241 first:

```powershell
npm run train:v285-dagger-sac -- `
  --run `
  --algorithm-seeds 241 `
  --run-id v285-dagger-conservative-sac-training-pilot-01
```

After review, evaluate only on seed 251:

```powershell
npm run evaluate:v285-dagger-sac -- `
  --run `
  --pilot `
  --algorithm-seeds 241 `
  --environment-seeds 251 `
  --training-dir evidence/scenario5-v285/v285-dagger-conservative-sac-training-pilot-01 `
  --run-id v285-dagger-conservative-sac-gate-pilot-01
```

The pilot requires mean gain over static of at least 0.005, mean degradation
versus causal MPC no greater than 0.003, mean degradation versus its same-seed
DAgger-only actor no greater than 0.002, and stable nontrivial actions.

Do not run seeds 242--250 before pilot review. No full stack, blockchain node,
contract deployment, federation, proof rebuild, validation, or final test is
authorized by this centralized development protocol.
