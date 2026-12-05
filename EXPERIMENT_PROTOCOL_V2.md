# CHARON Experiment Protocol V2

Status: **Gate A implementation complete; development calibration pending**  
Protocol version: `2.0.0-pre-final-lock`  
Lock date: `2026-07-27`  

This document is the normative specification for the V2 controller and the
experiments affected by it. When this document conflicts with an older report,
plot, script default, or manuscript statement, this document takes precedence.
No result from final-test seeds 41--60 may be inspected until the final-test
lock manifest described in Section 13 has been created.

## 1. Research claim and scope

The primary hypothesis is not that CHARON dominates every comparator under
every workload. The hypothesis tested by V2 is:

> Under stable conditions, adaptive routing may incur a modest adaptation cost
> relative to a specialized static or near-oracle policy. Under an independently
> applied shift in latency, capacity, reliability, eligibility, cost, or the
> simulated security/trust score, CHARON's online controller can reduce the
> paired cumulative return gap and failed-request exposure during recovery.

This statement remains a hypothesis until the locked final test is complete.
Negative or mixed results must be reported without changing the protocol.

Scenario 1 V2 evaluates routing adaptation under environmental shifts.
Scenario 6 V2 evaluates the separate contributions of the controller and
federation to recovery/agreement. These questions must not be conflated.

## 2. Canonical MAUT ontology

The five MAUT objectives and their fixed order are:

1. security/trust score (benefit);
2. latency (cost);
3. monetary cost (cost);
4. load (cost);
5. reliability (benefit).

The weight vector is

```text
w_t = [w_security, w_latency, w_cost, w_load, w_reliability]
```

and satisfies the existing projection constraints: every coordinate is within
the configured bounds and the coordinates sum to 100. Throughput is not a
sixth MAUT objective. Observed service capacity is a causal state variable;
achieved throughput is an output metric.

The security variable is a normalized, simulated trust/security score. Unless
an experiment explicitly models adversarial behavior, it must not be described
as proof of resistance to compromise, Byzantine takeover, or a real attack.

## 3. Relay sets and observation timing

At decision time `t`, define three distinct relay sets:

```text
A_t = registered, heartbeat-valid, administratively enabled relays
O_t = relays in A_t with available, non-stale telemetry
E_t = relays in O_t satisfying every eligibility constraint
```

All telemetry aggregates are computed from `O_t` before the controller action
and before route selection. The eligible ratio uses `|E_t| / |A_t|`.

If `|A_t| = 0`, the eligible ratio is encoded as zero. If `|O_t| = 0`,
telemetry aggregates are encoded as zero. These zero values are encoding
conventions only: if `|O_t| = 0` or `|E_t| = 0`, the simulator must not select a
route and must record the request as unserved/failed under the frozen reward
rule.

Missing or stale telemetry must not remove a relay from `A_t`; otherwise loss
of observability would disappear from the eligible-ratio denominator.

## 4. V2 controller observation

The V2 DQN receives the following ordered 15-dimensional observation:

```text
s_t = [
  mean_security,
  mean_latency,
  latency_dispersion,
  mean_load,
  overloaded_relay_ratio,
  mean_cost,
  mean_reliability,
  lagged_service_capacity,
  eligible_relay_ratio,
  best_vs_second_best_utility_gap,
  w_security,
  w_latency,
  w_cost,
  w_load,
  w_reliability
]
```

Formal definitions:

```text
mean_security_t = mean(normalized security_i,t for i in O_t)
effective_latency_i,t = observed_latency_i,t
                        + max(0, next_available_i,t - arrival_time_t)
mean_latency_t = mean(effective_latency_i,t for i in O_t)
latency_dispersion_t = population_sd(effective_latency_i,t for i in O_t)
eligible_relay_ratio_t = |E_t| / |A_t|
utility_gap_t = U_(1),t(w_t) - U_(2),t(w_t), when |E_t| >= 2
utility_gap_t = 0, when |E_t| < 2
```

Effective latency uses the policy's own current queue and the current observable
network-latency telemetry. It is a pre-decision quantity and does not use the
current request's realized completion time.

The top two utilities are computed over `E_t`, using only telemetry available
at `t` and the current weights `w_t`. The gap is computed before action `a_t`;
it must not use `w_(t+1)`, a realized transaction outcome, future workload, or
future disturbance information.

