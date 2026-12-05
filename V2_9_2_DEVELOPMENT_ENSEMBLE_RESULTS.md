# V2.9.2 Byzantine-robustness development ensemble

Source: `evidence/scenario1-v291/v292-byzantine-robustness-gate-development-01/gate.json`.

The frozen development experiment crossed five independently trained global
actors (seeds 351--355) with five independent workload seeds (361--365), three
schedule families, and two relay profiles. Each condition therefore contains
150 paired observations. Attacked training arms used 9/30 Byzantine workers,
broadcast the poisoned geometric-median aggregate, and fed it into subsequent
federation rounds. Evaluation always used the fixed final round (round 20).

| Training condition | Mean utility delta vs. paired clean | One-sided 95% LCB | Worst profile/schedule mean | Gate |
|---|---:|---:|---:|---|
| Sign flip | -0.000023 | -0.000409 | -0.000516 | Pass |
| Model replacement | -0.000217 | -0.000558 | -0.000930 | Pass |
| ALIE | +0.000197 | -0.000137 | -0.000427 | Pass |

All three attacked arms passed the predeclared development bounds. The decision
is `ADVANCE_TO_BYZANTINE_ROBUSTNESS_VALIDATION_REVIEW`.

This is positive development evidence, not validation or final evidence. It
does not by itself establish that CHARON outperforms tuned static ACHERON under
clean operation. V2.9.3 freezes the actors, architecture, thresholds, and
comparators before a single evaluation on validation seeds 61--80. Final seeds
41--60, the proof stack, and the full-system benchmark remain locked.

