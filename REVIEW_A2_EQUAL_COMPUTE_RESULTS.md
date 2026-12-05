# Review A2 — equal-compute CHARON/MPC diagnostic

## Outcome

The post-review A2 diagnostic is complete without retraining, federation, testnet activity, candidate reordering, or result-dependent budget selection.

| Quantity | Result |
|---|---:|
| CHARON control-decision latency, median / P95 / P99 | 5.582 / 9.400 / 11.235 ms |
| Full 38-target finite MPC latency, median / P95 / P99 | 67.519 / 92.762 / 102.133 ms |
| Full-MPC median slowdown relative to CHARON | 12.10x |
| `CHARON - MPC@1x CHARON median wall budget` | +0.008468 |
| Paired 95% CI | [+0.008004, +0.008928] |
| Full-search `CHARON - MPC rate 4` | -0.001536 |
| Full-search paired 95% CI | [-0.001999, -0.001076] |

**Decision:** `REVIEW_A2_EQUAL_COMPUTE_SUPERIOR`.

Under the evaluated hardware/runtime, CHARON is statistically superior to the rate-4 finite MPC when the latter is restricted to the median online decision-time budget measured for CHARON. The unrestricted 38-target MPC remains modestly better in constrained utility, while taking 12.10 times the median control-decision latency.

## Protocol boundary

- Frozen Phase-11 actors 7031–7050 and held workload seeds 7091–7110 are reused.
- Both controllers have the same rate-4 movement authority.
- CHARON timing begins from the prepared 26D state and includes deterministic actor inference, intrinsic mapping, feasible projection, empirical-gate scoring, and accept/hold.
- MPC timing begins from the prepared causal context and includes causal-prototype construction, candidate evaluation, and selection.
- Workload generation, routing after the decision, common persistence/binding work, and transport latency are excluded from both sides.
- MPC candidate evaluations are non-preemptible. The first candidate is always completed; later candidates start only when a 125% reserve for the slowest observed evaluation remains. Consequently, individual decisions can exceed the nominal budget. At the 1x point, median/P95 MPC decision latency is 4.612/7.552 ms and the maximum overrun is 9.967 ms. This rule is conservative toward MPC and must be disclosed.
- Wall-clock findings are hardware- and runtime-specific. The deterministic candidate-count frontier is the portable reproducibility anchor.

## Consistency with the earlier 9.028 ms systems microbenchmark

The A2 median of 5.582 ms and the earlier 9.028 ms control-epoch result are not repeated measurements of the same timing boundary.

| Benchmark | Execution representation | Included work | Excluded work | Meaning of “candidate” |
|---|---|---|---|---|
| Earlier local systems microbenchmark: 9.028 ms at 3 candidates | Canonical fixed-point actor and public-style integer runtime | Actor inference, Helmert mapping, projection, three-provider snapshot/Merkle binding, gate ranking, canonical inference hash, contextual hash, and accepted-policy binding update | Cold 21,000-parameter model commitment construction | Three route/provider candidates |
| A2 comparator kernel: 5.582 ms | Frozen floating-point TensorFlow.js actor used by Phase 11 | Actor inference, intrinsic mapping, projection, evaluation of hold/proposal over 100 causal prototypes, and accept/hold | Candidate-snapshot root, accepted-policy cryptographic binding, request routing after the decision, workload construction, and transport | Thirty-eight MPC policy-weight targets, not route providers |

The earlier 3-provider decomposition is: actor inference 0.606 ms; basis mapping 0.019 ms; projection 0.019 ms; candidate-snapshot binding 1.095 ms; gate scoring 0.005 ms; accepted-policy binding 7.140 ms; total 9.028 ms (all medians). A2 instead measures 1.126 ms actor inference plus 4.395 ms mapping/projection/two-option causal gate kernel, with a 5.582 ms median total. Component medians need not add exactly to the median of per-sample totals.

Use the 9.028 ms result for the intrinsic-four fixed-point systems fast path, including hot cryptographic binding. Use 5.582 ms only for the apples-to-apples online decision-compute comparison against finite MPC. Do not pool them, average them, or describe the difference as a speedup.

## Deterministic candidate-count frontier

| MPC evaluations | Mean MPC utility | Median latency | `CHARON - MPC` | 95% CI |
|---:|---:|---:|---:|---:|
| 4 | -0.074208 | 7.433 ms | +0.003032 | [+0.002595, +0.003468] |
| 8 | -0.074190 | 14.133 ms | +0.003014 | [+0.002573, +0.003440] |
| 16 | -0.072454 | 27.062 ms | +0.001279 | [+0.000806, +0.001736] |
| 24 | -0.072038 | 39.715 ms | +0.000862 | [+0.000416, +0.001312] |
| Full (up to 39 including hold; 38 frozen targets) | -0.069639 | 63.250 ms | -0.001536 | [-0.001999, -0.001076] |

The 4/8/16/24-evaluation points favor CHARON; the full-search endpoint favors MPC but remains inside the previously frozen -0.003 non-inferiority margin. The full endpoint reproduces Phase 11A exactly in utility and relay sequence.

## Claim boundary

**Supports:** on the evaluated hardware and frozen domain, a learned forward-pass controller offers a favorable online compute/utility trade-off and outperforms the same-authority finite MPC at an equal median decision-time budget.

**Does not support:** universal hardware-independent latency superiority, global MPC optimality, superiority over unrestricted full-search MPC, or a claim that A2 was predeclared before the original Phase-11 outcome.

## Evidence and reproduction

- Protocol: [`configs/review-a2-equal-compute-v1.json`](configs/review-a2-equal-compute-v1.json)
- Runner: [`script/audit_review_a2_equal_compute.js`](script/audit_review_a2_equal_compute.js)
- Unit tests: [`test/reviewA2EqualCompute.unit.test.js`](test/reviewA2EqualCompute.unit.test.js)
- Canonical evidence: [`evidence/review-a2-equal-compute/intrinsic-four-charon-mpc-equal-compute-canonical-01`](evidence/review-a2-equal-compute/intrinsic-four-charon-mpc-equal-compute-canonical-01)
- Figure generator: [`script/generate_review_a2_equal_compute_figure.py`](script/generate_review_a2_equal_compute_figure.py)
- Figure: [`assets/current/review_a2_equal_compute_frontier.pdf`](assets/current/review_a2_equal_compute_frontier.pdf)

Re-run the analysis with:

```powershell
npm run audit:review-a2-equal-compute -- --run --resume
```
