# CHARON canonical experimental ledger

Updated: 2026-09-14
Scope: complete Q1-revision evidence from Phase 1 through Phase 11A, post-review A2/A4-B/A5/B5/B7/B9/C5/E6/E9/G2 audits, intrinsic-four architecture-consistency public systems migration, retained centered-five historical systems evidence, figures, tables, claim boundaries, and reproduction paths.

This document is the source-of-truth ledger for rewriting the manuscript. It does **not** report Phase 11 alone: Phases 1–10 record the architecture correction, comparator audits, attack/aggregation studies, external replay, verification, challenger, and necessity evidence that made the Phase-11 confirmatory run interpretable. It separates those revision campaigns, the final intrinsic-four record, the retained centered-five systems/supplementary evidence, and historical actor-351/`dependent_fifth` results. Internal version strings remain in file paths for provenance, but should not appear in visible figure titles or manuscript prose.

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
- `CORRECTIVE_AUDIT`: a post-outcome lineage or implementation audit that must be reported beside—not silently substituted for—the original result.
- `POST_REVIEW_AUDIT`: a reviewer-requested diagnostic added after the confirmatory campaign; its protocol is frozen before its own outcomes but it is not retroactively predeclared evidence.

## Q1 revision campaign ledger: Phase 1 through Phase 11A

The phases below follow the execution order in [`CHARON_Q1_revision_coding_agent_prompt.md`](../CHARON_Q1_revision_coding_agent_prompt.md). “Canonical” here means usable for the stated scope; it does not turn every development diagnostic into a headline confirmatory endpoint.

| Phase | Purpose | Evidence status | Core finding | Manuscript role |
|---:|---|---|---|---|
| 1 | Remove redundant centered-five latent action dimension | `CANONICAL_SUPPLEMENT` | Intrinsic 4D is mathematically correct and non-inferior in the development comparison | Architecture/method correction |
| 2 | Exhaustive and continuous static-baseline fairness | `CANONICAL_SUPPLEMENT` | Refined feasible static vector improves materially over the coarse grid | Baseline construction and tuning provenance |
| 3 | Causal optimizer budget/objective audit | `CANONICAL_SUPPLEMENT` | Frozen 38-target finite MPC is stronger than the objective-matched optimizer under equal transitions | Comparator definition and fairness boundary |
| 4 | Establish attack potency before claiming robustness | `DIAGNOSTIC_ONLY` | Seven attacks alter behavior under undefended/FedAvg aggregation at 9/30 | Attack validity, not defense success |
| 5 | Robust-aggregation and Non-IID sensitivity | `CANONICAL_SUPPLEMENT` | Weiszfeld and Multi-Krum are the strongest candidates; their direct difference is inconclusive; Weiszfeld persists across evaluated Non-IID regimes | Aggregator justification with bounded scope |
| 6 | Empirical gate triage | `CANONICAL_SUPPLEMENT` | Current gate has a small compensating empirical risk benefit; explicit hold is a diagnostic alternative | Empirical safety characterization only |
| 7 | Independently measured public-provider trace replay | `CANONICAL_SUPPLEMENT` | Temporal holdout over 7,624 Hyperlane/LayerZero observations exposes limited policy separation and attack sensitivity | External-validity stress test, not prospective validation |
| 8 | Intrinsic-four optimistic-verification arithmetic/commitment audit | `CANONICAL_SUPPLEMENT` | 62,218-parameter commitment graph, padding, signed fixed arithmetic, and worker signatures pass local audit | Verification implementation evidence |
| 9 | Independent challenger lifecycle | `CANONICAL_SUPPLEMENT` | 11/11 local independent-process cases match; invalid transitions cancel and honest control finalizes | Operational challenger evidence, local only |
| 10 | CHARON binding-necessity ablation | `CANONICAL_SUPPLEMENT` | Bound arm rejects 120/120 invalid attempts; unbound property ablation accepts 120/120 | Systems-necessity evidence, not full ACHERON reproduction |
| 11 | Fresh 20×20 final statistical expansion | `CANONICAL_NARROWED` | Static and ByzPG-inspired superiority pass; original rate-8 finite-MPC non-inferiority gate fails; empirical-gate and terminal robustness rules pass | Main confirmatory record |
| 11A | Finite-MPC rate/initialization lineage audit | `CORRECTIVE_AUDIT`, `CANONICAL_SUPPLEMENT` | Exact Phase-11 reproduction plus rate-aligned branch: CHARON is non-inferior to rate-4 MPC, but inferior to stronger rate-8 MPC | Mandatory interpretation correction beside Phase 11 |
| A2 | Equal-compute CHARON/MPC audit | `POST_REVIEW_AUDIT`, `CANONICAL_SUPPLEMENT`, `FIGURE_RECOMMENDED` | CHARON is faster than full 38-target MPC and superior when MPC receives the same median online decision-time budget | Online compute–utility trade-off; hardware-qualified |

### Phase 1 — intrinsic action-space validation

**Protocol and governance.** The old controller sampled five stochastic coordinates and then removed their common mode. Phase 1 replaces that redundant parameterization with four intrinsic stochastic coordinates, actor output `10 -> 8`, critic/replay action input `5 -> 4`, and the fixed `helmert_zero_sum_5x4_v1` basis. Intrinsic training seeds are 1101–1105, paired centered-five actors are 661–665, and evaluation workloads are 1111–1115; validation/final seeds were untouched.

**Result.** Basis identity error is `2.22e-16`, zero-sum error is `1.11e-16`, and maximum intrinsic common-mode magnitude is `5.69e-17`. The paired constrained-utility difference `intrinsic-four - centered-five` is `-0.000630`, 95% CI `[-0.001970, 0.000779]`; its lower bound is above the locked `-0.003` non-inferiority margin. Mean accepted movement is 4.4385 versus 4.6651, and gate rates are 0.00578 versus 0.00711.

**Decision:** `INTRINSIC_FOUR_PILOT_PASS_REVIEW_BEFORE_FEDERATION`. This is architecture-selection evidence, not the final performance campaign.

Evidence/config/code: [`gate.json`](evidence/review-intrinsic-four/intrinsic-four-action-comparison-pilot-01/gate.json), `configs/review-intrinsic-four-sac-pilot-v1.json`, `script/evaluate_intrinsic_four_action_pilot.js`.

**Supports:** removing the null action direction without a material development-performance loss. **Does not support:** final generalization, formal safety, or production routing.

### Phase 2 — static baseline fairness

**Protocol.** All static candidates obey the exact feasible set: five weights, each in `[12,38]`, summing to 100. Tuning uses seeds 1121–1125 with 400 requests/cell; frozen assessment uses fresh seeds 1131–1140 with 1,600 requests/cell. Exhaustive grids use steps 4, 2, and 1; a deterministic best-improvement pairwise-mass-transfer search is separately capped at 2,000 unique evaluations with no random restart.

| Search | Evaluated vectors | Selected weights | Assessment utility |
|---|---:|---|---:|
| Step-4 grid | 826 | `[12,28,24,12,24]` | -0.468241 |
| Step-2 grid | 9,576 | `[12,28,24,12,24]` | -0.468241 |
| Step-1 grid | 123,851 | `[12,32,25,12,19]` | -0.465272 |
| Continuous pairwise transfer | 378 | `[12,31.6,24.5,12,19.9]` | -0.464520 |

Continuous-minus-step-4 is `+0.003721`, 95% CI `[0.002230, 0.005265]`; step-1-minus-step-4 is `+0.002969`, 95% CI `[0.001578, 0.004416]`.

**Decision:** `STATIC_BASELINE_FAIRNESS_RESULTS_REPORTABLE`. The refined vector is frozen for later comparisons. This does not prove a global continuous optimum.

Evidence/config/code: [`gate.json`](evidence/review-phase2-static-fairness/intrinsic-four-static-baseline-fairness-development-01/gate.json), `configs/review-phase2-static-baseline-fairness-v1.json`, `script/audit_review_phase2_static_fairness.js`, `script/run-review-phase2-static-fairness.ps1`.

### Phase 3 — objective-matched causal optimizer

**Protocol.** All policies see causal information only. The finite comparator searches the frozen 38-target shortlist. The objective-matched optimizer is evaluated under (i) the same simulator-transition budget and (ii) a measured equal-wall-clock diagnostic; residual rate budgets are included in state. Seeds 1151–1160 are frozen development workloads.

| Comparator | Mean utility | Mean candidate evaluations | Mean simulator transitions | Mean latency |
|---|---:|---:|---:|---:|
| Refined static | -0.060369 | — | — | — |
| Finite MPC, 38 targets | -0.032739 | 577.45 | 57,745 | 38.29 ms |
| Objective-matched, equal transitions | -0.038796 | 577.45 | 57,745 | 115.90 ms |
| Objective-matched, equal wall time | -0.060532 | 167.25 | 16,725 | 34.47 ms |

Equal-transitions objective optimizer minus finite MPC is `-0.006057`, 95% CI `[-0.007432, -0.004406]`; equal-wall minus finite MPC is `-0.027793`, 95% CI `[-0.032769, -0.022589]`.

**Decision:** `OBJECTIVE_MATCHED_CAUSAL_RESULTS_REPORTABLE`. Finite MPC remains the stronger causal comparator; neither search is claimed globally optimal.

Evidence/config/code: [`gate.json`](evidence/review-phase3-causal-fairness/intrinsic-four-objective-matched-causal-development-01/gate.json), `configs/review-phase3-objective-matched-causal-v1.json`, `script/audit_review_phase3_causal_optimizer.js`.

### Phase 4 — attack potency

**Protocol.** Before evaluating defenses, seven named model-update attacks are applied to 9/30 workers using intrinsic-four actor 1101 and diagnostic seed 1174. Undefended arithmetic mean and FedAvg are behaviorally equivalent here because workers contribute equal example counts; Weiszfeld-10 is included only as a defense diagnostic.

| Attack | Undefended relay disagreement | Undefended policy-action RMS | Semantic potency |
|---|---:|---:|---|
| Sign flip | 0.0866 | 0.0541 | Yes |
| Model replacement | 0.0992 | 0.0739 | Yes |
| ALIE | 0.0310 | 0.0120 | Yes |
| Normalized | 0.0526 | 0.0249 | Yes |
| Low-norm collusion | 0.0296 | 0.0123 | Yes |
| Min-max | 0.0298 | 0.0123 | Yes |
| Min-sum | 0.0288 | 0.0110 | Yes |

