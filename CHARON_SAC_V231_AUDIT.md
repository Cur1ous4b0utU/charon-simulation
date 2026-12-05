# Independent Audit — CHARON SAC V2.3.1

## Scope and integrity

Reviewed `AI_REVIEW_PACKAGE_CHARON_SAC_20260729.zip`, including the Markdown protocol, configuration, SAC implementation, training/evaluation sources, frozen-model bundle, training traces, crossed development summaries, and prior ceiling audits.

- 213/213 packaged files match the declared byte length and SHA-256 in `inventory.json`.
- All packaged JavaScript files pass `node --check`.
- Full reproduction is not possible from this package alone because four relative imports are omitted: `scenario5-v21-curriculum`, `tensor-aggregation`, `scenario1-common`, and `controller-v22`.
- Validation seeds 61–80 and final seeds 41–60 remain untouched according to the package manifests.

## Verdict

The V2.3.1 SAC result is a valid negative development result. The primary cause is not that SAC is intrinsically worse than DQN. V2.3.1 changed the action algorithm but retained the same fixed-objective, aggregate-state, global-weight control problem that prior audits had already shown to have very little headroom over tuned ACHERON.

The frozen actors also failed to learn state-dependent adaptation. Each training seed converged to an almost static, seed-specific weight vector. Federation, reward/entropy scaling, effective-action mismatch, and insufficient training then amplified the structural problem.

## Key evidence

| Policy / ceiling | Mean common utility |
|---|---:|
| CHARON-SAC | 0.782614 |
| Equal-weight static `[20,20,20,20,20]` | 0.783438 |
| Tuned ACHERON | 0.796177 |
| Best global static vector | 0.797320 |
| Causal top-3 relay selector | 0.801357 |

CHARON-SAC does not improve even over the equal-weight static vector on average. The useful remaining headroom is mainly at the relay-selection layer, not the global-weight layer.

The delay-matched continuous-weight oracle is below ACHERON in nominal, latency, capacity, cost, eligibility, and security cells; it is only approximately tied in reliability. This comparator is not a true absolute ceiling because its candidate set omits an exact `hold currentWeights` action once weights move off-grid, but it still shows that the declared continuous-weight timing/action interface is not producing an advantage.

## Empirical actor diagnosis

Across the 20 frozen models and seven development cells:

- Median within-model standard deviation across disturbance cells is only about 0.020–0.031 weight points per coordinate.
- Mean L2 change from nominal to any disturbed cell is only 0.008–0.115 points.
- Between-training-seed standard deviation is 2.22–3.02 points per coordinate.

Thus the model ensemble is diverse across random training seeds but each individual actor is almost invariant to disturbance. This is seed-specific static-policy convergence, not adaptive control.

Across training seeds, mean reward correlates strongly with the actor's latency weight (`r ≈ 0.81`) and negatively with distance from the tuned ACHERON vector (`r ≈ -0.76`). Better SAC models mostly happen to emit a static vector closer to the tuned baseline.

## Ranked root causes

### 1. The objective/action mismatch was not repaired

`docs/EXPERIMENT_PROTOCOL_V2_3.md` states that V2.3 replaces only the discrete controller and retains the 15-dimensional state, reward, workload, and V2.1 curriculum. The common evaluation objective remains fixed at balanced `[20,20,20,20,20]`.

ACHERON already recomputes relay rankings from current telemetry and its own queues at every request. A relay disturbance changes relay scores directly; it does not necessarily require changing application preference weights. Prior weight-space audits found only 0.001143 global static headroom above tuned ACHERON.

Changing DQN to SAC solves the discrete-versus-continuous action mismatch, but it cannot create headroom in a task where the preference vector largely does not need to change.

### 2. The actor learned nearly constant policies

The evaluation summaries show essentially identical deterministic target weights for nominal and every disturbance within a given frozen model. State-conditioned adaptation is absent.

The 15-dimensional observation contains only global aggregates. It does not preserve relay identity or per-relay capacity. Reliability degradation of two out of ten relays is diluted in the mean; the security disturbance of one relay by `-0.01` changes mean security by only about `-0.001`. Capacity is not included in relay ranking, while only aggregate lagged capacity is observed.

### 3. Training was too small for federated SAC

Each worker receives 2,700 requests but only 270 controller decisions. With 64-transition warm-up, only about 206 gradient updates remain for an actor plus twin critics containing 16,842 online parameters.

All 20 training runs have zero global update for federation rounds 1–4 because no worker has passed warm-up. Only 16 rounds contain learning updates.

A centralized SAC learnability gate was skipped. The implementation went directly to 30-worker federated SAC, so algorithmic learning failure and federation failure were never isolated.

### 4. Entropy and reward scales are badly mismatched

The replay reward is the mean reward across ten requests, while the continuation discount is `0.95^10 ≈ 0.599`. The average recorded actor log probability is about `-11.023`, so the SAC entropy contribution `-alpha log pi` with `alpha=0.05` is about `0.551`—roughly 70.5% of the mean training reward (`≈0.782`).

