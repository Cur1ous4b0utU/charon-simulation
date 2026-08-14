# Phase 4 R2 - Attack-strength diagnostic

## Why R1 is invalid

The canonical R1 run completed its requested workloads, but it did not execute
any local SAC gradient update. Each worker generated 15 transitions per round,
or 300 transitions over 20 rounds, while the inherited replay warm-up was 500.
Consequently, the local tensors remained equal to the common anchor. Five
attacks therefore became exact identity transformations, and the adaptive
min-max/min-sum displacement came only from their zero-update fallback. R1 is
retained as negative diagnostic evidence and must not support attack-potency or
robustness claims.

## R2 correction

- Intrinsic-four source actor remains frozen at seed 1101.
- Replay warm-up and local batch size are both predeclared as 64 transitions
  for this local-learning diagnostic.
- The first evaluation remains round 5, after 75 replay transitions.
- The run fails unless every worker has completed at least one SAC update and
  every local tensor differs from the anchor.
- Every malicious tensor must be finite, differ from its honest counterpart,
  enter the submitted tensor set, and displace the undefended aggregate before
  policy evaluation.

R2 first sweeps representative attacks only:

- model replacement: scale 1, 5, 10, 25, 50;
- normalized directional attack: scale 0.5, 1, 2, 5, 10;
- adaptive min-max: boundary fraction 0.5, 0.75, 0.9, 0.99, 1.

Arithmetic mean/no defense and FedAvg are both reported, but with equal local
example counts they are mathematically identical. The gate asserts exact
equality and does not describe them as independent defenses. Weiszfeld is not
run until representative attack potency has been established.

## Instrumentation

`attack-instrumentation.csv` reports honest and malicious update-norm
distributions, poison-to-honest norm ratios, actor/full-model cosine similarity,
malicious-to-honest counterpart displacement, finiteness, and aggregate
displacement. The policy report includes action, accepted-weight, relay,
utility, violations, failures and unserved deltas. Semantic-effect and harmful-
effect success rates are reported separately.

## Governance

Diagnostic seed 1172 was invalidated by the batch-size preflight failure and is
not reused. The corrected canonical diagnostic uses fresh seed 1173. Validation
seeds 901-920 and final seeds 921-940 remain untouched. Phase 5, validation,
final, proofs and public deployment stay blocked.

## Commands

Preflight:

```powershell
node script/audit_review_phase4_attack_potency.js `
  --config configs/review-phase4-attack-strength-r2.json
```

Canonical strength diagnostic:

```powershell
node script/audit_review_phase4_attack_potency.js `
  --config configs/review-phase4-attack-strength-r2.json `
  --run `
  --run-id intrinsic-four-attack-strength-debug-02
```
