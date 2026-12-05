# Q1 review closure: C5, B7, E9, and G2

Date: 2026-09-14

This report records post-processing of already-frozen evidence. No model was
retrained and no transaction was submitted for these four items.

## Status summary

| Item | Status | What is closed | Remaining boundary |
|---|---|---|---|
| C5 | `CLOSED_FOR_HELD_PROTOCOL` | 95% hierarchical-bootstrap intervals for all seven aggregation operators under the held-seed Phase-5 endpoint | Does not establish a universal ranking of robust aggregators |
| B7 | `CLOSED_WITH_INTERPRETATION_BOUNDARY` | Exact 4/8/14-private-round definitions, operator intervals, and paired regime contrasts | The three points must not be described as a monotonic Non-IID trend |
| E9 | `CLOSED_FOR_POSTPROCESSING_ECONOMICS` | Normal versus valid-challenge gas, expected-dispute-rate and gas-price sensitivities, and an explicitly conditional challenger break-even equation | Does not calibrate a permissionless production market, censorship model, or mainnet fee forecast |
| G2 | `CLOSED_FOR_AVAILABLE_HELD_PROTOCOL` | One uncertainty-rich replacement figure combining the held attack/operator matrix, seven-operator intervals, and discrete Non-IID points with CIs | The held matrix is 3 attacks x 7 operators, not a fabricated 7 x 7 matrix |

## C5 — seven aggregation operators with uncertainty

Protocol: held seeds 1182--1185, three potent attacks, Byzantine levels
3/6/9 of 30, primary joint actor+Q1+Q2 aggregation, and 20,000
hierarchical paired-bootstrap replicates. The primary endpoint is macro mean
relay-selection disagreement; lower is favorable.

| Operator | Mean disagreement (fraction) | 95% CI |
|---|---:|---:|
| FedAvg | 0.040833 | [0.031762, 0.051035] |
| Weiszfeld-10 | 0.016668 | [0.009013, 0.026484] |
| Coordinate median | 0.019028 | [0.011114, 0.029495] |
| Trimmed mean 20% | 0.026745 | [0.018808, 0.036410] |
| Krum | 0.043780 | [0.020266, 0.061822] |
| Multi-Krum | 0.017264 | [0.012283, 0.022361] |
| Median-L2-clipped FedAvg | 0.029073 | [0.021348, 0.038238] |

The paired Weiszfeld-10 minus Multi-Krum contrast is -0.000596, with 95%
CI [-0.005071, 0.005421]. Their difference is therefore inconclusive under
this protocol. The operator intervals should accompany Table XI; point
estimates alone are no longer the canonical presentation.

Evidence:

- `evidence/review-phase5-robust-aggregation-confirmation/review-c5-seven-operator-ci-01/`
- `assets/current/q1_aggregation_operator_ci.csv`

Allowed statement: the held protocol estimates lower disagreement for
Weiszfeld-10 and Multi-Krum than the FedAvg point estimate, while their direct
paired difference is inconclusive.

Disallowed statement: Weiszfeld-10 is universally or significantly best
among all seven operators.

## B7 — exact Non-IID definition and uncertainty

The term **private Non-IID round** has an implementation-specific meaning. In
such a round, worker `i` trains on its fixed heterogeneous workload cell
`i mod 6`. The six cells are the Cartesian product of three schedule families
(`persistent_blocks`, `alternating_blocks`, `random_persistent`) and two relay
profiles (`trace_grounded`, `pareto_stress`). In a shared-coverage round, all
30 workers receive the same schedule/profile cell, with the shared cell
cycling through those six cells. Here, "private" does not mean differential
privacy, secure aggregation, or a formal privacy guarantee.

Exact private-round indices out of 20 federation rounds:

- Low, 4/20: 1, 7, 13, 19.
- Current, 8/20: 1, 4, 7, 10, 13, 16, 19, 20.
- High, 14/20: 1, 2, 4, 5, 7, 8, 10, 11, 13, 14, 16, 17, 19, 20.

The same held seeds 1182--1185 are paired across all three regimes. The
endpoint and 20,000-replicate hierarchical bootstrap match C5.

| Private rounds | FedAvg | Weiszfeld-10 | Multi-Krum |
|---:|---:|---:|---:|
| 4/20 | 0.038623 [0.028708, 0.047118] | 0.018566 [0.011296, 0.026450] | 0.024731 [0.019583, 0.030045] |
| 8/20 | 0.040833 [0.031732, 0.051062] | 0.016668 [0.008997, 0.026259] | 0.017264 [0.012354, 0.022364] |
| 14/20 | 0.036314 [0.030365, 0.041603] | 0.012017 [0.009005, 0.015101] | 0.018720 [0.014316, 0.023995] |

Paired low-minus-current and high-minus-current contrasts:

| Operator | 4/20 minus 8/20 | 14/20 minus 8/20 |
|---|---:|---:|
| FedAvg | -0.002211 [-0.010182, 0.006535] | -0.004520 [-0.011855, 0.001146] |
| Weiszfeld-10 | +0.001898 [-0.012169, 0.012510] | -0.004651 [-0.012122, 0.000786] |
| Multi-Krum | +0.007467 [0.002242, 0.012121] | +0.001455 [-0.001929, 0.004612] |