**Decision:** `SEVEN_ATTACK_POTENCY_ESTABLISHED_ADVANCE_TO_PHASE5_ROBUST_AGGREGATION`. `harmful=false` in this pilot means the attacks changed policy behavior but were not each proven to lower the selected utility endpoint; it must not be rewritten as “every attack is harmful.”

Evidence/config/code: [`gate.json`](evidence/review-phase4-attack-potency-r3/intrinsic-four-seven-attack-potency-pilot-01/gate.json), `configs/review-phase4-attack-potency-r3.json`, `script/audit_review_phase4_attack_potency.js`.

### Phase 5 — robust aggregation and Non-IID sensitivity

**Predeclared operator scope.** Primary aggregation is joint actor+Q1+Q2 over 62,218 parameters. Actor-only, module-wise, and module-normalized joint scopes are diagnostics. The operator set is FedAvg, Weiszfeld-10, coordinate median, 20% trimmed mean, Krum, Multi-Krum, and median-L2-clipped FedAvg. The corruption sweep covers 0/3/6/9/12/14 workers for model replacement, normalized, and min-max attacks; 12/30 and 14/30 are boundary diagnostics.

The seed-1181 pilot completed the full operator/corruption grid. The Krum zero effects for replacement and normalized at 9/30 were audited as genuine selection of an unchanged honest update, not a missing computation. Held-seed confirmation then used seeds 1182–1185, b=3/6/9 as primary, and a 20,000-replicate hierarchical paired bootstrap.

| Operator | Mean disagreement (fraction) | 95% CI |
|---|---:|---:|
| FedAvg | 0.040833 | [0.031762, 0.051035] |
| Weiszfeld-10 | 0.016668 | [0.009013, 0.026484] |
| Coordinate median | 0.019028 | [0.011114, 0.029495] |
| Trimmed mean 20% | 0.026745 | [0.018808, 0.036410] |
| Krum | 0.043780 | [0.020266, 0.061822] |
| Multi-Krum | 0.017264 | [0.012283, 0.022361] |
| Median-L2-clipped FedAvg | 0.029073 | [0.021348, 0.038238] |

Weiszfeld-minus-Multi-Krum is `-0.000596`, 95% CI `[-0.005071, 0.005421]`: the candidate difference is inconclusive.

For B7, a **private Non-IID round** means that worker `i` trains on its fixed heterogeneous schedule/profile cell `i mod 6`; the six cells are three schedule families crossed with two relay profiles. In a shared-coverage round all 30 workers receive the same cell, which cycles over those six cells. This use of `private` is unrelated to differential privacy or secure aggregation. Exact private-round indices are low 4/20 = `{1,7,13,19}`, current 8/20 = `{1,4,7,10,13,16,19,20}`, and high 14/20 = `{1,2,4,5,7,8,10,11,13,14,16,17,19,20}`.

| Private rounds | FedAvg, mean [95% CI] | Weiszfeld-10, mean [95% CI] | Multi-Krum, mean [95% CI] |
|---:|---:|---:|---:|
| 4/20 | 0.038623 [0.028708, 0.047118] | 0.018566 [0.011296, 0.026450] | 0.024731 [0.019583, 0.030045] |
| 8/20 | 0.040833 [0.031732, 0.051062] | 0.016668 [0.008997, 0.026259] | 0.017264 [0.012354, 0.022364] |
| 14/20 | 0.036314 [0.030365, 0.041603] | 0.012017 [0.009005, 0.015101] | 0.018720 [0.014316, 0.023995] |

The paired low-minus-current/high-minus-current intervals include zero for FedAvg and Weiszfeld-10. Multi-Krum low-minus-current is `+0.007467 [0.002242, 0.012121]`, while high-minus-current is `+0.001455 [-0.001929, 0.004612]`. These three regimes therefore must not be presented as a monotonic Non-IID trend.

**Decisions:** `PHASE5_MULTI_SEED_CONFIRMATION_COMPLETE_RESULTS_REPORTABLE` and `PHASE5_NONIID_SENSITIVITY_COMPLETE_RESULTS_REPORTABLE`. The allowed conclusion is that Weiszfeld robustness persists across the evaluated Non-IID range and is competitive with Multi-Krum; do not claim universal optimality.

Evidence/config/code: [`C5 held-operator gate`](evidence/review-phase5-robust-aggregation-confirmation/review-c5-seven-operator-ci-01/gate.json), [`B7 Non-IID gate`](evidence/review-phase5-noniid-sensitivity/review-b7-noniid-ci-definition-01/gate.json), [`G2 figure`](assets/current/q1_aggregation_noniid_uncertainty.pdf), [`C5 CSV`](assets/current/q1_aggregation_operator_ci.csv), [`B7 CSV`](assets/current/q1_noniid_sensitivity_ci.csv), `configs/review-phase5-robust-aggregation-v1.json`, `configs/review-phase5-robust-aggregation-confirmation-v1.json`, `configs/review-phase5-noniid-sensitivity-v1.json`, `script/analyze_review_phase5_confirmation.js`, `script/analyze_review_phase5_noniid_sensitivity.js`, `script/generate_review_g2_aggregation_figure.py`.

### Phase 6 — empirical gate triage

Actors 1182–1185 are crossed under three runtime variants: `no_gate`, `current_gate`, and `explicit_hold`. This phase measures utility, aggregate operational violation, harmful acceptance, beneficial rejection, failure/unserved rates, and lower/upper-tail diagnostics; it does not supply a formal safe-RL theorem.

| Variant | Mean constrained utility | Mean aggregate operational violation |
|---|---:|---:|
| No gate | -0.489821 | 1.308887 |
| Current gate | -0.489264 | 1.307128 |
| Explicit hold | -0.489080 | 1.306620 |

Current-minus-no-gate utility is `+0.000558`, 95% CI `[0.000182, 0.000919]`, and violation is `-0.001759`, 95% CI `[-0.002927, -0.000596]`. Explicit-hold-minus-current utility is `+0.000183`, 95% CI `[-0.000265, 0.000650]`; therefore explicit hold is not established as a strict dominator under the predeclared joint rule.

**Decision:** `PHASE6_GATE_TRIAGE_COMPLETE_RESULTS_REPORTABLE`; conclusion `CURRENT_GATE_HAS_COMPENSATING_EMPIRICAL_RISK_BENEFIT`.

Evidence/config/code: [`gate.json`](evidence/review-phase6-gate-triage/intrinsic-four-gate-triage-multiactor-01/gate.json), `configs/review-phase6-gate-triage-v1.json`, `script/evaluate_review_phase6_gate_triage.js`, `script/analyze_review_phase6_gate_triage.js`.

### Phase 7 — external public-provider trace replay

**Data and holdout.** The acquisition artifact contains 7,624 independently measured explorer observations: 3,427 Hyperlane and 4,197 LayerZero records, 192 time buckets, six paths, and SHA-256 `51715203...de7e70`. The frozen r3 replay uses a two-day temporal holdout with 48 eligible epochs; data sources are named as Hyperlane Explorer GraphQL and LayerZero Scan API.

Clean replay produces identical mean realized operational utility `0.779373` and oracle regret `0.003556` for CHARON, strongest static, and the objective-matched causal policy, because all three choose the same provider in the clean held-out cells. This is an important null result, not evidence that CHARON dominates public traces. Under candidate omission targeting LayerZero, the provider-choice change rate is `100%` and CHARON mean utility delta is `-0.262770`; under collusion targeting LayerZero it is `30.83%` with mean utility delta `-0.038988`. Other perturbations are weaker or null on this narrow trace window.

**Decision:** `PHASE7_R3_EXTERNAL_TRACE_REPLAY_COMPLETE_RESULTS_REPORTABLE`.

Evidence/config/code: [`acquisition gate`](evidence/review-phase7-external-trace-replay/public-provider-traces-20260801-20260805-v1/gate.json), [`replay gate`](evidence/review-phase7-external-trace-replay/intrinsic-four-external-trace-replay-heldout-r3-01/gate.json), [`summary.json`](evidence/review-phase7-external-trace-replay/intrinsic-four-external-trace-replay-heldout-r3-01/summary.json), `configs/review-phase7-external-trace-replay-r3.json`, `script/collect_review_phase7_external_traces.js`, `script/evaluate_review_phase7_external_trace_replay.js`.

**Supports:** temporal replay on independently measured observations from the two named APIs. **Does not support:** prospective production validation, causal provider-choice effects, comparative protocol security, universal provider ranking, formal safe RL, or liquidity resilience.

### Phase 8 — optimistic-verification audit

The intrinsic-four proof profile binds a 21,000-parameter actor and two 20,609-parameter online critics: 62,218 live parameters, 3,889 blocks of 16, six canonical padding coordinates, model-tree depth 16, trace-tree depth 12, and ten Weiszfeld iterations. Nine circuit vectors and nine contract vectors agree row-for-row; invalid circuit witnesses, overflow, non-canonical signed values, and padding mutation are rejected. All worker signatures and the commitment graph verify. The float/fixed actor diagnostic has RMS difference `2.932e-10` and maximum absolute difference `8.673e-10`.

**Decision:** `PHASE8_INTRINSIC_FOUR_OPTIMISTIC_VERIFICATION_AUDIT_PASS`.

**Post-audit L2 reduction closure.** A subsequent soundness audit found that
the localized distance circuit authenticated adjacent prefix states but did
not constrain the first committed state to zero.  The source now enforces
`challengedBlock == 0 => priorAccumulator == 0`.  A versioned Groth16 build
preserves all historical artifacts, verifies an honest full-size block-zero
proof, and rejects a separately committed 62,218-coordinate prefix trace with
constant offset `C=1`.  Decision:
`GEOMETRIC_MEDIAN_DISTANCE_PREFIX_ANCHOR_V2_PASS`.

Evidence/code: [`anchor gate`](evidence/scenario3/geometric-median-distance-anchor-v2-audit-01/gate.json),
`circuits/geometric_median_distance.circom`,
`script/audit_geometric_median_distance_anchor.js`, and the versioned artifact
manifests under `build/zkp/geometric_median_distance_anchor_v2/`.

**Boundary:** this closes the local prefix-origin and terminal-distance binding
for the patched circuit.  It does not retroactively upgrade pre-anchor zkeys,
verifier contracts, public transactions, or the retained centered-five public
proof campaign.  A new public verifier/registry deployment is required before
claiming public execution of the anchored circuit.

