# Q1 revision exact tables

These tables are generated from frozen evidence. Binary engineering checks are tables rather than PASS/BOUND figures.

## Revision phase registry

| Phase | Purpose | Status | Decision | Interpretation |
|---|---|---|---|---|
| 1 | Intrinsic action space | CANONICAL_SUPPLEMENT | INTRINSIC_FOUR_PILOT_PASS_REVIEW_BEFORE_FEDERATION | 4D non-inferior to redundant 5D |
| 2 | Static baseline fairness | CANONICAL_SUPPLEMENT | STATIC_BASELINE_FAIRNESS_RESULTS_REPORTABLE | Continuous refined static frozen |
| 3 | Causal optimizer audit | CANONICAL_SUPPLEMENT | OBJECTIVE_MATCHED_CAUSAL_RESULTS_REPORTABLE | Finite MPC stronger under equal transitions |
| 4 | Attack potency | DIAGNOSTIC_ONLY | SEVEN_ATTACK_POTENCY_ESTABLISHED_ADVANCE_TO_PHASE5_ROBUST_AGGREGATION | Seven attacks semantically potent at 9/30 |
| 5 | Robust aggregation | CANONICAL_SUPPLEMENT | PHASE5_MULTI_SEED_CONFIRMATION_COMPLETE_RESULTS_REPORTABLE | Weiszfeld and Multi-Krum difference inconclusive |
| 5N | Non-IID sensitivity | CANONICAL_SUPPLEMENT | PHASE5_NONIID_SENSITIVITY_COMPLETE_RESULTS_REPORTABLE | Weiszfeld persists across evaluated range |
| 6 | Empirical gate triage | CANONICAL_SUPPLEMENT | PHASE6_GATE_TRIAGE_COMPLETE_RESULTS_REPORTABLE | Compensating empirical risk benefit |
| 7 | External trace replay | CANONICAL_SUPPLEMENT | PHASE7_R3_EXTERNAL_TRACE_REPLAY_COMPLETE_RESULTS_REPORTABLE | Clean policy separation is null |
| 8 | Verification audit | CANONICAL_SUPPLEMENT | PHASE8_INTRINSIC_FOUR_OPTIMISTIC_VERIFICATION_AUDIT_PASS | Local arithmetic and commitment audit |
| 9 | Independent challenger | CANONICAL_SUPPLEMENT | PHASE9_INDEPENDENT_CHALLENGER_LIFECYCLE_PASS | 11/11 local independent-process cases |
| 10 | Binding necessity | CANONICAL_SUPPLEMENT | PHASE10_CHARON_BINDING_NECESSITY_ABLATION_PASS | 0/120 vs 120/120 invalid acceptances |
| 11 | Final statistics | CANONICAL_NARROWED | PHASE11_FINAL_STATISTICAL_EXPANSION_REPORT_AND_NARROW_NO_RETUNING | Original rate-8 NI gate failed |
| 11A | MPC lineage audit | CORRECTIVE_AUDIT | PHASE11A_RATE_ALIGNED_MPC_NON_INFERIOR_PASS | Rate-4 NI passes; rate-8 remains adverse |

## Main control results

| Comparator | Estimate | CI low | CI high | Confidence | Status |
|---|---|---|---|---|---|
| Refined static | 0.014033187889558036 | 0.013265181036996913 | 0.014790922666086231 | 0.9833333333333333 | Superiority PASS |
| Finite MPC, rate 4 matched authority | -0.0015362477936522335 | -0.002097720144748121 | -0.0009759904735995687 | 0.9833333333333333 | NI PASS under previously frozen margin |
| Finite MPC, rate 8 sensitivity | -0.01146573460145436 | -0.012050681193482486 | -0.010900814850425062 | 0.9833333333333333 | Original Phase-11 NI FAIL retained |
| ByzPG-inspired RFA-SAC | 0.010778951434723558 | 0.009988496895283382 | 0.01163580217223757 | 0.9833333333333333 | Superiority PASS; not exact reproduction |
| Objective equal-transitions | -0.005559683650800408 | -0.006082646281348459 | -0.005030736315099666 | 0.95 | Secondary adverse diagnostic |

## Verification and necessity

| Item | Workload | Result | Scope |
|---|---|---|---|
| Arithmetic vectors | 9 circuit / 9 contract | Rows identical | Local deterministic audit |
| Live proof vector | 62,218 parameters | 3,889 blocks + 6 padding coordinates | Intrinsic-four actor + Q1 + Q2 |
| Invalid arithmetic | Witness/overflow/non-canonical | Rejected | No public-finality claim |
| Worker authorization | All signatures | Verified | Authorized graph only |
| Independent challenger | 11/11 cases | Invalid cancelled; honest finalized | Distinct local processes/addresses |
| Binding ablation | 120 invalid attempts/arm | Bound 0 accepted; unbound 120 accepted | Property ablation, not ACHERON reproduction |

## CHARON–ACHERON overlap

| Mechanism | Assumption/overlap | Code path | Experimental level |
|---|---|---|---|
| Relay eligibility + MAUT | Conceptually shared | v23-feasibility + ACHERON profile config | Paper-derived static abstraction only |
| Adaptive MAUT weights | CHARON adds intrinsic-four SAC + gate | SACResidualAgentV28 + environment | Executable CHARON mechanism; no SAC novelty claim |
| Federated robust learning | Evaluated only for CHARON | federated trainer + robust-aggregation audits | Named attack/operator scope only |
| Retry/provider execution | Systems-level overlap; ACHERON lifecycle omitted | public CHARON adapters; ACHERON profile evaluator | No operational ACHERON comparison |
| Economic/attestation assumptions | Different trust and economic models | Trust registry + attested adapter | No equivalence to ACHERON market/staking |
| Model-to-route binding | CHARON property tested; unbound control | Trust verifier/router + necessity ablation | Necessity evidence; not claim about ACHERON |

## Experimental resources

| Resource | Measured/exact value | Boundary |
|---|---|---|
| Host/runtime | Windows 10.0.26200; x64; Node 20.11.0; 16 logical CPUs; 16,870,006,784 B RAM | Capacity, not peak use |
| ML backend | TensorFlow.js pure JavaScript | No native tfjs-node/GPU telemetry |
| Central training | 20 seeds; 60,000 learned transitions; 50,020 SAC batches | 6.10 summed job-h; 3.06 wall-h |
| CHARON federation | 20 x 30 workers x 20 rounds; 180,000 transitions; 142,200 SAC batches | 11.93 summed job-h; 5.98 wall-h |
| ByzPG-inspired training | 20 x 30 workers x 20 rounds; 180,000 transitions | 6.96 summed job-h; 2.65 wall-h |
| Final evaluation | 14,400 policy cells; 180,000 decision rows; 14,400 robustness rows | 0.56 wall-h at parallelism 3 |
| End-to-end final campaign | Approximately 12.26 wall-h | Excludes smoke/debug runs |
| MPC alignment audit | 480 comparator cells | 0.135 wall-h |
| Local disk | 1,304.19 MiB for final campaign + MPC audit | Before immutable packaging |
| Peak RAM / peak VRAM | NOT_CAPTURED | Must not be inferred from host capacity |
