# V2.8.4 DAgger Recovery Diagnostic

This diagnostic was predeclared after the V2.8.4 pilot and its consumed-seed
gap audit. It tests one causal hypothesis only: behavior cloning may fail under
the actor's own state distribution even though the teacher labels are useful.

- Start from the preserved seed-221 BC checkpoint, not the selected SAC actor.
- Load the original 1,800 teacher demonstrations.
- Run five DAgger rounds.
- Each round uses 12 new training-domain actor rollouts, balanced over the six
  schedule/profile cells, and 250 behavior-cloning gradient steps on the
  accumulated dataset.
- The actor executes its own deterministic action while the causal teacher is
  queried only to label that actor-visited state.
- The teacher remains absent at evaluation and runtime.
- Evaluate only on already consumed pilot seed 231.
- Do not select a round or replacement model from seed 231.
- Do not touch unused development, validation, or final seeds.

This is diagnostic evidence, not a gate and not publication evidence. A new
protocol with fresh training and development roles may be declared only if the
fixed final DAgger round provides a meaningful causal improvement.

