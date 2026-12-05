# CHARON technical-review experimental closure matrix

Status date: 2026-08-10  
Source review: `../CHARON_Q1_Technical_Review(1).pdf`  
Primary frozen architecture: V2.9.4, five frozen clean actors (351--355),
30-worker geometric-median federation, locked final seeds 41--60.

This matrix concerns experimental and artifact evidence only. It does not treat
manuscript rewriting as an experiment and it does not replace the locked final
campaign with later development branches.

| # | Review concern | Evidence after the review | Status | Remaining action / claim boundary |
|---:|---|---|---|---|
| 1 | Integration novelty versus a composition of known components | E0--E4 now execute the bound model/inference/weights/route/destination path; E2 and E4 provide public vertical slices | Qualified | Novelty is an argument about the integrated control plane, not something another simulation can prove. Avoid component-level novelty claims. |
| 2 | No real cross-chain evaluation | E2C: Base Sepolia -> Ethereum Sepolia, 10/10; E4b: Hyperlane on Base -> Ethereum and Arbitrum -> Base; two provider families | Closed for declared public-testnet scope | Does not establish mainnet congestion, reorg, liquidity, arbitrary-chain generality, or a destination light client. |
| 3 | Incomplete end-to-end trust chain | E1B-r2 binds finalized model -> inference -> action -> projected/accepted weights -> candidate root -> selected route; E3 mutates each link | Core path closed | Telemetry truth and a colluding reporter quorum remain explicit trust assumptions. |
| 4 | Float-training / fixed-point deployment mismatch | E0-r2 and E5: zero gate disagreement, zero relay disagreement, and zero utility difference over 9,000 decisions / 960,000 routes in fresh-seed replication | Closed numerically | E5's performance sub-gate narrowly failed against MPC in one subgroup; retain the negative no-retuning decision. |
| 5 | Heuristic safety shield lacks justification | Post-final nominal/OOD calibration and disjoint conformal calibration report sign error, harmful acceptance, veto, utility and violation changes | Empirically characterized, not formally closed | Call it an empirical safety gate, never a formal safe-RL guarantee. Calibrated conservatism has measurable utility/violation trade-offs. |
| 6 | Objective/simulator self-confirmation and missing sensitivity | The completed `post-final-review-closure-v1` campaign exposes physical metrics and six objective profiles on fresh seeds 741--760 | Closed for the declared sensitivity scope | CHARON exceeds static in every profile; causal MPC is comparable in most profiles and better in the latency-priority profile. Report this heterogeneity rather than universal dominance. |
| 7 | Insufficient baselines | Frozen tuned static, causal MPC, periodic/event DAO, centralized/federated ablations, LayerZero/zkBridge abstractions and completed causal online mirror-descent comparison | Closed for the primary routing claim | Production LayerZero/zkBridge numbers remain out of scope. Do not call their simulator abstractions deployments. |
| 8 | Weak evidence that federation is necessary | Centralized, no-federation, no-DAgger, no-shared-coverage, FedAvg and runtime-shield ablations; centered-five coordinate-median branch stopped at 9/10 criteria | Qualified / mixed evidence | Federation is supported for robustness/decentralized training, not universal clean-utility superiority. Do not promote the stopped centered-five branch. |
| 9 | Under-justified geometric median and Weiszfeld truncation | Joint and actor/Q1/Q2 residual traces, convergence, stationarity, fixed-10 versus converged and module-wise utility | Closed for implemented operator | The fraud-proof profile is challengeable fixed-point computation under data availability, not bit-identical JavaScript float64 or a monolithic SNARK. |
| 10 | Weak Byzantine attacks | Sign flip, model replacement, ALIE, normalized, low-norm, adaptive min-max and adaptive min-sum; nested corruption sweeps through 15/30 | Closed for named isolated and feedback-aware model-update attacks; training-signal extension implemented | Operator isolation and a fresh canonical feedback-aware pilot support the named attacks through 9/30. Adaptive R2 passed after a preserved round-alignment correction; the subsequent 9/30 feedback pilot also passed for Min-Max and Min-Sum. Twelve and 15 of 30 remain characterization outside the claim. Telemetry/reward-poisoning is implemented and smoke-tested but awaits canonical evidence; backdoor and Sybil resistance remain unsupported. |
| 11 | Incomplete optimistic verification / DA / incentives | E1/E3 establish binding, replay protection, challenge rejection and destination failure semantics | Core execution closed, protocol-economics boundary open | No omission-resistant DA, censorship-resistance proof, full challenger-incentive equilibrium, or KZG DA is claimed. |
| 12 | Unclear VDF role | Standalone RSA-2048 Wesolowski measurements and testnet receipts are preserved separately | Closed by scope correction | VDF supports sequential-work evidence only; it is not in the V2.9.4 SAC control path and cannot prove physical/geographic latency. |
| 13 | Statistical independence and precision | Disjoint roles, crossed design, common random numbers, two-way bootstrap, plus seed-cluster exact sign-flip tests and Holm correction in the completed post-final analysis | Closed for primary comparisons | Treat the 20 environment seeds as independent units; actors and six cells within a seed are repeated crossed observations. Secondary endpoints remain descriptive/exploratory. |
| 14 | Reproducibility and artifact availability | One-command verify/smoke/canonical workflow; clean standalone Git snapshot, Git bundle, ZIP and SHA-256 manifests | Closed locally | Public DOI/repository publication is an owner action. Do not claim a DOI until it is actually minted. |

