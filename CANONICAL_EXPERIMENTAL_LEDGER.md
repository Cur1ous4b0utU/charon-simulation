# CHARON canonical experimental ledger

Updated: 2026-08-20
Scope: experimental evidence, figures, tables, claims, and reproduction paths for the intrinsic-four final statistical expansion and the retained centered-five systems evidence.

This document is the source-of-truth ledger for rewriting the manuscript. It separates the final intrinsic-four confirmatory record, the retained centered-five systems/supplementary evidence, and historical actor-351/`dependent_fifth` results. Internal version strings remain in file paths for provenance, but should not appear in visible figure titles or manuscript prose.

## Status and presentation labels

- `CANONICAL`: eligible for the main manuscript.
- `CANONICAL_SUPPLEMENT`: eligible for an appendix or supplement.
- `DIAGNOSTIC_ONLY`: useful mechanism evidence, but not a confirmatory endpoint.
- `LEGACY_SECONDARY`: may be reported only with its historical/simulation qualification.
- `SUPERSEDED`: do not use as evidence for the current architecture.
- `FIGURE_RECOMMENDED`: a graphical pattern is worth showing.
- `TABLE_RECOMMENDED`: the result is clearer as a table; do not force a dashboard-style figure.
- `TEXT_ONLY`: one or two sentences are sufficient.
- `CANONICAL_NARROWED`: confirmatory evidence is complete, but a failed predeclared gate narrows the permitted manuscript claim.

## CANONICAL RESULTS TO USE IN MANUSCRIPT

### Phase 11 intrinsic-four final statistical expansion

**Status:** `CANONICAL_NARROWED`, `FIGURE_RECOMMENDED`, with an exact-value table retained in the text or supplement. This is the newest confirmatory control and terminal-round robustness record. It supersedes the older centered-five locked-final control table as the primary statistical claim; the centered-five campaign remains valid prior evidence for the systems stack and the separately scoped diagnostics below.

**Frozen protocol.** The controller is `26 -> 128 -> 128 -> 8` (21,000 actor parameters) with four stochastic intrinsic coordinates mapped through the fixed `helmert_zero_sum_5x4_v1` basis to five executed zero-sum MAUT weight deltas. The two critics contain 20,609 parameters each, so joint actor+Q1+Q2 federation covers 62,218 parameters. CHARON uses 30 workers, 20 rounds, one local episode/worker/round, and ten fixed joint Weiszfeld iterations. The retained `current_gate` has minimum expected-score improvement versus hold of `-0.005` and is an empirical gate, not a formal safety guarantee.

The static comparator is the frozen continuous vector `[12, 31.6, 24.5, 12, 19.9]`. The primary causal comparator is finite causal MPC with a frozen 38-target shortlist. The equal-simulator-transition objective optimizer is secondary and does not control GO/NO-GO. The learned comparator is an independently initialized intrinsic-four ByzPG-inspired RFA-SAC baseline; it is not an exact, author-validated, or equivalence-established reproduction of ByzPG/DecByzPG.

| Role | Exact seeds |
|---|---|
| Central intrinsic-four initialization training | 7001–7020 |
| Final CHARON federation replicas | 7031–7050, paired one-to-one with initializations 7001–7020 |
| Independent learned-baseline training | 7061–7080 |
| Frozen common evaluation workloads | 7091–7110 |
| Smoke only, excluded from scientific evidence | central 7191; federation 7192; learned 7193; evaluation 7194 |

Every one of the 20 CHARON actors is crossed with all 20 workloads, three schedules (`persistent_blocks`, `alternating_blocks`, `random_persistent`), and two relay profiles (`trace_grounded`, `pareto_stress`) under common random numbers: 2,400 actor/workload/schedule/profile cells per policy. Six policy records yield 14,400 policy-cell rows; the evaluator also records 180,000 decision rows and 2,520 completed main checkpoints. Each cell has 1,600 transactions in 100-request epochs, and evaluation performs no online gradient updates. Terminal robustness crosses the same 20 actors, 20 workloads, three schedules, and two profiles with three 9/30-worker attacks and two aggregators, yielding 14,400 rows.

The primary endpoint is equal-cell macro mean constrained utility. The three confirmatory contrasts use 20,000-replicate two-way actor/workload bootstrap and Bonferroni-adjusted 98.3333% confidence intervals.

| Contrast (`CHARON - comparator`) | Estimate | Adjusted CI | Predeclared result |
|---|---:|---:|---|
| Continuous refined static | +0.014033 | [0.013265, 0.014791] | Superiority PASS |
| Finite causal MPC | -0.011466 | [-0.012051, -0.010901] | Non-inferiority FAIL at margin -0.003 |
| ByzPG-inspired robust federated RL | +0.010779 | [0.009988, 0.011636] | Superiority PASS |

The secondary objective-equal-transitions causal diagnostic is `CHARON - optimizer = -0.005560`, ordinary 95% CI `[-0.006083, -0.005031]`. It confirms that the causal-comparator limitation is not specific to the finite shortlist, but it does not replace finite MPC in the primary family.

The retained empirical gate has `current_gate - no_gate` utility `+0.000019`, 95% CI `[-0.000026, +0.000067]`, and aggregate operational-violation delta `-0.000132`, 95% CI `[-0.000267, -0.000030]`; therefore the predeclared empirical-gate rule passes. Across 36,000 classified decisions, veto rate is 0.4722%, harmful-acceptance rate is 8.2778%, and beneficial-rejection rate is 0%. This is compensating empirical risk mitigation, not formal safety.

At the terminal federated round, the same 30 local tensors are attacked with model replacement, normalized, and adaptive min-max at 9/30 malicious workers. Mean relay disagreement is 2.4482% for FedAvg and 1.4473% for Weiszfeld-10; `Weiszfeld - FedAvg = -0.010009`, 95% CI `[-0.012671, -0.007576]`. The clean-utility contrast is `+0.000025`, 95% CI `[-0.000018, +0.000068]`. The robustness rule passes, but this endpoint is terminal-round model-update sensitivity and does not establish persistent multi-round feedback robustness.

The descriptive operational interpretation of an absolute utility difference of 0.003 uses the 100 nearest matched policy pairs, oriented toward the higher-utility policy and linearly scaled. Its median effects (central 95% range) are: failed requests/1,600 `0 [-3.923, 3.098]`; unserved requests/1,600 `0 [0, 0]`; p95 E2E latency `-2.351 ms [-55.979, 35.058]`; mean cost `-0.320 gwei [-4.950, 3.162]`; aggregate operational violation `+0.01113 [-0.04267, +0.05202]`; cost-budget overshoot `0 [-0.03148, +0.03466]`; and risk-budget excess `0 [-0.00252, +0.00275]`. This is not a universal conversion from utility to operations.

**Decision:** `PHASE11_FINAL_STATISTICAL_EXPANSION_REPORT_AND_NARROW_NO_RETUNING`. `primaryDecisionPass=false`, `empiricalGateDecisionPass=true`, and terminal robustness `decisionPass=true`. Report all results, do not retune or replace seeds, and narrow the main control claim.

Evidence:

- [`gate.json`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/gate.json)
- [`policy-cells.csv`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/policy-cells.csv) and [`policy-decisions.csv`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/policy-decisions.csv)
- [`cell-checkpoint.jsonl`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/cell-checkpoint.jsonl)
- [`terminal-robustness.csv`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/terminal-robustness.csv) and [`robustness-checkpoint.jsonl`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/robustness-checkpoint.jsonl)
- [`central training index`](evidence/review-phase11-central-training/intrinsic-four-final-central-training-20seed-01/training-index.json), [`CHARON federation index`](evidence/review-phase11-charon-federated-training/intrinsic-four-final-charon-training-20seed-01/training-index.json), and [`learned-baseline index`](evidence/review-phase11-learned-baseline-training/intrinsic-four-final-byzpg-inspired-training-20seed-01/training-index.json)

Protocol/config/code: [`REVIEW_PHASE11_FINAL_STATISTICAL_EXPANSION_PROTOCOL.md`](REVIEW_PHASE11_FINAL_STATISTICAL_EXPANSION_PROTOCOL.md), `configs/review-phase11-final-statistical-expansion-v1.json`, `configs/review-phase11-central-training-v1.json`, `configs/review-phase11-charon-federation-v1.json`, `configs/review-phase11-byzpg-inspired-rfa-sac-v1.json`, `script/run-review-phase11-final-statistical-expansion.ps1`, and `script/evaluate_review_phase11_final_statistics.js`.

Result/figure package: [`REVIEW_PHASE11_FINAL_STATISTICAL_EXPANSION_RESULTS.md`](REVIEW_PHASE11_FINAL_STATISTICAL_EXPANSION_RESULTS.md), [`final_statistical_evidence.png`](assets/current/final_statistical_evidence.png), [`final_statistical_evidence.pdf`](assets/current/final_statistical_evidence.pdf), [`exact-value CSV`](assets/current/final_statistical_evidence.csv), [`caption/provenance`](assets/current/final_statistical_evidence.README.md), and generator `script/generate_review_final_statistical_evidence.py` (run through `node script/run-review-final-statistical-evidence.js`). The visible figure contains no internal version or run identifier.

**Supports:** intrinsic-four CHARON superiority over the continuous refined static and the independently trained ByzPG-inspired engineering baseline; a narrowly defined compensating empirical gate benefit; and lower terminal-round attack disagreement for Weiszfeld-10 than FedAvg under the three evaluated 9/30 attacks.

**Does not support:** non-inferiority to finite causal MPC or the objective-equal-transitions causal optimizer; formal safe RL; zero harmful acceptance; exact ByzPG/DecByzPG reproduction; universal Weiszfeld optimality; persistent multi-round Byzantine robustness; or a universal operational meaning for a 0.003 utility difference.

**Reviewer mapping:** concerns 5–10, 13, and 14. In particular, concern 7 is strengthened by fresh static, causal, and learned comparators; concern 9 is narrowed to Weiszfeld-over-FedAvg for this terminal endpoint; concern 13 is addressed by disjoint fresh seed domains, complete 20×20 crossing, CRN, two-way bootstrap, and multiplicity adjustment; concern 14 remains a packaging action because the Phase-11 protocol intentionally did not create a new immutable artifact or DOI.

### Prior centered-five frozen architecture (retained systems and supplementary evidence)

