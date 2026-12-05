# CHARON V2.8.6: Federated DAgger-Conservative SAC Review

## Prerequisite and scope

V2.8.5 passed its frozen centralized development gate. Its autonomous SAC
actor exceeded tuned static ACHERON by 0.012303 (paired bootstrap 95% CI
[0.009034, 0.015966]), exceeded its same-seed DAgger-only actor, captured
71.0% of expected dynamic headroom, and was non-inferior to causal MPC.

V2.8.6 tests whether that controller survives actual parameter federation. It
does not relabel the ten independently initialized V2.8.5 actors as workers and
does not take their coordinate median. Each federated replica instead has 30
workers with a common initialization, private replay, local SAC updates and
synchronous robust aggregation.

## Locked federation object

For replica `261+i`, all 30 workers receive the frozen actor from centralized
replica `241+i`. Twin online critics are freshly but identically initialized
within the replica. Each worker is permanently assigned one of six Non-IID
schedule/profile shards; five workers occupy every shard.

Each of 20 rounds executes one 1,600-request local episode per worker (15 SAC
transitions), then aggregates the complete concatenated tensor

`actor || Q1_online || Q2_online`

with coordinate-wise median. Replay buffers, optimizer states, target critics
and entropy temperatures are not aggregated. The global online tensor is fully
broadcast, local Adam moments are reset, and target critics are hard-synced.
Every local actor-visited transition receives a causal-teacher label for the
fixed training-only anchor. Teacher, MPC and DAO actions are absent at runtime.

The primary gate is clean federation. Byzantine update injection is a separate
post-gate audit and cannot be silently mixed into the primary endpoint.

## Checkpoint selection and fairness

Global actors are snapshotted at rounds 5, 10, 15 and 20. Selection uses the
one-sided 95% lower confidence score over 30 fixed federation-training-only
workloads. Round zero is the paired V2.8.5 initialization and is a comparator,
not an eligible federated checkpoint.

V2.8.6 is a federated-refinement experiment, not a from-scratch sample-
efficiency comparison: every worker receives 300 local transitions, for 9,000
system transitions per replica. The paper must report both per-worker and
system-wide budgets.

## Seed firewall

- Paired centralized initialization: consumed seeds 241--250.
- Federated training/model seeds: 261--270.
- Frozen federation development gate: 271--280.
- Validation seeds 61--80 remain locked.
- Final seeds 41--60 remain locked.

## Advancement rule

The frozen global actors must retain a positive LCB over tuned static ACHERON,
remain non-inferior to both causal MPC and their paired V2.8.5 initialization,
capture at least 60% of witness headroom, avoid schedule/profile regressions,
and retain finite, non-collapsed actions. Passing advances only to a Byzantine
federation audit and validation review. It does not authorize validation,
final-test, proof rebuild, testnet deployment or publication claims.

No full blockchain stack is required for training or this frozen gate.
