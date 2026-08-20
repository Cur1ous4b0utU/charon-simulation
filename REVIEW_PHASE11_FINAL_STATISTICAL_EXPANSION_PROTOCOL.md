# Phase 11 final statistical expansion protocol

Status: **predeclared before implementation and before any Phase-11 outcome is generated**.

This phase expands only the final primary claims. It does not rerun every
diagnostic from Phases 1--10 and it does not create the final immutable
artifact.

## Frozen design

- Controller: `26 -> 128 -> 128 -> 8`, 21,000 actor parameters.
- Action: four stochastic intrinsic coordinates, mapped through the fixed
  Helmert zero-sum basis to five MAUT weight deltas.
- Federated model: actor + Q1 + Q2, 62,218 parameters.
- Federation: 30 workers, 20 rounds, one local episode per worker and round.
- Primary aggregation: ten fixed Weiszfeld iterations over the joint
  actor+Q1+Q2 vector.
- Gate: the retained empirical `current_gate`, with minimum expected score
  improvement versus hold equal to `-0.005`.
- Static comparator: the frozen continuous Phase-2 vector
  `[12, 31.6, 24.5, 12, 19.9]`.
- Primary causal comparator: the Phase-3 finite causal MPC with its frozen
  38-target shortlist. Phase 3 found this comparator stronger than the
  objective-matched optimizer, so `CHARON - finite MPC` controls the causal
  GO/NO-GO decision.
- Secondary causal diagnostic: the Phase-3 exact constrained-utility optimizer
  under the equal-simulator-transition budget. It is reported on the same
  workloads but does not replace finite MPC in the confirmatory family.
- Learned comparator: the strongest previously observed independent learned
  comparator, the ByzPG-inspired RFA-SAC engineering baseline. It is rebuilt
  with the intrinsic-four action parameterization. It is not claimed to be an
  exact or author-validated implementation of ByzPG or DecByzPG. This
  comparator is an implementation inspired by the published method, not a
  claim of exact reproduction unless implementation equivalence has been
  independently established.

Weiszfeld is retained as a continuity choice. Phase 5 found it clearly better
than FedAvg under the representative attack macro, but statistically
indistinguishable from Multi-Krum. No claim of optimality or superiority over
all robust aggregators is permitted.

## Fresh seed firewall

| Role | Seeds |
|---|---|
| Central intrinsic-four initialization training | 7001--7020 |
| Final CHARON federation replicas | 7031--7050 |
| Independent learned-baseline training | 7061--7080 |
| Frozen common evaluation workloads | 7091--7110 |
| Smoke only | 7191--7194 |

Federation seed `7031 + i` is paired only to independently trained
initialization seed `7001 + i`. The learned comparator uses a disjoint
initialization domain. Development actors 1101--1105 and diagnostic actors
1181--1185 are not counted toward the 20-replica primary claim.

No Phase-11 code may read the historical centered-five validation/final seeds
901--940 as if they were fresh intrinsic-four evidence.

## Workload and estimands

Every frozen actor is crossed with all 20 evaluation seeds, three schedule
families, and two relay profiles under common random numbers. The unit table
therefore preserves both actor and workload identifiers.

Primary policy endpoint: mean constrained utility, macro-averaged with equal
weight across the six schedule/profile cells.

Predeclared primary policy contrasts:

1. CHARON minus continuous refined static.
2. CHARON minus finite causal MPC.
3. CHARON minus independent intrinsic-four ByzPG-inspired RFA-SAC.

The three policy contrasts use two-way actor/workload bootstrap and
Bonferroni-adjusted 98.3333% intervals as the confirmatory family. Ordinary
95% intervals are also reported descriptively.

`CHARON - objective-matched causal optimizer (equal transitions)` is retained
as a secondary descriptive diagnostic with an ordinary 95% interval. It is
not a substitute for the finite-MPC primary causal contrast.

The retained gate is evaluated as `current_gate - no_gate` on the same CHARON
actors and workloads. It is not a formal safety guarantee.

## Canonical robustness comparison

