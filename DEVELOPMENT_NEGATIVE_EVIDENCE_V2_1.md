# Protocol V2.1 Negative Development Evidence

Status: retained negative development evidence; **not** final-test evidence.  
Training seeds: 1--20. Development workload seeds: 21--40.  
Final-test seeds 41--60 and the load sweep were not run.

The immutable raw evaluation is under
`evidence/scenario1-v21/scenario1-v21-development-reevaluation-01`. The derived
`analysis/analysis.json` SHA-256 is
`d1d92b78672f5648797e91471d6aed5c88305ab2402fec2b9d3c1836425f57c4`.
The frozen training bundle SHA-256 is
`808a21c8d4d10b7f4955cae9fdf1e98e9b99dd0eabdd69d8bd75d36fb1a6592c`.

## Development result

CHARON underperformed tuned ACHERON and the causal constrained oracle in every
cell. All two-way cluster-bootstrap confidence intervals excluded zero.

| Cell | CHARON minus ACHERON | CHARON minus constrained oracle |
|---|---:|---:|
| nominal | -0.018201 | -0.008224 |
| latency | -0.018508 | -0.008275 |
| capacity | -0.018867 | -0.008718 |
| reliability | -0.022714 | -0.012277 |
| cost | -0.019198 | -0.008491 |
| eligibility | -0.018457 | -0.008148 |
| simulated security | -0.018019 | -0.007995 |

High conditional recovery rates do not establish self-healing because
post-shift regret remained positive in every disturbance. The V2.1 curriculum
reduced reliability regret from 11.552 to 8.907 and capacity regret from 5.588
to 5.348, but other cells were unchanged or worse.

Action-response evidence diagnosed a controller limitation rather than another
curriculum mismatch. The five-action controller could only increase a MAUT
coordinate. It had no inverse or hold action, saturated a boundary on roughly
61--67% of decisions, and did not make the registered regime-relevant action
dominant in most cells.

## Advancement decision

V2.1 does not advance to final lock. Protocol V2.2 preserves the 15-dimensional
causal state, seed firewall, independent curriculum, and evaluation endpoints,
but replaces the one-sided action space with signed updates plus hold, masks
infeasible boundary actions, and assigns credit only after activation.

