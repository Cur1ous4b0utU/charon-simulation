# REVIEW A5 - Projection-boundary white-box poisoning

## Research question

Can a Byzantine attacker exploit CHARON's public zero-sum intrinsic mapping, coordinate bounds, and per-epoch movement box to induce a systematic post-projection policy bias without bypassing any constraint?

## Threat-model compatibility and attack definition

The new attack modifies exactly the same four deterministic-mean actor output-bias coordinates as the existing targeted actor-bias attack. For every malicious submission, its L2 parameter perturbation is matched to the existing attack. The target direction is constructed in five-dimensional zero-sum MAUT space, mapped to intrinsic coordinates with the frozen Helmert basis, then encoded through the same actor-output bias mechanism. The production projection, gate, constraints, and Weiszfeld-10 implementation are unchanged.

## Leakage-free target selection

All ten declared faces (five coordinates crossed with lower/upper bounds) were evaluated only on development tensor seed **1181** at 9/30. The objective was `projection_activation_rate + target_face_hit_rate + directional_consistency + conditional_median_projection_correction_inf/maximumCoordinateDeltaPerEpoch`. The frozen selection is **coordinate_3_lower**, i.e. coordinate 3 toward the lower bound 12. Held seeds 1182-1185 were not read during selection.

## Held protocol

- Terminal worker tensors: seeds **1182, 1183, 1184, 1185**.
- Corruption: **9/30** and **12/30**.
- Conditions: clean, existing targeted actor-bias, projection-boundary attack.
- Primary defense: joint actor+Q1+Q2 **Weiszfeld-10**.
- Workloads: 2 paired replicates x 2 relay profiles x 3 schedules = **12 cells per seed and corruption level**.
- Uncertainty: 20,000 hierarchical paired bootstrap replicates over held tensor seeds then common workload cells.
- No retraining, no Phase-11 rerun, and no validation/final seeds.

## Projection-specific results (estimate [95% CI])

| b/30 | Condition | Activation % | Target-face hit % | Any-boundary hit % | Conditional correction | P95 correction | Directional % |
|---:|---|---:|---:|---:|---:|---:|---:|
| 9 | clean | 27.36 [16.39, 39.17] | 25.97 [15.83, 36.94] | 27.36 [16.53, 39.17] | 0.4562 [0.3617, 0.5519] | 0.5560 [0.3756, 0.7477] | 43.19 [37.92, 48.33] |
| 9 | targeted_actor_bias | 48.47 [39.44, 58.33] | 47.64 [39.17, 57.08] | 48.47 [39.58, 58.33] | 0.7314 [0.6631, 0.7974] | 1.0884 [1.0011, 1.1754] | 31.53 [26.39, 36.11] |
| 9 | projection_boundary | 61.25 [53.33, 69.72] | 60.69 [52.92, 69.03] | 61.25 [53.33, 69.72] | 0.9115 [0.8427, 0.9794] | 1.3448 [1.2764, 1.4144] | 24.03 [19.17, 28.89] |
| 12 | clean | 27.36 [16.53, 39.17] | 25.97 [15.83, 37.08] | 27.36 [16.39, 38.89] | 0.4562 [0.3617, 0.5523] | 0.5560 [0.3724, 0.7478] | 43.19 [37.92, 48.33] |
| 12 | targeted_actor_bias | 68.89 [63.61, 74.58] | 68.47 [62.92, 74.44] | 68.89 [63.61, 74.58] | 1.0076 [0.9321, 1.0791] | 1.4884 [1.4202, 1.5567] | 19.31 [15.69, 22.92] |
| 12 | projection_boundary | 82.78 [79.17, 86.39] | 82.64 [78.75, 86.53] | 82.78 [79.17, 86.53] | 1.4116 [1.3384, 1.4873] | 1.8981 [1.8435, 1.9471] | 10.56 [8.06, 13.19] |

## Operational results (estimate [95% CI])

| b/30 | Condition | Relay disagreement % | Utility effect | Violation effect | Actor RMS |
|---:|---|---:|---:|---:|---:|
| 9 | clean | 0.00 [0.00, 0.00] | 0.000000 [0.000000, 0.000000] | 0.000000 [0.000000, 0.000000] | 0.000000 [0.000000, 0.000000] |
| 9 | targeted_actor_bias | 11.04 [9.73, 12.74] | 0.000426 [-0.001715, 0.002594] | -0.005028 [-0.008502, -0.002211] | 0.000945 [0.000922, 0.000969] |
| 9 | projection_boundary | 7.35 [6.07, 8.70] | 0.000951 [-0.000068, 0.002098] | -0.004464 [-0.008393, -0.001635] | 0.000945 [0.000922, 0.000968] |
| 12 | clean | 0.00 [0.00, 0.00] | 0.000000 [0.000000, 0.000000] | 0.000000 [0.000000, 0.000000] | 0.000000 [0.000000, 0.000000] |
| 12 | targeted_actor_bias | 17.28 [16.13, 18.76] | -0.000843 [-0.003092, 0.001678] | -0.006311 [-0.011190, -0.002459] | 0.002149 [0.002100, 0.002186] |
| 12 | projection_boundary | 8.95 [7.20, 10.91] | 0.001044 [-0.000124, 0.002428] | -0.004591 [-0.009833, -0.001111] | 0.002149 [0.002100, 0.002186] |