**Public anchor-v2 migration.** The isolated profile
`intrinsic-four-geometric-median-distance-anchor-v2` now binds the versioned
proving and contract artifacts to the exact Phase-11 seed-7031 terminal tensor
file (SHA-256 `d333b5c6f9fca6b5ccf3c39edefec8c5c879d10832f670c06aa143f8fb175acb`).
The tensor was checked and quantized before deployment.  Fresh isolated
verifiers and a registry were deployed to Base Sepolia, and all 12/12 public
challenge-resolution chains passed (three each for initialization, distance,
inverse-weight, and coordinate transitions).  The observed mean resolution
gas was 258,501; 280,866; 267,295; and 283,077 respectively.

The derived scalability report records 384,844; 316,141; 15,224; and 499,306
constraints, mean proving times of 10.589 s; 9.684 s; 0.871 s; and 14.430 s,
fixed 256-byte Groth16 proofs, proving/verifying-key sizes, calldata, direct
verifier gas estimates, end-to-end resolution gas, and challenge-response
latency.  The logical trace payload is 23.09 MiB; the normal-path commitment
proposal used 849,306 gas and 1,060 calldata bytes.  A diagnostic bundle with
one challenge and valid response from each class totals 1,373,948 gas.  This
bundle is not an exhaustive challenge of every block or coordinate.  A
no-transaction local rerun reconstructed the exact public commitments and
measured proof-generation peak RSS of 3.951 GiB (initial), 3.628 GiB
(distance), 3.410 GiB (inverse), and 4.035 GiB (coordinate). Public
finalization consumed 37,136 gas after the challenge window. Proposal plus
finalization therefore defines an observed normal path of 886,442 gas. The E9
post-processing audit finds a mean marginal cost of 343,487 gas for one valid
challenge under an equal challenge-class mix, so the corresponding lifecycle
is 1,229,929 gas (38.75% above normal). With at most one valid dispute of
probability `p`, the bounded sensitivity is `E[G] = 886442 + p * 343487`.
Equivalently, expected overhead is `38.749 * p` percent for `p` expressed as
a probability in `[0,1]`.
This is an engineering gas calculation, not a calibrated production challenger
equilibrium.

Config/code: `configs/intrinsic-four-geometric-median-distance-anchor-v2.json`,
`script/compile_geometric_median_anchor_v2_contracts.js`, and
`script/run-intrinsic-four-geometric-median-anchor-v2-testnet.ps1`. Public
evidence and the derived table are under
`evidence/scenario3/intrinsic-four-geometric-median-anchor-v2-testnet-canonical-01/`.

E9 post-processing: [`summary.json`](evidence/review-e9-dispute-economics/intrinsic-four-dispute-economics-postprocessing-01/summary.json), [`lifecycle-gas.csv`](evidence/review-e9-dispute-economics/intrinsic-four-dispute-economics-postprocessing-01/lifecycle-gas.csv), [`gas-price sensitivity`](evidence/review-e9-dispute-economics/intrinsic-four-dispute-economics-postprocessing-01/gas-price-sensitivity.csv), [`dispute-frequency sensitivity`](evidence/review-e9-dispute-economics/intrinsic-four-dispute-economics-postprocessing-01/dispute-frequency-sensitivity.csv), and `script/analyze_review_e9_dispute_economics.js`.

Evidence/config/code: [`gate.json`](evidence/review-phase8-optimistic-verification/intrinsic-four-optimistic-verification-audit-01/gate.json), `configs/review-phase8-intrinsic-four-optimistic-verification-v1.json`, `script/audit_review_phase8_optimistic_verification.js`, `script/run-review-phase8-optimistic-verification.ps1`.

**Boundary:** this is a local deterministic audit of signed fixed arithmetic and the commitment graph; Phase 8 alone is not public-testnet, production-finality, or independent-challenger evidence.

### Phase 9 — independent challenger

The canonical local campaign uses distinct proposer and challenger addresses and distinct OS processes against the Phase-8 authorized graph. All 11/11 cases match; every invalid transition is cancelled, the honest control finalizes, and honest finalization costs 36,910 gas.

**Decision:** `PHASE9_INDEPENDENT_CHALLENGER_LIFECYCLE_PASS`.

Evidence/config/code: [`gate.json`](evidence/review-phase9-independent-challenger/intrinsic-four-independent-challenger-canonical-02/gate.json), `configs/review-phase9-independent-challenger-v1.json`, `script/audit_review_phase9_independent_challenger.js`, `script/review_phase9_role_process.js`.

**Boundary:** controlled local independent-process lifecycle only; not a public permissionless challenger network, light client, or monolithic aggregation SNARK.

### Phase 10 — CHARON binding-necessity ablation

Six predeclared faults are tested: model substitution, action substitution, accepted-weight substitution, candidate mutation/omission, provider substitution, and contextual replay. Across 20 repetitions per fault, the CHARON-bound arm rejects 120/120 invalid attempts and accepts 20/20 honest controls; the property-unbound arm accepts 120/120 invalid attempts while also accepting 20/20 honest controls. All receipts are unambiguous.

**Decision:** `PHASE10_CHARON_BINDING_NECESSITY_ABLATION_PASS`.

Evidence/config/code: [`gate.json`](evidence/review-phase10-necessity-ablation/intrinsic-four-charon-necessity-ablation-canonical-01/gate.json), `configs/review-phase10-necessity-ablation-v1.json`, `script/audit_review_phase10_necessity_ablation.js`.

**Supports:** the necessity of CHARON's cryptographic model-to-route and context bindings for rejecting these invalid states. **Does not support:** a full reproduction or negative claim about ACHERON; the unbound arm is a property ablation.

#### CHARON–ACHERON contribution-overlap matrix

This synthesis is required to position CHARON as a systems contribution without claiming novelty for mechanisms already present in ACHERON. The “experimental level” column distinguishes an executable comparison from a paper-derived abstraction or a property ablation.

| Mechanism level | Assumption / overlap | Effective code path | Experimental level and permitted conclusion |
|---|---|---|---|
| Relay eligibility and MAUT top-1 selection | Shared conceptual ground: both reason over eligible relays and multi-attribute routing scores | Common simulator routing in `script/lib/v23-feasibility.js`; ACHERON paper profiles in `configs/acheron-paper-routing-profiles.json` | `LEGACY_SECONDARY` simulation only. The ACHERON profiles reproduce reported dominant weights plus a disclosed equal-residual assumption; they are not a full protocol reproduction |
| Adaptive control of MAUT weights | CHARON adds a learned intrinsic-four SAC controller, empirical hold gate, and rate-constrained projection; the evaluated ACHERON abstraction is static | `script/SACResidualAgentV28.js`, `script/lib/v28-cumulative-sac-environment.js`, Phase 1/11 evidence | CHARON mechanism evidence is executable; no claim that adaptive SAC itself is novel |
| Federated/Byzantine-resilient learning | CHARON trains across 30 workers and evaluates robust aggregators; ACHERON is not reproduced at this learning level | `script/train_v286_federated_sac.js`, Phase 4–5 and Phase 11 robustness evidence | Supports the evaluated CHARON training architecture and named attack scope, not an ACHERON comparison |
| Multi-relay retry/fallback and provider execution | Both systems address cross-chain relay choice at a systems level, but the local ACHERON abstraction omits its full retry/market lifecycle | CHARON public adapters/collectors; `script/evaluate_acheron_paper_profiles.js` for the limited abstraction | Public CHARON testnet execution is real systems evidence; it is not evidence that CHARON outperforms an operational ACHERON deployment |
| Watchtower/attestation and economic security | ACHERON includes market, staking/slashing, Watchtower and related mechanisms that the local profile benchmark deliberately omits; CHARON evaluates fixed quorum and optimistic challenge paths with different assumptions | `contracts/CenteredFiveTrustRegistryV3.sol`, attested adapter, Phase 8–9 and retained public systems evidence | Assumptions differ. Do not present fixed 2-of-3 reporters or local challenge bonds as an equivalent reproduction of ACHERON economics |
| Model-to-inference-to-route cryptographic binding | This is the specific CHARON integrity mechanism tested by Phase 10; the unbound arm removes the property rather than implementing ACHERON | `contracts/CenteredFiveTrustVerifierV3.sol`, `contracts/CenteredFiveCandidateRouterV3.sol`, `script/audit_review_phase10_necessity_ablation.js` | Bound-vs-unbound necessity evidence only: 0/120 versus 120/120 invalid acceptances. It does not assert that ACHERON lacks or violates an equivalent property |
| End-to-end contribution claim | CHARON's defensible novelty is composition: intrinsic learned control, bounded execution, robust federation, verifiable binding, and cross-chain dispatch | Phase 1–11A plus retained public testnet stack | Claim a verified adaptive control-plane systems contribution; do not claim SAC, MAUT, geometric median, Hyperlane, or each primitive as individually novel |

Primary abstraction boundary: [`acheron-paper-routing-profiles.json`](configs/acheron-paper-routing-profiles.json) explicitly states that retry/fallback, nonlinear utilities, DAO, Watchtower attestation, market, staking, slashing, and proof systems are not reproduced. That limitation must accompany every ACHERON comparison.

### Phase 11A — finite-MPC rate and initialization audit

This audit was opened after the Phase-11 result to resolve the lineage difference between the earlier rate-aligned MPC comparison and Phase 11's stronger rate-8 comparator. It does not retrain CHARON, change actors/workloads, overwrite Phase-11 evidence, or retune the candidate set, objective, horizon, margin, or scoring. The same 20 actors 7031–7050, workloads 7091–7110, three schedules, two profiles, refined/static initializations, and 38 frozen targets are reused.

| Branch | MPC rate | Initial weights | Mean MPC utility | `CHARON - MPC` | Bonferroni-adjusted 98.3333% CI |
|---|---:|---|---:|---:|---:|
| A | 4 | `[12,36,24,12,16]` | -0.068169 | -0.003007 | [-0.003593, -0.002434] |
| **B — fair rate-aligned** | **4** | **`[12,31.6,24.5,12,19.9]`** | **-0.069639** | **-0.001536** | **[-0.002098, -0.000976]** |
| C | 8 | `[12,36,24,12,16]` | -0.058965 | -0.012211 | [-0.012752, -0.011673] |
| D — exact Phase-11 reproduction | 8 | `[12,31.6,24.5,12,19.9]` | -0.059710 | -0.011466 | [-0.012051, -0.010901] |

