# Phase 4 R3 - Seven-attack potency and defense comparison

R3 consumes the passed canonical R2 strength gate and uses fresh diagnostic
seed 1174. It runs all seven attack families at 9/30 malicious workers against:

- arithmetic mean/no defense;
- equal-example FedAvg (verified identical to arithmetic mean);
- ten-step Weiszfeld geometric median.

The full actor-Q1-Q2 tensor contains 62,218 parameters. Each worker uses a
64-sample local batch and 64-transition replay warm-up, producing real SAC
updates before evaluation round 5. All attack arms share local tensors,
attacker identities and paired evaluation workloads. Attacked aggregates are
not broadcast, isolating aggregation-level potency and defense effect.

R3 logs the full attack-by-defense matrix, update-norm and cosine diagnostics,
actor/full-model displacement, policy action and accepted-weight deviation,
relay disagreement, utility, raw violations, failures and unserved rates.
Semantic and harmful effects remain separate.

Phase 5 advances only if all seven attacks are semantically potent against the
undefended arithmetic mean/FedAvg. This gate does not require every attack to
reduce mean utility and does not itself establish a broad Byzantine guarantee.

## Command

```powershell
node script/audit_review_phase4_attack_potency.js `
  --config configs/review-phase4-attack-potency-r3.json `
  --run `
  --run-id intrinsic-four-seven-attack-potency-pilot-01
```

Validation seeds 901-920 and final seeds 921-940 remain untouched.
