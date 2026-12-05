# Review B5 — centralized SAC training-stability audit

Updated: 2026-09-14  
Status: `COMPLETE`, `CANONICAL_SUPPLEMENT`, `DESCRIPTIVE_STABILITY_ONLY`  
Decision: `B5_RETAINED_CENTRALIZED_TRAINING_NUMERICALLY_STABLE`

## Question and scope

This audit addresses the review concern that the combination of undiscounted SAC (`gamma=1`), the terminal episode correction, reward scale 10, and automatic entropy-temperature tuning could produce high-variance critic targets or unstable optimization. It reuses the retained centralized intrinsic-four training records for seeds 7001–7020. No actor was retrained and no hyperparameter, seed, checkpoint, or evaluation result was changed.

The result is evidence of observed numerical stability for these twenty runs. It is not a proof of SAC convergence, a claim that TD error decreases monotonically, or evidence that `gamma=1` is uniquely optimal.

## Frozen provenance

| Item | Value |
|---|---|
| Training evidence | `evidence/review-phase11-central-training/intrinsic-four-final-central-training-20seed-01` |
| Training seeds | 7001–7020 (20 runs) |
| Episodes | 200 per seed; 4,000 episode records total |
| Gradient-update records | 2,501 per seed; 50,020 total |
| First episode containing SAC updates | 34 for all seeds |
| Source config SHA-256 | `58a4a5154d28ce0716e938ba4d349a4ad3487e402a10a63e483e973c6235f88a` |
| Training-index SHA-256 | `4150c9c6c4a6fd5820d0fa663a600005cb64bf3d1ed8877320203c1038a1eeb3` |
| Audit config | `configs/review-b5-centralized-stability-v1.json` |
| Audit code | `script/audit_review_b5_centralized_stability.py` |
| Canonical audit run | `evidence/review-b5-centralized-stability/intrinsic-four-centralized-training-stability-02` |

The training configuration uses `gamma=1`, reward scale 10, replay capacity 50,000, replay warm-up 500 transitions, batch size 128, update-to-data ratio 1, automatic entropy tuning, initial `alpha=0.1`, target entropy `-4`, alpha learning rate `3e-4`, and configured alpha bounds `[1e-4, 10]`.

## Analysis protocol

- Episodic constrained utility is smoothed within each seed using a trailing ten-episode mean.
- Critic dynamics use the per-episode mean absolute TD error pooled over Q1 and Q2 update records.
- Alpha is the episode-end entropy temperature.
- Curves show the across-seed median with the 2.5th–97.5th percentile descriptive envelope. These bands are not population confidence intervals.
- The early trained window is episodes 35–84; the late window is episodes 151–200.
- Actor-degeneracy checks use selected-actor SHA-256 diversity, the minimum intrinsic-action covariance eigenvalue, and sampled policy entropy.

## Results

### Numerical validity

All 50,020 learning-update records and all 4,000 episode records are finite. The audit found zero NaN or infinite values.

| Recorded metric | Minimum | Median | Maximum |
|---|---:|---:|---:|
| Q1 loss | 0.081149 | 1.507326 | 17.598944 |
| Q2 loss | 0.083866 | 1.504692 | 17.406202 |
| Mean absolute TD error | 0.201029 | 0.645591 | 1.603176 |
| Maximum absolute TD error | 1.149567 | 7.863982 | 27.797289 |
| Alpha over learning updates | 0.047173 | 0.068539 | 0.099970 |

The median across-seed mean twin-critic loss is 1.913905 in the early trained window and 1.881869 in the late window. Mean TD error remains finite and bounded but is not monotone: the median late/early TD-error ratio is 1.258645, with a cross-seed range of 0.881161–1.626899. Therefore the evidence supports absence of numerical divergence, not a claim that critic error consistently decreases.

### Entropy-temperature dynamics

Across episode summaries, alpha ranges from 0.047173 to 0.100000. Final alpha across the twenty seeds has median 0.047713 and range 0.047173–0.048657. There are zero hits at either configured bound (`1e-4` or `10`). Thus automatic temperature tuning does not saturate at its configured limits in the retained runs.

### Utility and actor-degeneracy diagnostics

The median across-seed mean constrained utility changes from 0.067369 in the early trained window to 0.124112 in the late window. The broad episode-level range reflects the training curriculum and scheduled workload regimes; it should not be presented as a monotone learning curve.

All 20 retained actors have distinct SHA-256 hashes. The minimum intrinsic-action covariance eigenvalue across seeds is 0.147536, and sampled policy entropy ranges from 1.306037 to 1.835876 nats (median 1.670488). These checks do not indicate a degenerate common actor or collapsed intrinsic action dimension.

## Manuscript-ready interpretation

Suggested compact result text:

> Across the 20 retained centralized training seeds, all 50,020 gradient-update records and 4,000 episode records remained finite. Twin-critic losses and TD errors remained bounded without numerical divergence. The automatically tuned entropy temperature decreased from 0.1 to a final median of 0.0477 and never reached its configured bounds. The 20 selected actors remained distinct and retained non-degenerate intrinsic-action covariance. These observations characterize empirical numerical stability; they do not constitute a theoretical convergence guarantee.

Do not write that critic error monotonically decreases or that training theoretically converges. The data do not support those stronger statements.

## Figure and exact data

- Manuscript PDF: `assets/current/q1_centralized_training_stability.pdf`
- Preview PNG: `assets/current/q1_centralized_training_stability.png`
- Figure source data: `assets/current/q1_centralized_training_stability.csv`
- Caption/provenance: `assets/current/q1_centralized_training_stability.README.md`
- Per-seed diagnostics: `evidence/review-b5-centralized-stability/intrinsic-four-centralized-training-stability-02/per-seed-stability.csv`
- Full summary: `evidence/review-b5-centralized-stability/intrinsic-four-centralized-training-stability-02/summary.json`
- Gate: `evidence/review-b5-centralized-stability/intrinsic-four-centralized-training-stability-02/gate.json`

Suggested caption:

> Centralized intrinsic-four SAC training stability over 20 retained seeds. Curves show the cross-seed median and descriptive 2.5th–97.5th percentile envelope. Constrained utility is smoothed by a trailing ten-episode mean; critic dynamics show per-episode mean absolute twin-critic TD error on a logarithmic scale; and the entropy temperature is shown at episode end. The dashed line marks the first episode containing SAC updates after replay warm-up. All recorded values are finite, and alpha never reaches its configured limits.

The earlier `intrinsic-four-centralized-training-stability-01` run contains identical numerical analysis but an older legend layout. Run `-02` is the canonical presentation artifact.

## Claim boundary

**Supports:** observed finite and bounded centralized optimization dynamics across seeds 7001–7020, non-saturating entropy-temperature behavior, and retained actor/action diversity.

**Does not support:** theoretical or asymptotic SAC convergence, monotone TD-error reduction, stability outside the evaluated configuration, or causal proof that the undiscounted reward construction is optimal.