`lagged_service_capacity` is the most recently completed measurement available
before the current decision. It must never be calculated from the current
request's eventual outcome.

Adding `w_t` removes a known source of state insufficiency because actions
change the weights that subsequently affect routing and reward. The 15 summary
features still compress the per-relay distribution. The paper and reports must
therefore describe this as a **more informative approximately Markov
observation**, not a guaranteed or sufficient Markov state.

## 5. Normalization and reward accounting

All controller inputs and rewards are dimensionless. The following conventions
are structural and fixed:

```text
security, reliability, load, overload ratio, eligible ratio: [0, 1]
normalized MAUT weight j: w_j / 100
normalized latency: clip(latency / latency_scale, 0, 1)
normalized dispersion: clip(dispersion / dispersion_scale, 0, 1)
normalized capacity: clip(capacity / nominal_capacity, 0, 1)
normalized utility gap: clip(gap / utility_gap_scale, 0, 1)
```

The numerical scales, clipping bounds, overload threshold, telemetry-staleness
threshold, queue-delay scale, failure penalty, and reward coefficients are
development parameters. They may be selected only with training seeds 1--20
and development seeds 21--40. They must be written to and hashed in the final
lock manifest before seeds 41--60 are run.

The routing reward has the form

```text
r_t = normalized_route_utility
      - lambda_queue * clip(queue_delay / queue_delay_scale, 0, 1)
      - lambda_failure * I[unserved or failed]
```

The exact coefficients must be frozen before the final test. The same realized
reward definition is used for CHARON, ACHERON, abstractions, and oracle
comparators. A comparator must not be scored using predicted utility while
CHARON is scored using realized queueing and failures.

`normalized_route_utility` uses one common evaluation-utility weight vector
frozen during development; it does not use each controller's mutable `w_t` as
its own scoring rule. To avoid counting queue delay twice, the latency component
inside this utility uses realized service/network latency, while realized queue
delay enters only through the explicit normalized queue penalty. The training
reward and evaluation reward use the same accounting rule.

Control-plane gas, proof-generation cost, proof-verification gas, and telemetry
publication cost are reported separately as systems metrics. They are excluded
from routing reward unless a later pre-final lock amendment applies the same
accounting rule to every policy.

## 6. DQN architecture and parameter count

The V2 network retains the existing two-hidden-layer architecture and five
actions. Only the input dimension changes from 5 to 15.

For input dimension `d`, the trainable parameter count is

```text
N(d) = 64d + 4549
N(15) = 5509
```

The five actions boost one MAUT dimension using the same weight bounds,
projection rule, and total-weight constraint as the deployed controller.

Any frozen V1 model with input dimension 5 is incompatible with V2 and must not
be evaluated as a V2 model.

## 7. Workload partition and information firewall

The seed partition is fixed:

```text
Training:     1--20
Development: 21--40
Final test:  41--60
```

Training seeds produce twenty independently trained FRL global models.
Development seeds may be used for debugging, normalization, hyperparameter
selection, baseline tuning, disturbance calibration, recovery thresholds, and
analysis-code validation.

Seeds 21--40 were previously inspected and therefore are not final held-out
evidence. Seeds 41--60 are the only locked final-test workload seeds. Once any
result from seeds 41--60 has been inspected, no algorithm, reward, baseline,
disturbance, normalization, endpoint, stopping rule, or analysis decision may
be changed without declaring a new protocol version and a new untouched final
seed range.

For crossed evaluation, every frozen training model is evaluated on every
final-test workload seed under the same exogenous trace for each experimental
cell. Statistical analysis must respect the crossed/repeated structure; the
400 model-by-workload cells are not 400 independent seeds.

## 8. Comparator definitions

### 8.1 CHARON

CHARON uses the frozen FRL model, the V2 observation, epsilon zero during
evaluation, no replay training, and the frozen weight-update cadence.

Scenario 5 training uses the same update cadence and activation delay as
Scenario 1 evaluation. One DQN transition spans one decision interval; its
reward is the mean realized per-request reward in that interval, as declared in
the frozen controller configuration. This prevents training the model under
per-request actions and evaluating it under a different control timescale.

### 8.2 ACHERON

ACHERON parameters must be tuned only on the development partition with a
documented search space, objective, evaluation budget, tie-breaking rule, and
selected configuration. The current unvalidated equal-weight vector must not
be treated as a tuned ACHERON result.

