# V2.8.8 aggregation-operator diagnostic results

The predeclared single-seed operator diagnostic completed at
`evidence/v288-aggregation-audit/v288-aggregation-operator-pilot-01` using
diagnostic seed 301 and paired V2.8.5 initialization seed 241. It is
development evidence, not a frozen end-to-end federation result.

Every operator consumed the same local models at rounds 5, 10, 15 and 20.
No candidate was broadcast, so the comparison isolates the server operator.
Each summary contains 120 paired observations.

| Operator | Mean vs centralized | LCB95 vs centralized | Worst-cell vs centralized | Mean vs coordinate median | LCB95 vs coordinate median | Decision |
|---|---:|---:|---:|---:|---:|---|
| Coordinate median | -0.001371 | -0.001989 | -0.002346 | 0 | 0 | reference |
| Clipped FedAvg | -0.000921 | -0.001499 | -0.002032 | +0.000449 | +0.000095 | eligible |
| 20% trimmed mean | -0.001195 | -0.001766 | -0.002089 | +0.000176 | -0.000050 | fail |
| Geometric median | -0.000788 | -0.001361 | -0.002013 | +0.000582 | +0.000188 | selected |

Geometric median obtained the highest predeclared maximin selection score and
the recorded decision is
`ADVANCE_TO_V289_GEOMETRIC_MEDIAN_FEDERATED_PILOT`. The benefit was not uniform
at every individual checkpoint, so this decision authorizes only a fresh
cumulative-broadcast pilot. It does not establish geometric-median superiority
or authorize the remaining ensemble, validation, final, proof or full-system
runs.
