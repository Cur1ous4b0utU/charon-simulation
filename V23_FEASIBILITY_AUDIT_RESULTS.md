# CHARON V2.3 Feasibility Audit Results

Status: development diagnostic completed on seeds 21--40. Validation seeds
61--80 and final seeds 41--60 remain untouched.

## Question

The audit asked whether the negative V2.0--V2.2 results could be repaired by
(i) supplying exogenous application preferences/SLA priorities to a weight
controller, or (ii) moving adaptation from global MAUT weights to causal relay
selection. No V2.3 controller was trained.

## A. Contextual preference ceiling

The same nominal network workloads were evaluated under four external utility
contexts. Routing weights never defined their own reward. The bounded grid had
827 candidates and used 20 common workload seeds with 1,000 requests each.

| Context | Best routing weights [S,L,C,Load,R] | Best reward | Tuned ACHERON | Headroom |
|---|---:|---:|---:|---:|
| nominal | [20,36,16,12,16] | 0.801247 | 0.800278 | 0.000969 |
| reliability-critical | [12,36,12,16,24] | 0.896955 | 0.889168 | 0.007787 |
| security-critical | [32,32,12,12,12] | 0.885118 | 0.883117 | 0.002001 |
| cost-constrained | [12,36,28,12,12] | 0.782695 | 0.753437 | 0.029258 |

The selected context optima differ (pairwise L2 distances 12.649--25.923), so
application preference is representationally relevant. The best fixed
compromise is `[12,36,20,12,20]`; averaged over contexts it improves on tuned
ACHERON by only 0.004085, below the predeclared 0.005 reward gate.

These are selected development ceilings, not confirmatory estimates.

## B. Causal simple switch

Each workload changes from nominal utility to one emergency utility halfway
through. The causal policy activates the selected emergency vector after one
request. Its comparator is the best fixed compromise; the immediate selected
switch is a timing ceiling.

| Post-shift context | Causal reward gain | Ceiling gain | Ceiling captured | Failure reduction | p95 reduction | Cost change | Gates |
|---|---:|---:|---:|---:|---:|---:|---|
| reliability-critical | 0.016776 | 0.016791 | 99.9% | 0.270 pp | 17.38% | +71.73% | reward only |
| security-critical | 0.004290 | 0.004288 | 100.0% | 0.130 pp | 14.20% | +49.20% | neither |
| cost-constrained | 0.003321 | 0.003403 | 97.6% | -0.130 pp | -14.46% | -11.27% | neither |

No context passes both the reward and operational gates. Moreover, the causal
rule captures at least 97.6% of the immediate timing ceiling in every context,
above the predeclared 90% redundancy threshold. A preference-conditioned DQN
is therefore not justified by this audit; it would have to beat this simple
causal switch, not a fixed-weight baseline.

## C. Causal relay-aware top-k ceiling

Tuned ACHERON first ranks eligible relays. A causal one-step expected-reward
selector then chooses among only its top 1, 2, 3, or all eligible relays using
the same telemetry and its own queue. Top-1 exactly reproduces ACHERON.

| Candidate set | Mean reward across seven cells | Gain over top-1 |
|---|---:|---:|
| top-1 | 0.796177 | 0.000000 |
| top-2 | 0.800258 | 0.004082 |
| top-3 | 0.801357 | 0.005180 |
| all eligible | 0.801796 | 0.005619 |

The all-eligible ceiling passes both predeclared gates only in the reliability
cell: reward +0.011540, failed-request exposure -0.465 percentage points, p95
latency -5.52%, and mean cost -11.18%. Top-3 obtains +0.010476 reward in that
cell but narrowly misses the p95 gate (4.87% reduction). The remaining cells
do not pass both gates.

Thus there is narrow but real headroom at the relay-selection layer, especially
under reliability degradation. It is not evidence that a learned residual
policy will realize the ceiling, and it is not broad superiority across all
regimes.

## Decision

1. Do not train a preference/SLA DQN from these development results. A simple
   one-request-delayed rule already captures essentially the entire selected
   switching ceiling.
2. If a strong adaptive claim is still pursued, the only supported next
   direction is a bounded relay-aware residual policy (preferably top-3), with
   tuned ACHERON and the causal rule selector as mandatory comparators.
3. Require that the learned policy pass the same reward and operational gates
   on validation seeds 61--80 before opening final seeds 41--60.
4. If the learned residual fails validation, retain V2.0--V2.2 as negative
   development evidence and remove adaptive-superiority/self-healing claims.

## Evidence

- `evidence/v23-feasibility/v23-preference-regime-ceiling-canonical-01`
- `evidence/v23-feasibility/v23-preference-simple-switch-canonical-01`
- `evidence/v23-feasibility/v23-relay-aware-topk-canonical-01`

All three runs are synthetic controlled simulations. They do not require the
full contract/testnet stack and do not constitute blockchain lifecycle
latency or throughput evidence.
