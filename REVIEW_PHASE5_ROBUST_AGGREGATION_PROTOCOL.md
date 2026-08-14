# Phase 5 - Predeclared robust-aggregation comparison

This protocol was frozen after Phase 4 established attack potency and before
any Phase-5 result was generated.

Local tensor generation reuses the exact private/shared round schedule declared
in `configs/review-phase4-attack-potency-r3.json`; it is not reconstructed from
the Phase-4 outcomes.

## Fixed operator definitions

### Trimmed mean

The coordinate-wise trimmed mean removes 20% from each tail. With 30 workers,
this is exactly six smallest and six largest values per coordinate. The trim
fraction is fixed across attacks and corruption levels. It is not increased to
match larger attacker populations; degradation above its nominal tolerance is
part of the experiment.

### Krum and Multi-Krum

For an arm with `b` injected malicious workers, the declared Krum parameter is
`f=b`. Each Krum score sums squared Euclidean distances to the `n-f-2` nearest
other vectors. Multi-Krum averages the `m=n-f-2` vectors with the smallest Krum
scores.

Both methods require `n >= 2f+3`. At 14/30 this condition fails (`30 < 31`), so
Krum and Multi-Krum are reported as `NOT_APPLICABLE`. The implementation must
not silently substitute `f=13`, reduce `m`, or omit this failed-domain row.

### Clipping

Clipping uses the Euclidean L2 norm of each submitted update relative to the
common pre-round anchor. The cap is

```text
2.0 * median_i ||submitted_update_i||_2
```

computed from all submitted workers, not an oracle honest subset. Each update
is scaled by `min(1, cap/norm)` and the clipped updates are averaged. Multiplier
2.0 is fixed for every attack and corruption level and is not tuned after
observing results. If the median norm is zero, every nonzero update is mapped
to zero; exactly zero updates remain zero.

## Aggregation scopes

The sole primary scope is `joint_actor_q1_q2`: one operator consumes the full
concatenated 62,218-parameter tensor. Only this scope may support conclusions
about the preferred aggregation operator.

Three secondary scopes are diagnostic:

1. `actor_only`: aggregate the 21,000 actor parameters only. Q1 and Q2 do not
   enter frozen policy inference and remain at the common pre-round anchor in
   any exported full-vector diagnostic.
2. `module_wise`: aggregate actor, Q1 and Q2 independently and concatenate the
   results. Selection-based methods may select different workers by module.
3. `module_normalized_joint`: for Weiszfeld/Krum/Multi-Krum, normalize each
   module update by its median submitted module-L2 norm, aggregate in the
   normalized joint geometry, and rescale. The scale floor is `1e-12`.

All scopes receive policy-level diagnostics, but actor-only, module-wise and
module-normalized results cannot be used to select the primary winner.

## Frozen campaign

- Workers: 30; corruption levels: 0, 3, 6, 9, 12 and 14.
- Representative attacks: model replacement scale 10, normalized scale 2 and
  adaptive min-max boundary fraction 1.
- Operators: FedAvg, Weiszfeld-10, coordinate median, trimmed mean 20%, Krum,
  Multi-Krum and median-L2-clipped FedAvg.
- Final local round 20 is evaluated with two paired replicates for every
  schedule/profile cell.
- Local SAC batch/warm-up: 64/64.
- Same local tensors, nested attacker sets and common evaluation workloads are
  used across all arms. Attacked aggregates are not broadcast.
- Seed 1181 is the development pilot; 1182-1185 remain held.
- Phase-4 seeds 1171-1174 are already consumed; 1171-1172 are explicitly
  invalidated, while 1173-1174 are the valid strength-selection/potency runs.
- Validation 901-920 and final 921-940 remain untouched.

The first campaign uses the current Non-IID regime. Low/high Non-IID severity
is opened only after reviewing whether this corruption sweep is informative.
No operator is selected from this single development pilot, and Phase 5 does
not create a broad Byzantine guarantee.