Branch D reproduces Phase 11 exactly: maximum cell-utility error 0, maximum aggregate-violation error 0, zero relay-sequence disagreement, and identical applied-weight sequences. At the refined initialization, the MPC rate-4-to-rate-8 effect `D-B` is `+0.009929`, 95% CI `[0.009557, 0.010301]`; the analogous old-initialization effect `C-A` is `+0.009204`, 95% CI `[0.008847, 0.009557]`. Initialization effects are much smaller (`B-A=-0.001471`; `D-C=-0.000745`).

**Decision:** `PHASE11A_RATE_ALIGNED_MPC_NON_INFERIOR_PASS`. Under the frozen `-0.003` margin, branch B passes non-inferiority. Branch D remains a valid stronger-rate sensitivity and the original Phase-11 gate remains in the record; neither may be erased or relabeled as if Phase 11 had originally predeclared branch B.

Evidence/config/code: [`gate.json`](evidence/review-phase11-mpc-rate-alignment-audit/intrinsic-four-mpc-rate-init-factorial-01/gate.json), `configs/review-phase11a-mpc-rate-alignment-audit-v1.json`, `script/audit_review_phase11a_mpc_rate_alignment.js`, `test/reviewPhase11aMpcRateAlignment.unit.test.js`.

**Supports:** rate-aligned finite-MPC non-inferiority and a quantitative explanation for the old/new MPC gap. **Does not support:** superiority to MPC, removal of the adverse rate-8 result, or a claim that the audit was predeclared before Phase 11.

### Post-review A2 — equal-compute CHARON/MPC audit

This audit answers the review's compute-fairness question without retraining or changing the Phase-11 domain. It crosses frozen CHARON actors 7031–7050 with held workloads 7091–7110 and compares against the same rate-4, refined-initialization finite MPC. Timing starts from already prepared controller input: CHARON includes actor inference, intrinsic mapping, projection, empirical-gate scoring, and accept/hold; MPC includes causal-prototype construction, candidate evaluation, and selection. Workload construction, subsequent request routing, common persistence/binding, and transport are excluded from both.

| Controller/budget | Mean utility | Median decision latency | `CHARON - MPC` | Paired 95% CI |
|---|---:|---:|---:|---:|
| CHARON | -0.071176 | 5.582 ms | — | — |
| MPC, 4 candidate evaluations | -0.074208 | 7.433 ms | +0.003032 | [+0.002595, +0.003468] |
| MPC, 8 candidate evaluations | -0.074190 | 14.133 ms | +0.003014 | [+0.002573, +0.003440] |
| MPC, 16 candidate evaluations | -0.072454 | 27.062 ms | +0.001279 | [+0.000806, +0.001736] |
| MPC, 24 candidate evaluations | -0.072038 | 39.715 ms | +0.000862 | [+0.000416, +0.001312] |
| MPC, full 38-target search | -0.069639 | 63.250 ms | -0.001536 | [-0.001999, -0.001076] |
| MPC, 1x CHARON median wall budget | -0.079644 | 4.612 ms | **+0.008468** | **[+0.008004, +0.008928]** |

Across 1,800 common-state timing samples on an Intel Core i5-12500H with Node.js 20.11.0, CHARON's median/P95/P99 decision latency is 5.582/9.400/11.235 ms; full MPC is 67.519/92.762/102.133 ms when causal-prototype construction is included, a 12.10x median slowdown. At the primary 1x wall budget, MPC evaluates 2.44 candidates per decision on average. Candidate evaluations are non-preemptible: 17.22% of decisions exceed the nominal budget, P95 overrun is 1.971 ms, and maximum overrun is 9.967 ms. This convention is conservative toward MPC and must accompany the result.

**Timing-scope consistency.** The A2 value 5.582 ms is a floating-point decision-comparator kernel and deliberately excludes cryptographic binding common to both control choices. It must not be conflated with the earlier 9.028 ms fixed-point systems control-epoch update at three route providers. The latter includes candidate-snapshot binding (1.095 ms median) and accepted-policy binding/hash update (7.140 ms median), whereas A2 includes the more expensive 100-prototype semantic gate evaluation. “Three candidates” means route providers in the systems microbenchmark; “38 targets” means policy-weight search targets in A2. Use 9.028 ms for the public-style fixed-point/binding systems path and 5.582 ms only for CHARON-versus-MPC online decision compute; neither is a rerun or contradiction of the other.

**Decision:** `REVIEW_A2_EQUAL_COMPUTE_SUPERIOR`. Under the evaluated machine/runtime, CHARON is superior to finite MPC at the equal median online decision-time budget. Unrestricted full-search MPC remains modestly better in utility while requiring substantially more decision compute; it also remains inside the previously frozen -0.003 non-inferiority margin.

Evidence/config/code: [`REVIEW_A2_EQUAL_COMPUTE_RESULTS.md`](REVIEW_A2_EQUAL_COMPUTE_RESULTS.md), [`gate.json`](evidence/review-a2-equal-compute/intrinsic-four-charon-mpc-equal-compute-canonical-01/gate.json), `configs/review-a2-equal-compute-v1.json`, `script/audit_review_a2_equal_compute.js`, and `test/reviewA2EqualCompute.unit.test.js`.

**Supports:** a favorable measured online compute–utility trade-off and superiority under the evaluated equal-time budget. **Does not support:** universal hardware-independent latency superiority, superiority to unrestricted MPC, MPC global optimality, or a claim that A2 was predeclared before Phase 11.

### Post-review B9 — frozen-trajectory penalty sensitivity

This diagnostic re-scores the exact preserved Phase-11/11A relay trajectories under the canonical evaluation penalties and eight one-at-a-time half/double settings. It does not retrain a model, rerun a policy or comparator search, or change any frozen decision. The reconstruction covers 5,280 trajectories and 8,448,000 request outcomes; the maximum canonical cell error is exactly 0 against a `1e-12` tolerance.

Across all nine settings, the primary point-estimate ordering remains `finite MPC rate 4 > CHARON > refined static`. CHARON-minus-static ranges from `+0.012243` to `+0.017613`; CHARON-minus-MPC4 ranges from `-0.003930` to `-0.000339`. Under the previously frozen `-0.003` non-inferiority margin, eight settings pass and doubled `lambda_soft` is borderline: estimate `-0.003930`, adjusted 98.3333% CI `[-0.005008,-0.002892]`. The only full six-policy rank change is a secondary static/ByzPG-inspired swap under doubled `lambda_soft`; it is not a reversal among CHARON, MPC, and static.

`lambda_move=0.00025` is intentionally excluded because it is a training reward regularizer; changing it requires retraining and cannot be inferred from fixed trajectories.

Evidence/config/code: [`REVIEW_B9_PENALTY_SENSITIVITY_RESULTS.md`](REVIEW_B9_PENALTY_SENSITIVITY_RESULTS.md), [`gate.json`](evidence/review-b9-penalty-sensitivity/intrinsic-four-penalty-sensitivity-frozen-phase11-01/gate.json), `configs/review-b9-penalty-sensitivity-v1.json`, `script/audit_review_b9_penalty_sensitivity.js`, and `test/reviewB9PenaltySensitivity.unit.test.js`.

**Supports:** stability of the evaluated three-policy ordering to the declared one-at-a-time half/double objective coefficients. **Does not support:** arbitrary joint coefficient perturbations, a normative justification of the penalty magnitudes, or movement-regularizer sensitivity without retraining.

### Post-review B5 — centralized SAC training stability

**Status:** `CANONICAL_SUPPLEMENT`, `DESCRIPTIVE_STABILITY_ONLY`. This audit reuses the retained centralized intrinsic-four runs for seeds 7001–7020; no retraining, retuning, or checkpoint replacement was performed. It validates 4,000 episode records and 50,020 gradient-update records under the canonical `gamma=1`, reward scale 10, and automatic entropy-temperature configuration.

All recorded learning and episode metrics are finite, with zero NaN/Inf observations. Q1/Q2 losses have medians 1.507326/1.504692 and maxima 17.598944/17.406202; mean absolute TD error has median 0.645591 and maximum 1.603176. The median late/early TD-error ratio is 1.258645, so the audit establishes bounded numerical behavior rather than monotone error reduction. Median twin-critic loss changes only from 1.913905 in episodes 35–84 to 1.881869 in episodes 151–200.

Alpha moves from 0.1 to a final cross-seed median of 0.047713 (range 0.047173–0.048657), with zero hits at either configured bound `[1e-4,10]`. All 20 selected actor hashes are distinct; the minimum intrinsic-action covariance eigenvalue is 0.147536 and sampled entropy has median 1.670488 nats. These diagnostics do not indicate numerical divergence, entropy-bound saturation, or collapse to one retained actor/action dimension.

Evidence/config/code: [`B5 results report`](REVIEW_B5_CENTRALIZED_TRAINING_STABILITY_RESULTS.md), [`gate.json`](evidence/review-b5-centralized-stability/intrinsic-four-centralized-training-stability-02/gate.json), `configs/review-b5-centralized-stability-v1.json`, and `script/audit_review_b5_centralized_stability.py`. Figure package: [`PDF`](assets/current/q1_centralized_training_stability.pdf), [`PNG`](assets/current/q1_centralized_training_stability.png), [`source CSV`](assets/current/q1_centralized_training_stability.csv), and [`caption/provenance`](assets/current/q1_centralized_training_stability.README.md).

**Supports:** empirical numerical stability for the twenty retained centralized runs. **Does not support:** theoretical SAC convergence, monotone TD-error reduction, general stability outside the evaluated protocol, or a claim that `gamma=1` is uniquely optimal.

## CANONICAL RESULTS TO USE IN MANUSCRIPT

### Phase 11 intrinsic-four final statistical expansion

**Status:** `CANONICAL_NARROWED`, `FIGURE_RECOMMENDED`, with the mandatory `CORRECTIVE_AUDIT` in Phase 11A and an exact-value table retained in the text or supplement. This is the newest confirmatory control and terminal-round robustness record. It supersedes the older centered-five locked-final control table as the primary statistical claim; the centered-five campaign remains valid prior evidence for the systems stack and the separately scoped diagnostics below.

**Frozen protocol.** The controller is `26 -> 128 -> 128 -> 8` (21,000 actor parameters) with four stochastic intrinsic coordinates mapped through the fixed `helmert_zero_sum_5x4_v1` basis to five executed zero-sum MAUT weight deltas. The two critics contain 20,609 parameters each, so joint actor+Q1+Q2 federation covers 62,218 parameters. CHARON uses 30 workers, 20 rounds, one local episode/worker/round, and ten fixed joint Weiszfeld iterations. The retained `current_gate` has minimum expected-score improvement versus hold of `-0.005` and is an empirical gate, not a formal safety guarantee.

