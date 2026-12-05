# Intrinsic-four local latency microbenchmark results

## Outcome

The counterbalanced canonical run is complete and reportable:

```text
INTRINSIC_FOUR_LOCAL_LATENCY_MICROBENCHMARK_RESULTS_REPORTABLE
```

It contains 80,000 measured paired rows: 20,000 each for 3, 10, 30, and 100 eligible candidates, after 2,000 warm-up iterations per size. The frozen Phase-11 intrinsic-four actor, gate, weights, epoch length, and candidate semantics were not retuned. The experiment made no RPC call and sent no testnet transaction.

## Primary results

| Candidates | Static request, median / P95 / P99 (ms) | CHARON request, median / P95 / P99 (ms) | Control epoch, median / P95 / P99 (ms) | CHARON amortized/request, median / P95 / P99 (ms) | Incremental amortized median (ms) |
|---:|---:|---:|---:|---:|---:|
| 3 | 0.969 / 1.849 / 2.263 | 0.967 / 1.850 / 2.257 | 9.028 / 14.816 / 17.075 | 1.062 / 1.985 / 2.406 | 0.073 |
| 10 | 1.017 / 2.009 / 2.486 | 0.992 / 1.905 / 2.377 | 10.231 / 16.637 / 19.002 | 1.100 / 2.056 / 2.544 | 0.076 |
| 30 | 0.980 / 1.861 / 2.260 | 0.978 / 1.876 / 2.280 | 13.789 / 21.988 / 24.831 | 1.124 / 2.075 / 2.490 | 0.116 |
| 100 | 1.002 / 1.892 / 2.279 | 1.002 / 1.894 / 2.312 | 27.167 / 40.819 / 45.528 | 1.294 / 2.263 / 2.702 | 0.232 |

For the exact three-candidate public profile, the median request-only difference between CHARON and static MAUT was -0.0003 ms, which is measurement-scale noise and is not interpreted as a speedup. The epoch-boundary update added a paired median of 0.073 ms/request after amortization over 100 requests.

The three-candidate amortized median and P99 are 1.12% and 2.53% of the lowest configured provider-telemetry reference (95 ms). This percentage is contextual only: 95 ms is not a measured cross-chain latency observation.

At 100 candidates, request processing remained about 1.00 ms median. The control-epoch update rose to 27.17 ms median because candidate-snapshot serialization and hashing scale with the candidate set; after 100-request amortization, total local CHARON processing was 1.29 ms median and 2.70 ms P99.

## Timing decomposition

For three candidates, the median control-epoch components were:

| Component | Median (ms) |
|---|---:|
| Exact Q1e9 actor inference | 0.606 |
| Helmert basis mapping | 0.019 |
| Feasible projection | 0.019 |
| Candidate snapshot binding | 1.095 |
| Empirical gate scoring and decision | 0.005 |
| Accepted-policy/inference binding update | 7.140 |
| Complete control-epoch update | 9.028 |

Cold construction of the 21,000-parameter model commitment and Merkle binding required 485.730 / 563.577 / 580.017 ms median / P95 / P99. It is cacheable setup work and is excluded from request and amortized latency.

## Evidence and reproducibility

- Canonical evidence: [`gate.json`](evidence/intrinsic-four-local-latency-microbenchmark/intrinsic-four-local-latency-canonical-02/gate.json)
- Raw paired samples: [`raw_samples.csv`](evidence/intrinsic-four-local-latency-microbenchmark/intrinsic-four-local-latency-canonical-02/raw_samples.csv)
- Exact summary: [`latency_summary.csv`](evidence/intrinsic-four-local-latency-microbenchmark/intrinsic-four-local-latency-canonical-02/latency_summary.csv)
- Hardware/runtime: [`environment.json`](evidence/intrinsic-four-local-latency-microbenchmark/intrinsic-four-local-latency-canonical-02/environment.json)
- Integrity manifest: [`SHA256SUMS.json`](evidence/intrinsic-four-local-latency-microbenchmark/intrinsic-four-local-latency-canonical-02/SHA256SUMS.json)
- Frozen protocol: [`INTRINSIC_FOUR_LOCAL_LATENCY_MICROBENCHMARK_PROTOCOL.md`](INTRINSIC_FOUR_LOCAL_LATENCY_MICROBENCHMARK_PROTOCOL.md)
- Config: [`intrinsic-four-local-latency-microbenchmark-v1.json`](configs/intrinsic-four-local-latency-microbenchmark-v1.json)
- Runner: [`benchmark_intrinsic_four_local_latency.js`](script/benchmark_intrinsic_four_local_latency.js)
- Table: [`intrinsic_four_local_latency_table.md`](assets/current/intrinsic_four_local_latency_table.md)
- Figure: [`intrinsic_four_local_latency_microbenchmark.png`](assets/current/intrinsic_four_local_latency_microbenchmark.png)
- Figure/table generator: [`generate_intrinsic_four_local_latency_figure.py`](script/generate_intrinsic_four_local_latency_figure.py)
- Figure/table manifest: [`intrinsic_four_local_latency_manifest.json`](assets/current/intrinsic_four_local_latency_manifest.json)

All seven files listed by the canonical evidence manifest reproduce their recorded SHA-256 values. The raw CSV contains exactly 80,000 rows.

Verification checks pass: seven Node unit tests cover the intrinsic lift/projection/gate split and deterministic candidate profiles, and two Hardhat tests pass, including direct agreement between local fixed-point ranking and the Solidity router's `bestScore()` output.

The earlier `intrinsic-four-local-latency-canonical-01` run is retained as a diagnostic rather than used in the manuscript. Its candidate sizes were measured sequentially, exposing a JIT/load order artifact in the first size. The canonical `-02` run corrects this methodology by warming every size before measurement and interleaving sizes in alternating forward/reverse order. No endpoint, frozen model, candidate set, or sample count was changed.

## Claim boundary

**Supported:** on the recorded Intel Core i5-12500H/Node.js 20.11.0 environment, local intrinsic-four request processing, epoch-update latency, and 100-request amortized overhead have the measured distributions above.

**Not supported:** universal zero overhead, measured cross-chain message latency, production SLA, public-network latency attribution, or performance on unmeasured hardware/runtime combinations.

The public-testnet values 2.27, 8.33, and 4.03 minutes remain complete recorded transaction-set lifecycle spans. They must not be relabeled as transport latency.

Suggested manuscript wording:

> On the evaluated Intel Core i5-12500H host, the exact three-candidate public profile required 0.967 ms median request-path processing (P95 1.850 ms; P99 2.257 ms). The control-epoch update required 9.028 ms median and, amortized over the frozen 100-request epoch, yielded 1.062 ms median total local processing per request (P95 1.985 ms; P99 2.406 ms). Relative to an otherwise identical static-MAUT request path, the paired median incremental amortized overhead was 0.073 ms. These local measurements do not estimate cross-chain transport latency.
