# Phase 4 — Attack-potency protocol

## Purpose

This diagnostic tests whether the seven current model-update attacks cause a
measurable policy-level effect before robustness is attributed to an aggregation
defense. It uses the corrected intrinsic-four controller, not the superseded
centered-five controller.

## Frozen design

- Source actor: intrinsic-four seed 1101, 21,000 actor parameters.
- Federated tensor: actor 21,000 + Q1 20,609 + Q2 20,609 = 62,218 parameters.
- Workers: 30; malicious workers: 9.
- Local learning: 20 rounds, one 1,600-request episode per worker and round.
- Coverage: eight private Non-IID rounds and twelve shared rotating rounds.
- Evaluations: rounds 5, 10, 15, and 20; two paired replicates for each of
  three schedules and two relay profiles.
- Attacks: sign flip, model replacement, ALIE, normalized direction,
  low-norm collusion, adaptive min-max, and adaptive min-sum.
- Defenses: arithmetic mean/no defense, sample-weighted FedAvg, and ten-step
  Weiszfeld geometric median.

All attack/defense arms consume the exact same local tensors and deterministic
9-worker attacker set. Attacked aggregates are not broadcast back to workers,
so the experiment isolates one-round aggregation potency rather than feedback
poisoning.

With equal local example counts, arithmetic mean and FedAvg are exactly the same
operator. Both labels are retained because the review requested both; the gate
verifies their tensors are bit-identical rather than presenting them as two
independent defenses.

## Metrics

- full-model and actor-only RMS/L2/normalized parameter deviation;
- deterministic policy-action RMS deviation;
- accepted-weight L1 deviation;
- relay-selection disagreement;
- constrained utility and operational-violation deltas;
- raw five attribute scores, all violation rates, failures, and unserved rate;
- semantic potency and harmful-potency flags under predeclared thresholds.

The potency thresholds are reporting diagnostics, not security bounds.

## Seed firewall

- Pilot diagnostic: 1171.
- Held follow-up diagnostics: 1172–1175.
- Validation 901–920 and final 921–940 remain untouched.

## Commands

Preflight:

```powershell
node script/audit_review_phase4_attack_potency.js `
  --config configs/review-phase4-attack-potency-v1.json
```

Canonical pilot:

```powershell
node script/audit_review_phase4_attack_potency.js `
  --config configs/review-phase4-attack-potency-v1.json `
  --run `
  --run-id intrinsic-four-attack-potency-pilot-01
```

The pilot is intentionally sequential because the three defenses must consume
the same local tensors. A canonical run is expected to take roughly as long as
the earlier single-seed aggregation diagnostics.
