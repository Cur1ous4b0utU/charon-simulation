# Review A5 - Truncation-aware Weiszfeld attack

## Status

`A5_TAWA_MULTI_SEED_CONFIRMATION_COMPLETE_RESULTS_REPORTABLE`

The reviewer concern is substantively addressed for a narrow frozen-terminal-tensor scope. A bounded white-box attack can exploit the public fixed ten-step Weiszfeld schedule near the empirical corruption boundary, but the effect is not present at the paper's 9/30 operating point. This is not a persistent-feedback or universal Byzantine-robustness result.

## Frozen protocol

- No SAC or federated retraining.
- Exact retained intrinsic-four terminal tensors: one development tensor (seed 1181) plus held tensors 1182-1185.
- Joint actor+Q1+Q2 aggregation over 62,218 parameters.
- Corruption: 9/30 and 12/30 for the held confirmation; a triggered 14/30 development extension.
- Aggregation endpoints: Weiszfeld-10, Weiszfeld-25, Weiszfeld-50, and converged Weiszfeld.
- The same malicious submissions are reused at every iteration endpoint.
- Attack search sees only worker tensors and the deterministic aggregation trajectory. It never sees held-workload utility.

The truncation-aware attack (TAWA) searches three fixed directions and five fixed radius fractions. Its tensor-only objective is

```text
actor_RMS(attacked_W10, clean_W10)
  - actor_RMS(attacked_W50, clean_W50).
```

For each seed and corruption level, the norm envelope is derived from the already-declared targeted actor-bias attack (`biasScale=4`, residual target `[0.95,-0.95,0.95,-0.95]`). If `mu_H` is the honest-worker mean, the envelope `B` is the maximum L2 radius about `mu_H` among those reference malicious submissions. Every colluding TAWA tensor is `mu_H + alpha*v`, with `alpha` restricted to the frozen grid in `[0,B]`. Thus TAWA does not receive a larger radial submission envelope than the matched targeted control.

## Held-seed confirmation

Development seed 1181 is excluded from all intervals below. Confidence intervals use 20,000 hierarchical paired bootstrap replicates over four held tensor seeds and their common evaluation cells.

| Byzantine workers | Endpoint: W10 minus converged | Estimate | 95% CI | Interpretation |
|---:|---|---:|---:|---|
| 9/30 | Actor RMS truncation gap | 0.000000066 | [0.000000063, 0.000000071] | Numerically nonzero but far below the frozen materiality threshold |
| 9/30 | Relay-disagreement reduction | 0.000000 | [0.000000, 0.000000] | No downstream truncation effect |
| 9/30 | Absolute utility-effect reduction | 0.000000 | [0.000000, 0.000000] | No downstream truncation effect |
| 12/30 | Actor RMS truncation gap | 0.000362 | [0.000354, 0.000371] | Clear model-space recovery after iteration 10 |
| 12/30 | Relay-disagreement reduction | 0.014349 | [0.007747, 0.019349] | Clear downstream recovery: about 1.43 percentage points |
| 12/30 | Absolute utility-effect reduction | 0.000475 | [-0.000516, 0.001391] | Not statistically separated from zero |

At 12/30, the mean relay disagreement falls from `0.173125` under Weiszfeld-10 to `0.158776` at convergence. The attack therefore demonstrates a fixed-iteration attack surface for provider-choice behavior, but the constrained-utility recovery is inconclusive.

## Controls and 14/30 extension

Across held seeds at 12/30:

| Attack | Actor RMS W10 | Actor RMS converged | Relay W10 | Relay converged | Relay reduction |
|---|---:|---:|---:|---:|---:|
| Model replacement | 0.000182 | 0.000178 | 0.035234 | 0.034284 | 0.000951 |
| Targeted actor-bias | 0.002149 | 0.001788 | 0.172826 | 0.158724 | 0.014102 |
| TAWA | 0.002152 | 0.001789 | 0.173125 | 0.158776 | 0.014349 |

TAWA is much more truncation-sensitive than model replacement, but it does **not** materially amplify the already-strong matched targeted actor-bias control. The search usually selects the targeted output-bias direction at the full frozen radius. The defensible interpretation is therefore that a CHARON-specific targeted direction exposes fixed-10 sensitivity at 12/30, not that the low-dimensional optimizer discovered an attack strictly stronger than all existing targeted attacks.

The predeclared 14/30 development extension also triggers strongly: actor RMS recovery is `0.015891`, relay disagreement falls by `0.106667`, and absolute utility effect falls by `0.037713`. This single development-tensor boundary result is descriptive and is not included in the held-seed confidence intervals.

## Decision and claim boundary

The held-seed conclusion is:

```text
TAWA_FIXED10_TRUNCATION_EFFECT_CONFIRMED_AT_12_OF_30
```

Allowed claim:

> Under a bounded white-box terminal-tensor attack, the deterministic ten-step Weiszfeld endpoint is indistinguishable from convergence at 9/30, but at 12/30 it exhibits a reproducible provider-choice truncation effect that diminishes with further iterations.

Do not claim:

- that 9/30 robustness is invalidated;
- that constrained utility significantly recovers at 12/30;
- that TAWA is an optimal or universally stronger attack;
- that persistent multi-round feedback was evaluated;
- that deterministic or optimistic verification is insecure in general.

## Evidence and reproduction

- Pilot config: `configs/review-a5-truncation-aware-attack-v1.json`
- Triggered 14/30 config: `configs/review-a5-truncation-aware-attack-extension-v1.json`
- Held confirmation config: `configs/review-a5-truncation-aware-attack-confirmation-v1.json`
- Attack/evaluation script: `script/audit_review_a5_truncation_aware_attack.js`
- Multiseed analysis: `script/analyze_review_a5_truncation_confirmation.js`
- Unit tests: `test/reviewA5TruncationAware.unit.test.js`
- Development pilot: `evidence/review-a5-truncation-aware-attack/intrinsic-four-tawa-terminal-pilot-01`
- 14/30 extension: `evidence/review-a5-truncation-aware-attack/intrinsic-four-tawa-terminal-extension-b14-01`
- Held analysis: `evidence/review-a5-truncation-aware-attack-confirmation/intrinsic-four-tawa-multiseed-confirmation-01`

No Phase-11 run, protected validation/final seed, public deployment, or training artifact was modified.