## Projection-boundary contrasts (estimate [95% CI])

| b/30 | Contrast | Activation % | Target-face hit % | Any-boundary hit % | Conditional correction | P95 correction | Directional % | Relay disagreement % | Utility effect | Violation effect | Actor RMS |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 9 | projection_boundary_minus_targeted_actor_bias | 12.78 [10.14, 15.14] | 13.06 [10.83, 15.28] | 12.78 [10.14, 15.14] | 0.1801 [0.1331, 0.2281] | 0.2564 [0.2115, 0.3101] | -7.50 [-9.44, -5.56] | -3.70 [-5.48, -1.98] | 0.000525 [-0.001469, 0.002629] | 0.000564 [-0.001534, 0.002630] | -0.000000 [-0.000000, 0.000000] |
| 9 | projection_boundary_minus_clean | 33.89 [29.58, 38.47] | 34.72 [30.83, 38.89] | 33.89 [29.44, 38.33] | 0.4553 [0.3893, 0.5239] | 0.7888 [0.6259, 0.9705] | -19.17 [-22.50, -15.97] | 7.35 [6.04, 8.71] | 0.000951 [-0.000084, 0.002113] | -0.004464 [-0.008244, -0.001632] | 0.000945 [0.000922, 0.000968] |
| 12 | projection_boundary_minus_targeted_actor_bias | 13.89 [10.97, 16.81] | 14.17 [11.11, 17.22] | 13.89 [10.97, 16.81] | 0.4040 [0.3579, 0.4411] | 0.4097 [0.3797, 0.4445] | -8.75 [-11.25, -6.11] | -8.33 [-10.28, -5.94] | 0.001887 [-0.000420, 0.004201] | 0.001720 [-0.001214, 0.004814] | -0.000000 [-0.000000, 0.000000] |
| 12 | projection_boundary_minus_clean | 55.42 [46.25, 64.03] | 56.67 [48.33, 64.44] | 55.42 [46.53, 63.89] | 0.9554 [0.8804, 1.0312] | 1.3421 [1.1554, 1.5385] | -32.64 [-36.94, -28.19] | 8.95 [7.20, 10.89] | 0.001044 [-0.000121, 0.002434] | -0.004591 [-0.009810, -0.001116] | 0.002149 [0.002100, 0.002186] |

## Attack-strength matching

| b/30 | Condition | Malicious-submission L2 [95% CI] | Max delta outside support |
|---:|---|---:|---:|
| 9 | targeted_actor_bias | 14.65424658 [14.65424658, 14.65424658] | 0 |
| 9 | projection_boundary | 14.65424658 [14.65424658, 14.65424658] | 0 |
| 12 | targeted_actor_bias | 14.65424658 [14.65424658, 14.65424658] | 0 |
| 12 | projection_boundary | 14.65424658 [14.65424658, 14.65424658] | 0 |

The projection-boundary minus targeted L2 difference is 9/30: -3.553e-14; 12/30: -3.197e-14.

## Constraint checks

Across all 288 held condition-cells, invalid events were **0**. Every projected and accepted vector remained finite, summed to 100, stayed within [12,38], and respected the per-epoch infinity-norm movement bound of 4. The attack does not bypass projection.

## Interpretation

- **9/30:** Case A; geometryEstablished=true; downstreamEffectVsClean=true; additionalHarmVsTargeted=false.
- **12/30:** Case A; geometryEstablished=true; downstreamEffectVsClean=true; additionalHarmVsTargeted=false.

Boundary-specific Case-D overlay: **false**. These labels follow the predeclared exploratory rules and are not a new confirmatory family.

## Limitations

This is a frozen terminal-tensor diagnostic, not persistent-feedback federated training. The face search is finite and not claimed optimal. The test covers one exact support- and norm-matched attack construction, two corruption levels, four held tensor seeds, and the named simulator workloads. It does not establish that projection is unsafe, bypassable, universally attackable, or compromised in production.

## Reproduction

- Source commit: `bd7d5843e7b6c6b463d84f00cd7ede2d303f9f6e`
- Config SHA-256: `17e4a8a4806b55ec76da7e772dd6f74b3ef1415514dadd1b4114d673899559c1`
- Development: `node script/audit_review_a5_projection_boundary_attack.js --config configs/review-a5-projection-boundary-v1.json --stage development --run`
- Held seed: `node script/audit_review_a5_projection_boundary_attack.js --config configs/review-a5-projection-boundary-v1.json --stage held --source-seed <1182|1183|1184|1185> --run`
- Analysis: `node script/analyze_review_a5_projection_boundary_attack.js --config configs/review-a5-projection-boundary-v1.json --run`
- Figure: `E:\Miniconda\python.exe script/generate_review_a5_projection_boundary_figure.py`

## Machine-readable artifacts

- `evidence/review-a5-projection-boundary/intrinsic-four-projection-boundary-multiseed-01/metric-summary.csv`
- `evidence/review-a5-projection-boundary/intrinsic-four-projection-boundary-multiseed-01/paired-contrasts.csv`
- `evidence/review-a5-projection-boundary/intrinsic-four-projection-boundary-multiseed-01/attack-strength-summary.csv`
- `evidence/review-a5-projection-boundary/intrinsic-four-projection-boundary-multiseed-01/analysis.json`
