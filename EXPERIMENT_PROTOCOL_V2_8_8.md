# CHARON Protocol V2.8.8: aggregation-operator diagnostic

## Purpose

V2.8.7 showed that coverage-aware federated SAC can beat tuned static ACHERON
while still losing a small but statistically resolved amount to its paired
centralized initialization. V2.8.8 asks whether that federation tax is caused
by the server aggregation operator. It is a development diagnostic, not a new
CHARON training result.

## Operator isolation

At each round, all candidates receive the exact same 30 locally trained flat
models (`actor || Q1_online || Q2_online`). Candidates are:

1. coordinate median (the V2.8.7 reference);
2. clipped FedAvg, with each client update clipped at two times the median
   client update RMS relative to the common anchor;
3. coordinate-wise 20% trimmed mean;
4. ten-iteration Weiszfeld geometric median.

No candidate is broadcast. After candidate construction, workers are restored
to the exact paired V2.8.5 centralized actor plus common fresh critics and the
network optimizers are reset. Private replay/history remains local and grows
across rounds. This creates repeated paired one-round operator comparisons
without allowing any candidate to change the updates seen by another.

The V2.8.7 8-private/12-shared schedule, 30 workers, 20 rounds and 1,600-request
local episodes remain unchanged. Operators are evaluated at rounds 5, 10, 15
and 20 on five fixed training-only replicates of every schedule/profile cell.

## Selection rule

For each non-reference operator, the diagnostic records paired mean and
one-sided 95% lower confidence bounds against both the centralized anchor and
coordinate median, plus the worst schedule/profile mean delta against the
anchor. Advancement requires all of:

- paired LCB versus coordinate median at least zero;
- paired LCB versus centralized anchor no worse than -0.003;
- worst-cell mean delta versus centralized anchor no worse than -0.005.

The score is the lower envelope of the three margins. The highest non-reference
operator with a non-negative score may advance only to a fresh federated pilot.
The diagnostic does not select an actor for publication or validation.

## Governance

- Pilot diagnostic seed: 301, paired initialization seed: 241.
- Diagnostic role: 301--310; only 301 is currently authorized.
- Previously allocated but unexecuted V2.8.5--V2.8.7 roles are retired rather
  than recycled.
- Validation seeds 61--80 and final seeds 41--60 remain locked.
- Proof circuits, contracts, testnets and the full system remain blocked.

The authoritative machine-readable protocol is
`configs/protocol-v2.8.8-aggregation-operator-diagnostic.json`.
