# CHARON V2.8.7: Coverage-Aware Robust Federation

## Motivation

V2.8.6 established that clean 30-worker federation can improve its paired
centralized actor, but permanently disjoint shards interact poorly with global
coordinate median. A cell-specific gradient supported by only 5/30 workers can
be treated like an outlier even when it encodes valid conditional behavior.

V2.8.7 changes data coverage, not the runtime controller or aggregation rule.
It is predeclared after preserving the complete V2.8.6 failure.

## Locked architecture

Each replica again has 30 workers with a common network initialization, private
replay and local SAC updates. The server aggregates

`actor || Q1_online || Q2_online`

using global coordinate-wise median, resets local optimizer moments and
hard-syncs target critics. Runtime remains autonomous cumulative SAC; DAO, MPC
and teacher actions are absent.

The 20 federation rounds use a fixed coverage plan:

- Private Non-IID rounds: 1, 4, 7, 10, 13, 16, 19 and 20.
- Shared coverage rounds: 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17 and 18.

During private rounds, five workers occupy each of the six schedule/profile
shards. During shared rounds, all workers train on the same cell with distinct
workload seeds. The six cells rotate twice in fixed order. Thus every
cell-specific gradient receives two majority-supported aggregation
opportunities, while 40% of rounds retain disjoint Non-IID exposure. No cell is
targeted more often because of the V2.8.6 result.

The interaction budget is unchanged: 300 transitions per worker and 9,000
system transitions per replica.

## Checkpoint selection

Rounds 5, 10, 15 and 20 are evaluated on fixed training-only workloads paired
with the exact V2.8.5 initialization. For each checkpoint, selection records:

- mean paired improvement;
- one-sided 95% paired lower confidence bound;
- minimum mean improvement across the six schedule/profile cells.

The selection score is the lower envelope of the paired LCB and worst-cell
mean delta. This maximin rule prevents large absolute cross-cell variance or a
single strong cell from selecting a fragile checkpoint. Round zero remains a
comparator and cannot be relabelled as federated SAC.

## Seed firewall

- Paired V2.8.5 initialization: consumed seeds 241--250.
- Preserved V2.8.6 pilot/development roles: consumed seeds 261--280.
- V2.8.7 federated training/model seeds: 281--290.
- Frozen V2.8.7 development seeds: 291--300.
- Validation seeds 61--80 remain locked.
- Final seeds 41--60 remain locked.

The pilot is replica 281 evaluated on seed 291. Seeds 282--290 cannot be run
until the pilot is reviewed.

## Gate

The frozen global actor must exceed tuned static ACHERON, remain non-inferior
to causal MPC and its paired centralized initialization, capture at least 60%
of witness headroom, and satisfy all schedule/profile and behavior safeguards.
Passing advances only to a Byzantine-update audit and validation review.
