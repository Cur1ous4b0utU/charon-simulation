# CHARON-SAC AI review package

This package is intended for an independent technical review of the current
CHARON V2.3.1 federated Soft Actor-Critic development candidate. It contains
development evidence only. Validation seeds 61--80 and final-test seeds 41--60
remain untouched.

## Primary review question

Why does the frozen CHARON-SAC ensemble fail the predeclared development gate
against the development-tuned ACHERON-MAUT selector and the causal top-3 rule,
despite using a continuous bounded MAUT action space?

## Facts that must not be reinterpreted

- `reward` in SAC training is the controller's training reward.
- Cross-policy `mean_reward` in the existing CSV schema is a **common
  evaluation utility**, applied to outcomes from every policy. ACHERON itself
  is not an RL agent and does not have an intrinsic reward signal.
- The current ACHERON comparator is a routing-selection abstraction, not the
  complete ACHERON protocol.
- The paper's security-priority and cost-priority profiles specify only a
  dominant weight of 0.7. The audit explicitly assumes an equal 0.075 split of
  the remaining mass because the other four coordinates are not reported.
- All three ACHERON profiles must be considered. Reporting only the weakest
  profile would be cherry-picking.

## Current development result

Across seven cells and a 20 training-model by 20 workload-seed crossed design:

| Policy | Common evaluation utility | Failure rate | Mean p95 latency |
|---|---:|---:|---:|
| CHARON-SAC | 0.782614 | 0.006875 | 397.70 ms |
| ACHERON-MAUT, development-tuned | 0.796177 | 0.006086 | 281.37 ms |
| Causal top-3 selector | 0.801357 | 0.005714 | 265.59 ms |

CHARON-SAC therefore fails the reward and operational gates. The separate
paper-profile audit finds that CHARON exceeds the cost-priority profile but is
slightly below the security-priority profile and below the development-tuned
profile. This is not evidence of general superiority over ACHERON.

## Suggested diagnostic questions

1. Does the actor collapse toward a narrow weight region, and is action
   entropy or between-regime Jensen--Shannon divergence too low?
2. Do smoothing, the four-point rate limit, and one-request activation delay
   make the learned response too slow relative to the ten-request cadence?
3. Is the state sufficient for relay-specific action selection, or does a
   global five-weight action discard the identity and topology information
   required to exploit the top-3 ceiling?
4. Is the common evaluation utility aligned with the semi-MDP reward actually
   stored in replay after aggregation and activation?
5. Does coordinate-wise federated median destroy useful actor/critic
   specialization or mix incompatible local critics?
6. Are the critics calibrated across regimes, and do Q estimates correlate
   with realized post-activation interval utility?
7. Are training disturbances representative without duplicating development
   cells exactly?
8. Would a bounded residual policy over the top-3 relay candidates be better
   supported than controlling global MAUT weights?
9. Which conclusions are supported by latency, failure, cost, churn, regret,
   and recovery independently of the composite utility?

## Directory map

- `docs/`: protocols, prior audit conclusions, and claim restrictions.
- `configs/`: frozen environment, SAC, seed-governance, and ACHERON profiles.
- `code/`: SAC, environment, workload, evaluation, and analysis sources.
- `tests/`: relevant unit tests.
- `evidence/training/`: 20-seed decision, convergence, worker, and summary
  traces. Per-seed duplicate model JSON files are omitted.
- `evidence/frozen-models/`: the frozen 20-model ensemble and export manifests.
- `evidence/scenario1-development/`: raw crossed development summaries and
  gate analysis.
- `evidence/acheron-profiles/`: the three-profile routing audit.
- `evidence/representational-audit/` and `evidence/v23-feasibility/`: ceilings
  used to decide whether the architecture has meaningful headroom.
- `inventory.json`: SHA-256 and byte length for every packaged file.

## Scope restrictions

Do not recommend opening validation/final seeds merely to search for a better
result. Architecture changes must be trained on seeds 1--20 and assessed on
development seeds 21--40 first. Do not rebuild the proof/testnet stack until a
new architecture passes the development gate. Existing V2.0--V2.3 evidence
must remain immutable.

