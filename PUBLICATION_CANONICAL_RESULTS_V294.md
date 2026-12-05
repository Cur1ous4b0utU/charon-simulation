# CHARON canonical experimental results (V2.9.4)

Generated from checksum-recorded canonical inputs. Historical and superseded development runs are excluded.

## Scenario 1 - Adaptive routing

**Primary locked-final evidence (seeds 41-60).** CHARON minus tuned static ACHERON is **0.011571** (95% CI 0.009550 to 0.013667); versus causal MPC it is **-0.000290** (95% CI -0.001820 to 0.001212); versus periodic DAO(d=5) it is **0.015461**; and versus event DAO(d=5) it is **0.015288**.

**Secondary abstraction comparison (seeds 81-100).** Paired constrained-utility gains are **0.013492** over tuned ACHERON (95% CI 0.011460 to 0.015633), **0.017316** over the LayerZero-inspired abstraction (95% CI 0.014955 to 0.019738), and **0.035876** over the zkBridge-inspired abstraction (95% CI 0.033623 to 0.038202). These are simulator abstractions, not measurements of production LayerZero or zkBridge.

Figure: `assets/scenario1_four_policy_comparison.pdf`.

## Scenario 2 - zkTLS statement-boundary negative tests

All **114/114** tests passed (14 deterministic plus 100 fuzz cases). Two valid controls were correctly accepted; invalid fixtures were correctly rejected at binding, signature, freshness, or replay checks. The fixture binds URL, method, response predicate, context, signature, freshness, and replay identifier. It does not bind chain reorg policy, block hash, provider quorum, or common-mode provider failure.

Figure: `assets/scenario2_negative_security_tests.pdf`.

## Scenario 3 - Optimistic fixed-point geometric-median transition fraud proofs

The local benchmark verified **120/120** real Groth16 proofs, with 30 samples per challenge type; error bars are bootstrap 95% CIs of the mean. The **48.88 s** and **1090519 gas** figures are sums across a diagnostic bundle containing all four challenge types, not the normal cost of one challenged transition. Panel (b) reports challenge-plus-resolution gas per type. Base Sepolia produced **12/12** complete chains (3 per proof type) across **25** receipts; registry `0xE20b4fA6F4a11619072Ec361BC35790818f0dFc8`. In normal optimistic operation without a challenge, no Groth16 challenge proof is generated. This is a challengeable fixed-point trace under data availability, not a monolithic SNARK and not a bit-identical proof of JavaScript float64 aggregation.

Figure: `assets/scenario3_geometric_median_fraud_proofs.pdf`.

## Scenario 4 - Dual-loop timescale separation

In the paired discrete-event sensitivity experiment, the maximum tested sustainable load was **80 tx/s** for the dual loop and **40 tx/s** for the single loop. Sustainable requires at least 80% of paired seeds to achieve throughput ratio >=0.95, p95 <=15,000 ms, and deadline success >=0.99. Aggregation windows are sensitivity parameters rather than measured FedAvg/proof latency; throughput is simulated, not production deployment throughput.

Figure: `assets/scenario4_dual_loop_timescale.pdf`.

## Scenario 5 - Federated SAC training

Five frozen global models were trained with 30 workers for 20 federation rounds. Runtime aggregation is geometric median over 62,218 online actor/Q1/Q2 parameters. Panel (a) shows deterministic checkpoint utility for each of the five clean global-model seeds plus their mean. Panel (b) reports paired utility deltas of the Byzantine-training arms relative to their same-seed clean models. This is training-dynamics evidence, not the final system comparison and not a claim of monotonic convergence.

Figure: `assets/scenario5_federated_sac_training.pdf`.

## Scenario 6 - Locked final Byzantine robustness

The design crosses 5 frozen actors x 20 final seeds x 6 profile/schedule cells. At 9/30 Byzantine workers, paired utility deltas versus clean were **-0.000044** (sign flip), **-0.000092** (model replacement), and **-0.000053** (ALIE). All CIs and worst profile/schedule deltas remain above the predeclared -0.003 non-inferiority margin. Decision: `FINAL_EVIDENCE_SUPPORTS_PREDECLARED_CLAIMS`.

Figure: `assets/scenario6_byzantine_robustness.pdf`.

## Usage rule

Use the primary panel of Scenario 1 for the locked-final claim. Treat its LayerZero/zkBridge panel as secondary simulation evidence. Local E2E, public-testnet smoke, standalone zkTLS, and detailed testnet deployment tables are supporting evidence for a table or appendix.

## Machine-readable outputs

- `metrics/publication_canonical_v294/canonical_results.json`
- `metrics/publication_canonical_v294/canonical_results.csv`
- `metrics/publication_canonical_v294/input_manifest.json`
- `SHA256SUMS.json`
