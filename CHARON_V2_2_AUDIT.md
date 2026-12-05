# CHARON V2.2 Audit

## Scope

This audit reviews the files and derived evidence included in `analysis.zip`, especially the V2.1/V2.2 protocols, DQN implementation, curriculum, Scenario 1 evaluator, Scenario 5 training loop, and crossed-development summaries. It does not execute the full repository because several imported dependencies and the frozen-model bundles are not included in the archive.

## Verdict

V2.2 correctly fails Gate B2. The negative result is not adequately explained by hyperparameter tuning alone. The strongest evidence points to a structural mismatch between the claimed adaptive-weight contribution and the evaluation problem, compounded by temporal-scaling and federated-training issues.

The next step should not be another incremental DQN revision. First run a representational-ceiling and training-dynamics audit.

## Critical findings

### 1. The current task gives little theoretical advantage to adaptive MAUT weights

ACHERON is not a static route. It recomputes the highest-scoring eligible relay for every request using current telemetry and policy-specific queue state (`scenario1-v2.js:46-76`; `evaluate_scenario1_v2.js:256-289`). Its weights are static, but its relay choice is already dynamic.

The evaluation reward uses one fixed preference vector `[20,20,20,20,20]`, while CHARON changes the routing weights in response to relay conditions. If application preferences do not change, a tuned fixed vector can remain optimal across regimes because metric changes already alter relay scores.

V2.2 evidence confirms the ceiling problem:

| Cell | CHARON − ACHERON | constrained oracle − ACHERON | direct oracle − ACHERON |
|---|---:|---:|---:|
| nominal | -0.02015 | -0.00571 | +0.00413 |
| latency | -0.02211 | -0.00545 | +0.00432 |
| capacity | -0.02281 | -0.00580 | +0.00513 |
| reliability | -0.03088 | -0.01074 | +0.01154 |
| cost | -0.02078 | -0.00536 | +0.00496 |
| eligibility | -0.02248 | -0.00529 | +0.00496 |
| security | -0.02033 | -0.00592 | +0.00429 |

Even the constrained myopic oracle with the same weight-action space loses tuned ACHERON in all seven cells. The direct-relay oracle has only about 0.004-0.005 reward headroom in most cells. Therefore a large CHARON superiority result is not available under the current simulator/reward/action formulation.

### 2. Federation cadence was not rescaled to the V2 decision cadence

V2 transforms gamma, epsilon decay, and target-update frequency from request time to controller-decision time (`scenario5_convergence_sensitivity.js:84-98`). However, it retains 200 federation rounds over 2,700 requests (`:36-37`). With one action every 10 requests, each worker makes about 270 decisions, or only 1.35 decisions per federation round.

After every round, the implementation:

- aggregates the full model by coordinate median;
- blends each local model toward the global model;
- blends each local MAUT vector toward the global median;
- synchronizes the target network (`scenario5_convergence_sensitivity.js:154-163`, `:600-605`, `:667-670`).

Thus local policy learning and action-induced weight changes are overwritten or damped after roughly one to two decisions. The configured target-update interval is also superseded by the target synchronization performed after every federation round.

This is a major training-dynamics mismatch. To preserve the historical ratio of approximately 13.5 decisions per federation round, V2 would use roughly 20 federation rounds, not 200.

### 3. Training and evaluation differ in MAUT-weight dynamics

During training, local MAUT weights are repeatedly blended toward the global median (`scenario5_convergence_sensitivity.js:667-670`). During frozen evaluation, weights evolve only through controller actions and are never federated (`evaluate_scenario1_v2.js:217-253`).

The model therefore learns transitions containing an exogenous global-weight pull that does not exist at evaluation time. Furthermore, the exported evaluation initial weights are the final global MAUT vector, which may vary substantially by training seed and may be near a boundary.

### 4. Capacity disturbance is not representable by the routing action layer

The relay-ranking function uses security, latency plus queue, cost, load, and reliability, but not relay capacity (`scenario1-v2.js:46-70`). Capacity affects realized service time (`:33-35`, `:110-123`).

The training curriculum makes a capacity shock observable through both reduced capacity and increased load (`scenario5-v21-curriculum.js:85-87`). The development evaluator changes only capacity (`scenario1-v2-workload.js:71-76`). This is another training/evaluation mismatch.

The DQN sees only aggregate lagged capacity, not per-relay capacity. Even if it detects a capacity shock, changing global MAUT weights cannot identify which relay lost capacity. A direct-relay controller can exploit capacity, but the current global-weight controller generally cannot.

### 5. Coordinate-median federation is likely suppressing sparse action learning

Each DQN update changes the target for one selected action. Under 11 actions and heterogeneous epsilon-greedy behavior, workers update different output heads. Coordinate-wise median requires broadly aligned coordinate changes; valid minority action-specific updates can be removed by the median.

This is especially risky with only about 270 decisions per worker and frequent aggregation. A required ablation is centralized DQN versus local DQN versus FedAvg versus coordinate median on exactly the same curriculum and random streams.

## High-priority methodological issues

### 6. The V2.2 comparison is confounded by different random streams

V2.2 changes the curriculum RNG domain, workload labels, model initialization labels, replay RNG labels, and observation RNG labels. Therefore V2.1 and V2.2 are not a controlled paired ablation of the action-space redesign. The worse outcome cannot be attributed uniquely to signed actions and masking.

Use identical exogenous training traces, initial models, worker profiles, and replay streams when comparing controller versions, or cross controller version with multiple registered curriculum replicates.

### 7. The primary oracle is misaligned with activation delay

