# Claim and Evidence Matrix

Date: 2026-08-09

| Proposed paper claim | Status | Canonical evidence | Permitted wording | Boundary |
|---|---|---|---|---|
| Charon FRL routing is evaluated out of sample | Implemented | `scenario1-frl-frozen-ensemble-robust-v1`, `scenario1-frl-heldout-robust-v1`, `scenario1-frl-load-sweep-robust-v1` | Crossed evaluation of 20 independently trained, frozen FRL models on 20 disjoint workload seeds | Discrete-event routing simulation; global tensors frozen during evaluation |
| Charon improves over Acheron | Mixed, metric-specific | Scenario 1 robust held-out analyses | Lower simulated median routing latency at nominal load with statistically indistinguishable balanced utility and a synthetic-cost premium | No universal dominance; no sustainable-load advantage over Acheron; high-load instability must be reported |
| LayerZero/zkBridge comparison | Simulated abstraction | Scenario 1 shared request/relay snapshots | LayerZero and zkBridge routing abstractions (simulation) | Excludes production proof/DVN/confirmation/finality lifecycles; their identical fixed-path rows are not independent protocol implementations |
| Scenario 2 fail-closed checks | Implemented | `scenario2-negative-canonical-01` | 114/114 deterministic and fuzzed local replay checks rejected invalid URL/method/predicate/context/signature/freshness/replay cases | Uses a previously validated signed ZK-TLS fixture; does not test chain reorgs, provider quorum, or common-mode provider failure |
| Controlled 1,000-message E2E | Implemented | `local-e2e-canonical-02` | Controlled-local source-to-relay-to-destination pipeline: 1,000/1,000 completed measured messages | Local chains and configured block timing; not mainnet/testnet consensus throughput |
| Public-chain traversal | Hybrid pilot | `pilot-e2e-01` | Three transaction-linked Base Sepolia -> local relay -> Ethereum Sepolia integration records | Feasibility/receipt evidence only; not a statistical latency or throughput benchmark and not a fully public relay distribution |
| Commitment-bound robust FRL aggregation proof | Implemented | `scenario3-robust-aggregation-canonical-01` | 30-client coordinate-median optimistic fraud proof bound to committed worker/global DQN models and all MAUT inputs | One challenged DQN coordinate per proof; sound detection assumes committed update/model data availability |
| Integrated cryptographically verified Fast Loop | Implemented | `scenario3-integrated-fast-loop-canonical-01` | Atomic common-statement composition of official Reclaim verification, RSA-2048 Wesolowski verification, and a metrics Groth16 proof | Three testnet submissions; not one combined or recursive SNARK; public echo endpoint proves transport/binding, not production telemetry honesty |
| Wesolowski VDF | Implemented | `scenario3-vdfv2-optimized-canonical-01`, `scenario3-testnet-vdfv2-gas-01` | RSA-2048 Wesolowski sequential-work proof at `T=65,536`, preferably amortized per epoch/batch | No geographic-distance, wall-clock lower-bound, or physical-latency claim |
| Reclaim/ZK-TLS | Third-party system integrated | `reclaim-zktls-canonical-02` plus integrated Fast Loop evidence | Reclaim `zkFetch` signed HTTPS proof-package generation and official-verifier integration | Not a Charon-authored TLS circuit; on-chain path verifies Reclaim attestation rather than a Charon Groth16 TLS circuit |
| Dual-loop decoupling improves queue/tail behavior | Implemented simulation | `scenario4-paired-canonical-01` | Paired common-random-number discrete-event evidence shows lower controller queueing and tail latency than the sequential single loop | Aggregation windows are sensitivity parameters, not measured FedAvg/proof latency |
| FRL convergence and hyperparameter behavior | Implemented simulation | Scenario 5 seed 1-20 raw metrics and `metrics/scenario5_convergence` | Training stability, hyperparameter sensitivity, full-tensor coordinate-median federation, and one-round attack replay over 20 seeds | No monotonic or optimal-policy convergence; no public-chain wall-clock training claim |
| Byzantine robustness of aggregation | Limited implemented sensitivity | Scenario 5 tensor-attack replay | One-round, 30% white-box attack sensitivity of coordinate-median aggregation | Attacks are not fed into later rounds; no adaptive/persistent poisoning or end-to-end Byzantine protocol claim |
| FRL self-healing | Implemented under synthetic shift | `scenario6-self-healing-canonical-01` | Under the implemented synthetic Non-IID weight shift, median federation drives sustained consensus recovery; controller independently restores local DQN and adds a smaller swarm improvement | Not Byzantine robustness; consensus recovery is distinct from return to the original target; latency is simulated |
| Physical latency | Deliberately not claimed | None | Report simulated routing, controlled-local wall-clock, testnet receipts, and sequential-work timing as separate measurements | No VDF establishes hardware-independent physical or geographic latency |
| Full DA/KZG | Not implemented | Data-availability digest and explicit challenger assumption | Data availability is an assumption and future-work item | No KZG-backed, omission-resistant, or complete DA protocol claim |
| Symmetric continuous MAUT action geometry | Implemented post-final diagnostic | `action-coordinate-symmetry-centered-five-canonical-01` | Centered-five removes the measured coordinate asymmetry of the historical dependent-fifth residual lift | Geometry diagnostic only; it does not itself establish learned-policy utility |
| Centered-five centralized SAC | Passed development gate | `centered-five-dagger-sac-gate-development-01` | On fresh development roles, centered-five SAC exceeds tuned static routing and passes the frozen centralized criteria | Development evidence only; it does not supersede locked-final evidence |
| Centered-five federated SAC | Development near-miss / stopped | `centered-five-coordinate-median-federated-gate-development-01` | The 30-worker coordinate-median ensemble exceeds tuned static routing and is non-inferior to causal MPC and paired centralized initialization | It passes 9/10 criteria but captures 0.598081 witness headroom versus the frozen 0.600000 threshold; no validation/final or publication advancement |

## Publication rule

Numeric claims must cite a canonical directory or derived table named above.
Smoke runs, abandoned runs, legacy `v2` labels, and historical figures may be
retained for engineering reproducibility but must not be mixed into revised
publication tables. Because several canonical manifests record a dirty source
worktree, publication must use the generated clean standalone snapshot: its
immutable commit, Git bundle, DOI-upload ZIP and SHA-256 manifest. The DOI itself
remains an owner publication action and must reference those frozen identifiers.