The static comparator is the frozen continuous vector `[12, 31.6, 24.5, 12, 19.9]`. Phase 11 originally designated finite causal MPC with a frozen 38-target shortlist and update rate 8 as its primary causal comparator. Phase 11A later showed that rate 8 is not aligned with CHARON's rate-4 controller and therefore retains it as a stronger-rate sensitivity; branch B of the corrective factorial audit is the fair rate-aligned MPC comparison. The equal-simulator-transition objective optimizer remains secondary. The learned comparator is an independently initialized intrinsic-four ByzPG-inspired RFA-SAC baseline; it is not an exact, author-validated, or equivalence-established reproduction of ByzPG/DecByzPG.

| Role | Exact seeds |
|---|---|
| Central intrinsic-four initialization training | 7001–7020 |
| Final CHARON federation replicas | 7031–7050, paired one-to-one with initializations 7001–7020 |
| Independent learned-baseline training | 7061–7080 |
| Frozen common evaluation workloads | 7091–7110 |
| Smoke only, excluded from scientific evidence | central 7191; federation 7192; learned 7193; evaluation 7194 |

Every one of the 20 CHARON actors is crossed with all 20 workloads, three schedules (`persistent_blocks`, `alternating_blocks`, `random_persistent`), and two relay profiles (`trace_grounded`, `pareto_stress`) under common random numbers: 2,400 actor/workload/schedule/profile cells per policy. Six policy records yield 14,400 policy-cell rows; the evaluator also records 180,000 decision rows and 2,520 completed main checkpoints. Each cell has 1,600 transactions in 100-request epochs, and evaluation performs no online gradient updates. Terminal robustness crosses the same 20 actors, 20 workloads, three schedules, and two profiles with three 9/30-worker attacks and two aggregators, yielding 14,400 rows.

The primary endpoint is equal-cell macro mean constrained utility. The three confirmatory contrasts use 20,000-replicate two-way actor/workload bootstrap and Bonferroni-adjusted 98.3333% confidence intervals.

| Contrast (`CHARON - comparator`) | Estimate | Adjusted CI | Decision / inferential status |
|---|---:|---:|---|
| Continuous refined static | +0.014033 | [0.013265, 0.014791] | Superiority PASS |
| Finite causal MPC, rate 4 (Phase-11A fair comparison) | -0.001536 | [-0.002098, -0.000976] | Corrective Phase-11A audit: NI PASS under the previously frozen -0.003 margin |
| Finite causal MPC, rate 8 (original Phase-11 primary; stronger-rate sensitivity) | -0.011466 | [-0.012051, -0.010901] | Original Phase-11 non-inferiority FAIL retained |
| ByzPG-inspired robust federated RL | +0.010779 | [0.009988, 0.011636] | Superiority PASS |

The secondary objective-equal-transitions causal diagnostic is `CHARON - optimizer = -0.005560`, ordinary 95% CI `[-0.006083, -0.005031]`. It confirms that a separate causal optimizer remains stronger under its evaluated budget, but it does not replace either finite-MPC rate branch. The Phase-11A decomposition attributes most of the finite-MPC discrepancy to rate (`D-B=+0.009929`) rather than initialization.

The retained empirical gate has `current_gate - no_gate` utility `+0.000019`, 95% CI `[-0.000026, +0.000067]`, and aggregate operational-violation delta `-0.000132`, 95% CI `[-0.000267, -0.000030]`; therefore the predeclared empirical-gate rule passes. Across 36,000 classified decisions, veto rate is 0.4722%, harmful-acceptance rate is 8.2778%, and beneficial-rejection rate is 0%. This is compensating empirical risk mitigation, not formal safety.

At the terminal federated round, the same 30 local tensors are attacked with model replacement, normalized, and adaptive min-max at 9/30 malicious workers. Mean relay disagreement is 2.4482% for FedAvg and 1.4473% for Weiszfeld-10; `Weiszfeld - FedAvg = -0.010009`, 95% CI `[-0.012671, -0.007576]`. The clean-utility contrast is `+0.000025`, 95% CI `[-0.000018, +0.000068]`. The robustness rule passes, but this endpoint is terminal-round model-update sensitivity and does not establish persistent multi-round feedback robustness.

The descriptive operational interpretation of an absolute utility difference of 0.003 uses the 100 nearest matched policy pairs, oriented toward the higher-utility policy and linearly scaled. Its median effects (central 95% range) are: failed requests/1,600 `0 [-3.923, 3.098]`; unserved requests/1,600 `0 [0, 0]`; p95 E2E latency `-2.351 ms [-55.979, 35.058]`; mean cost `-0.320 gwei [-4.950, 3.162]`; aggregate operational violation `+0.01113 [-0.04267, +0.05202]`; cost-budget overshoot `0 [-0.03148, +0.03466]`; and risk-budget excess `0 [-0.00252, +0.00275]`. This is not a universal conversion from utility to operations.

**Original Phase-11 decision:** `PHASE11_FINAL_STATISTICAL_EXPANSION_REPORT_AND_NARROW_NO_RETUNING`. In the untouched Phase-11 gate, `primaryDecisionPass=false`, `empiricalGateDecisionPass=true`, and terminal robustness `decisionPass=true`. **Corrective Phase-11A decision:** `PHASE11A_RATE_ALIGNED_MPC_NON_INFERIOR_PASS`. Report both: rate-aligned finite MPC passes non-inferiority, while the stronger rate-8 sensitivity remains adverse. Do not retune, replace seeds, or rewrite the original gate.

Evidence:

- [`gate.json`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/gate.json)
- [`policy-cells.csv`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/policy-cells.csv) and [`policy-decisions.csv`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/policy-decisions.csv)
- [`cell-checkpoint.jsonl`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/cell-checkpoint.jsonl)
- [`terminal-robustness.csv`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/terminal-robustness.csv) and [`robustness-checkpoint.jsonl`](evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/robustness-checkpoint.jsonl)
- [`central training index`](evidence/review-phase11-central-training/intrinsic-four-final-central-training-20seed-01/training-index.json), [`CHARON federation index`](evidence/review-phase11-charon-federated-training/intrinsic-four-final-charon-training-20seed-01/training-index.json), and [`learned-baseline index`](evidence/review-phase11-learned-baseline-training/intrinsic-four-final-byzpg-inspired-training-20seed-01/training-index.json)
- [`Phase-11A comparator-lineage gate`](evidence/review-phase11-mpc-rate-alignment-audit/intrinsic-four-mpc-rate-init-factorial-01/gate.json)

Protocol/config/code: [`REVIEW_PHASE11_FINAL_STATISTICAL_EXPANSION_PROTOCOL.md`](REVIEW_PHASE11_FINAL_STATISTICAL_EXPANSION_PROTOCOL.md), `configs/review-phase11-final-statistical-expansion-v1.json`, `configs/review-phase11-central-training-v1.json`, `configs/review-phase11-charon-federation-v1.json`, `configs/review-phase11-byzpg-inspired-rfa-sac-v1.json`, `script/run-review-phase11-final-statistical-expansion.ps1`, and `script/evaluate_review_phase11_final_statistics.js`.

Current combined Phase-11/11A result package: [`REVIEW_PHASE11_FINAL_STATISTICAL_EXPANSION_RESULTS.md`](REVIEW_PHASE11_FINAL_STATISTICAL_EXPANSION_RESULTS.md), [`final_statistical_evidence.png`](assets/current/final_statistical_evidence.png), [`final_statistical_evidence.pdf`](assets/current/final_statistical_evidence.pdf), [`exact-value CSV`](assets/current/final_statistical_evidence.csv), [`caption/provenance`](assets/current/final_statistical_evidence.README.md), and generator `script/generate_review_final_statistical_evidence.py` (run through `node script/run-review-final-statistical-evidence.js`). The regenerated figure shows both the corrective rate-4 comparator and the untouched adverse rate-8 Phase-11 result with explicit labels.

**Supports:** intrinsic-four CHARON superiority over the continuous refined static and the independently trained ByzPG-inspired engineering baseline; non-inferiority to the rate-aligned rate-4 finite MPC under the frozen `-0.003` margin; a narrowly defined compensating empirical gate benefit; and lower terminal-round attack disagreement for Weiszfeld-10 than FedAvg under the three evaluated 9/30 attacks.

**Does not support by itself:** superiority to finite causal MPC; non-inferiority to the stronger rate-8 MPC sensitivity or the objective-equal-transitions causal optimizer; formal safe RL; zero harmful acceptance; exact ByzPG/DecByzPG reproduction; universal Weiszfeld optimality; persistent multi-round Byzantine robustness (addressed separately by the named-scope closure campaign below); or a universal operational meaning for a 0.003 utility difference.

**Reviewer mapping:** concerns 5–10, 13, and 14. In particular, concern 7 is strengthened by fresh static, causal, and learned comparators plus the transparent rate/initialization audit; concern 9 is narrowed to Weiszfeld-over-FedAvg for this terminal endpoint; concern 13 is addressed by disjoint fresh seed domains, complete 20×20 crossing, CRN, two-way bootstrap, and multiplicity adjustment; concern 14 remains a packaging action because the Phase-11 protocol intentionally did not create a new immutable artifact or DOI.

### Post-Phase-11 persistent-feedback robust-FRL closure

**Status:** `CANONICAL_SUPPLEMENT`, `NAMED_EMPIRICAL_SCOPE_ONLY`. This campaign answers the limitation of the Phase-11 terminal-tensor endpoint without altering, retuning, or rerunning Phase 11/11A. Poisoned aggregates are broadcast to all workers and therefore affect subsequent local visitation, persistent replay, critic targets, and later rounds. The primary factorial crosses FedAvg, Weiszfeld-10, and an independently implemented method-aligned continuous-action ensemble with Normalized and targeted actor-bias attacks at 3/30, 6/30, 9/30, and 12/30 Byzantine workers. Held training seeds are 7211–7214 plus diagnostic seed 7201; every primary frozen actor is evaluated on common held workload seeds 7251–7260 across three schedules and two relay profiles.

