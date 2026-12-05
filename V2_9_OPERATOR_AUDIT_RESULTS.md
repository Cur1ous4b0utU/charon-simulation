# V2.9 paired Byzantine operator audit result

Source: `evidence/v29-byzantine-aggregation-audit/v29-byzantine-geometric-median-pilot-01/diagnostic-seed-341/gate.json`.

The audit completed 600 worker-round records and 1,560 paired frozen-policy evaluations without non-finite output. All nine predeclared sub-50% attack/count cells passed.

At 9/30 Byzantine workers, the one-sided paired utility LCBs versus clean geometric-median aggregation were -0.000056 for sign flip, +0.000325 for model replacement, and +0.000325 for ALIE. The worst profile/schedule mean was -0.000595. Mean parameter drift normalized by the clean update RMS was 0.297, 0.360, and 0.352 respectively, below the predeclared 0.5 bound.

At the 15/30 boundary, normalized parameter drift increased to 0.875, 4.705, and 1.066. Positive or near-zero utility deltas at this boundary do not establish robustness: the task metric is locally insensitive to some parameter displacement, and exact 50% Byzantine participation is outside the strict geometric-median breakdown guarantee.

Decision: `ADVANCE_TO_V291_END_TO_END_BYZANTINE_FEDERATION_PILOT`.

This is operator-level evidence only. Attack outputs were not broadcast and did not affect subsequent rounds. V2.9.1 therefore tests feedback-aware poisoning before any robustness, self-healing, validation, final, or cryptographic claim is opened.
