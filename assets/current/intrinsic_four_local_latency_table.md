| Candidates | Static request, median / P95 / P99 (ms) | CHARON request, median / P95 / P99 (ms) | Control epoch, median / P95 / P99 (ms) | CHARON amortized/request, median / P95 / P99 (ms) | Incremental amortized median (ms) |
|---:|---:|---:|---:|---:|---:|
| 3 | 0.969 / 1.849 / 2.263 | 0.967 / 1.850 / 2.257 | 9.028 / 14.816 / 17.075 | 1.062 / 1.985 / 2.406 | 0.073 |
| 10 | 1.017 / 2.009 / 2.486 | 0.992 / 1.905 / 2.377 | 10.231 / 16.637 / 19.002 | 1.100 / 2.056 / 2.544 | 0.076 |
| 30 | 0.980 / 1.861 / 2.260 | 0.978 / 1.876 / 2.280 | 13.789 / 21.988 / 24.831 | 1.124 / 2.075 / 2.490 | 0.116 |
| 100 | 1.002 / 1.892 / 2.279 | 1.002 / 1.894 / 2.312 | 27.167 / 40.819 / 45.528 | 1.294 / 2.263 / 2.702 | 0.232 |

Cold model-binding setup (excluded from hot path): 485.730 / 563.577 / 580.017 ms (median / P95 / P99).

The 95 ms denominator in the CSV percentage columns is a configured provider-telemetry reference, not measured cross-chain latency.
