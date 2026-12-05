# Publication Evidence Map

Date: 2026-07-26

This file identifies the only canonical inputs that should be used to revise
Charon's experimental section. Historical `metrics` folders and smoke/pilot
runs may be retained but must not be silently pooled with these inputs.

| Evaluation block | Canonical root | Primary derived artifact | Evidence type |
|---|---|---|---|
| Scenario 1 training | `evidence/scenario1-training/scenario1-frl-frozen-ensemble-robust-v1` | `frozen-frl-models.json` | 20 independent robust-FRL global models |
| Scenario 1 nominal held-out | `evidence/scenario1-heldout/scenario1-frl-heldout-robust-v1` | `scenario1_frl_policy_aggregate.csv`, `scenario1_frl_paired_comparisons.csv` | Crossed discrete-event simulation |
| Scenario 1 load sweep | `evidence/scenario1-heldout/scenario1-frl-load-sweep-robust-v1` | `scenario1_frl_policy_aggregate.csv`, `scenario1_frl_load_capacity.csv` | Crossed discrete-event simulation |
| Scenario 2 negative security tests | `evidence/scenario2/scenario2-negative-canonical-01` | `scenario2_summary.json` | Controlled local replay/fuzzing |
| Controlled local E2E | `evidence/local-e2e/local-e2e-canonical-02` | Run summary and 1,000 transaction records | Controlled-local measurement |
| Hybrid public-chain pilot | `evidence/real-e2e/pilot-e2e-01` | Three linked source/relay/destination records | Testnet integration pilot |
| Scenario 3 robust aggregation | `evidence/scenario3/scenario3-robust-aggregation-canonical-01` | `summary.json`, measured trials, circuit profile | Real Groth16 benchmark/local EVM |
| Scenario 3 integrated Fast Loop | `evidence/scenario3/scenario3-integrated-fast-loop-canonical-01` | `summary.json`, `trials.json`, deployment receipts | Base Sepolia feasibility/gas evidence |
| Scenario 3 optimized VDF | `evidence/scenario3/scenario3-vdfv2-optimized-canonical-01` | VDF summary and trials | Real local RSA-2048 Wesolowski benchmark |
| Scenario 3 VDF/Groth16 gas | `evidence/scenario3/scenario3-testnet-vdfv2-gas-01` | Receipt records and deployment metadata | Base Sepolia gas evidence |
| Standalone ZK-TLS | `evidence/zktls/reclaim-zktls-canonical-02` | `summary.json` and 30 measured proofs | Third-party Reclaim integration benchmark |
| ZK-TLS receipt pilot | `evidence/zktls/reclaim-zktls-testnet-01` | Three verification receipts | Base Sepolia gas pilot |
| Scenario 4 paired dual loop | `evidence/scenario4-paired/scenario4-paired-canonical-01` | `scenario4_paired_analysis.json`, aggregate/effect/capacity CSVs | Paired common-random-number simulation |
| Scenario 5 FRL training | `metrics/scenario5_*_seed1..20` | `metrics/scenario5_convergence/scenario5_analysis_summary.json` | 20-seed synthetic Non-IID training and one-round attack replay |
| Scenario 6 self-healing ablation | `evidence/scenario6-ablation/scenario6-self-healing-canonical-01` | `analysis/scenario6_ablation_aggregate_summary.csv`, contrasts, plots | 140-run synthetic ablation |

## Figure policy

- Main Scenario 1 comparison figures show only Charon, Acheron, LayerZero, and
  zkBridge. LayerZero and zkBridge must include an explicit `(simulation)` or
  `routing abstraction` label.
- Scenario 3 must keep standalone component benchmarks separate from the
  three-submission integrated feasibility result. Atomic common-statement
  composition is not a combined SNARK.
- Scenario 4 aggregation delay is a sensitivity parameter, never a measured
  physical/FedAvg delay.
- Scenario 5 convergence and one-round robustness are separate endpoints.
- Scenario 6 reports consensus gap and target deviation separately and labels
  the fault as synthetic Non-IID shift rather than Byzantine behavior.

## Statistical-unit policy

- Scenario 1: independent training seed and held-out workload seed; crossed
  inference resamples both axes.
- Scenarios 4-6: independent random seed.
- Cryptographic microbenchmarks: measured proof/trial after warm-up.
- Three-transaction testnet pilots: feasibility and receipt evidence, not an
  inferential performance population.
- A CSV row, worker, transaction inside a trial, or crossed model/workload cell
  is not automatically an independent experimental repetition.

