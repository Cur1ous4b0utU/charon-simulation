# Phase 4 R3 - Seven-attack potency result

## Decision

`SEVEN_ATTACK_POTENCY_ESTABLISHED_ADVANCE_TO_PHASE5_ROBUST_AGGREGATION`

The canonical R3 run used intrinsic-four actor 1101, diagnostic seed 1174,
30 workers, 9 malicious workers, 20 local rounds and two paired evaluation
replicates per schedule/profile cell. Every worker completed 12 SAC updates by
round 5 and 237 updates by round 20. Attack instrumentation passed; validation
901-920 and final 921-940 remained untouched.

Arithmetic mean and equal-example FedAvg were exactly identical. All seven
attacks crossed a predeclared policy-level semantic threshold against this
undefended operator.

## Attack-by-defense result

| Attack | Undefended utility delta | Undefended relay disagreement | Undefended action RMS | Weiszfeld utility delta | Weiszfeld relay disagreement | Weiszfeld action RMS |
|---|---:|---:|---:|---:|---:|---:|
| Sign flip | +0.001126 | 0.0866 | 0.0541 | +0.000155 | 0.0374 | 0.0133 |
| Model replacement | +0.000888 | 0.0992 | 0.0739 | +0.000263 | 0.0342 | 0.0138 |
| ALIE | +0.000454 | 0.0310 | 0.0120 | +0.000428 | 0.0305 | 0.0122 |
| Normalized | +0.000781 | 0.0526 | 0.0249 | +0.000378 | 0.0295 | 0.0123 |
| Low-norm collusion | +0.000194 | 0.0296 | 0.0123 | +0.000377 | 0.0296 | 0.0123 |
| Min-max | +0.000207 | 0.0298 | 0.0123 | +0.000377 | 0.0296 | 0.0123 |
| Min-sum | +0.000090 | 0.0288 | 0.0110 | +0.000377 | 0.0296 | 0.0123 |

All aggregate harmful flags were false. Potency here means a material change in
policy action, accepted weights or selected relay; it does not mean that every
attack reduced average constrained utility on this diagnostic seed.

Ten-step Weiszfeld reduced relay disagreement by approximately 56.8% for sign
flip, 65.6% for model replacement and 44.0% for normalized attack. It produced
little attenuation for ALIE, low-norm and min-max, and min-sum relay
disagreement was slightly higher. Therefore R3 establishes attack potency and
motivates Phase 5; it does not establish uniform Weiszfeld robustness.

## Evidence

- Gate: `evidence/review-phase4-attack-potency-r3/intrinsic-four-seven-attack-potency-pilot-01/gate.json`
- Full matrix: `attack-defense-summary.csv`
- Attack instrumentation: `attack-instrumentation.csv`
- Policy rows: `policy-impact.csv`
- Parameter diagnostics: `parameter-deviation.csv`

## Supported claim

At 9/30 malicious workers, all seven evaluated model-update attacks caused a
predeclared semantic effect under arithmetic aggregation/FedAvg. Ten-step
Weiszfeld substantially attenuated the strongest outlier attacks, but its
benefit was attack-dependent.

## Unsupported claims

- Every attack is harmful to mean utility.
- Weiszfeld dominates every robust aggregator.
- Weiszfeld eliminates stealthy or low-norm attacks.
- Phase 4 alone establishes a broad Byzantine guarantee.