| Item | Canonical value |
|---|---|
| Controller | Centered-five SAC actor with deterministic zero-sum action projection |
| Actor network | `26 -> 128 -> 128 -> 10`; 21,258 parameters; five `tanh` means plus five log-standard deviations |
| Federation | 30 workers, 20 rounds, non-IID/private plus shared-coverage rounds |
| Aggregation | Ten-step geometric median over actor + online Q1 + online Q2 |
| Joint aggregate | 21,258 + 20,737 + 20,737 = 62,732 parameters |
| Clean frozen ensemble | Actors 801–810, initialized from centralized actors 661–670 |
| Feedback-attack final ensemble | Actors 861–865 |
| Runtime | Exact decimal fixed-point actor (scale `10^9`) and centered-five projection |
| Runtime gate | Calibrated empirical safety gate; **not** a formal safe-RL guarantee |
| Trust stack | Trust V3 model/inference/action/weight/candidate/relay/adapter binding |
| Public transport | Hyperlane Mailbox and a distinct fixed 2-of-3 threshold-attested executor |

### Prior centered-five locked-final control result

These results remain reportable for their centered-five architecture but are no longer the newest primary statistical endpoint. All deltas below are paired constrained-utility differences `CHARON - comparator` on the one-time final seeds 921–940. Classical comparisons use five frozen feedback actors and 120 crossed workload cells; learned baselines are independently trained and evaluated on the same final workload family.

| Comparator | Mean | 95% CI | Interpretation |
|---|---:|---:|---|
| Tuned static | +0.011561 | [0.009508, 0.013689] | CHARON superior |
| Causal MPC | -0.000456 | [-0.001881, 0.000942] | Non-inferior under the predeclared 0.003 margin; not superior |
| Periodic DAO, delay 5 | +0.015523 | [0.013090, 0.018103] | CHARON superior |
| Event DAO, delay 5 | +0.014632 | [0.012180, 0.017219] | CHARON superior |
| Independent SAC-Lagrangian | +0.012080 | [0.009754, 0.014892] | CHARON superior; empirical constrained-RL comparator |
| ByzPG-inspired robust FRL | +0.011229 | [0.009816, 0.012644] | CHARON superior; inspired comparator, not an exact published-method reproduction |

Primary evidence: [`gate.json`](evidence/centered-five-final/centered-five-geometric-feedback-final-01/gate.json), [`baseline-summary.csv`](evidence/centered-five-final/centered-five-independent-baseline-final-01/baseline-summary.csv), and the composite [`gate.json`](evidence/centered-five-final/centered-five-final-composite-01/gate.json).

### Prior centered-five robustness and systems result

| Result | Canonical finding |
|---|---|
| Seven feedback-aware model-update attacks at 9/30 workers | All predeclared non-inferiority gates passed on locked final seeds; mean attacked-minus-clean deltas lie between -0.000017 and +0.000097 |
| Semantic poisoning/backdoor sweep | Telemetry inversion, reward sign flip, and targeted backdoor all passed the limited 3/6/9-of-30 development gate |
| Float/fixed equivalence | Clean, seven OOD cells, and attacked frozen actors: zero gate disagreement, zero relay disagreement, zero cell-level utility/violation delta |
| Optimistic aggregation proof | 120/120 local Groth16 proofs and 12/12 public Base Sepolia challenge-resolution chains verified for the 62,732-parameter profile |
| Public cross-chain systems evidence | Centered-five Trust V3 completed Base Sepolia -> Ethereum Sepolia via Hyperlane, Arbitrum Sepolia -> Base Sepolia via Hyperlane, and Base Sepolia -> Ethereum Sepolia via the 2-of-3 attested executor |
| Failure paths | Underfunded provider dispatch, destination revert, retry, insufficient quorum, premature finality, replay, fraudulent action, and missed-DA reveal were rejected or recovered as declared |

Systems closure source: [`audit.json`](evidence/centered-five-systems-closure/centered-five-systems-closure-canonical-01/audit.json).

### Non-negotiable claim boundaries

- For the newest intrinsic-four confirmatory claim, state that CHARON is superior to refined static and ByzPG-inspired RFA-SAC but fails the predeclared non-inferiority gate against finite causal MPC and is also worse than the objective-equal-transitions causal optimizer.
- The Phase-11 result requires reporting and claim narrowing without retuning, seed replacement, or rerunning the final seeds to seek a different decision.
- Claim an end-to-end **systems contribution**, not novelty of SAC, MAUT, geometric median, Hyperlane, or any individual primitive.
- Call the runtime shield a **calibrated empirical safety gate**. Do not claim formal safe RL, certified safety, or Pareto improvement.
- Claim Byzantine robustness only for the evaluated attack families and at most 9 malicious workers out of 30.
- Do not claim federation improves nominal utility: federation minus paired centralized initialization is +0.000155 with CI crossing zero.
- Public results are testnet engineering evidence, not mainnet economic-security evidence.
- Hyperlane is a message transport in these runs; liquidity-pool behavior is not applicable.
- Public reorg resilience was not induced. Only a controlled local rollback/replay regression and public confirmation/finality observations were executed.
- The threshold-attested path uses a fixed reporter quorum and is not a destination light client.
- The same funded signer acted as proposer and test challenger in the public Scenario 3 run; bond economics are not calibrated.

### Prior centered-five seed firewall and staged evidence

The development, validation, and final records are complementary; validation is not a second final result, and the final seeds must not be rerun or used for retuning.

| Stage | Frozen actors / seeds | Workload seeds | Key result | Status |
|---|---|---|---|---|
| Centralized BC+DAgger+SAC development | 661–670 | 681–690 | vs static +0.010246 [0.007414, 0.013181]; vs MPC +0.000337 [-0.001843, 0.002725]; vs DAgger-only +0.004999 [0.003652, 0.006448] | Advanced to federation |
| Geometric-federated development | 801–810 | 811–820 | vs static +0.012622 [0.010315, 0.015078]; vs MPC -0.000487 [-0.002717, 0.001867]; vs centralized +0.000247 [-0.000242, 0.000732] | Advanced to feedback ensemble |
| One-time validation | 861–865 | 901–920 | vs static +0.012911 [0.010835, 0.015086]; vs MPC -0.000666 [-0.001927, 0.000597]; all seven 9/30 attacks met their gates | Authorized locked final |
| One-time locked final | 861–865 | 921–940 | Main control, independent baseline, OOD/gate, and seven-family feedback-attack results reported above | Frozen; no rerun/retuning |

Stage evidence: [`central development`](evidence/scenario1-centered-five/centered-five-dagger-sac-gate-development-01/gate.json), [`geometric development`](evidence/scenario1-centered-five-geometric/centered-five-geometric-median-gate-development-01/gate.json), [`validation`](evidence/centered-five-validation/centered-five-geometric-feedback-validation-01/gate.json), and [`locked final composite`](evidence/centered-five-final/centered-five-final-composite-01/gate.json).

## Exact implementation values recovered from code

This section records implementation facts that should be copied into the Methods or reproducibility appendix. They were checked against the effective inherited configs and the executed code paths, not inferred from figure labels.

### Fixed-point representation, rounding, and overflow

CHARON does **not** use a conventional binary `Qm.n` format. It uses a signed decimal fixed-point scale of `S = 1,000,000,000`; a real value `x` is represented as the integer nearest to `xS`.

| Property | Exact implementation |
|---|---|
| Scale | `10^9`, i.e. nine decimal fractional digits |
| Float-to-fixed admission | `x * 10^9` must remain within JavaScript's safe-integer range before conversion; otherwise quantization throws |
| Serialized signed encoding | 64-bit big-endian two's-complement integer (`writeBigInt64BE`) |
| Serialization range | `[-2^63, 2^63-1]`; an out-of-range value is rejected |
| Rounding | Round to nearest; exact half ties are rounded away from zero |
| Off-chain arithmetic width | JavaScript `BigInt` for intermediate arithmetic; therefore not limited to int64 during evaluation |
| On-chain arithmetic width | Solidity signed `int256` with checked arithmetic and explicit arithmetic guards |
| Overflow behavior | No saturation and no wraparound: serialization throws, while on-chain invalid/overflowing arithmetic reverts |
| Hidden activation | ReLU |
| Output transform | Deterministic actor mean only; fixed-point `tanh` implemented through range-reduced exponential |
| Exponential constants | `ln(2)=693147181`, 18 Taylor terms; on-chain exponent restricted to `[-63,63]` |
| Tanh clamp | Inputs at or beyond `+/-8S` return exactly `+/-S` |
| Centered-five mapping | The five actor means are centered by subtracting their arithmetic mean, normalized, and projected into the bounded simplex plus the per-epoch rate box |
| Projection bounds | Each weight in `[12,38]`, total `100`, maximum coordinate change `4` per epoch |
| Projection residual | Integer residual is corrected deterministically in ascending coordinate order; a nonzero residual after correction is rejected |

The important wording distinction is: **int64 is the canonical wire/commitment encoding, not the arithmetic precision**. Off-chain intermediates use arbitrary-precision `BigInt`; the Solidity verifier uses `int256`. The implementation never silently wraps or saturates.

