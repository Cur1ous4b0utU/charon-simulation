# A4-B — Weiszfeld initialization-sensitivity audit

## Status

`A4B_WEISZFELD_INITIALIZATION_SENSITIVITY_COMPLETE_RESULTS_REPORTABLE`

This is a post-review frozen-terminal-tensor sensitivity audit. It changes only the deterministic starting point of joint Weiszfeld aggregation: the canonical arithmetic mean versus a coordinate-wise median. It does not retrain SAC or federation, rerun Phase 11, alter malicious submissions or held workloads, touch protected validation/final seeds, or change the canonical arithmetic-mean initialization and its verification circuit.

## Frozen protocol

- Source tensors: development seed 1181 and held seeds 1182–1185, each containing the retained 30-worker joint actor+Q1+Q2 submissions with 62,218 parameters.
- Primary attacks: model replacement (scale 10), Normalized (scale 2), and adaptive min-max (boundary fraction 1).
- Diagnostic attack: targeted actor-bias (bias scale 4; target intrinsic action `[0.95,-0.95,0.95,-0.95]`).
- Primary corruption levels: 9/30 and 12/30 on all four held seeds.
- Development-only corruption level: 14/30 on seed 1181; excluded from confidence intervals.
- Primary aggregation comparison: arithmetic-mean-init Weiszfeld-10 versus coordinate-median-init Weiszfeld-10.
- Converged aggregation: diagnostic only, using the same stopping rule as A4.
- Pairing: identical submitted tensors, nested attackers, workload cells, and random streams across initializers.
- Inference: 20,000-replicate hierarchical paired bootstrap over four held tensor seeds and the Phase-5 workload cells.

All reported initializer effects below are `coordinate-median init − arithmetic-mean init`; negative relay-disagreement and absolute-utility-effect values favor coordinate-median initialization.

## Primary answers

### Q1 — Does coordinate-median initialization improve the 12/30 boundary?

Not materially for the three predeclared generic A4 attacks as a macro endpoint.

| 12/30 primary-attack macro endpoint | Estimate | 95% CI |
|---|---:|---:|
| Actor RMS deviation | -0.000001654 | [-0.000002524, -0.000000859] |
| Relay-selection disagreement | -0.000321 | [-0.000781, 0.000000] |
| Absolute constrained-utility effect | -0.000016 | [-0.000057, +0.000002] |
| Signed attacked-minus-clean utility | +0.000010 | [-0.000012, +0.000052] |

The actor-space difference is consistently favorable but small. The downstream relay effect is only 0.0321 percentage point and the absolute utility-effect difference is about 0.000016, both far below the frozen descriptive materiality thresholds of 0.5 percentage point and 0.003 utility. Thus arithmetic-mean initialization is not a material explanation for the generic-attack 12/30 degradation boundary.

Per attack at 12/30:

| Attack | Actor RMS delta | Relay-disagreement delta | 95% CI | Absolute utility-effect delta | 95% CI |
|---|---:|---:|---:|---:|---:|
| Model replacement | -0.000003707 | -0.000951 | [-0.002266, +0.000026] | -0.000046 | [-0.000170, +0.000008] |
| Normalized | -0.000000976 | -0.000013 | [-0.000052, 0.000000] | -0.000003 | [-0.000013, 0.000000] |
| Adaptive min-max | -0.000000279 | 0.000000 | [0.000000, 0.000000] | 0.000000 | [0.000000, 0.000000] |

### Q2 — Does initialization change the 9/30 operating point?

No downstream change is observed. Across all three primary attacks, coordinate-median initialization changes actor RMS only at approximately `10^-9` scale, while relay-selection disagreement, absolute utility effect, and signed utility effect are exactly unchanged in all evaluated held workload cells. Clean W10 constrained utility is also exactly unchanged (`0.000000`, 95% CI `[0.000000, 0.000000]`).

## Targeted actor-bias diagnostic

The optional targeted actor-bias arm exposes a narrower boundary-specific effect.

