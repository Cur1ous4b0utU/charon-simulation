# Phase 6 Gate Triage Protocol

This protocol was frozen after Phase 5 and before running any Phase 6
evaluation. It compares three closed-loop variants with identical intrinsic-4
actors, projections, workloads and relay execution:

- `NO_GATE`: always accept the actor's feasible projected proposal.
- `CURRENT_GATE`: accept when predicted proposal-minus-hold score is at least
  `-0.005`, matching the current runtime.
- `EXPLICIT_HOLD`: causally evaluate the proposal and exact hold action, and
  accept only when proposal score is at least hold score (`epsilon = 0`).

`EXPLICIT_HOLD` is not an oracle and does not use realized future outcomes. It
is a deterministic two-action selector using the same announced next context
and request prototypes already available to the current gate.

## Frozen evidence and workload

The four clean joint-scope Weiszfeld actors from diagnostic seeds 1182--1185
are evaluated without retraining. Fresh seeds 1201--1210 are crossed with
three schedules, two relay profiles and seven nominal/OOD cells. All variants
use common random numbers.

Decision-level outcomes use realized next-epoch requests only for evaluation:
harmful acceptance, material harmful acceptance at `delta < -0.001`, beneficial
rejection and rejection rate. Episode endpoints include constrained utility,
operational violation, failure/unserved rates, accepted movement, lower utility
tails, upper violation tails and catastrophic episodes. A catastrophic episode
contains at least one failed or unserved request.

## Triage rule

The current gate is retained as a necessary contribution only if it is
non-inferior to no-gate at margin `-0.003` and shows a strict 95% improvement
in mean violation, catastrophic rate or lower-tail utility. Explicit hold is
declared dominant only under the separately frozen multi-endpoint dominance
rule in the JSON protocol. Otherwise all variants remain reportable and the
gate is described as an empirical or negative ablation, never formal safety.

Validation seeds 901--920 and final seeds 921--940 remain untouched.