Only the Multi-Krum low-minus-current contrast excludes zero. The three
regimes are not a monotonic dose-response experiment, and the observed point
sequence must not be described as monotonic improvement or degradation.

Evidence:

- `evidence/review-phase5-noniid-sensitivity/review-b7-noniid-ci-definition-01/`
- `configs/review-phase5-noniid-sensitivity-v1.json`
- `assets/current/q1_noniid_sensitivity_ci.csv`

## E9 — optimistic-dispute economics post-processing

Source: the completed intrinsic-four Base Sepolia geometric-median public run.
The normal lifecycle is proposal plus finalization. A challenged lifecycle is
the same normal lifecycle plus one observed valid challenge transaction and
its valid resolution. Deployment gas is excluded.

| Lifecycle | Marginal challenge gas | Total gas | Ratio to normal |
|---|---:|---:|---:|
| Normal proposal + finalization | 0 | 886,442 | 1.000x |
| One valid initialization challenge | 334,478 | 1,220,920 | 1.377x |
| One valid distance challenge | 356,930 | 1,243,372 | 1.403x |
| One valid inverse challenge | 323,436 | 1,209,878 | 1.365x |
| One valid coordinate challenge | 359,104 | 1,245,546 | 1.405x |
| One valid challenge of each class, diagnostic bundle | 1,373,948 | 2,260,390 | 2.550x |
| Actual 12-challenge measurement campaign | 4,121,844 | 5,008,286 | 5.650x |

The equal-class average marginal valid-challenge cost is 343,487 gas. Under
an at-most-one-valid-dispute model with total dispute probability `p`,

```text
E[G] = 886,442 + p x 343,487.
Expected overhead (%) = 38.749 x p, for p in [0, 1].
```

The corresponding expected overhead is 0.387% at `p=1%`, 1.937% at `p=5%`,
3.875% at `p=10%`, and 9.687% at `p=25%`. At 1/10/30 gwei, the normal path
costs 0.000886442/0.00886442/0.02659326 ETH; the equal-class one-valid-
challenge lifecycle costs 0.001229929/0.01229929/0.03689787 ETH.

Under the deliberately narrow binary-payoff model in which the challenger
pays only its challenge transaction, receives `+B` net on an invalid proposal,
loses `B` on an honest proposal, and `B=0.01 ETH`, break-even requires

```text
q_invalid >= (1 + C_challenge / B) / 2.
```

Using the measured mean challenge-transaction gas, this threshold is about
50.36% at 1 gwei, 53.55% at 10 gwei, and 60.66% at 30 gwei. These values are
conditional arithmetic, not a calibrated production equilibrium. They omit
timeout/censorship risk, capital and opportunity cost, invalid-proof detection
probability, and mainnet fee uncertainty. The public campaign used one signer
for both roles, so it is not evidence of a permissionless challenger market.

Evidence:

- `evidence/review-e9-dispute-economics/intrinsic-four-dispute-economics-postprocessing-01/`
- `assets/current/q1_dispute_economics_table.md`

## G2 — uncertainty-rich visualization

Recommended replacement for the old low-density aggregation figure:

- `assets/current/q1_aggregation_noniid_uncertainty.pdf`
- `assets/current/q1_aggregation_noniid_uncertainty.png`
- Source script: `script/generate_review_g2_aggregation_figure.py`
- Source data: `assets/current/q1_attack_operator_b9.csv`,
  `assets/current/q1_aggregation_operator_ci.csv`, and
  `assets/current/q1_noniid_sensitivity_ci.csv`.

Panel (a) is the complete held matrix that actually exists: three attacks by
seven operators at 9/30 Byzantine workers. Panel (b) reports the all-operator
macro endpoint with CIs. Panel (c) shows the 4/8/14-private-round sensitivity
as three discrete point estimates with CIs and no connecting trend lines. It
is methodologically preferable to a visually denser but
unsupported 7-by-7 matrix.

Suggested caption: "Held-seed aggregation uncertainty. (a) Relay-selection
disagreement at 9/30 Byzantine workers for three attacks and seven aggregation
operators; symbols denote paired 95% bootstrap contrasts against FedAvg.
(b) Macro disagreement over the three attacks and corruption levels 3/6/9.
(c) Sensitivity to 4/8/14 private Non-IID rounds. Points are held-seed means
and error bars are 95% hierarchical-bootstrap intervals over seeds
1182--1185; lower is favorable."

## Reproduction commands

```powershell
node script/analyze_review_phase5_confirmation.js --run --run-id review-c5-seven-operator-ci-01
node script/analyze_review_phase5_noniid_sensitivity.js --run --run-id review-b7-noniid-ci-definition-01
node script/analyze_review_e9_dispute_economics.js --run --run-id intrinsic-four-dispute-economics-postprocessing-01
node script/analyze_review_c5_operator_matrix.js --run --run-id held-aggregation-uncertainty-postprocessing-01
E:\Miniconda\python.exe script/generate_review_g2_aggregation_figure.py
```
