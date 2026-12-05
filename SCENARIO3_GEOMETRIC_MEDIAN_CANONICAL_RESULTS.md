# Scenario 3 Geometric-Median Fraud-Proof Canonical Results

## Evidence status

- Run ID: `scenario3-geometric-median-fraud-proof-canonical-01`
- Workload: 3 warm-up + 30 measured challenge bundles
- Measured proofs: 120/120 verified
- Raw trial rows: 132 (12 warm-up + 120 measured)
- Full transcript preparation: 665,613 ms (11.09 min)
- Evidence frozen: `SHA256SUMS.json`, 2026-08-02T04:11:40Z
- Claim scope: optimistic fixed-point geometric-median fraud proof under data availability

## Component measurements

| Challenge | n | Proving mean (ms) | Bootstrap 95% CI (ms) | Off-chain verify mean (ms) | Direct verifier gas | Registry resolution gas | R1CS constraints |
|---|---:|---:|---:|---:|---:|---:|---:|
| Initial FedAvg coordinate | 30 | 15,691.47 | [15,010.67, 16,214.25] | 22.61 | 235,183 | 258,681 | 384,844 |
| Distance block | 30 | 14,191.35 | [13,451.22, 14,796.05] | 20.91 | 255,669 | 281,055 | 316,138 |
| Inverse distance | 30 | 1,082.28 | [1,024.65, 1,127.38] | 14.17 | 241,803 | 267,491 | 15,224 |
| Coordinate update | 30 | 17,917.62 | [17,062.58, 18,558.05] | 24.00 | 256,043 | 283,291 | 499,306 |

## Challenge-bundle diagnostics

| Metric | Mean | Bootstrap 95% CI |
|---|---:|---:|
| Four-proof proving time | 48,882.72 ms | [46,858.31, 50,450.90] ms |
| Four direct verifier calls | 988,697 gas | [988,687, 988,707] gas |
| Four challenge transactions | 285,243 gas | [285,239, 285,247] gas |
| Four registry resolutions | 1,090,519 gas | [1,090,510, 1,090,527] gas |

The bundle totals exercise all four dispute branches. They are not normal per-epoch costs. An unchallenged proposal does not submit all four proofs; a dispute supplies the proof for the challenged transition.

## Interpretation

The experiment establishes that every required transition type in the fixed-point deployment trace can be proven and verified, and that the proofs are bound through the optimistic registry. It does not establish bit-identical equivalence to JavaScript `float64`, correctness of local SAC training data, a monolithic full-model SNARK, or unconditional correctness without data availability and an honest challenger.

The local proving keys use a development phase-2 contribution. A production deployment still requires a documented multi-party ceremony or a different setup model.