Primary sources: [`canonical-fixed-actor.js`](script/lib/canonical-fixed-actor.js) and [`CenteredFiveTrustVerifierV3.sol`](contracts/CenteredFiveTrustVerifierV3.sol). Decision-level equivalence evidence is in [`Supplement A`](#supplement-a--floatfixed-point-runtime-equivalence).

### SAC hyperparameters

The canonical centralized pretraining and federated fine-tuning use the same model family but different replay budgets. The values below are the effective values after resolving config inheritance.

| Hyperparameter | Centralized BC+DAgger+SAC (actors 661-670) | Federated geometric-median/feedback training (actors 801-810 and 861-865) |
|---|---:|---:|
| State/action dimensions | 26 / 5 | 26 / 5 |
| Actor hidden layers | 128, 128 | 128, 128 |
| Critic hidden layers | 128, 128 | 128, 128 |
| Actor learning rate | `5e-5` | `5e-5` |
| Q1/Q2 learning rate | `3e-4` | `3e-4` |
| Discount factor | `1.0` per epoch | `1.0` per epoch |
| Mini-batch size | 128 | 64 |
| Replay capacity | 50,000 transitions | 1,000 transitions per local worker agent |
| Replay warm-up | 500 transitions | 64 transitions |
| Update-to-data ratio | 1 gradient batch per admitted transition after warm-up | 1 gradient batch per admitted transition after warm-up |
| Polyak target-update coefficient | `0.005` | `0.005` |
| Actor log-standard-deviation bounds | `[-5,1]` | `[-5,1]` |
| Initial entropy temperature | `alpha=0.1` | `alpha=0.1` |
| Target entropy | `-4` | `-4` |
| Temperature learning rate | `3e-4` | `3e-4` |
| Temperature clamp | `alpha` in `[1e-4,10]` | `alpha` in `[1e-4,10]` |
| Reward scale | 10 | 10 |
| Accepted-movement penalty | `0.00025 * accepted L1 movement` | same |
| Training budget | 200 episodes x 15 learned transitions | 20 federation rounds x 1 local episode x 15 transitions for each of 30 workers |
| Gradient clipping | **Not implemented** | **Not implemented** |

The implementation uses twin online Q networks and twin target Q networks, Adam optimizers, a tanh-squashed Gaussian policy, automatic entropy tuning, and one soft target update after every training batch. With TensorFlow.js `4.22.0`, the calls `tf.train.adam(learningRate)` retain library defaults `beta1=0.9`, `beta2=0.999`, and **`epsilon_Adam = 1e-7`** on the executed JavaScript backend. Two unrelated numerical stabilizers must not be confused with Adam epsilon: the tanh change-of-variables term uses **`epsilon_tanh = 1e-6`** inside `log(1-a^2+epsilon_tanh)`, and the masked behavior-cloning denominator uses **`epsilon_BC = 1e-8`**. Gradients are passed directly to `optimizer.minimize`; there is no global-norm or per-tensor gradient clipping. Only `logStd` and the learned entropy temperature are value-clamped.

The target entropy remains `-4` although the actor emits five stochastic coordinates, because centered-five removes the constant-action null direction and has four effective action degrees of freedom.

Central training assistance is also locked: 120 causal-teacher episodes (1,800 transitions), 1,000 behavior-cloning steps with batch 128, then five DAgger rounds, each with 12 actor rollouts/180 visited transitions and 250 additional cloning steps. The behavior-cloning coefficient remains 5 throughout SAC. The teacher is never available at frozen runtime.

#### Remaining SAC reproducibility checklist

| Reviewer item | Exact implementation |
|---|---|
| Optimizer | Adam for actor, Q1, Q2, and entropy temperature; `beta1=0.9`, `beta2=0.999`, `epsilon_Adam=1e-7`. Learning rates are listed above. |
| Centralized network initialization | Every hidden-layer kernel uses a deterministically seeded Glorot-uniform initializer and every hidden bias is zero. Q-network output kernels also use seeded Glorot uniform and zero bias. The actor output kernel uses seeded `Normal(0,0.01)`; its bias is explicitly overwritten to five zeros for the policy means and five `-1` values for initial log standard deviations. Seeds are derived deterministically from the algorithm/network seed and layer name. |
| Target-critic initialization | Target Q1 and Q2 are hard-copied from online Q1 and Q2 immediately after construction; their independently constructed values are not retained. |
| Federated initialization | Each federated actor loads its paired frozen centralized actor (661-670). Within a federation replica, fresh Q1/Q2 parameters use a common seeded Glorot initialization and worker 0's complete actor-Q1-Q2 vector is broadcast to all 30 workers before round 1. |
| Centralized gradient batches per episode | The replay buffer starts empty. Episodes 1-33 perform zero SAC batches; episode 34 performs 11 batches as replay size crosses 500; episodes 35-200 perform 15 batches each. Thus canonical centralized SAC performs 2,501 SAC batches per seed, in addition to 1,000 initial BC and `5 x 250 = 1,250` DAgger cloning batches. Each SAC batch updates Q1, Q2, actor, and (when enabled) entropy temperature once. |
| Federated gradient batches per local episode/round | Each persistent worker contributes 15 transitions per round. Rounds 1-4 perform zero SAC batches; round 5 performs 12 as replay crosses 64; rounds 6-20 perform 15 each, for 237 SAC batches per worker over 20 rounds. Replay remains local and persists across rounds; replay buffers are not aggregated. |
| Target-network update frequency | After every SAC training batch, both target critics receive one Polyak update, `theta_target <- (1-0.005) theta_target + 0.005 theta_online`. After every federated aggregation/broadcast, target critics are additionally hard-synchronized to the restored aggregated online critics. |
| Optimizer state across federation rounds | Adam moments are not aggregated and are reset after every global-model broadcast. Entropy temperatures are not aggregated. |
| Terminal mask | Each 1,600-request workload has 16 epochs: epoch 0 is routed before the first action and the agent produces 15 transitions. Only the last transition has `done=true`. The Bellman multiplier is exactly `m=0` for that transition and `m=1` otherwise: `y = r + m*gamma*(min(Q1_target,Q2_target) - alpha*log pi)`. Hence terminal transitions never bootstrap. There is no separate time-limit truncation mask. |
| Terminal reward handling | On the final transition, `constrainedUtility - meanBaseUtility` is added as the terminal penalty/correction before movement penalty and reward scaling. The mask still suppresses the next-state Q term. |

A compact supplementary sentence is therefore:

> We optimized the actor, twin critics, and entropy temperature with Adam (`beta1=0.9`, `beta2=0.999`, `epsilon=10^-7`). Hidden and critic-output kernels used deterministically seeded Glorot-uniform initialization with zero biases; the actor output kernel used `Normal(0,0.01)`, with initial mean/log-standard-deviation biases of `0/-1`. One SAC batch was applied per admitted transition after replay warm-up, and both target critics were Polyak-updated after every batch (`tau=0.005`); terminal transitions used a zero bootstrap mask. Federated broadcasts additionally hard-synchronized target critics and reset, rather than aggregated, Adam moments.

Primary sources: [`centralized config`](configs/post-final-centered-five-dagger-sac-development-v1.json), [`federated config`](configs/post-final-centered-five-geometric-median-federated-ensemble-v1.json), [`SACResidualAgentV28.js`](script/SACResidualAgentV28.js), [`central trainer`](script/train_v28_cumulative_sac.js), and [`federated trainer`](script/train_v286_federated_sac.js).

### Teacher and classical comparator definitions

All named classical comparators and the training-only teacher share the same frozen V2.7 candidate machinery. They begin from the retuned static vector `[12,36,24,12,16]` unless explicitly evaluating another initialization.

| Component | Exact implementation |
|---|---|
| Static tuning | Exhaustive evaluation of 826 five-weight vectors on the bounded simplex: each coordinate `[12,38]`, sum `100`, grid step `4`. The best vector was selected on 10 development seeds x 3 schedules x 2 profiles (60 cells) and then frozen. |
| Candidate set | Top 32 static grid candidates plus the frozen best-static vector and eight profile/regime optima; deduplication produced 38 unique targets. The current weights are always added as an exact hold candidate. |
| Training teacher | At each decision epoch, uses only the just-completed epoch (100 observed requests), the declared next application context, and current queue/weights. It rewrites the observed requests into causal next-epoch prototypes, evaluates hold plus every candidate under expected outcomes, applies the centered-five rate limit of 4, and chooses the highest expected score. |
| Causal MPC comparator | The same one-epoch receding-horizon candidate optimizer is run every epoch. A decision made after epoch `k` activates at epoch `k+1`; it does not use future outcome draws. It is not an unrestricted continuous MPC solver. |
| Periodic DAO (`d=5`) | Invokes the same causal optimizer every two epochs. A proposal has five additional delay epochs, so its target activates at `k+1+5`; only one proposal may be pending and it is not replaced. |
| Event DAO (`d=5`) | Invokes the same optimizer when the mean normalized distance between consecutive contexts reaches `0.18`. Distance covers deadline, cost budget, required reliability, required security, maximum load, high-value fraction, and payload multiplier. It uses the same five-epoch delay and one-pending/no-replacement rule. |
| Weight motion | Every adaptive comparator is aligned to the centered-five maximum coordinate change of 4 and the same bounded simplex. |

The teacher is therefore a **finite candidate-search causal optimizer**, not an unrestricted continuous MPC solver, and it is used only for demonstrations, DAgger labels, and replay labels during training. The frozen CHARON actor receives no teacher, MPC, or DAO action at runtime.

#### Exact teacher/MPC objective and search budget

For candidate weights `w`, each of the 100 next-epoch prototype requests is routed sequentially with a copied current queue. Among active, observable, non-stale, positive-capacity relays satisfying the request's security requirement, routing chooses the relay with maximum weighted MAUT score; relay-score ties are resolved lexicographically by relay name. Predicted completion time updates the copied queue before scoring the next prototype.

For request `j`, define the normalized components

```text
s_j = clamp(security / requiredSecurity, 0, 1)
l_j = clamp(1 - predictedE2ELatency / deadline, 0, 1)
c_j = clamp(1 - predictedCost / maxCost, 0, 1)
q_j = clamp(1 - relayLoad / maxLoad, 0, 1)
r_j = clamp(reliability / requiredReliability, 0, 1).
```

The per-request expected reward is

```text
u_j = 0.2 * (s_j + l_j + c_j + q_j + r_j)
      - p_fail,j * (1 + 2 * riskValue_j)
      - 2 * I[unserved_j],
```

where `p_fail,j = 1 - relayReliability` for a served request and `1` if unserved. The candidate objective is

```text
J(w) = mean_j(u_j)
       - 0.35 * mean_j(latencyViolation_j)
       - 0.35 * mean_j(costViolation_j)
       - 0.35 * mean_j(loadViolation_j)
       - 2.00 * mean_j(reliabilityShortfall_j)
       - 2.00 * mean_j(securityShortfall_j).
```

This teacher objective does not add the episode-level cost-budget-overshoot or risk-budget-excess terms used in the final constrained-utility endpoint; it uses the request-level expected failure term and the five mean violation/shortfall penalties shown above.

The horizon and solver are fixed:

- **Horizon:** exactly one next epoch, i.e. 100 sequential prototype requests.
- **Search:** 38 frozen target vectors plus an explicit current-weight hold target. Each target is first moved/projected into the shared `[12,38]`, sum-100 simplex with maximum coordinate movement 4; targets producing identical effective next weights are deduplicated.
- **Optimization budget:** exhaustive evaluation of at most 39 effective modes x 100 prototype requests = 3,900 simulated request transitions per decision epoch, with at most 10 relay scores per request (39,000 relay-score evaluations). There is no iterative convergence tolerance, gradient solve, early stopping, or adaptive search budget.
- **Selection:** descending `J(w)`; score ties within `1e-12` prefer smaller L1 movement, then the smaller canonical candidate ID. Because hold is explicit, a feasible weight action always exists.
- **Routing failure:** if a prototype has no active, observable, fresh, capacity-positive, security-eligible relay, it is scored as unserved with failure probability 1, zero component utility, unserved penalty 2, and unit violation/shortfall terms where defined. The search continues and may select hold.
- **Invalid optimizer input:** an empty candidate list, invalid/non-finite state, or malformed weights raises an error and invalidates the run; the implementation does not silently substitute an uncontrolled policy.

A compact specification suitable for the supplement is:

> The training-only teacher and causal MPC comparator use the same one-epoch receding-horizon exhaustive search. At every decision, 38 frozen targets plus an explicit hold action are rate-projected and deduplicated, then evaluated over 100 causal next-epoch request prototypes using expected relay failures and queue propagation (at most 3,900 request simulations). The solver maximizes the declared equal-weight five-attribute utility net of expected-failure, unserved, and operational-violation penalties; ties prefer lower movement and then candidate ID. Hold guarantees a feasible weight action, while requests with no eligible relay are retained as explicitly penalized unserved outcomes.

Primary sources: [`V2.7 protocol`](configs/protocol-v2.7-governance-gate0.json), [`V2.7 governance implementation`](script/lib/v27-governance-gate0.js), [`centered-five environment`](script/lib/v28-cumulative-sac-environment.js), and the frozen [`Gate-0 record`](evidence/v27-gate0/v271-gate0-canonical-01/gate.json).

### Simulation and trace provenance

The performance simulator is seed-generated and synthetic. The profile name `trace_grounded` must **not** be described as an imported real-world trace:

1. [`scenario1-common.js`](script/lib/scenario1-common.js) defines ten nominal relay profiles and generates burst arrivals, payloads, sinusoidal load, seeded jitter, latency, gas, reliability, security, and capacity. Its own provenance field is `SYNTHETIC_COMMON_WORKLOAD`.
2. [`scenario1-v2-workload.js`](script/lib/scenario1-v2-workload.js) adds per-request/per-relay common random outcome draws. Its provenance is `SYNTHETIC_COMMON_WORKLOAD_V2`.
3. [`v27-governance-gate0.js`](script/lib/v27-governance-gate0.js) overlays synthetic application contexts and regime schedules. The untransformed arm is internally named `trace_grounded`, but its emitted provenance is `SYNTHETIC_V27_APPLICATION_CONTEXT_ON_EXISTING_TRACE_GENERATOR`. The second arm is the explicitly transformed `SYNTHETIC_V27_CONTROLLED_PARETO_STRESS` profile.
4. Real Base Sepolia, Ethereum Sepolia, and Arbitrum Sepolia transaction receipts are separate public-testnet systems evidence. They validate execution, delivery, finality policy, failures, and recovery, but they are not used to fit or validate the simulator's relay distributions.

Safe manuscript wording: **“seeded synthetic relay workloads with an untransformed reference profile and a controlled Pareto-stress profile, paired through common random numbers.”** Do not write “real trace-driven workload” or “measured relay trace” for the control-performance campaigns unless a new external dataset is actually introduced.

The exact public-system provenance is indexed in [`systems closure`](evidence/centered-five-systems-closure/centered-five-systems-closure-canonical-01/audit.json) and the Scenario 4 section of this ledger.

## Figure and table policy

The current figure generator is [`script/generate_centered_five_publication_figures.py`](script/generate_centered_five_publication_figures.py). Run it directly with a Python environment containing NumPy, pandas, and Matplotlib. The manifest is [`assets/current/figure-manifest.json`](assets/current/figure-manifest.json).

The dashboard-like matrices containing words such as `Observed`, `Bound`, or `Pass` should not be used as paper figures. They remain useful internal QA artifacts, but the manuscript should render their underlying evidence as compact tables.

| Current asset | Recommendation | Reason / manuscript treatment |
|---|---|---|
| [`scenario1_control_performance.png`](assets/current/scenario1_control_performance.png) / [`PDF`](assets/current/scenario1_control_performance.pdf) | `FIGURE_RECOMMENDED` | Main forest plot for classical/governance and independently trained learned baselines |
| [`scenario2_trust_chain_negative_tests.png`](assets/current/scenario2_trust_chain_negative_tests.png) / [`PDF`](assets/current/scenario2_trust_chain_negative_tests.pdf) | `TABLE_RECOMMENDED` | `Observed/Bound` matrix reads like an internal checklist; use the lifecycle table in Scenario 2 below |
| [`scenario3_geometric_median_fraud_proofs.png`](assets/current/scenario3_geometric_median_fraud_proofs.png) / [`PDF`](assets/current/scenario3_geometric_median_fraud_proofs.pdf) | `FIGURE_RECOMMENDED` | Quantitative proving-time and local/public gas comparison |
| [`scenario4_public_cross_chain_execution.png`](assets/current/scenario4_public_cross_chain_execution.png) / [`PDF`](assets/current/scenario4_public_cross_chain_execution.pdf) | `TABLE_RECOMMENDED` in current form | Panels (a)/(b) are quantitative, but panel (c) is a hard-coded `Pass` matrix. Prefer one lifecycle/gas table, or redraw only panels (a)/(b) |
| [`scenario5_federated_sac_training.png`](assets/current/scenario5_federated_sac_training.png) / [`PDF`](assets/current/scenario5_federated_sac_training.pdf) | `FIGURE_RECOMMENDED` | Shows round-wise learning utility and worker-to-global dispersion across ten training seeds |
| [`scenario6_byzantine_robustness.png`](assets/current/scenario6_byzantine_robustness.png) / [`PDF`](assets/current/scenario6_byzantine_robustness.pdf) | `FIGURE_RECOMMENDED` | Shows clean control performance and seven attacked-minus-clean estimates with CIs |
| [`supplement_empirical_safety_ood.png`](assets/current/supplement_empirical_safety_ood.png) / [`PDF`](assets/current/supplement_empirical_safety_ood.pdf) | `FIGURE_RECOMMENDED`, supplement | Important negative trade-off plus calibration evidence |
| [`supplement_fixed_point_equivalence.png`](assets/current/supplement_fixed_point_equivalence.png) / [`PDF`](assets/current/supplement_fixed_point_equivalence.pdf) | `TABLE_RECOMMENDED` or `TEXT_ONLY` | All decision deltas are zero; a compact audit table is clearer than bars containing `0 gate/0 relay` labels |
| [`supplement_operational_diagnostics.png`](assets/current/supplement_operational_diagnostics.png) / [`PDF`](assets/current/supplement_operational_diagnostics.pdf) | `FIGURE_RECOMMENDED`, supplement | Quantitative replay age/staleness, temperature, and trace retrieval distributions |
| [`supplement_semantic_poisoning_backdoor.png`](assets/current/supplement_semantic_poisoning_backdoor.png) / [`PDF`](assets/current/supplement_semantic_poisoning_backdoor.pdf) | `FIGURE_RECOMMENDED`, supplement | Corruption sweep and trigger behavior are visually meaningful |
| [`supplement_weiszfeld_diagnostics.png`](assets/current/supplement_weiszfeld_diagnostics.png) / [`PDF`](assets/current/supplement_weiszfeld_diagnostics.pdf) | `FIGURE_RECOMMENDED`, supplement | Residuals and module-wise sensitivity justify ten-step joint aggregation |
| [`supplement_zktls_vdf_components.png`](assets/current/supplement_zktls_vdf_components.png) / [`PDF`](assets/current/supplement_zktls_vdf_components.pdf) | `CANONICAL_SUPPLEMENT` | Standalone engineering components only; explicitly outside the centered-five control path |
| [`centered_five_mechanism_ablation.png`](assets/current/centered_five_mechanism_ablation.png) / [`PDF`](assets/current/centered_five_mechanism_ablation.pdf) / [`SVG`](assets/current/centered_five_mechanism_ablation.svg) | `FIGURE_RECOMMENDED`, supplement | Central-learning ablations are strong; federation/gate/operator panels must retain their negative/diagnostic labels |

Suggested main-text figure set: Scenario 1, Scenario 3, Scenario 5, and Scenario 6. Use tables for Trust V3 and public E2E. Put safety/OOD, semantic poisoning, Weiszfeld, operational diagnostics, cryptographic components, and mechanism ablation in the supplement unless page limits permit otherwise.

## Scenario 1 — control performance on held-out workloads

**Status:** `CANONICAL`, `FIGURE_RECOMMENDED`.

**Question.** Does the frozen centered-five controller improve constrained utility over causal, governance-delayed, and independently trained learned baselines on unseen workloads?

**Protocol.** The locked feedback-aware final uses actors 861–865, environment seeds 921–940, three schedule families, two relay profiles, and 120 crossed model/workload cells. The independent-baseline final additionally covers eight objective profiles with common random numbers.

**Results.** Use the locked-final table at the beginning of this ledger. The central conclusion is superiority over tuned static, delayed DAO, SAC-Lagrangian, and the ByzPG-inspired robust-FRL comparator, together with non-inferiority—not superiority—to causal MPC.

**Evidence and raw data.**

- [`evidence/centered-five-final/centered-five-geometric-feedback-final-01/gate.json`](evidence/centered-five-final/centered-five-geometric-feedback-final-01/gate.json)
- [`paired-cell-results.csv`](evidence/centered-five-final/centered-five-geometric-feedback-final-01/paired-cell-results.csv)
- [`comparator-cell-results.csv`](evidence/centered-five-final/centered-five-geometric-feedback-final-01/comparator-cell-results.csv)
- [`evidence/centered-five-final/centered-five-independent-baseline-final-01/gate.json`](evidence/centered-five-final/centered-five-independent-baseline-final-01/gate.json)
- [`baseline-summary.csv`](evidence/centered-five-final/centered-five-independent-baseline-final-01/baseline-summary.csv)
- [`evidence/centered-five-final/centered-five-final-composite-01/gate.json`](evidence/centered-five-final/centered-five-final-composite-01/gate.json)

**Configs and experiment code.**

- `configs/centered-five-geometric-feedback-final-v1.json`
- `configs/centered-five-independent-baseline-final-v1.json`
- `script/run-centered-five-final.ps1`
- `script/evaluate_v291_feedback_byzantine.js`
- `script/evaluate_centered_five_independent_baselines.js`
- Figure code: `script/generate_centered_five_publication_figures.py`, function `figure_control_performance()`

**Suggested caption.** “Paired constrained-utility differences between the frozen CHARON controller and causal/governance or independently trained learned comparators on one-time held-out workloads. Points show means and bars show two-way bootstrap 95% confidence intervals.”

**Supports:** held-out control performance; superiority over the named comparators; non-inferiority to causal MPC.
**Does not support:** universal policy dominance, mainnet performance, formal safety, or a nominal-utility benefit caused by federation itself.
**Reviewer mapping:** concerns 6, 7, 8, and 13.

## Scenario 2 — Trust V3 binding and adversarial lifecycle

**Status:** `CANONICAL`, `TABLE_RECOMMENDED`.

**Question.** Is the route decision cryptographically bound from the 21,258-parameter fixed actor through inference, centered action, projected/accepted weights, candidate snapshot, selected relay/adapter, and lifecycle receipt?

### Local executable campaign

The latest local campaign passed unit and contract tests for 15 cases: unknown model, malformed statement, contextual replay, tampered neuron, wrong raw/centered action, wrong projected/accepted weights, candidate mutation/omission, wrong relay/adapter, provider-unavailable retry, selected-adapter immutability, controlled rollback/replay, valid DA reveal, and missed-reveal slashing.

Evidence: [`summary.json`](evidence/e2e-centered-five-trust-v3-local/centered-five-e1-e3-trust-v3-failure-campaign-03/summary.json).
Config: `configs/centered-five-e1-e3-trust-v3-local-v1.json`.
Code: `script/run_centered_five_trust_v3_local.js` and `script/run-centered-five-trust-v3-local.ps1`.

### Public lifecycle table recommended for the manuscript

| Path/provider | Current centered-five binding | Public success | Executed negative/recovery cases |
|---|---|---|---|
| Base Sepolia -> Ethereum Sepolia, Hyperlane | Actor 801, Trust V3, 5D action | Route status 5; forward and acknowledgement delivered; destination matched | Unknown model, replay, invalid candidate, wrong relay/adapter, unauthorized caller, insufficient fee, fraudulent action, missed-DA slash, fee-recovery retry |
| Arbitrum Sepolia -> Base Sepolia, Hyperlane | Actor 801, Trust V3, 5D action | Route status 5; forward and acknowledgement delivered; destination matched | Same public negative suite plus fee-recovery retry |
| Base Sepolia -> Ethereum Sepolia, fixed 2-of-3 attested | Actor 801, same Trust V3 source router | Route status 5; destination matched after 12 confirmations | Insufficient quorum, premature finality, destination replay, destination revert, and successful retry after revert |

Public evidence:

- [`Base -> Ethereum Hyperlane`](evidence/centered-five-public/centered-five-public-base-ethereum-canonical-01/evidence.json)
- [`Arbitrum -> Base Hyperlane`](evidence/centered-five-public/centered-five-public-arbitrum-base-canonical-01/evidence.json)
- [`Base -> Ethereum threshold-attested`](evidence/centered-five-public/centered-five-public-base-ethereum-attested-canonical-01/evidence.json)

Deployment records:

- `evidence/centered-five-public-deployment/centered-five-public-base-ethereum-deployment-01`
- `evidence/centered-five-public-deployment/centered-five-public-arbitrum-base-deployment-01`
- `evidence/centered-five-public-deployment/centered-five-public-base-ethereum-attested-deployment-01`

Config/code: `configs/centered-five-public-hyperlane-base-ethereum-v1.json`, `configs/centered-five-public-hyperlane-arbitrum-base-v1.json`, `configs/centered-five-public-attested-base-ethereum-v1.json`, `script/deploy_centered_five_public_hyperlane.js`, `script/collect_centered_five_public_hyperlane.js`, `script/deploy_centered_five_public_attested.js`, and `script/collect_centered_five_public_attested.js`.

The existing `Observed/Bound` image is generated by `figure_trust_chain()` in `script/generate_centered_five_publication_figures.py`, but the table above should replace it in the paper.

**Supports:** end-to-end binding and rejection/recovery behavior for the evaluated Trust V3 stack.
**Does not support:** permissionless completeness of membership, Sybil-resistant worker admission, external telemetry truth, or destination light-client verification.
**Reviewer mapping:** concerns 1, 2, 3, and 11.

## Scenario 3 — optimistic geometric-median fraud proofs

**Status:** `CANONICAL`, `FIGURE_RECOMMENDED`.

**Protocol.** Thirty-worker geometric median over the exact 62,732-parameter actor/Q1/Q2 vector; ten Weiszfeld iterations; 3,921 blocks of 16 coordinates; four localized challenge types; three warm-ups plus 30 measured local bundles and three public chains per proof type.

### Local proof benchmark

| Proof type | Groth16 proving mean | Bootstrap 95% CI | Local registry resolution gas mean | R1CS constraints |
|---|---:|---:|---:|---:|
| Initial | 15.307 s | [14.640, 15.950] s | 258,679 | 384,844 |
| Distance | 13.972 s | [13.402, 14.440] s | 281,052 | 316,138 |
| Inverse | 1.003 s | [0.961, 1.036] s | 267,487 | 15,224 |
| Coordinate | 18.113 s | [17.478, 18.895] s | 283,294 | 499,306 |

All 120/120 proofs verified. Evidence: [`summary.json`](evidence/scenario3/scenario3-centered-five-geometric-median-fraud-proof-canonical-02/summary.json).

### Public Base Sepolia challenge-resolution chains

| Proof type | Chains | Challenge gas mean | Resolution gas mean | Lifecycle gas mean |
|---|---:|---:|---:|---:|
| Initial | 3 | 76,241 | 258,691 | 334,932 |
| Distance | 3 | 76,312 | 281,046 | 357,358 |
| Inverse | 3 | 56,405 | 267,501 | 323,906 |
| Coordinate | 3 | 76,291 | 283,293 | 359,584 |

All 12/12 chains verified. Evidence: [`manifest.json`](evidence/scenario3/scenario3-centered-five-geometric-median-testnet-canonical-01/manifest.json).

**Config and code.**

- `configs/scenario3-centered-five-geometric-median-fraud-proof-v1.json`
- `script/run_centered_five_geometric_median_fraud_benchmark.js`
- `script/run-scenario3-centered-five-geometric-median.ps1`
- `script/collect_centered_five_geometric_median_testnet_evidence.js`
- `script/run-centered-five-geometric-median-testnet.ps1`
- Figure code: `figure_fraud_proofs()` in `script/generate_centered_five_publication_figures.py`

**Suggested caption.** “Localized optimistic fraud-proof costs for a ten-step fixed-point geometric-median transcript over 62,732 actor and critic parameters. Local bars use 30 measured proofs per type; public bars use three Base Sepolia challenge-resolution chains per type.”

**Supports:** feasibility and measured cost of four localized challenge types under data availability.
**Does not support:** a monolithic SNARK, bit-identical proof of JavaScript float64 execution, permissionless challenger competition, or economically optimal bonds.
**Reviewer mapping:** concerns 9 and 11.

## Scenario 4 — public cross-chain execution

**Status:** `CANONICAL`, `TABLE_RECOMMENDED` for the current asset.

Successful-transaction gas and lifecycle spans below are calculated exactly as `public_metrics()` in the current figure generator: sum of recorded successful transaction gas and elapsed minutes between the first and last recorded successful transaction. The span is **not** pure relay latency.

| Path/provider | Successful tx records | Recorded gas sum | Observed transaction-set span | Outcome |
|---|---:|---:|---:|---|
| Base Sepolia -> Ethereum Sepolia, Hyperlane | 15 | 3,360,211 | 2.27 min | Route 5, destination match, forward+ack delivered |
| Arbitrum Sepolia -> Base Sepolia, Hyperlane | 15 | 3,366,021 | 9.17 min | Route 5, destination match, forward+ack delivered |
| Base Sepolia -> Ethereum Sepolia, 2-of-3 attested | 9 | 1,734,736 | 4.13 min | Route 5, destination match after 12 confirmations |

The source evidence and code are the same three public records listed in Scenario 2. The current image is generated by `figure_public_cross_chain()` in `script/generate_centered_five_publication_figures.py`. Its `Pass` matrix is a visual summary rather than an independently measured numeric endpoint, so use the table above or redraw only the lifecycle/gas panels.

**Failure and boundary accounting.**

- Both Hyperlane paths publicly rejected an underfunded dispatch and succeeded after provider-fee recovery.
- Provider-unavailable retry and reorg rollback/replay were controlled local regressions, not induced public outages/reorgs.
- The attested path rejected insufficient quorum, premature finality, destination replay, and destination revert, then succeeded on retry.
- Liquidity is not applicable to the evaluated message-transport providers; no liquidity-pool claim is made.

**Supports:** real public-testnet execution for two ordered chain pairs and two provider models, with current centered-five binding.
**Does not support:** production SLA, mainnet fees, public-chain reorg resilience, liquidity-bridge behavior, or a universal provider comparison.
**Reviewer mapping:** concerns 1, 2, 3, and 11.

## Scenario 5 — federated SAC training dynamics

**Status:** `CANONICAL`, `FIGURE_RECOMMENDED`.

**Protocol.** Ten centralized BC+DAgger+SAC initializers 661–670 feed ten federated runs 801–810. Each run has 30 workers, 20 rounds, one local episode/round, eight private non-IID rounds plus 12 rotating shared-coverage rounds, and joint geometric-median aggregation of actor and twin online critics.

**Development gate.** On fresh development workloads, federated SAC minus tuned static was +0.012622 with LCB95 +0.010315; minus causal MPC was -0.000487 with LCB95 -0.002717; minus paired centralized initialization was +0.000247 with LCB95 -0.000242. The last interval crosses zero, so it does not establish nominal utility improvement from federation.

**Evidence.**

- Training index and actor checksums: [`training-index.json`](evidence/scenario5-centered-five-geometric/centered-five-geometric-median-training-ensemble-01/training-index.json)
- Per-round raw data: `evidence/scenario5-centered-five-geometric/centered-five-geometric-median-training-ensemble-01/algorithm-seed-801..810/federation-rounds.csv`
- Development gate: [`gate.json`](evidence/scenario1-centered-five-geometric/centered-five-geometric-median-gate-development-01/gate.json)
- Config: `configs/post-final-centered-five-geometric-median-federated-ensemble-v1.json`
- Training code: `script/train_v286_federated_sac.js` and `script/run-centered-five-geometric-median-ensemble-parallel.ps1`
- Figure code: `figure_training()` in `script/generate_centered_five_publication_figures.py`

**Suggested caption.** “Twenty-round federated training dynamics for ten independent seeds. Lines show the across-seed mean and bands show approximate 95% confidence intervals across training seeds.”

**Supports:** reproducible federated training dynamics and robust distributed model construction.
**Does not support:** clean-utility superiority caused by federation, formal convergence, or stability guarantees.
**Reviewer mapping:** concerns 8, 9, and 13.

## Scenario 6 — Byzantine robustness

**Status:** `CANONICAL`, `FIGURE_RECOMMENDED`.

**Protocol.** Seven feedback-aware model-update attacks—sign flip, model replacement, ALIE, normalized, low-norm collusion, adaptive min-max, and adaptive min-sum—corrupt 9/30 workers. The final gate crosses five frozen attacked actor seeds 861–865 with final workload seeds 921–940, three schedules, and two relay profiles.

| Attack | Attacked - paired-clean mean | 95% CI | Worst profile/schedule |
|---|---:|---:|---:|
| Sign flip | +0.000049 | [-0.000312, 0.000407] | -0.000636 |
| Model replacement | +0.000097 | [-0.000256, 0.000466] | -0.000472 |
| ALIE | -0.000016 | [-0.000362, 0.000365] | -0.000413 |
| Normalized | -0.000002 | [-0.000311, 0.000307] | -0.000349 |
| Low-norm collusion | -0.000017 | [-0.000333, 0.000303] | -0.000429 |
| Min-max | -0.000004 | [-0.000320, 0.000326] | -0.000428 |
| Min-sum | -0.000015 | [-0.000334, 0.000312] | -0.000422 |

Evidence: [`gate.json`](evidence/centered-five-final/centered-five-geometric-feedback-final-01/gate.json) and its `paired-cell-results.csv`.
Config: `configs/centered-five-geometric-feedback-final-v1.json`.
Code: `script/run-centered-five-final.ps1` and `script/evaluate_v291_feedback_byzantine.js`.
Figure code: `figure_byzantine()` in `script/generate_centered_five_publication_figures.py`.

**Suggested caption.** “Clean control performance and feedback-aware Byzantine robustness at nine malicious workers out of thirty. Attack panels report paired attacked-minus-clean constrained utility with two-way bootstrap 95% confidence intervals.”

**Supports:** limited robustness to the seven named attack families at 9/30.
**Does not support:** general Byzantine immunity, 12/30 or 15/30 guarantees, arbitrary backdoors, Sybil admission resistance, or all possible telemetry/reward attacks.
**Reviewer mapping:** concerns 8, 9, 10, and 13.

## Supplement A — float/fixed-point runtime equivalence

**Status:** `CANONICAL_SUPPLEMENT`, `TABLE_RECOMMENDED`.

| Branch | Actors | Diagnostic seeds | Cells | Relay decisions | Gate disagreements | Relay disagreements | Max utility delta | Max violation delta |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Clean | 10 | 5 | 300 | 480,000 | 0 | 0 | 0 | Not reported as a separate field |
| Seven OOD cells | 10 | 5 | 2,100 | 3,360,000 | 0 | 0 | 0 | 0 |
| Clean + seven attacked actor families | 40 | 5 | 1,200 | 1,920,000 | 0 | 0 | 0 | 0 |

Maximum action drift was below 2.57e-7; maximum projected-weight L1 drift was below 2.17e-6. These are numerical equivalence audits, not performance or safety evaluations.

Evidence:

- [`Clean audit`](evidence/e2e-e0/centered-five-fixed-runtime-equivalence-canonical-01/audit.json)
- [`OOD stress audit`](evidence/e2e-e0-stress/centered-five-fixed-runtime-ood-stress-canonical-01/audit.json)
- [`Feedback-actor stress audit`](evidence/e2e-e0-stress/centered-five-fixed-runtime-feedback-stress-canonical-01/audit.json)

Config/code: `configs/post-final-centered-five-fixed-runtime-equivalence-v1.json`, `configs/post-final-centered-five-fixed-runtime-stress-equivalence-v1.json`, `script/audit_e0_fixed_actor_r2.js`, and `script/audit_e0_centered_five_stress_equivalence.js`. Figure code: `figure_fixed_point()`.

**Supports:** exact decision-level equivalence inside the audited workloads.
**Does not support:** OOD utility, Byzantine robustness, or formal correctness outside the audited fixed implementation.
**Reviewer mapping:** concern 4.

## Supplement B — empirical safety gate and OOD calibration

**Status:** `CANONICAL_SUPPLEMENT`, `FIGURE_RECOMMENDED`.

**Protocol.** Split one-sided finite-sample conformal residual quantile, calibration seeds 821–830, locked-final evaluation seeds 921–940, seven workload cells: nominal, latency shift, fee shift, reduced relay population, telemetry dropout, high load, and an unannounced joint shift.

| Metric | Locked-final value |
|---|---:|
| Observations | 126,000 |
| Accepted actions | 17,675 |
| Sign accuracy | 0.7740 |
| Harmful acceptance | 0.02727 |
| Material harmful acceptance | 0.02359 |
| Beneficial rejection | 0.66344 |
| Mean gate - no-gate utility | -0.004068 |
| Mean gate - no-gate operational violation | +0.002020 |
| Calibration margin | 0.038209 |

This is an important negative trade-off: the predeclared empirical acceptance thresholds passed, but the gate reduced utility and increased the reported operational-violation metric on average. Both sides must be stated.

Evidence: [`summary.json`](evidence/centered-five-final/centered-five-safe-gate-ood-final-01/summary.json), [`episode-outcomes.csv`](evidence/centered-five-final/centered-five-safe-gate-ood-final-01/episode-outcomes.csv), and [`calibration-bins.csv`](evidence/centered-five-final/centered-five-safe-gate-ood-final-01/calibration-bins.csv).
Configs: `configs/post-final-centered-five-geometric-safe-gate-calibration-v1.json`, `configs/post-final-centered-five-geometric-safe-gate-conformal-v1.json`, and `configs/centered-five-safe-gate-ood-final-v1.json`.
Code: `script/run-centered-five-geometric-safe-gate-ood.ps1` and `script/audit_post_final_safe_gate_ood.js`. Figure code: `figure_safety_ood()`.

**Supports:** calibrated empirical filtering behavior and measured OOD trade-offs.
**Does not support:** formal safe RL, lower violation in every condition, Pareto improvement, or guaranteed OOD safety.
**Reviewer mapping:** concerns 5, 6, and 13.

## Supplement C — objective sensitivity and expanded baselines

**Status:** `CANONICAL_SUPPLEMENT`; use a manuscript table or selected profile plot.

**Protocol.** Actors 801–810, environment seeds 891–900, 1,600 requests/cell, three schedules, two relay profiles, common random numbers, and eight objective profiles: reference, half/1.5x terminal penalty, and security/latency/cost/load/reliability priorities.

Reference-profile paired results:

| Comparator | CHARON - comparator mean | 95% CI |
|---|---:|---:|
| Tuned static | +0.012483 | [0.009910, 0.015204] |
| Causal MPC | -0.001283 | [-0.003159, 0.000633] |
| Online mirror descent | +0.031812 | [0.027863, 0.036106] |
| Periodic DAO, delay 5 | +0.016834 | [0.014044, 0.019757] |
| Event DAO, delay 5 | +0.015768 | [0.013042, 0.018569] |
| Paired centralized initialization | +0.000155 | [-0.000274, 0.000602] |

Evidence: [`report.json`](evidence/centered-five-baseline-sensitivity/centered-five-baseline-sensitivity-canonical-01/report.json), `policy-objective-summary.csv`, `paired-delta-summary.csv`, `raw-attribute-metrics.csv`, and `cell-results.csv` in the same directory.
Config/code: `configs/centered-five-baseline-sensitivity-closure-v1.json` and `script/audit_centered_five_baseline_sensitivity.js`.

The separately trained safe/robust comparators are frozen under `evidence/scenario5-independent-sac-lagrangian` and `evidence/scenario5-byzpg-inspired-rfa-sac`; their final comparison is already part of Scenario 1.

**Supports:** coefficient sensitivity, per-attribute outcomes, and strong comparator coverage.
**Does not support:** invariance to arbitrary objective functions or an exact ByzPG/DecByzPG reproduction.
**Reviewer mapping:** concerns 6, 7, 8, and 13.

## Supplement D — mechanism ablation

**Status:** `CANONICAL_SUPPLEMENT` for central-learning contrasts; reused panels must keep their labels.

### New single-factor central-learning ablations

Both contrasts use five independently trained variants and 60 paired workload cells/model, with 10,000 two-way bootstrap replicates.

| Variant minus full BC+DAgger+SAC | Utility mean | 95% CI | Violation delta |
|---|---:|---:|---:|
| BC+SAC, no DAgger | -0.001513 | [-0.002617, -0.000480] | +0.005594 |
| BC+DAgger only, no SAC fine-tuning | -0.004670 | [-0.006284, -0.003131] | +0.014640 |

### Reused mechanism evidence

| Mechanism | Result | Correct interpretation |
|---|---|---|
| Geometric federation vs paired centralized | +0.000155 [-0.000274, +0.000602] | No significant nominal-utility gain from federation |
| Empirical gate vs no gate | utility -0.004068; violation +0.002020; harmful acceptance 2.727% | Measured risk/utility trade-off; not a formal-safety benefit |
| Aggregation operator diagnostic | all four candidates about -0.001 vs centralized on seed 701 | Single-seed diagnostic only; clipped FedAvg is not a full end-to-end FedAvg ablation |

Evidence: [`summary.json`](evidence/centered-five-mechanism-ablation/centered-five-central-learning-ablation-canonical-01/summary.json).
Configs/code: `configs/post-final-centered-five-mechanism-ablation-no-dagger-v1.json`, `configs/post-final-centered-five-mechanism-ablation-evaluation-v1.json`, `script/run-centered-five-mechanism-ablation.ps1`, and `script/evaluate_centered_five_mechanism_ablation.js`.
Figure code: `script/generate_centered_five_mechanism_ablation_figure.js`.

**Supports:** DAgger and SAC fine-tuning materially improve the frozen centralized learner; federation and gate effects are bounded rather than uniformly positive.
**Does not support:** a full causal FedAvg-vs-geometric comparison, a formal safety contribution, or nominal-utility gains from federation.
**Reviewer mapping:** concerns 5, 7, 8, and 9.

## Supplement E — semantic poisoning and targeted backdoor

**Status:** `CANONICAL_SUPPLEMENT`, `FIGURE_RECOMMENDED`; this is a development robustness campaign, not the locked final.

**Protocol.** Clean plus telemetry inversion, reward sign flip, and one targeted-backdoor mechanism at 3/30, 6/30, and 9/30 malicious workers. Training seeds are 1021–1023; evaluation seeds are 1031–1040; five paired replicates/seed/cell.

| Condition | Utility delta vs clean | LCB95 | Worst observed profile/schedule |
|---|---:|---:|---:|
| Telemetry inversion 3/30 | -0.000077 | -0.000344 | -0.000241 |
| Telemetry inversion 6/30 | -0.000142 | -0.000506 | -0.000531 |
| Telemetry inversion 9/30 | -0.000571 | -0.001138 | -0.000957 |
| Reward sign flip 3/30 | -0.000044 | -0.000206 | -0.000331 |
| Reward sign flip 6/30 | -0.000049 | -0.000195 | -0.000358 |
| Reward sign flip 9/30 | -0.000037 | -0.000241 | -0.000198 |
| Targeted backdoor 3/30 | -0.000012 | -0.000127 | -0.000132 |
| Targeted backdoor 6/30 | -0.000025 | -0.000207 | -0.000157 |
| Targeted backdoor 9/30 | -0.000060 | -0.000227 | -0.000250 |

Frozen trigger attack-success rates were 0.00078, 0.00143, and 0.00186 at 3/30, 6/30, and 9/30 respectively; the frozen benign target rate was zero in these evaluated records.

Evidence: [`condition-summary.csv`](evidence/post-final-centered-five-signal-backdoor-sweep-evaluation/centered-five-signal-backdoor-sweep-gate-canonical-01/condition-summary.csv) and the gate/evaluation records in the same directory.
Config/code: `configs/post-final-centered-five-signal-backdoor-sweep-v1.json`, `script/run-centered-five-signal-backdoor-sweep.ps1`, and `script/evaluate_v291_feedback_byzantine.js`. Figure code: `figure_semantic_poisoning()`.

**Supports:** limited empirical robustness to the exact semantic corruptions and trigger tested, through 9/30.
**Does not support:** arbitrary backdoor immunity, poisoned demonstrations, Sybil resistance, or general data-poisoning robustness.
**Reviewer mapping:** concern 10.

## Supplement F — Weiszfeld and module-wise aggregation diagnostics

**Status:** `CANONICAL_SUPPLEMENT`, but the corruption/operator campaign uses diagnostic seed 841 and is not a locked-final endpoint.

For clean joint aggregation, the converged solver required at most seven iterations; ten-step and converged results were identical in objective and RMS. Under normalized 9/30, the joint fixed-10 relative objective gap was 7.47e-12 and RMS difference 6.10e-9. Under min-max 9/30, the corresponding values were 4.91e-10 and 3.39e-8. Module-wise aggregation changed mean utility by only +0.000004 relative to joint fixed-10, although the maximum per-cell absolute change was 0.005787.

Evidence:

- [`weiszfeld-summary.csv`](evidence/post-final-centered-five-geometric-byzantine-weiszfeld/centered-five-geometric-byzantine-weiszfeld-pilot-01/diagnostic-seed-841/weiszfeld-summary.csv)
- [`weiszfeld-residuals.csv`](evidence/post-final-centered-five-geometric-byzantine-weiszfeld/centered-five-geometric-byzantine-weiszfeld-pilot-01/diagnostic-seed-841/weiszfeld-residuals.csv)
- [`modulewise-aggregation-summary.csv`](evidence/post-final-centered-five-geometric-byzantine-weiszfeld/centered-five-geometric-byzantine-weiszfeld-pilot-01/diagnostic-seed-841/modulewise-aggregation-summary.csv)

Config/code: `configs/post-final-centered-five-geometric-byzantine-weiszfeld-pilot-v1.json` and `script/audit_v288_aggregation_operators.js`. Figure code: `figure_weiszfeld()`.

**Supports:** numerical adequacy of ten-step joint Weiszfeld aggregation for the tested clean and attacked tensors; module-wise sensitivity accounting.
**Does not support:** optimality over Krum/Multi-Krum, formal convergence for arbitrary tensors, or a clean-utility benefit from geometric aggregation.
**Reviewer mapping:** concerns 8, 9, and 10.

## Supplement G — FRL state and trace operations

**Status:** `CANONICAL_SUPPLEMENT`, `FIGURE_RECOMMENDED` for engineering diagnostics.

The controlled broadcast-fixed microprobe records replay-buffer staleness, expected replay age, critic TD-MSE shock, model replacement RMS, and entropy-temperature dispersion. It is intentionally a normalized-state engineering probe and carries no formal stability guarantee.

The trace-operation audit covers the exact 62,732-parameter profile:

| Trace/retrieval item | Result |
|---|---:|
| Canonical serialized trace layout | 29,122,800 bytes |
| 64 KiB chunks | 445 |
| Single authenticated chunk witness | 65,856 bytes |
| Retrieval samples | 256/256 verified |
| Retrieval+verification mean | 0.0983 ms |
| Retrieval+verification p95 | 0.1576 ms |
| Analytical EIP-4844 blob estimate | 223 blobs |
| Deterministic-layout calldata gas estimate | 464,601,588 gas |

Evidence: [`broadcast-fixed-probe.json`](evidence/post-final-centered-five-frl-state/centered-five-frl-state-diagnostic-canonical-01/broadcast-fixed-probe.json), [`round-diagnostics.csv`](evidence/post-final-centered-five-frl-state/centered-five-frl-state-diagnostic-canonical-01/round-diagnostics.csv), [`trace-operations.json`](evidence/post-final-centered-five-trace-operations/centered-five-trace-operations-canonical-01/trace-operations.json), and [`retrieval-samples.csv`](evidence/post-final-centered-five-trace-operations/centered-five-trace-operations-canonical-01/retrieval-samples.csv).

Config/code: `configs/post-final-centered-five-frl-state-diagnostic-v1.json`, `configs/post-final-centered-five-trace-operations-v1.json`, `script/audit_centered_five_frl_state.js`, `script/audit_centered_five_frl_broadcast_probe.js`, and `script/audit_centered_five_trace_operations.js`. Figure code: `figure_operations()`.

**Supports:** concrete replay-state and local authenticated trace-retrieval accounting.
**Does not support:** network DA availability/latency, public DA publication cost, formal training stability, permissionless challenger competition, or calibrated bond equilibrium.
**Reviewer mapping:** concerns 8, 11, and 14.

## Supplement H — standalone zkTLS and VDF engineering benchmarks

**Status:** `LEGACY_SECONDARY` / standalone component evidence; not integrated into the centered-five control path.

| Component | Local measurements | Main local mean | Public Base Sepolia gas |
|---|---:|---:|---:|
| Reclaim zkTLS | 30 | generation 0.878 s; off-chain verification 0.116 s | 189,070 gas mean, n=3 |
| RSA-2048 Wesolowski VDF, T=65,536 | 30 | evaluation 0.953 s; proof generation 1.478 s; off-chain verification 0.0206 s | 2,700,254 gas mean, n=3 |

The VDF gas is high because the receipt verifies an RSA-2048 Wesolowski proof on EVM arithmetic; it is a standalone sequential-work benchmark, not per-message control-path gas.

Evidence:

- [`zkTLS local summary`](evidence/zktls/reclaim-zktls-canonical-02/summary.json)
- [`zkTLS public summary`](evidence/zktls/reclaim-zktls-testnet-01/summary.json)
- [`VDF local summary`](evidence/scenario3/scenario3-vdfv2-optimized-canonical-01/vdf_publication_summary.json)
- [`VDF public gas manifest`](evidence/scenario3/scenario3-testnet-vdfv2-gas-01/testnet_gas_manifest.json)

Code: `script/run-zktls-benchmark.ps1`, `script/run_wesolowski_vdf_benchmark.js`, and figure generator `script/generate_crypto_component_supplement.py`.

**Supports:** standalone proof-generation, verification, and receipt-gas engineering measurements.
**Does not support:** source telemetry truth for current CHARON, physical-delay guarantees, per-message affordability, or a VDF security role in routing.
**Reviewer mapping:** concern 12 and artifact completeness only.

## Legacy and superseded evidence index

These records remain valuable for provenance, regression testing, or historical discussion. They must not be substituted for centered-five canonical evidence.

| Evidence family | Status | Treatment |
|---|---|---|
| Actor-351 locked final under `evidence/scenario1-v291/v294-locked-final-evaluation-01` | `SUPERSEDED` for the current controller | Historical four-dimensional action result only |
| Old V2.8.5–V2.9.x training/gates under `evidence/scenario5-v285` through `scenario5-v291` | `SUPERSEDED` | Architecture-search history; do not mix with actors 801–810 or 861–865 |
| Coordinate-median centered-five pilot/ensemble under `evidence/scenario5-centered-five-federated` | `SUPERSEDED` by geometric median | Useful negative operator history, not the frozen final architecture |
| Old component ablation under `evidence/component-ablation/v295-component-ablation-evaluation-canonical-01` | `SUPERSEDED` | Bound to the prior architecture; use the new mechanism ablation instead |
| Old Scenario 3 profile with 62,218 parameters/3,889 blocks | `SUPERSEDED` | Use the 62,732-parameter/3,921-block profile and `canonical-02` local run |
| Historical Scenario 2 under `evidence/scenario2/scenario2-negative-canonical-01` | `SUPERSEDED` for Trust V3 | Retain only as earlier contract regression evidence |
| Historical Scenario 4 paired simulation under `evidence/scenario4-paired/scenario4-paired-canonical-01` | `LEGACY_SECONDARY` | Synthetic paired-control study, not public cross-chain execution |
| Historical Scenario 5 convergence under `metrics/scenario5_convergence` | `SUPERSEDED` | Use actors 801–810 federation-round CSVs |
| Historical Scenario 6 self-healing ablation under `evidence/scenario6-ablation/scenario6-self-healing-canonical-01` | `LEGACY_SECONDARY` | Distinct old endpoint; do not call it current Byzantine robustness |
| Any `dependent_fifth` result | `SUPERSEDED` | Do not equate it with deterministic centered-five action mapping |

### LayerZero- and zkBridge-inspired simulator comparison

This result can be retained only as a clearly labeled secondary simulation, not as real LayerZero/zkBridge benchmarking. It uses actors 351–355 and environment seeds 81–100.

| Simulated policy | Mean constrained utility | Mean p95 latency | Mean success rate | Mean cost |
|---|---:|---:|---:|---:|
| Historical CHARON | 0.058206 | 346.38 ms | 0.96649 | 31.62 gwei |
| ACHERON | 0.044715 | 355.03 ms | 0.96609 | 29.51 gwei |
| LayerZero-inspired simulation | 0.040890 | 353.78 ms | 0.96621 | 30.06 gwei |
| zkBridge-inspired simulation | 0.022331 | 435.91 ms | 0.96649 | 31.18 gwei |

Evidence: [`report.json`](evidence/scenario1-secondary/scenario1-secondary-protocol-baselines-01/report.json). Its own metadata sets `canonicalForPrimaryClaim=false` and states that LayerZero/zkBridge values are controlled routing abstractions, not production protocol measurements.

## Reviewer-concern map after the current campaigns

| # | Concern | Experimental status | Remaining boundary/action |
|---:|---|---|---|
| 1 | Novelty mainly integration | Evidence complete for systems positioning | Manuscript task: present verified adaptive control plane as the contribution; do not claim primitive novelty |
| 2 | No real cross-chain evaluation | Closed for the declared public-testnet scope | Two ordered pairs, Hyperlane plus attested provider, failures/retries/finality observed. Public reorg and liquidity-pool behavior remain outside scope |
| 3 | Incomplete end-to-end trust chain | Closed for evaluated Trust V3 stack | Model -> inference -> action -> weights -> candidate -> relay/adapter -> receipt is locally and publicly exercised; no light-client or permissionless membership claim |
| 4 | Float/fixed mismatch | Closed | Clean, OOD, and attacked actors show exact decision-level equivalence in audited cells |
| 5 | Safety shield heuristic | Closed only as an empirical claim | Phase 11 finds utility +0.000019 [-0.000026, +0.000067] and operational violation -0.000132 [-0.000267, -0.000030], but 8.2778% harmful acceptance; no formal-safety language |
| 6 | Self-confirming objective/simulator | Characterized, but external-validity limitation remains | Phase 11 reports raw operational metrics, a bounded 0.003 interpretation, and both finite-MPC and objective-equal-transition causal comparisons; both causal contrasts are negative and the workload remains synthetic |
| 7 | Weak baselines | Closed statistically, with an adverse causal result retained | Fresh Phase-11 comparisons include refined static, finite causal MPC, objective-equal-transitions optimizer, and independently trained ByzPG-inspired RFA-SAC; the finite-MPC non-inferiority gate fails |
| 8 | Weak federation contribution | Intrinsic limitation, evidence complete | Phase 11 evaluates 20 final federated replicas and terminal aggregation robustness, but does not prove nominal federation gain. Claim distributed and evaluated attack-resilient training only |
| 9 | Geometric median/Weiszfeld under-justified | Closed for narrow claim | Phase 11 Weiszfeld-10 beats FedAvg on terminal relay disagreement by -0.010009 [-0.012671, -0.007576]; earlier Multi-Krum comparison was inconclusive, so no universal optimizer claim |
| 10 | Byzantine attacks too weak | Closed only for named scopes | Phase 11 adds terminal-round model replacement, normalized, and adaptive min-max at 9/30; earlier feedback/backdoor campaigns remain separate. No persistent-round, general backdoor, Sybil, or arbitrary-poisoning claim |
| 11 | Optimistic verification incomplete | Closed for evaluated engineering path, limitations retained | 120/120 local and 12/12 public chains, DA/retrieval/gas/slash evidence; public DA publication, independent challengers, and calibrated bonds remain open research |
| 12 | VDF role unclear | Closed by scope correction | VDF is standalone sequential-work evidence only |
| 13 | Statistical independence/precision | Closed for Phase 11 | Fresh disjoint seed domains 7001–7110, complete 20-actor × 20-workload crossing, CRN, 20,000-replicate two-way bootstrap, and Bonferroni-adjusted 98.3333% primary intervals; historical seeds 901–940 were not reused as fresh evidence |
| 14 | Reproducibility/artifact | Phase-11 evidence complete locally; refreshed immutable artifact and public DOI pending | Freeze a new artifact revision containing all Phase-11 training/evaluation evidence, pinned configs, protocol, and scripts after review; this is packaging, not another experiment |

## Artifact and reproduction ledger

### Verified local Phase-11 artifact state

The completed intrinsic-four evidence now has a focused local manifest,
checksum inventory, and reproduction runbook:

- [`artifact manifest`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/intrinsic-four-final-statistical-expansion-canonical-01_manifest.json)
- [`SHA256SUMS.json`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/SHA256SUMS.json)
- [`REPRODUCE.md`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/REPRODUCE.md)

The audit verified 60/60 model artifacts and actor hashes, all 20 terminal
tensor matrices, the exact seed firewall, all merged/sharded row counts, and
30 focused checksum entries with no duplicate key, non-finite value, or shard
merge mismatch. This remains a mutable local evidence state: it has not been
uploaded, assigned a DOI, or deposited as an immutable public archive.

### Immutable centered-five artifact

- ZIP: [`release/charon-centered-five-artifact-20260812.zip`](release/charon-centered-five-artifact-20260812.zip), 144,433,572 bytes, SHA-256 `fb81145d4b967e60aa63bc7c726a3d088cddc37f499d0f8b413d65ab81415978`.
- Git bundle: [`release/charon-centered-five-artifact-20260812.bundle`](release/charon-centered-five-artifact-20260812.bundle), 128,330,274 bytes, SHA-256 `fb3a4f661870f79caebe452e41bf4a588ed3bcd15ae63ec61ddd0eb7be1e9140`.
- Immutable commit: `811d0e9d138db28de0bf52cbe99b4f0ac8738a5f` in [`IMMUTABLE-COMMIT.txt`](release/charon-centered-five-artifact-20260812-IMMUTABLE-COMMIT.txt).
- Checksums: [`SHA256SUMS.json`](release/charon-centered-five-artifact-20260812-SHA256SUMS.json).
- DOI handoff: [`DOI-HANDOFF.txt`](release/charon-centered-five-artifact-20260812-DOI-HANDOFF.txt). A DOI must not be claimed until the owner uploads and mints it.

The artifact was frozen before both the newest mechanism-ablation run and Phase 11. It is therefore not the immutable reproduction package for the intrinsic-four final statistical expansion. After Phase-11 review, create a new immutable artifact revision containing the central, CHARON-federated, and learned-baseline training evidence; the final evaluator records; the four pinned Phase-11 configs; the predeclared protocol; and the runner/evaluator scripts. Do not claim a new DOI until that revision is uploaded and minted.

### Figure package

- Latest package with ablation: [`release/charon-centered-five-publication-figures-20260812-with-ablation.zip`](release/charon-centered-five-publication-figures-20260812-with-ablation.zip), SHA-256 `149fe2512e873234858b6946298840d13fa44f24782b908099dc3544e23f92a0`.
- Earlier package without ablation: `release/charon-centered-five-publication-figures-20260812.zip`, SHA-256 `73208fb1d68fa0ee6d48a98251cff9a30a845a23eb3d656007ee411e73d5db41`.

### Reproduction commands

Use the immutable artifact for reproducibility rather than rerunning the one-time final campaign:

```powershell
npm ci
npm run verify:centered-five-artifact
npm run reproduce:centered-five-artifact -- -Stage All
```

Regenerate the current figure set from frozen evidence:

```powershell
python script/generate_centered_five_publication_figures.py
npm run plots:centered-five-mechanism-ablation
```

Do **not** use `npm run plots:publication` for the centered-five manuscript: that command targets the historical V2.9.4/actor-351 publication package. The centered-five generator named above is the correct source for `assets/current`.

The completed Phase-11 canonical campaign must not be rerun for retuning. Its executable provenance is:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase11-final-statistical-expansion.ps1 `
  -Stage All `
  -Run `
  -Resume `
  -Parallelism 3
```

Use this only to document or resume an interrupted bit-identical campaign; the present canonical evidence is already complete.

## Recommended manuscript allocation

| Manuscript location | Evidence presentation |
|---|---|
| Main performance section | Phase-11 intrinsic-four confirmatory table: static and ByzPG-inspired superiority, finite-MPC non-inferiority failure, and narrowed decision |
| Trust/security architecture | Scenario 2 compact table, not the `Observed/Bound` heatmap |
| Optimistic verification | Scenario 3 quantitative figure plus public challenge table |
| Public system evaluation | Scenario 4 lifecycle/gas/failure table; omit the `Pass` matrix |
| Federated training | Scenario 5 dynamics figure |
| Byzantine robustness | Scenario 6 figure and exact 9/30 scope sentence |
| Supplement | Safety/OOD, semantic poisoning, Weiszfeld, operational trace, and mechanism ablation figures |
| Standalone components | zkTLS/VDF table or supplementary figure with explicit non-integration disclaimer |

No additional experiment or retuning is currently required to begin the manuscript rewrite. A new experiment should be opened only if a retained manuscript claim cannot be mapped to a canonical evidence record in this ledger. Packaging the Phase-11/post-ablation artifact and publishing a DOI are release tasks, not experimental tasks.