### 8.3 LayerZero-inspired and zkBridge-inspired abstractions

These are routing-level simulation abstractions, not protocol-faithful
deployments. Labels in figures and tables must retain the word `inspired` or
`simulation`. LayerZero-inspired reconfiguration may receive only the bounded,
predeclared development tuning budget. Neither abstraction may receive future
disturbance information.

### 8.4 Primary constrained myopic causal oracle

At each policy-update epoch, the primary oracle:

1. receives the current observation from its own trajectory;
2. considers the same five weight-update actions as CHARON;
3. applies the same weight bounds and projection;
4. estimates expected one-step reward using the frozen oracle model and only
   the current observable information;
5. chooses the action with greatest expected one-step reward.

It has the same telemetry delay/staleness, eligibility rules, observation
frequency, update cadence, activation delay, and action constraints as CHARON.
It cannot access realized counterfactual outcomes, future arrivals, future
disturbances, or future random draws.

If expected reward is estimated by Monte Carlo, the rollout count, rollout
model, and oracle RNG construction must be frozen during development. Oracle
rollout randomness must be independent of final-test realized randomness.

### 8.5 Secondary direct-relay causal oracle

This oracle may directly select the currently best eligible relay using current
observable telemetry. Because its action space is broader and it can act at
each routing decision, it is a secondary architectural upper bound, not a
peer controller comparator.

### 8.6 Clairvoyant oracle

A comparator with future information may appear only as a clearly labelled
appendix upper bound. It is excluded from the primary claim.

All policies receive identical initial conditions, arrivals, exogenous relay
conditions, disturbance events, and telemetry delays. Each policy maintains
its own queue, relay occupancy, and service evolution caused by its own routing
decisions.

## 9. Scenario 1 V2 design

Scenario 1 contains:

1. nominal held-out evaluation;
2. offered-load sweep;
3. independent regime-shift cells;
4. a secondary simulated security/trust-score sensitivity cell.

Each disturbance cell starts from an independent reset and changes one primary
factor unless an interaction was explicitly registered during development.
Latency, capacity, reliability/availability, cost, and eligibility shifts must
not be concatenated into a single trajectory and then interpreted as isolated
effects.

The primary endpoint is the paired cumulative return gap against the constrained
myopic causal oracle over a predeclared post-shift horizon:

```text
G_H(policy) = sum from t_shift through t_shift + H
              of (reward_oracle,t - reward_policy,t)
```

Because the oracle and policy have different endogenous trajectories, this is
a paired cumulative policy-return gap. If the paper calls it policy regret, it
must explicitly state that it is not classical external regret on a shared
endogenous state trajectory.

Secondary outcomes are:

- failed/unserved-request exposure;
- recovery probability;
- right-censored recovery time and restricted mean recovery time;
- median and p95 end-to-end latency;
- monetary cost;
- achieved throughput;
- relay-selection churn;
- policy-update and activation delay.

Recovery threshold, rolling window, required consecutive windows, horizon, and
censoring time must be frozen during development. Runs that do not recover are
not discarded and are not assigned an invented successful recovery time.
If the paired oracle gap never exceeds the predeclared degradation threshold,
the run is labelled `NOT_REQUIRED` rather than being counted as an immediate
successful recovery. Conditional recovery statistics include only runs in
which degradation was detected; the no-degradation rate is reported separately.

## 10. Scenario 6 V2 design

Scenario 6 is a causal mechanism ablation. Its minimum design has ten cells:

| Fault ratio | Local, controller off | Local, controller on | Median swarm, controller off | Median swarm, controller on |
|---|---:|---:|---:|---:|
| 1/30  | yes | yes | yes | yes |
| 5/30  | no  | no  | yes | yes |
| 9/30  | no  | no  | yes | yes |
| 15/30 | no  | no  | yes | yes |

The scenario reports consensus gap, target deviation, recovery probability,
right-censored recovery time, final policy quality, and degradation relative to
the clean target. Agreement is not treated as correctness: low divergence can
coexist with convergence to a poor policy.

Scenario 1's environmental shift suite must not be copied into Scenario 6.

## 11. Cryptographic consistency

Changing the DQN input dimension changes the flattened model from 4,869 to
5,509 coordinates. The robust-aggregation artifacts must therefore be rebuilt:

- circuit constants and model-size checks;
- R1CS and constraint count;
- Powers-of-Tau compatibility check;
- final zkey and verification key;
- Solidity verifier and wrapper constants;
- local proving/verifying benchmark;
- local and testnet gas evidence.

Merkle depth 13 has capacity for 8,192 leaves and is sufficient for 5,509 DQN
coordinates only if the actual commitment layout, including padding, metadata,
domain separation, MAUT values, and reserved leaves, remains within 8,192.
The implementation uses one 8,192-leaf tree per 5,509-coordinate worker/global
model and pads the remaining leaves deterministically; proposal metadata and
MAUT commitments are domain-separated outside those model trees. Code and
artifact manifests assert model size 5,509 and tree depth 13.

This proof remains separate from zkTLS and the Wesolowski VDF unless a later
protocol version implements and validates a genuinely combined proof. An
atomic contract call that verifies separate proofs is an integrated workflow,
not a single combined SNARK.

## 12. Experiments affected by V2

Must be rerun after implementation and development freeze:

- Scenario 5 training for seeds 1--20;
- export of the twenty-model frozen FRL ensemble;
- Scenario 1 nominal evaluation on seeds 41--60;
- Scenario 1 load sweep on seeds 41--60;
- Scenario 1 independent regime-shift suite on seeds 41--60;
- Scenario 1 security/trust-score sensitivity;
- Scenario 6 ten-cell ablation;
- robust-aggregation proof and gas benchmark for 5,509 coordinates.

Retained if regression tests pass:

- Scenario 2 negative/security-path tests;
- Scenario 4 paired scheduling experiment;
- local and testnet end-to-end system evidence;
- standalone Wesolowski VDF benchmark;
- standalone Reclaim zkTLS benchmark;
- integrated Fast Loop evidence.

Retained evidence must keep its original run ID and claim scope. It must not be
relabeled as if it used the V2 controller.

## 13. Development and final-test lock procedure

Implementation proceeds in four gates.

### Gate A: structural implementation

- implement the 15-dimensional encoder and edge cases;
- make DQN input dimension explicit and validated;
- implement independent policy trajectories;
- implement the constrained oracle without future leakage;
- implement independent disturbance cells;
- implement Scenario 6's ten-cell matrix;
- add deterministic unit tests.

### Gate B: development calibration

- train on seeds 1--20;
- tune and debug only on seeds 21--40;
- choose normalization and reward constants;
- tune ACHERON and the bounded LayerZero-inspired abstraction;
- select disturbance severity and recovery rules;
- validate plotting and statistical code using development results.

### Gate C: final lock

Before running seed 41, create an immutable lock manifest containing at least:

- Git commit or repository snapshot SHA-256;
- protocol file SHA-256;
- dependency lockfile hashes;
- training-model bundle hash;
- all normalization and reward constants;
- all baseline parameters and tuning records;
- disturbance generator/configuration and severities;
- oracle model, cadence, and RNG settings;
- endpoints, horizons, censoring, and statistical tests;
- exact final commands and output directories.

The final runner must refuse to run seeds 41--60 if required lock fields are
missing or if protected file hashes differ.

### Gate D: locked final evaluation

- run seeds 41--60 without inspecting partial inferential results;
- retain raw per-transaction outputs and process logs;
- generate the registered summaries and figures;
- report favorable, neutral, and unfavorable results;
- perform no post-result tuning under this protocol version.

## 14. Statistical unit and reporting

Training-model seeds and workload seeds are crossed factors. The primary
analysis must not treat every model-by-workload cell as an independent seed.
Use a paired hierarchical/mixed-effects analysis, a two-way cluster bootstrap,
or aggregate at a prespecified independent unit. The exact estimator and
confidence-interval method must be selected in development and included in the
final lock manifest.

Report effect sizes and uncertainty, not only rank order or p-values. Baseline
simulation results must not be presented as measured production-protocol
performance.

## 15. Change control

Changes before Gate C require updating this protocol version and recording a
short rationale. Any change after Gate C invalidates the final-test lock and
requires a new protocol version plus a new untouched final seed range.

The implementation is not compliant merely because it produces 15 numbers.
Compliance requires the ordering, observation timing, set definitions,
normalization, action semantics, oracle restrictions, reward accounting, seed
firewall, and analysis plan specified above.