The canonical persistent evaluation contains 9,180 paired rows and 45 condition summaries. At 9/30 targeted attackers, FedAvg loses `-0.079074` constrained utility (95% CI `[-0.103991, -0.058584]`) and increases aggregate operational violation by `+0.164379`. Under the same held workloads, Weiszfeld-10 has utility delta `-0.000368` (95% CI `[-0.001379, +0.000638]`) and the method-aligned ensemble has `-0.000205` (95% CI `[-0.001509, +0.001168]`). Under Normalized poisoning at 9/30, the corresponding utility deltas are FedAvg `-0.000887`, Weiszfeld-10 `-0.000167`, and ensemble `-0.000107`; report the full intervals from the exact table rather than inferring superiority from point estimates alone.

The identical FedAvg targeted endpoint from 3/30 through 12/30 is a verified semantic-saturation result, not duplicated evidence: the four frozen actor hashes differ, but all four attacked policies reach held-workload target cosine and alignment equal to 1.0 and therefore induce the same deterministic behavior. At 12/30 the robust defenses also degrade under the targeted attack (Weiszfeld utility delta `-0.009487`; ensemble `-0.016961`), so the paper must not imply invariant protection above the evaluated 9/30 primary operating point.

Clean retention is paired over 300 cells. `Weiszfeld-10 - FedAvg` clean utility is `+0.000031`, 95% CI `[-0.000130, +0.000234]`; `method-aligned ensemble - FedAvg` is `+0.000086`, 95% CI `[-0.000191, +0.000387]`. Timing, low/current/high Non-IID, 70% participation, and three-local-episode variants use diagnostic seed 7201 only and remain descriptive.

A separate faithful CHARON-domain port of the authors' public ByzPG control flow contributes 1,800 held paired rows: two variants, clean/Normalized/targeted conditions, five training seeds 7311–7315, and the same held workload seeds 7251–7260. For Normalized 9/30 poisoning, the transition-aligned port loses `-0.022774` utility (95% CI `[-0.049492, -0.008395]`); the authors-constants extended-budget port loses `-0.010259` (95% CI `[-0.028193, +0.005163]`). This is a faithful continuous-action CHARON-domain port, **not** an exact, theorem-equivalent, author-validated ByzPG/DecByzPG reproduction. Native upstream CartPole executions establish code provenance only. The 2025 ensemble is likewise an independent method-aligned implementation, with no theorem transfer claimed.

Evidence and outputs: [`persistent gate`](evidence/review-frl-persistent-closure-evaluation/intrinsic-four-persistent-frl-closure-gate-01/gate.json), [`persistent exact table`](assets/current/q1_persistent_primary_sweep.csv), [`ByzPG-port gate`](evidence/review-frl-byzpg-port-evaluation/intrinsic-four-byzpg-port-held-gate-01/gate.json), [`ByzPG-port exact table`](assets/current/q1_byzpg_port_held.csv), [`analysis report`](REVIEW_FRL_BASELINE_PERSISTENT_CLOSURE_RESULTS.md), [`main robustness figure`](assets/current/q1_persistent_feedback_robustness.png), [`ByzPG-port supplementary figure`](assets/current/q1_byzpg_faithful_port_held.png), and generator `script/analyze_and_plot_review_frl_closure.py`.

**Supports:** persistent multi-round empirical robustness under the two named attacks, four named corruption levels, three named defenses, and frozen participation/Non-IID/local-episode diagnostics actually evaluated.

**Does not support:** formal federated-training robustness, arbitrary Byzantine behavior, Sybil robustness, theorem transfer from the 2025 ensemble method, or exact/author-validated ByzPG/DecByzPG reproduction.

### Review A4-B Weiszfeld initialization sensitivity

**Status:** `CANONICAL_SUPPLEMENT`, `NAMED_TERMINAL_TENSOR_SCOPE_ONLY`. The audit changes only the deterministic W10 starting point from the canonical arithmetic mean to a coordinate-wise median. It reuses the exact submitted 62,218-parameter worker tensors, nested attackers, Phase-5 workloads, and random streams; it performs no retraining and does not change the canonical verifier or implementation. Development seed 1181 is descriptive; held inference uses seeds 1182–1185 with 20,000-replicate hierarchical paired bootstrap.

For the primary macro over model replacement, Normalized, and adaptive min-max, the 9/30 downstream initializer contrast is exactly zero for relay disagreement and utility. At 12/30, coordinate-minus-mean initialization changes actor RMS by `-0.000001654` (95% CI `[-0.000002524, -0.000000859]`), relay disagreement by only `-0.000321` (95% CI `[-0.000781, 0.000000]`), and absolute utility effect by `-0.000016` (95% CI `[-0.000057, +0.000002]`). These downstream differences are below the frozen materiality thresholds, so arithmetic-mean initialization does not materially explain the generic-attack 12/30 boundary.

The targeted actor-bias diagnostic is narrower but non-null at 12/30: actor RMS changes by `-0.000360915` (95% CI `[-0.000369437, -0.000352392]`) and relay disagreement by `-0.014102` (95% CI `[-0.019089, -0.007643]`); the absolute utility-effect contrast remains inconclusive. This supports a named boundary-specific mitigation, not a universal robustness-boundary shift. Arithmetic-mean-init Weiszfeld-10 remains canonical because adopting coordinate-median initialization would require a separate initialization-challenge/circuit migration.

Evidence: [`A4-B results report`](REVIEW_A4B_WEISZFELD_INITIALIZATION_RESULTS.md), [`gate`](evidence/review-a4b-weiszfeld-initialization/intrinsic-four-weiszfeld-initializer-sensitivity-01/gate.json), [`held intervals`](evidence/review-a4b-weiszfeld-initialization/intrinsic-four-weiszfeld-initializer-sensitivity-01/held-bootstrap-contrasts.csv), and `configs/review-a4b-weiszfeld-initialization-v1.json`.

### Review A5 truncation-aware fixed-iteration attack

**Status:** `CANONICAL_SUPPLEMENT`, `NAMED_TERMINAL_TENSOR_SCOPE_ONLY`. A bounded white-box attack was optimized against the public deterministic Weiszfeld-10 endpoint using retained 62,218-parameter terminal tensors. The search used three frozen directions and five radius fractions under the radial submission envelope of the existing `biasScale=4` targeted actor-bias attack. Search used model-space information only; the same malicious submissions were evaluated under Weiszfeld-10/25/50/converged; no held-workload utility entered attack selection.

The development tensor (1181) triggered the predeclared 14/30 extension. Confirmation then used four held tensor seeds 1182-1185, excluding 1181 from 20,000-replicate hierarchical bootstrap intervals. At 9/30, W10 and converged produce zero relay and utility-effect difference. At 12/30, the actor RMS truncation gap is `0.000362` with 95% CI `[0.000354, 0.000371]`, and relay disagreement falls by `0.014349` with 95% CI `[0.007747, 0.019349]` when moving from W10 to convergence. The absolute constrained-utility-effect reduction is only `0.000475`, 95% CI `[-0.000516, 0.001391]`, so utility recovery is inconclusive. The 14/30 development extension is large but descriptive (relay reduction `0.106667`; absolute utility-effect reduction `0.037713`).

TAWA does not materially amplify the matched targeted actor-bias control at 12/30: their held mean relay reductions are `0.014349` and `0.014102`, respectively. The allowed conclusion is that a targeted white-box direction exposes a reproducible fixed-10 provider-choice attack surface at the 12/30 boundary, while the paper's 9/30 operating point remains insensitive to additional iterations in this test. Do not claim attack optimality, significant utility recovery, persistent-feedback A5 robustness, or general insecurity of deterministic/optimistic verification.

Evidence: [`A5 results report`](REVIEW_A5_TRUNCATION_AWARE_ATTACK_RESULTS.md), [`held confirmation gate`](evidence/review-a5-truncation-aware-attack-confirmation/intrinsic-four-tawa-multiseed-confirmation-01/gate.json), [`14/30 extension gate`](evidence/review-a5-truncation-aware-attack/intrinsic-four-tawa-terminal-extension-b14-01/gate.json), and `configs/review-a5-truncation-aware-attack-confirmation-v1.json`.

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

- For the newest intrinsic-four confirmatory claim, state that CHARON is superior to refined static and ByzPG-inspired RFA-SAC, is non-inferior to the rate-aligned rate-4 finite MPC, but is worse than both the stronger rate-8 MPC sensitivity and the objective-equal-transitions causal optimizer.
- The original Phase-11 gate and the corrective Phase-11A audit must be reported together. Phase 11A explains the comparator lineage; it does not erase the originally failed rate-8 gate. Neither campaign permits retuning, seed replacement, or rerunning final seeds to seek a different decision.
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
| [`q1_aggregation_noniid_uncertainty.png`](assets/current/q1_aggregation_noniid_uncertainty.png) / [`PDF`](assets/current/q1_aggregation_noniid_uncertainty.pdf) | `FIGURE_RECOMMENDED`, replaces the old aggregation summary | Combines the complete held 3-attack x 7-operator matrix at 9/30, 95% CIs for all seven macro endpoints, and 4/8/14-private-round Non-IID intervals; it does not imply a held 7 x 7 matrix |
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

The following table is the canonical public systems record for the final intrinsic-four architecture. The centered-five table below is retained only for historical provenance.

| Path/provider | Final intrinsic-four binding | Public success | Executed negative/recovery cases |
|---|---|---|---|
| Base Sepolia -> Ethereum Sepolia, Hyperlane | Actor 7031, Trust V1, 21,000 parameters, 4D intrinsic action | Route status 5; forward and acknowledgement delivered; destination matched | Fraudulent action rejected; missed-DA slash; underfunded-dispatch recovery |
| Arbitrum Sepolia -> Base Sepolia, Hyperlane | Actor 7031, same Trust V1 | Route status 5; forward and acknowledgement delivered; destination matched | Fraudulent action rejected; missed-DA slash; underfunded-dispatch recovery |
| Base Sepolia -> Ethereum Sepolia, fixed 2-of-3 attested | Actor 7031, same Trust V1 source router | Route status 5; destination matched after 12 confirmations | Insufficient quorum rejected |

Canonical intrinsic-four public evidence:

- [`Base -> Ethereum Hyperlane`](evidence/intrinsic-four-public/intrinsic-four-public-base-ethereum-canonical-01/evidence.json)
- [`Arbitrum -> Base Hyperlane`](evidence/intrinsic-four-public/intrinsic-four-public-arbitrum-base-canonical-01/evidence.json)
- [`Base -> Ethereum threshold-attested`](evidence/intrinsic-four-public/intrinsic-four-public-base-ethereum-attested-canonical-01/evidence.json)

