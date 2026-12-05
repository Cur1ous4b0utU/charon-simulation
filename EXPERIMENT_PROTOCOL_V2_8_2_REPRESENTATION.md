# CHARON V2.8.2 Representational Gate

This gate tests the diagnosed observation-aliasing bottleneck before another
full SAC run. It does not change the causal optimizer, action semantics,
workload, or endpoint objective.

Two behavior-cloned deterministic actors receive the exact same causal
demonstrations:

1. `aggregate26`: the V2.8.1 observation.
2. `relayAware116`: `aggregate26` plus nine features for each of ten stable
   relay identities.

Relay-aware features are computed from the last two completed epochs and the
current queue only. The encoder cannot read future telemetry, future requests,
or future success draws. Frozen actors receive no teacher action.

Training/model seeds are 181--190. Frozen evaluation seeds are 191--200.
Previously observed pilot seeds and locked validation/final seeds are excluded.
All model/evaluation combinations are crossed under common random numbers.

The gate passes only if the relay-aware encoder:

- achieves teacher-action MSE at most 0.08;
- reduces MSE by at least 30% relative to `aggregate26`;
- is non-negative versus the tuned static comparator on average;
- is within 0.005 of causal MPC on average; and
- loses no frozen profile/schedule cell to static by more than 0.01.

Failure blocks additional SAC training. Passage authorizes only a separate
V2.8.2 SAC implementation and review; it does not unlock federation,
cryptographic rebuilding, validation, final evaluation, or publication claims.