Because interval rewards were compressed to a mean while alpha was not rescaled or automatically tuned, entropy has excessive influence. The policy remains broad during stochastic training, while evaluation uses the deterministic mean action.

The log probability is computed in raw MAUT-weight units. Its absolute scale includes the stick-breaking Jacobian, so a conventional fixed alpha cannot be transferred without calibration.

### 5. “Neutral-centred” stick breaking is not neutral in expectation

The transform correctly maps latent zero to `[20,20,20,20,20]`. However, an independent Monte Carlo check with `z ~ N(0,I)` gives approximate expected weights:

`[20.78, 20.56, 20.07, 19.29, 19.29]`.

Thus stochastic exploration remains order-asymmetric even though the deterministic zero action is balanced. The current unit tests check only the zero point, not the expected stochastic distribution or permutation sensitivity.

### 6. SAC optimizes target actions while the environment executes smoothed actions

Replay stores `targetWeights`, but rewards and transitions are generated by the smoothed/rate-limited `appliedWeights`.

In the training traces:

- 29.75% of decisions hit the four-point maximum change cap.
- Mean L1 distance between target and applied weights is 16.74 points.

The critic can theoretically infer smoothing because current weights are in the state, but entropy is still rewarded in the remote target space while behavioral effects occur in a compressed local applied-action space. Many diverse target actions therefore have similar effective consequences.

A cleaner formulation would make the actor output the effective next weight vector or a bounded tangent-space delta, so the action stored in replay is exactly the action executed.

### 7. Initialization disadvantages CHARON

CHARON-SAC always starts evaluation at equal weights `[20,20,20,20,20]`, while ACHERON starts at the development-tuned vector `[14.67,28,14.67,14.67,28]`.

The actor has no explicit safe fallback to tuned ACHERON. The continuous oracle also lacks a guaranteed exact hold action after its current vector becomes off-grid. A required ablation is common tuned-ACHERON initialization plus an explicit hold/current-weight candidate.

### 8. Training and development disturbances differ temporally

Training shocks last 85–115 requests and include nominal recovery. Development disturbances begin halfway through the 1,000-request trace and remain active through the end. The policy is trained primarily on short episodic shocks but evaluated on persistent shifts.

The package omits the curriculum source, so capacity/eligibility implementation equivalence cannot be independently rechecked here. Prior audits found mismatches in those cells.

### 9. Federated critic aggregation and target resets are risky

The implementation coordinate-median aggregates actor, Q1, and Q2 parameters across non-IID workers. Parameter-wise median of nonlinear critics does not guarantee a meaningful median value function.

After each federated restore, `restoreFederatedParameters()` calls `hardSyncTargets()`. Therefore target critics are hard-reset every federation round—approximately every 13.5 controller decisions—even though the documentation emphasizes Polyak target updates and says targets are not independently aggregated.

The final global median actor/critics also never directly collect experience as a deployed policy; only blended local models do.

## Comparator and analysis caveats

- The continuous oracle is a grid-based, delay-matched myopic comparator, not an absolute continuous-action ceiling.
- It should include `currentWeights` as an exact hold candidate at every decision.
- Recovery rates remain secondary; positive cumulative regret correctly prevents a self-healing claim.
- The causal top-3 comparator uses a different, stronger relay-level action interface. Its superiority is evidence about representational headroom, not proof of a SAC implementation bug.

## Recommended next decision

Do not tune the current federated SAC candidate and do not open reserved seeds.

### Step 1 — Repair the development audit

1. Add exact hold/current-weight to the continuous oracle.
2. Start ACHERON, SAC, hold, and oracle from the same tuned ACHERON vector.
3. Recompute the weight-action ceiling under identical smoothing and delay.
4. If remaining meaningful headroom is still below 0.005, stop the fixed-objective dynamic-weight claim.

### Step 2 — Centralized SAC only

Only if Step 1 shows headroom:

1. Train centralized SAC before federation.
2. Make the actor output the effective applied action, not a distant target later transformed by smoothing.
3. Use a mathematically consistent semi-MDP return; either discounted interval sum plus `gamma^k`, or decision-scale average reward with a decision-scale gamma.
4. Use automatic entropy tuning or predeclare alpha from action/reward-scale calibration.
5. Increase training in controller decisions and use multiple complete episodes.
6. Add deterministic-policy checkpoints and state-conditioned action diagnostics during training.

### Step 3 — Federate only after centralized success

1. Aggregate actor only first; keep critics, replay, optimizers, and targets local.
2. Compare FedAvg and coordinate median.
3. Do not hard-sync targets at every aggregation.
4. Require sufficient local critic updates between rounds.

## Scientific conclusion

SAC did not fail because continuous-action RL is categorically unsuitable. It failed because V2.3.1 retained a fixed-objective global-weight task with little representational headroom, learned almost state-invariant seed-specific policies, and combined a very small training budget with miscalibrated entropy, target/applied-action mismatch, and aggressive critic federation.

If CHARON must remain a dynamic-MAUT architecture, the defensible path is a new continuous operational-objective/constraint problem in which optimal preferences genuinely vary over time. Running SAC again on the same fixed balanced objective is unlikely to produce a meaningful advantage over tuned ACHERON.