At the final federated round, the exact same 30 local tensors are retained.
The terminal update is evaluated under three Phase-5 representative attacks
at 9/30 workers:

- model replacement;
- normalized attack;
- adaptive min-max.

Each attacked tensor set is aggregated with FedAvg and Weiszfeld-10. This is
a terminal-round model-update sensitivity experiment. It does not by itself
claim resilience to persistent multi-round feedback attacks; those remain
supported by the earlier dedicated campaigns.

The robustness primary endpoint is the equal-attack macro relay-selection
disagreement relative to the same-replica clean aggregate. Clean utility
retention is checked against the fixed non-inferiority margin of -0.003.

## Required outputs

- frozen actor hashes and full seed mapping;
- per-episode outcome rows;
- per-decision rows;
- absolute outcomes and paired deltas;
- actor-level and workload-level variance components;
- five raw MAUT attribute scores;
- latency/cost/load/reliability/security violation metrics;
- failure and unserved counts/rates;
- cost and risk budget violations;
- gate rejection, harmful acceptance, and beneficial rejection;
- terminal-round robustness rows and operator/attack contrasts;
- hierarchical bootstrap summaries and multiplicity-adjusted intervals;
- an operational interpretation of a utility difference of 0.003.

The operational interpretation is descriptive, not a universal conversion.
Within matched workload cells, policy pairs whose absolute utility difference
is closest to 0.003 are oriented toward the higher-utility policy and scaled
to exactly 0.003. The report gives the median and central 95% range of failed
requests per 1,600, unserved requests per 1,600, p95 latency, mean cost,
aggregate violation, cost-budget overshoot, and risk-budget excess.

## Frozen decision rules

Integrity/reportability requires 20 complete CHARON actors, 20 complete
learned-baseline actors, all 20 evaluation seeds, finite outputs, exact actor
hashes, exact seed separation, and no online training during evaluation.

- Static superiority: adjusted lower confidence bound greater than zero.
- Finite-MPC causal non-inferiority: adjusted lower confidence bound of
  `CHARON - finite MPC` at least -0.003.
- Learned-baseline non-inferiority: adjusted lower confidence bound at least
  -0.003. Superiority is claimed only if its adjusted lower bound exceeds zero.
- Robust aggregation: Weiszfeld clean utility lower bound at least -0.003
  versus FedAvg, and lower macro relay disagreement; superiority requires the
  upper confidence bound of `Weiszfeld - FedAvg` to be below zero.
- Retained gate: utility lower bound at least -0.003 versus no gate and at
  least one predeclared risk endpoint with an upper confidence bound below
  zero.

Every result is reported even when a rule fails. Failure narrows the
manuscript claim; it never triggers post-hoc retuning or seed replacement.

## Executable campaign

The executable implementation is split into three independently seeded
training ensembles and one frozen shared evaluator. The configuration files
are SHA-256 pinned in
`configs/review-phase11-final-statistical-expansion-v1.json` before any
canonical Phase-11 outcome is observed.

Run the complete smoke first:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase11-final-statistical-expansion.ps1 `
  -Stage All `
  -Smoke `
  -Run `
  -Resume `
  -Parallelism 2
```

The smoke uses only seeds 7191--7194, 6 workers, 2 federation rounds, one
200-request workload cell, and reduced bootstrap replication. Its only valid
decision is `PHASE11_END_TO_END_SMOKE_PASS`; its numerical policy differences
are not scientific evidence and do not control the canonical GO/NO-GO.

After the smoke and protocol review, run the canonical campaign with:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase11-final-statistical-expansion.ps1 `
  -Stage All `
  -Run `
  -Resume `
  -Parallelism 2
```

The runner checkpoints every training seed independently and writes a
terminal-round float64 tensor matrix for each CHARON federation replica. A
machine interruption is recovered with the same command and `-Resume`.
Parallelism defaults to two because each federation or learned-baseline shard
creates 30 SAC workers. The runner permits three only when the host has at
least roughly 6 GB of free RAM; four or more simultaneous shards are outside
the supported 16-GB workstation profile. The final evaluator never updates a
frozen actor and never replaces or retunes a failed seed.
