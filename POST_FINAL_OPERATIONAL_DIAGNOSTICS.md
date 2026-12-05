# CHARON post-final operational diagnostics

This note records the reviewer-targeted B/C diagnostics without changing the locked centered-five validation or final evaluations.

## B. Trace, data availability, and challenger operations

Source artifacts are the current 62,732-parameter centered-five geometric-median profile, the 120/120 local proof benchmark, and the 12/12 Base Sepolia challenge-resolution run.

- Declared canonical trace layout: 29,122,800 bytes (27.774 MiB).
- Layout: 445 chunks of at most 65,536 bytes; SHA-256 chunk-Merkle depth 9.
- One authenticated retrieval witness: 65,856 bytes.
- O(1) challenge localization over 256 deterministic samples: mean 0.000478 ms, p95 0.0014 ms.
- Local retrieval plus authentication over the same samples: mean 0.105 ms, p95 0.181 ms; 256/256 verified.
- Analytical raw-calldata range: 116,491,200--465,964,800 gas. This is byte accounting, not an executed publication transaction.
- Equivalent payload count: 223 EIP-4844-sized blobs. This is a size conversion, not an availability or fee claim.
- Observed Base Sepolia challenge plus resolution gas means: initial 334,932; distance 357,358; inverse 323,906; coordinate 359,584.
- The public proposal bond was 0.01 ETH and remains reported as `RETAINED_PENDING_FINALIZATION` in the source manifest.

Claim boundary: the experiment now reports trace size, local localization/retrieval mechanics, witness size, and observed challenger gas. It does not establish public DA-provider publication cost/latency, permissionless challenger participation, or economically optimal bond sizing.

## C. Replay, critic, and temperature state

The retrospective analysis reads all 6,000 worker-round rows from canonical seeds 801--810 (30 workers, 20 rounds).

- At round 20, 95.0% of each persistent replay buffer predates the latest local round; expected replay age is 9.50 rounds and maximum age is 19 rounds.
- Final entropy temperature across 300 workers: mean 0.093138, sample SD 2.605e-6, range 0.093130--0.093145.
- Across the 4,800 post-warmup rows, twin critic-loss absolute gap has mean 0.0916 and p95 0.3140.
- The end-of-episode critic-loss jump proxy has mean 2.915 and p95 10.291, but is confounded by changing worker workloads and is not interpreted as an instantaneous aggregation shock.

A controlled 30-worker broadcast microprobe therefore measures the same fixed 32-transition TD batch immediately before and after six geometric-median replacements:

- mean post/pre TD-MSE ratio: 0.929;
- maximum round-average ratio: 1.000;
- final round-average ratio: 0.887;
- final mean replacement RMS: 2.386e-4;
- worker-local alpha SD remained below 7.50e-8 in the microprobe;
- all replay entries are model-stale immediately after a new global version is broadcast, while 83.3% are also older than the current round at round 6.

The controlled probe did not show an average immediate TD-error increase under its normalized synthetic workload. It is an empirical mechanism diagnostic, not a proof of critic stability or federated convergence.

## Decisions

- `CENTERED_FIVE_TRACE_OPERATIONS_REPORTED_WITH_DA_AND_ECONOMIC_LIMITATIONS`
- `CENTERED_FIVE_FRL_STATE_DIAGNOSTIC_REPORTED_NO_FORMAL_STABILITY_CLAIM`
- `CENTERED_FIVE_FRL_BROADCAST_FIXED_PROBE_REPORTED_NO_FORMAL_STABILITY_CLAIM`