The exact witness, compile path, source deployment, and resume commands are recorded in [`INTRINSIC_FOUR_SYSTEMS_MIGRATION_RUNBOOK.md`](INTRINSIC_FOUR_SYSTEMS_MIGRATION_RUNBOOK.md). This is architecture-consistency evidence only; it does not retune or replace Phase 11/11A statistics.

### Historical centered-five public lifecycle table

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

The intrinsic-four records below are the quantitative systems source of truth: sum of recorded transaction gas and elapsed minutes between the first and last recorded transaction in each lifecycle. The span is **not** pure relay latency or an SLA measurement.

| Path/provider | Successful tx records | Recorded gas (millions, rounded) | Observed transaction-set span | Outcome |
|---|---:|---:|---:|---|
| Base Sepolia -> Ethereum Sepolia, Hyperlane | 15 | 3.337 M | 2.27 min | Route 5, destination match, forward+ack delivered |
| Arbitrum Sepolia -> Base Sepolia, Hyperlane | 15 | 3.342 M | 8.33 min | Route 5, destination match, forward+ack delivered |
| Base Sepolia -> Ethereum Sepolia, 2-of-3 attested | 9 | 1.719 M | 4.03 min | Route 5, destination match after 12 confirmations |

Exact values and provenance are in [`intrinsic-four lifecycle CSV`](assets/current/intrinsic_four_public_lifecycle_table.csv) and the three intrinsic-four public evidence records listed in Scenario 2. The historical centered-five values (3,360,211 / 2.27 min; 3,366,021 / 9.17 min; 1,734,736 / 4.13 min) are retained only as historical provenance and must not be presented as results for the final controller. The existing centered-five `Pass` matrix is superseded; use the table above.

**Failure and boundary accounting.**

- Both Hyperlane paths publicly rejected an underfunded dispatch and succeeded after provider-fee recovery.
- Provider-unavailable retry and reorg rollback/replay were controlled local regressions, not induced public outages/reorgs.
- The intrinsic-four attested path publicly rejected insufficient quorum and observed its fixed 12-confirmation policy. Premature-finality, replay, and destination-revert behavior remain retained centered-five/local evidence unless re-executed for intrinsic-four.
- Liquidity is not applicable to the evaluated message-transport providers; no liquidity-pool claim is made.

**Supports:** real public-testnet execution for two ordered chain pairs and two provider models, with the frozen intrinsic-four binding.
**Does not support:** production SLA, mainnet fees, public-chain reorg resilience, liquidity-bridge behavior, or a universal provider comparison.
**Reviewer mapping:** concerns 1, 2, 3, and 11.

### Local controller and request-path latency

**Status:** `CANONICAL`, `FIGURE_AND_TABLE_RECOMMENDED`, descriptive hardware-qualified result.

The latency microbenchmark uses the frozen intrinsic-four actor and separates the 100-request control-epoch update from request-level routing. It measures 20,000 paired samples at each of 3, 10, 30, and 100 candidates after 2,000 warm-up iterations per size. Candidate sizes are measured in an interleaved forward/reverse order. Static MAUT and CHARON use identical request normalization, fixed-point ranking, route binding, and payload hashing; only the policy-weight source differs.

| Candidates | Static request median / P95 / P99 (ms) | CHARON request median / P95 / P99 (ms) | Epoch update median / P95 / P99 (ms) | Amortized CHARON median / P95 / P99 (ms) | Incremental amortized median (ms) |
|---:|---:|---:|---:|---:|---:|
| 3 | 0.969 / 1.849 / 2.263 | 0.967 / 1.850 / 2.257 | 9.028 / 14.816 / 17.075 | 1.062 / 1.985 / 2.406 | 0.073 |
| 10 | 1.017 / 2.009 / 2.486 | 0.992 / 1.905 / 2.377 | 10.231 / 16.637 / 19.002 | 1.100 / 2.056 / 2.544 | 0.076 |
| 30 | 0.980 / 1.861 / 2.260 | 0.978 / 1.876 / 2.280 | 13.789 / 21.988 / 24.831 | 1.124 / 2.075 / 2.490 | 0.116 |
| 100 | 1.002 / 1.892 / 2.279 | 1.002 / 1.894 / 2.312 | 27.167 / 40.819 / 45.528 | 1.294 / 2.263 / 2.702 | 0.232 |

The exact three-candidate public profile therefore has 1.062 ms median amortized local processing and 2.406 ms P99. Cold 21,000-parameter model/Merkle binding is 485.730 ms median and is reported separately because the deployed model commitment is cacheable. The configured 95/170/430 ms provider telemetry values are references, not measured cross-chain latency. The public 2.27/8.33/4.03-minute values remain transaction-set lifecycle spans.

Evidence and assets: [`results report`](INTRINSIC_FOUR_LOCAL_LATENCY_MICROBENCHMARK_RESULTS.md), [`canonical gate`](evidence/intrinsic-four-local-latency-microbenchmark/intrinsic-four-local-latency-canonical-02/gate.json), [`exact table`](assets/current/intrinsic_four_local_latency_table.md), and [`figure`](assets/current/intrinsic_four_local_latency_microbenchmark.png).

**Supports:** measured local request, epoch-update, and amortized overhead on the recorded hardware/runtime.
**Does not support:** universal no-overhead language, pure cross-chain transport latency, or a production SLA.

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
| Pre-anchor Scenario 3 artifacts with 62,218 parameters/3,889 blocks | `SUPERSEDED` | Do not use their zkeys/verifiers for L2-reduction soundness; the versioned `geometric_median_distance_anchor_v2` local audit replaces only the prefix-binding result, while a new public deployment remains pending |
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
| 6 | Self-confirming objective/simulator and external validity | Partially addressed; natural adaptive switching remains unresolved | Phase 7 adds 7,624 independently measured observations and temporal replay, but clean CHARON/static/causal policies choose the same provider. Phase 11 reports raw operational metrics and bounded interpretation; the primary workload remains synthetic |
| 7 | Weak baselines | Substantially addressed; exact author-validated robust-FRL reproduction remains unresolved | Phase 2 freezes the refined static baseline; Phase 3 audits causal budgets; Phase 11 compares refined static, finite MPC, objective-equal-transitions optimizer, and independently trained **ByzPG-inspired** RFA-SAC. The closure campaign adds a 2025 method-aligned ensemble plus a faithful port pinned to the authors' ByzPG repository and evaluates both on held CHARON workloads. Neither port is exact/theorem-equivalent or author-validated, so the acid-test request is not claimed fully closed |
| 8 | Weak federation contribution | Intrinsic limitation, evidence complete | Phase 11 evaluates 20 final federated replicas and terminal aggregation robustness, but does not prove nominal federation gain. Claim distributed and evaluated attack-resilient training only |
| 9 | Geometric median/Weiszfeld under-justified | Closed for narrow claim | Phase 11 Weiszfeld-10 beats FedAvg on terminal relay disagreement by -0.010009 [-0.012671, -0.007576]; earlier Multi-Krum comparison was inconclusive, so no universal optimizer claim |
| 10 | Byzantine attacks too weak | Closed only for the named persistent-feedback scope; universal claim remains open | Phase 4 establishes potency, Phase 5 covers operators/corruption/Non-IID, and Phase 11 adds terminal attacks. The post-Phase-11 closure broadcasts Normalized and targeted actor-bias poisoning through all later rounds at 3/6/9/12 of 30 workers, with low/current/high Non-IID, timing, 70% participation, and local-episode diagnostics. The latter sensitivities are single-training-seed descriptive evidence; Sybil, arbitrary poisoning, and formal guarantees remain outside scope |
| 11 | Optimistic verification incomplete | Partially addressed for an engineering path | Phase 8 verifies arithmetic/commitments and Phase 9 executes 11/11 local independent-process challenges; retained evidence has 120/120 local and 12/12 public chains. Production-realistic DA publication/censorship, public independent challengers, challenge-window calibration, and bond economics remain unresolved |
| 12 | VDF role unclear | Closed by scope correction | VDF is standalone sequential-work evidence only |
| 13 | Statistical independence/precision | Closed for Phase 11 | Fresh disjoint seed domains 7001–7110, complete 20-actor × 20-workload crossing, CRN, 20,000-replicate two-way bootstrap, and Bonferroni-adjusted 98.3333% primary intervals; historical seeds 901–940 were not reused as fresh evidence |
| 14 | Reproducibility/artifact | Phase-11/11A evidence complete locally; refreshed immutable artifact and public DOI pending | Freeze a new artifact revision containing all Phase-1–11A gates, Phase-11 training/evaluation evidence, pinned configs, protocol, and scripts after review; this is packaging, not another experiment |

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

Phase 11A was completed after this focused Phase-11 manifest. Its gate, config, audit script, and tests must be added to the next immutable revision; the existing manifest must not be described as a complete Phase-1–11A archive.

### Experimental-resource budget and measurement coverage

The table below separates exact protocol counts, elapsed-job time derived from preserved logs, and quantities that were never instrumented. “Process-hours” is the sum of per-job elapsed durations and is **not** a claim of CPU core-hours or energy consumption.

