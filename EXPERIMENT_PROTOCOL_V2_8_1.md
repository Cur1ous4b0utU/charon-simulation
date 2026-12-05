# CHARON V2.8.1: Demonstration-Warm-Started Cumulative SAC

V2.8.1 is a new development protocol created after the completed V2.8
algorithm-seed-141 pilot failed its full-budget frozen evaluation. V2.8
artifacts remain immutable negative development evidence.

The operational controller remains autonomous:

`accepted_w[k+1] = feasible(accepted_w[k] + delta[k])`.

The initialization vector is used once. A rejected proposal holds the current
accepted vector and never resets to the initialization vector. DAO, MPC, the
causal optimizer, and the training teacher provide no runtime action.

## Training-only assistance

Before SAC fine-tuning, the actor receives behavior-cloning warm-start updates
from causal-optimizer demonstrations generated only on training workloads. The
teacher sees the same observed history and announced next application context
as the actor. It sees neither future telemetry nor future outcome draws.

During SAC fine-tuning, a decaying behavior-cloning auxiliary loss uses the
training-only teacher label stored with each replay transition. The actor and
critics still optimize the measured environment reward. The auxiliary
coefficient decays from 1.0 to 0.05; it is absent during frozen evaluation and
runtime. A light movement penalty discourages unnecessary oscillation.

## Governance

- Training/algorithm seeds: 161--170.
- Frozen development gate seeds: 171--180.
- Consumed V2.8 pilot seeds 141 and 151 are excluded.
- Validation seeds 61--80 and final seeds 41--60 remain locked.
- The full stack, federation, circuits, proofs, testnet work, and publication
  claims remain blocked until the centralized frozen gate passes.

Interrupted training with `--resume` archives an incomplete seed directory and
deterministically restarts only that seed. Completed seeds are skipped and no
V2.8 or V2.8.1 evidence is overwritten.
