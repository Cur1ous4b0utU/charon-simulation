# V2.9.1 feedback-aware Byzantine pilot result

Source: `evidence/scenario1-v291/v291-feedback-byzantine-gate-pilot-01/gate.json`.

All four training paths completed with the exact final federation round selected. Each attacked path used 9/30 Byzantine clients, broadcast its poisoned geometric-median aggregate, and trained subsequent rounds from that aggregate. The frozen evaluation contained 30 paired observations per condition.

- Sign flip: mean utility delta -0.000203; one-sided 95% LCB -0.000686; worst cell -0.001319.
- Model replacement: mean -0.000180; LCB -0.000792; worst cell -0.001017.
- ALIE: mean +0.000230; LCB -0.000396; worst cell -0.000547.

All conditions passed the predeclared -0.005 LCB, -0.01 worst-cell, and safety-veto bounds. Decision: `ADVANCE_TO_V292_BYZANTINE_ROBUSTNESS_ENSEMBLE_REVIEW`.

This positive single-training-seed pilot does not authorize a publication robustness claim. V2.9.2 expands the paired experiment to five training seeds crossed with five fresh development workload seeds.