## Review-requested experiment checklist

| Requested item | Current disposition |
|---|---|
| Per-attribute latency/cost/security/reliability/load and per-constraint outcomes | New closure runner exports mean/p50/p95/p99/max latency, cost, success/failure/unserved, budget excess and five separate violation/shortfall rates. Canonical evidence pending. |
| OOD latency/fee/population/dropout/load/joint shifts | Completed in the safe-gate OOD campaign. |
| Objective coefficient sensitivity | Six frozen profiles completed on fresh seeds 741--760. |
| Simple causal adaptive baseline | Online mirror descent completed with the same bounded simplex, rate envelope and next-epoch activation. |
| Centralized versus federated and component ablations | Completed; interpret as mixed rather than universal federation superiority. |
| Full training dynamics including round zero | Existing raw federation checkpoints/traces are available; figure regeneration is a post-processing task, not a new training run. |
| Aggregator comparisons | FedAvg, clipped FedAvg, trimmed mean, coordinate median and geometric median were compared. Krum/Multi-Krum were not run and are not required for the current narrow named-attack claim. |
| Stronger normalized/low-norm attacks and corruption sweep | Completed at 1, 3, 6, 9, 12 and 15 corrupted workers. |
| Adaptive min-max/min-sum attacks | Operator-isolation R2 and the distinct feedback-aware canonical pilot both completed and passed at 9/30. The latter broadcasts every attacked aggregate into subsequent rounds and evaluates the fixed final round. |
| Telemetry/reward poisoning | A distinct 9/30 paired campaign is implemented and smoke-tested. It corrupts only normalized environmental telemetry or the malicious clients' local training rewards, records nonzero attack exposure and keeps the causal teacher truthful. Canonical evidence remains pending. |
| Backdoor/Sybil attacks | Not implemented; exclude semantic-backdoor and identity/Sybil-resistance claims. |
| Weiszfeld residual and module-wise diagnostics | Completed. |
| Hardware/runtime metadata | Partly recorded in manifests and benchmark outputs; consolidate machine/Node/TensorFlow/OS data in the artifact metadata before release. |
| Immutable artifact / DOI | Immutable local package complete; DOI/public hosting remains external owner action. |

## Completed reviewer-closure gate

The fresh post-final closure campaign and its seed-cluster statistical analysis
are complete in `evidence/post-final-review-closure/attribute-sensitivity-adaptive-baselines-canonical-01`.
The reference-profile paired results show CHARON above retuned static, online
mirror descent and both delayed DAO policies after Holm correction. CHARON and
causal MPC are statistically indistinguishable on the reference objective; the
latency-priority sensitivity profile favors MPC. These results authorize a
qualified adaptive-routing claim, not universal controller dominance.

The feedback-aware adaptive model-update pilot is complete and passed its
predeclared 9/30 non-inferiority gate. The next optional gate is the separate
training-signal campaign for inverted environmental telemetry and sign-flipped
local rewards. It does not reopen V2.9.4 model selection, thresholds, validation,
or final seeds, and it cannot support backdoor or Sybil claims.