| Corruption | Actor RMS delta | Relay-disagreement delta | 95% CI | Absolute utility-effect delta | 95% CI |
|---|---:|---:|---:|---:|---:|
| 9/30 | -0.000000065 | 0.000000 | [0.000000, 0.000000] | 0.000000 | [0.000000, 0.000000] |
| 12/30 | -0.000360915 | -0.014102 | [-0.019089, -0.007643] | -0.000571 | [-0.001467, +0.000392] |

At 12/30, coordinate-median initialization significantly reduces actor deviation and relay-selection disagreement by about 1.41 percentage points. The utility-effect interval still includes zero. This mirrors the A5 finding that targeted bias, unlike the three generic attacks, can exploit the fixed ten-step trajectory near the 12/30 boundary. It is a diagnostic sensitivity result, not a basis for claiming a universal boundary shift.

## Convergence and development-only 14/30 context

Coordinate-median initialization reduces average iterations to the strict reference for model replacement, Normalized, and targeted actor-bias, but not for adaptive min-max:

| Attack / corruption | Mean-init iterations | Coordinate-init iterations | Difference |
|---|---:|---:|---:|
| Model replacement, 9/30 | 21.00 | 17.25 | -3.75 |
| Model replacement, 12/30 | 42.00 | 34.25 | -7.75 |
| Normalized, 9/30 | 22.50 | 19.00 | -3.50 |
| Normalized, 12/30 | 46.50 | 40.25 | -6.25 |
| Adaptive min-max, 9/30 | 29.75 | 32.00 | +2.25 |
| Adaptive min-max, 12/30 | 104.00 | 104.50 | +0.50 |
| Targeted actor-bias, 9/30 | 21.00 | 16.75 | -4.25 |
| Targeted actor-bias, 12/30 | 42.50 | 33.25 | -9.25 |

The single development tensor at 14/30 shows larger descriptive relay reductions for model replacement (`-0.044740`) and targeted actor-bias (`-0.106510`), no relay change for adaptive min-max, and a small Normalized change (`-0.003750`). These values are development-only and must not be presented as held statistical evidence.

## Interpretation and claim boundary

The defensible conclusion is:

> For model replacement, Normalized, and adaptive min-max poisoning, replacing arithmetic-mean initialization with a coordinate-wise median does not materially change the Weiszfeld-10 downstream operating point at 9/30 or the empirical degradation boundary at 12/30. A targeted actor-bias diagnostic shows a boundary-specific reduction in relay-choice disagreement at 12/30, indicating that robust initialization can mitigate this named fixed-iteration attack surface without establishing a general boundary shift.

The canonical implementation remains arithmetic-mean-init Weiszfeld-10. Moving production to coordinate-median initialization would require a separately specified initialization challenge/circuit migration and is not authorized by this sensitivity result.

## Evidence and reproduction

- Frozen protocol: `configs/review-a4b-weiszfeld-initialization-v1.json`
- Implementation: `script/audit_review_a4b_weiszfeld_initialization.js`
- Evidence gate: `evidence/review-a4b-weiszfeld-initialization/intrinsic-four-weiszfeld-initializer-sensitivity-01/gate.json`
- Exact held intervals: `evidence/review-a4b-weiszfeld-initialization/intrinsic-four-weiszfeld-initializer-sensitivity-01/held-bootstrap-contrasts.csv`
- Model-space paired rows: `evidence/review-a4b-weiszfeld-initialization/intrinsic-four-weiszfeld-initializer-sensitivity-01/initializer-model-contrasts.csv`
- Downstream paired rows: `evidence/review-a4b-weiszfeld-initialization/intrinsic-four-weiszfeld-initializer-sensitivity-01/initializer-policy-contrasts.csv`
- Clean-retention rows: `evidence/review-a4b-weiszfeld-initialization/intrinsic-four-weiszfeld-initializer-sensitivity-01/initializer-clean-contrasts.csv`
- Full provenance manifest: `evidence/review-a4b-weiszfeld-initialization/intrinsic-four-weiszfeld-initializer-sensitivity-01/intrinsic-four-weiszfeld-initializer-sensitivity-01_manifest.json`

Reproduction command:

```powershell
node script/audit_review_a4b_weiszfeld_initialization.js `
  --run `
  --run-id <fresh-run-id>
```
