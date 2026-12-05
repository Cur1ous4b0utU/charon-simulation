# CHARON Protocol V2.6: Centralized SAC Characterization

## Scope and preserved evidence

V2.6 is a new characterization branch. It does not overwrite V2.0--V2.5 and
does not reinterpret the V2.5 `STOP_BEFORE_SAC` result. That result remains
negative feasibility evidence under the original 0.005 superiority rule.

V2.6 asks a narrower question: can a continuous centralized SAC controller
learn the unchanged V2.5 constrained objective without being practically
inferior to fair deployable controllers? Passing this test authorizes a later
federated experiment; it is not itself evidence for federated SAC.

## Governance

- Environment/config development: seeds 101--110.
- Frozen centralized development gate: seeds 111--120.
- Independent learning randomness: 20 algorithm seeds, 1--20. These are not
  environment seeds and do not reuse historical workload data.
- Validation 61--80 and final 41--60 remain locked.
- V2.5 seeds 81--100 are historical development evidence and cannot be used as
  the V2.6 held-out gate.

## State, timing, action, and reward

The fixed 24-dimensional state contains ten causal relay/queue summaries, six
announced next-epoch application constraints, two remaining-budget features,
episode progress, and the five currently applied MAUT weights. Regime labels
are logged only and never observed by SAC. Normalization is fixed before
training and never updated during evaluation.

At each epoch boundary the actor emits four raw latent coordinates. A bounded
stick-breaking transform produces five target weights in the simplex
`sum(w)=100`, `12 <= w_i <= 38`. The executable action is

`w_effective = w_current + 0.30 * (w_target - w_current)`.

The largest possible coordinate change is 7.8, below the locked rate limit of
8. Therefore no post-hoc clipping is required, the transformation is affine
and invertible conditional on state, and its Jacobian can be included in the
SAC log probability. Replay logs raw, target, and effective actions. Both
critics are trained only on effective applied weights. The selected weights
activate for the next epoch; the fast routing loop never blocks on training.

Training rewards are a fixed rescaling of the unchanged V2.5 objective. Each
controlled epoch contributes its base reward divided by the episode request
count; the final transition receives the original terminal budget and
violation penalties. Their undiscounted sum differs from the reported V2.5
endpoint only by the first-epoch constant that no controller action can affect.

## Locked centralized training budget

Each algorithm seed receives 600 complete episodes and 5,400 epoch-level
transitions. The actor and twin critics use two 128-unit ReLU layers. Replay
warm-up is 500 transitions, batch size is 128, update-to-data ratio is one,
Polyak tau is 0.005, and the finite-episode discount is 1.0 so the return
matches the unchanged V2.5 endpoint up to the uncontrollable first-epoch
constant. Entropy temperature is
automatically tuned toward intrinsic simplex entropy target -4. Training uses
a fixed budget and no early stopping. The protocol permits one configuration,
so there is no result-driven canonical hyperparameter search.

## Frozen evaluation and comparators

All 20 frozen actor means are crossed with the same 10 gate workloads and four
families using common random numbers. Evaluation disables exploration, replay,
gradient updates, online adaptation, and normalization updates. Comparators
are the retuned best static ACHERON abstraction, continuous SLA rule,
primal-dual controller, and causal MPC frozen by V2.5. The expected witness is
reported only as a non-deployable opportunity reference. Historical DQN is not
placed in the canonical table because it has not been retrained under the same
V2.5 state, partitions, timing, and budget.

## Predeclared decision

The non-inferiority margin is 0.002 on normalized constrained utility. It is
smaller than V2.5's 0.005 practical-superiority threshold and corresponds to
0.2 percentage points of the normalized endpoint.

Primary and secondary gates use a paired two-way bootstrap over algorithm and
environment seeds:

- `LCB95(SAC - retuned static) > -0.002`;
- `LCB95(SAC - causal MPC) > -0.002`.

Advancement also requires finite training/evaluation, no family mean decline
worse than 0.005 relative to static, bound saturation below 90%, nonzero
action movement, and nonzero target variation across contexts. Failure stops before federation. Passing authorizes an
advancement review, after which the first federated design aggregates actor
parameters only; critics, target critics, replay, optimizers, and entropy
temperature remain local.

## Execution order

```text
centralized SAC smoke
-> 20 fixed-budget training runs on 101--110
-> frozen crossed evaluation on 111--120
-> non-inferiority/stability review
-> actor-only federation only if all gates pass
-> controller-dependent scenarios
-> cryptographic rebuild
-> validation 61--80
-> final 41--60
```

No blockchain nodes or `start-all.bat` are required for the centralized SAC
training and evaluation stages.