The oracle evaluates each candidate action on the current request (`scenario1-v2.js:180-212`), but the evaluator schedules the chosen weights to activate on a later request (`evaluate_scenario1_v2.js:232-240`). With activation delay 1, the action selected for request t is assessed using t but affects t+1.

The reported oracle gap is therefore not the gap to a correctly delayed causal oracle. The oracle should optimize expected reward over the first affected request or the complete next controller interval using a frozen causal transition model.

### 8. Regime-to-target-action diagnostics are not valid correctness labels

The curriculum hard-codes one target action per regime. The beneficial action actually depends on which relay is targeted, whether it is currently selected, current weights, queue state, and competing relay metrics. For many random shocks, no action is needed.

Replace `action_matches_target` with state-specific counterfactual diagnostics:

- feasible-action reward range;
- selected-action advantage relative to the best feasible action;
- fraction of actions that change the selected relay;
- fraction of decisions with a meaningful action margin;
- delay until positive counterfactual advantage is achieved.

### 9. V2.2 diagnostics do not show useful regime specialization

V2.2 entropy is approximately 1.97-2.20 nats, while the maximum for 11 actions is ln(11)=2.398. The distributions remain highly diffuse. Hold accounts for roughly 12-18%, and most other actions remain close to the uniform 9.1% rate.

The registered target actions are not dominant: latency 8.9%, capacity 7.1%, reliability 8.4%, cost 7.0%, eligibility 8.5%, and security 9.5%. Response observation decreased and response delay increased relative to V2.1. Increased JSD in a larger action space is not evidence of beneficial control.

### 10. The development set is now repeatedly adapted to

Seeds 21-40 have informed V2.0, V2.1, and V2.2 redesign decisions. They remain useful for debugging but no longer provide an objective Gate B advancement test.

Before another redesign, pre-register a new untouched Gate-B validation range, such as 61-80, while preserving 41-60 for the final locked test. Do not open 41-60.

## Secondary implementation issues

### 11. Recovery threshold is too permissive for the observed effect scale

`gapTolerance` is 0.05, while the mean per-request post-shift gaps are generally around 0.008-0.03. Recovery is therefore easy once transient failures disappear, explaining 98.7-100% recovery despite persistent positive cumulative gaps.

Retain cumulative return gap as primary. If recovery remains, calibrate its threshold from frozen pre-shift variability or a relative oracle target, not an absolute tolerance much larger than the average effect.

### 12. Eligibility training does not match the active-set implementation or evaluation

The curriculum sets `active:false` and `capacity:0` for an eligibility episode (`scenario5-v21-curriculum.js:91-92`). The active classifier ignores `active` and checks `registered`, `heartbeatValid`, and `administrativelyEnabled` (`controller-v2.js:85-89`). Evaluation eligibility instead sets `eligible:false` (`scenario1-v2-workload.js:81-82`).

Use the same explicit eligibility mechanism in training and evaluation. Keep observability loss as a separate curriculum cell.

### 13. Action aliasing is not measured or masked

V2.2 masks actions only when projection leaves the weight vector unchanged. Multiple actions can still produce the same relay choice and identical immediate reward. With a delta of 2 and stable relay-ranking margins, most actions may be behaviorally equivalent.

Deduplicate or diagnose actions by resulting weight vector, selected relay, and expected interval reward before adding further action-space complexity.

### 14. Standard DQN maximization bias becomes worse with 11 actions

The target uses the maximum target-network Q value directly (`DQNAgent.js:182-190`). In a weak-signal, noisy, 11-action setting this increases maximization bias. Double DQN, Huber loss, and gradient clipping could help, but only after the representational-ceiling test shows that useful action advantages exist.

## Recommended decision tree before any V2.3

1. **Weight-space ceiling test**
   - Exhaustively or densely search fixed MAUT weights per development cell.
   - Compare the best global fixed vector with the best per-cell fixed vectors.
   - If per-cell optima are nearly identical, adaptive weighting has no meaningful target.

2. **Counterfactual action-effect audit**
   - At every decision, evaluate all feasible actions using the frozen causal model.
   - Report relay-switch rate, reward range, best-action margin, and action equivalence.
   - If most states have negligible margins, stop tuning DQN.

3. **Remove federation as a confounder**
   - Train a centralized DQN on the same observations and curriculum.
   - Evaluate local models, FedAvg, and coordinate median using identical RNG.
   - If centralized works and median fails, redesign federation rather than the controller.

4. **Correct temporal scaling**
   - Define federation cadence in controller decisions.
   - Do not blend MAUT weights every one to two decisions unless the same mechanism exists during evaluation.
   - Keep the target network independent of federation synchronization.

5. **Common initialization ablation**
   - Start CHARON, hold policy, and constrained oracle from the same tuned ACHERON vector.
   - Compare against exported-final-weight initialization.

6. **Architecture decision**
   - If direct-relay oracle headroom is real but weight-space headroom is absent, use MAUT as the objective/safety layer and let the learned controller select a relay or a per-relay residual.
   - If neither headroom exists, retain the negative result and reposition the paper around the two-timescale and verifiable-control contributions.

## Final assessment

The evidence supports the Gate B2 rejection. V2.2 is not merely undertrained; the present benchmark gives tuned ACHERON most of the available benefit, while the CHARON controller changes preference weights that do not need to change under a fixed evaluation objective. Frequent coordinate-median federation and MAUT blending then make the learning problem substantially harder.

Do not run the load sweep or seeds 41-60. Do not create V2.3 by only increasing training steps or changing epsilon. First establish that the action space contains a measurable, state-dependent advantage over tuned fixed MAUT.
