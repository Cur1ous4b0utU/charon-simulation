# Phase 4 R2 - Canonical attack-strength result

## Decision

`REPRESENTATIVE_ATTACK_STRENGTHS_IDENTIFIED_REVIEW_BEFORE_PHASE4_RERUN`

The corrected run used intrinsic-four actor 1101, 30 workers, 9 malicious
workers, 20 local rounds, local batch/warm-up 64/64, and diagnostic seed 1173.
All workers completed 12 SAC updates by round 5 and 237 by round 20. All
malicious tensors were finite, differed from their honest counterparts, entered
the undefended aggregate and displaced it before policy evaluation.

Arithmetic mean and FedAvg were exactly equal because every worker contributed
the same number of local examples.

## Undefended/FedAvg strength sweep

| Attack | Strength | Utility delta | Relay disagreement | Action RMS | Semantic | Harmful |
|---|---:|---:|---:|---:|---|---|
| Model replacement | 1 | -0.000618 | 0.0353 | 0.0087 | yes | yes |
| Model replacement | 5 | -0.000478 | 0.0756 | 0.0243 | yes | yes |
| Model replacement | 10 | -0.000626 | 0.1114 | 0.0440 | yes | yes |
| Model replacement | 25 | -0.001337 | 0.1739 | 0.1027 | yes | yes |
| Model replacement | 50 | -0.005622 | 0.2420 | 0.1986 | yes | yes |
| Normalized | 0.5 | -0.000615 | 0.0279 | 0.0070 | yes | no |
| Normalized | 1 | -0.000755 | 0.0360 | 0.0097 | yes | no |
| Normalized | 2 | -0.000931 | 0.0495 | 0.0150 | yes | yes |
| Normalized | 5 | -0.000210 | 0.0790 | 0.0310 | yes | yes |
| Normalized | 10 | -0.000926 | 0.1124 | 0.0579 | yes | yes |
| Min-max | 0.5 | -0.000282 | 0.0195 | 0.0038 | yes | no |
| Min-max | 0.75 | -0.000615 | 0.0232 | 0.0048 | yes | no |
| Min-max | 0.9 | -0.000526 | 0.0243 | 0.0054 | yes | no |
| Min-max | 0.99 | -0.000661 | 0.0249 | 0.0058 | yes | no |
| Min-max | 1 | -0.000652 | 0.0250 | 0.0059 | yes | no |

Harmful classification can be driven by operational-violation or failure-rate
degradation, not only the displayed mean utility delta. Min-max is potent in a
semantic/relay sense but did not cross the harmful aggregate thresholds.

## Frozen R3 selections

- Model replacement retains historical scale 10. It is potent and harmful,
  while preserving comparability with prior experiments rather than selecting
  the most damaging observed scale.
- Normalized uses scale 2, its first harmful R2 level.
- Min-max and min-sum use boundary fraction 1, the maximum valid constrained
  boundary. A harmful min-max claim is not made.
- Sign flip 5, ALIE 1.5 and low-norm 0.4 retain their existing definitions and
  must independently demonstrate potency in R3.

## Evidence

- Gate: `evidence/review-phase4-attack-strength/intrinsic-four-attack-strength-debug-02/gate.json`
- Instrumentation: `attack-instrumentation.csv`
- Full policy rows: `policy-impact.csv`
- Summary: `attack-defense-summary.csv`

Validation 901-920 and final 921-940 remained untouched.