| Resource item | Measured / exact value | Provenance and boundary |
|---|---|---|
| Phase-11 host/runtime | Windows `10.0.26200`, x64, Node `v20.11.0`, 16 logical CPUs, 16,870,006,784 bytes total RAM | Frozen local manifest `runtimeProvenance`; host capacity, not peak use |
| ML backend | TensorFlow.js pure JavaScript backend; no `tfjs-node` native backend loaded | Preserved run logs emit the TensorFlow.js Node backend warning. GPU acceleration and VRAM use were not recorded |
| Central training workload | 20 seeds; 200 episodes × 15 learned transitions = 3,000 transitions/seed; 50,020 SAC batches total; 20,000 initial-BC plus 25,000 DAgger-cloning batches | Exact configs/code and per-seed logs. Each SAC batch updates Q1, Q2, actor, and entropy temperature once |
| CHARON federation workload | 20 replicas × 30 workers × 20 rounds × 15 transitions = 180,000 local transitions; 142,200 SAC batches; 400 global aggregation rounds | Exact protocol; 237 SAC batches/worker/replica after replay warm-up |
| ByzPG-inspired training workload | 20 independent replicas × 30 workers × 20 rounds × 15 transitions = 180,000 local transitions; eight RFA iterations per aggregation | Exact config. Per-optimizer gradient-update total was not separately emitted in the frozen index |
| Final evaluation workload | 20 CHARON actors × 20 workloads × 3 schedules × 2 profiles = 2,400 cells/policy; 14,400 policy cells, 180,000 decision rows, and 14,400 robustness rows | Frozen local manifest and merged/sharded equality audit |
| Central training elapsed time | 6.10 summed process-hours; 18.30 min/seed mean; 3.06 h observed wall span with parallel execution | Parsed from 20 `central-*.stdout.log` completion lines |
| CHARON federation elapsed time | 11.93 summed process-hours; 35.77 min/seed mean; 5.98 h observed wall span | Parsed from 20 `federation-*.stdout.log` completion lines |
| ByzPG-inspired elapsed time | 6.96 summed job-hours; 20.88 min/seed mean; 2.65 h observed wall span | Derived from 20 preserved log creation/last-write intervals because the comparator log omits an explicit duration line |
| Final evaluation elapsed time | 0.56 h observed wall span at parallelism 3 | Derived from first shard creation to last shard completion |
| End-to-end Phase-11 wall span | Approximately 12.26 h | First central log creation to last canonical evaluation-shard completion; includes staged parallel execution, excludes earlier smoke/debug work |
| Phase-11A audit | 480 factorial comparator cells; approximately 0.135 h observed wall span | Four branches × 120 frozen workload/schedule/profile cells; artifact timestamps |
| Phase-11/11A local disk footprint | 1,304.19 MiB (about 1.27 GiB) | Central 209.22 MiB; CHARON federation 346.69 MiB; learned comparator 216.00 MiB; final statistics 524.51 MiB; Phase 11A 7.77 MiB |
| Static-baseline hyperparameter/search trials | 134,631 evaluated vectors across step-4, step-2, step-1, and continuous searches | 826 + 9,576 + 123,851 + 378; Phase-2 gate records per-search simulator-transition counts and measured compute time |
| Peak RAM / peak VRAM | **Not captured** | Do not infer peak use from total host RAM. The final artifact should state this measurement gap rather than fabricate a value |
| GPU-hours / energy | **Not applicable as a measured claim** | No GPU telemetry or energy meter was instrumented; report CPU/JS execution and elapsed wall time only |

The final artifact should include a machine-readable copy of this table and the preserved `.run/review-phase11-final-statistics` logs. A future rerun may add sampled RSS/peak working-set telemetry, but the existing final seeds must not be rerun merely to manufacture a missing peak-memory number.

### Immutable centered-five artifact

- ZIP: [`release/charon-centered-five-artifact-20260812.zip`](release/charon-centered-five-artifact-20260812.zip), 144,433,572 bytes, SHA-256 `fb81145d4b967e60aa63bc7c726a3d088cddc37f499d0f8b413d65ab81415978`.
- Git bundle: [`release/charon-centered-five-artifact-20260812.bundle`](release/charon-centered-five-artifact-20260812.bundle), 128,330,274 bytes, SHA-256 `fb3a4f661870f79caebe452e41bf4a588ed3bcd15ae63ec61ddd0eb7be1e9140`.
- Immutable commit: `811d0e9d138db28de0bf52cbe99b4f0ac8738a5f` in [`IMMUTABLE-COMMIT.txt`](release/charon-centered-five-artifact-20260812-IMMUTABLE-COMMIT.txt).
- Checksums: [`SHA256SUMS.json`](release/charon-centered-five-artifact-20260812-SHA256SUMS.json).
- DOI handoff: [`DOI-HANDOFF.txt`](release/charon-centered-five-artifact-20260812-DOI-HANDOFF.txt). A DOI must not be claimed until the owner uploads and mints it.

The artifact was frozen before both the newest mechanism-ablation run and Phase 11. It is therefore not the immutable reproduction package for the intrinsic-four final statistical expansion. After Phase-11 review, create a new immutable artifact revision containing the central, CHARON-federated, and learned-baseline training evidence; the final evaluator records; the four pinned Phase-11 configs; the predeclared protocol; and the runner/evaluator scripts. Do not claim a new DOI until that revision is uploaded and minted.

### Figure and exact-table package

The current Q1-revision package was regenerated from the frozen Phase-1–11A gates and summaries. It does not train, retune, replace seeds, or mutate evidence. Visible titles omit internal protocol/version identifiers, and engineering outcomes that would otherwise look like `PASS`/`BOUND` dashboards are emitted as exact tables.

- Main Phase-11/11A figure: [`PNG`](assets/current/final_statistical_evidence.png), [`PDF`](assets/current/final_statistical_evidence.pdf), [`CSV`](assets/current/final_statistical_evidence.csv), and [`caption/provenance`](assets/current/final_statistical_evidence.README.md).
- Action/comparator evidence: [`PNG`](assets/current/q1_methods_evidence.png) and [`PDF`](assets/current/q1_methods_evidence.pdf).
- Attack/aggregation evidence: [`PNG`](assets/current/q1_robustness_evidence.png) and [`PDF`](assets/current/q1_robustness_evidence.pdf).
- Gate/external-trace evidence: [`PNG`](assets/current/q1_gate_external_evidence.png) and [`PDF`](assets/current/q1_gate_external_evidence.pdf).
- Persistent-feedback robustness: [`PNG`](assets/current/q1_persistent_feedback_robustness.png), [`PDF`](assets/current/q1_persistent_feedback_robustness.pdf), and [`exact sweep`](assets/current/q1_persistent_primary_sweep.csv).
- Faithful ByzPG-port held sensitivity (supplement only): [`PNG`](assets/current/q1_byzpg_faithful_port_held.png), [`PDF`](assets/current/q1_byzpg_faithful_port_held.pdf), and [`exact table`](assets/current/q1_byzpg_port_held.csv).
- Robust-FRL closure tables and provenance: [`Markdown`](assets/current/q1_fr_baseline_closure_tables.md), [`manifest`](assets/current/q1_fr_baseline_closure_manifest.json), and [`analysis report`](REVIEW_FRL_BASELINE_PERSISTENT_CLOSURE_RESULTS.md).
- Exact tables: [`Markdown`](assets/current/q1_revision_tables.md), [`phase registry`](assets/current/q1_revision_phase_summary.csv), [`main control`](assets/current/q1_main_control_results.csv), [`verification`](assets/current/q1_security_verification_table.csv), [`ACHERON overlap`](assets/current/q1_acheron_overlap_table.csv), and [`resource budget`](assets/current/q1_experimental_resource_budget.csv).
- Provenance: [`figure manifest`](assets/current/q1_revision_figure_manifest.json) and [`package README`](assets/current/q1_revision_evidence.README.md).

- Latest package with ablation: [`release/charon-centered-five-publication-figures-20260812-with-ablation.zip`](release/charon-centered-five-publication-figures-20260812-with-ablation.zip), SHA-256 `149fe2512e873234858b6946298840d13fa44f24782b908099dc3544e23f92a0`.
- Earlier package without ablation: `release/charon-centered-five-publication-figures-20260812.zip`, SHA-256 `73208fb1d68fa0ee6d48a98251cff9a30a845a23eb3d656007ee411e73d5db41`.

### Reproduction commands

Use the immutable artifact for reproducibility rather than rerunning the one-time final campaign:

```powershell
npm ci
npm run verify:centered-five-artifact
npm run reproduce:centered-five-artifact -- -Stage All
```

Regenerate the Q1-revision figures and exact tables from frozen evidence:

```powershell
node script/run-q1-revision-evidence.js
node script/run-review-final-statistical-evidence.js
node script/benchmark_intrinsic_four_local_latency.js --run-id intrinsic-four-local-latency-preflight-01
& "E:\Miniconda\python.exe" script/generate_intrinsic_four_local_latency_figure.py
```

The retained centered-five systems/supplementary figures can still be regenerated with `python script/generate_centered_five_publication_figures.py` and `npm run plots:centered-five-mechanism-ablation`. Do **not** use `npm run plots:publication`: it targets the historical actor-351 package.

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
| Main performance section | Combined Phase-11/11A intrinsic-four table: static and ByzPG-inspired superiority, rate-4 MPC non-inferiority, adverse rate-8 sensitivity, and the untouched original decision |
| Online compute–utility trade-off | Post-review A2 frontier figure and compact timing table; disclose the non-preemptible-candidate overrun rule and qualify wall-clock results by hardware/runtime |
| Methods / revision protocol | Compact Phase 1–3 table for intrinsic action correctness, static search fairness, and causal-comparator budgets |
| External validity | Phase 7 trace provenance and held-out replay table; emphasize the clean null result and bounded attack sensitivity |
| Verification supplement | Phase 8 arithmetic/commitment audit and Phase 9 independent-process challenger table |
| Systems contribution | Phase 10 bound-vs-unbound necessity table; do not label it a full ACHERON reproduction |
| Trust/security architecture | Scenario 2 compact table, not the `Observed/Bound` heatmap |
| Optimistic verification | Scenario 3 quantitative figure plus public challenge table; add the E9 normal-versus-challenged lifecycle gas table and keep the production-economics caveat |
| Public system evaluation | Scenario 4 lifecycle/gas/failure table; omit the `Pass` matrix |
| Local systems latency | Intrinsic-four request/epoch/amortized latency table and two-panel figure; retain lifecycle spans as a separate metric |
| Federated training | Scenario 5 dynamics figure |
| Byzantine robustness | Use the persistent-feedback 3/6/9/12 corruption-sweep figure as the main persistent-attack evidence; use `q1_aggregation_noniid_uncertainty` for the seven-operator held CIs and Non-IID sensitivity; retain the Phase-11 terminal result as confirmatory context |
| Robust-FRL comparator supplement | Faithful ByzPG-port held forest plot and exact scope table; never label it exact or author-validated |
| Supplement | Safety/OOD, semantic poisoning, Weiszfeld, operational trace, and mechanism ablation figures |
| Standalone components | zkTLS/VDF table or supplementary figure with explicit non-integration disclaimer |

No additional **training or retuning** is required for the narrowed claims supported by this ledger. Additional experiments would be required only if the revised manuscript elects to claim closure of requests that remain explicitly unresolved, including an exact or author-validated recent robust-FRL reproduction, natural adaptive switching on measured traces, Byzantine conditions outside the named persistent campaign, or production-realistic DA/challenger economics. Packaging the Phase-1–11A plus closure-campaign artifact and publishing an immutable URL/DOI are mandatory release tasks rather than another training campaign.
