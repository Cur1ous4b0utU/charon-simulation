# Revision results

Results of the additional experiments and the scripts that produce them. Run
`npm ci` first. `<evidence>` is the `evidence/` folder after extracting the
raw-evidence Release described in the main README.

| Files | Content | Command |
| --- | --- | --- |
| `matched_cells.jsonl`, `matched_summary.json` | Main comparison with one starting vector for all adaptive controllers | `node script/revision/matched_start.js --evidence <evidence>` |
| `late_intervals.json` | Intervals for the learned comparator, the hold rule, and the action-parameterization pilot | `python script/revision/late_intervals.py <evidence>` |
| `control_cells.jsonl`, `control_summary.json`, `control_intervals.json` | Movement limits, weight bounds, outage, congestion, and fee spikes | `node script/revision/control.js --evidence <evidence>`, then `python script/revision/control_tables.py` |
| `bounds.json` | Cost of the weight bounds | `node script/revision/bounds.js` |
| `attack_cells.jsonl`, `attack_summary.json`, `attack_intervals.json`, `floor_check.json` | Poisoning attacks against six aggregation rules, and the effect of the distance floor on stored aggregates | `node script/revision/attacks.js --evidence <evidence>`, then `python script/revision/attack_tables.py` |
| `collusion.json` | Reach of colluding workers before and after the distance floor | `node script/revision/collusion.js` |
| `aggregation_cost.json` | Aggregation time against workers and parameters | `node script/revision/aggregation_cost.js` |
| `persistent_floor.json` | Persistent poisoning after retraining Weiszfeld-10 with the distance floor (Figure 10, white-box table) | Train with `--run-id floor`, evaluate each condition of the main configuration with `--training-run-id floor --run-id floor-<condition>` and the projection-boundary configuration with `--run-id floor`, then `python script/revision/persistent_floor.py <evidence>` |
| `trace_sensitivity.json` | Effect of the neutral values used for missing trace attributes | `node script/revision/trace_sensitivity.js` |
| `stats.json` | Variation across seeds and operational endpoints | `node script/revision/stats.js <evidence>` |
| `binding_faults.json` | Route-binding fault classes | `node script/revision/binding_test.js` |
| `registry_gas.json` | Gas of concurrent disputes | `node script/revision/registry_test.js` |
| `circuit.json` | Cost of the inverse-weight circuit | `node script/revision/circuit.js` |

The retraining for `persistent_floor.json` ran on an Apple M1 with Node.js 26, while
the other campaigns ran on x64 with Node.js 20. Floating-point differences between
hosts change trained actors, so compare each condition only with the clean run of
the same host. Clean FedAvg gives -0.0097 on the former and -0.0089 on the latter.
The `distances` block summarizes worker distances logged during that retraining.

Confidence intervals reported in the paper use a crossed bootstrap: each
replicate draws one set of actors and one set of workloads, and applies the
same workloads to every drawn actor. They are in the `*_intervals.json` files
and `matched_summary.json`. In the other summaries, the intervals of comparisons
with trained actors come from an earlier bootstrap that drew workloads
separately for each actor. They are too narrow and are kept only for reference.

`contracts/GeometricMedianFraudProofRegistry.sol` now accepts several challenges
at once. The public-testnet records were made with the earlier version, which
is in commit `c353715`; use that commit to rerun
`script/collect_geometric_median_testnet_evidence.js` or
`script/run_geometric_median_fraud_benchmark.js`.
