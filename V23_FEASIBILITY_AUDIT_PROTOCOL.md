# CHARON V2.3 Feasibility Audit Protocol

Status: predeclared development diagnostic. No V2.3 controller is trained by
this protocol. Seeds 61--80 and 41--60 remain untouched.

## Governance

- Workload seeds: 21--40 only.
- Every policy consumes immutable common request snapshots and common
  per-request/per-relay outcome draws.
- Policy queues evolve independently.
- Outputs never overwrite V2.0--V2.2 evidence.
- Results select a research question, not a paper claim.

## Audit A: contextual preference ceiling

Evaluate the same nominal network workloads under four exogenous application
objectives declared in `configs/v23-feasibility-audit.json`: nominal,
reliability-critical, security-critical, and cost-constrained. Search the same
bounded MAUT routing-weight simplex used by the V2.2 coarse audit. The
evaluation objective is external and common to every routing policy; mutable
routing weights are never reused as the reward definition.

Report the best vector per context, the best fixed compromise across contexts,
tuned ACHERON, distances among optima, and per-context headroom. This is a
selected development ceiling and has no confirmatory confidence-interval
interpretation.

## Audit B: simple switching ceiling

Construct independent trajectories with a context shift halfway through the
workload. Compare:

1. best fixed compromise vector;
2. fixed nominal-optimal vector;
3. the context vector projected into the declared routing-weight bounds;
4. a causal one-request-delayed switch between selected nominal and emergency
   optima;
5. an immediate selected-vector switch as a nonimplementable timing ceiling.

If the causal simple switch captures at least 90% of the immediate-switch
headroom, a DQN must beat the causal rule switch—not merely fixed ACHERON—to
justify its algorithmic complexity.

## Audit C: relay-aware top-k ceiling

Keep the original fixed balanced evaluation objective and six independent
relay disturbances. Rank relays with tuned ACHERON, then allow a causal
one-step expected-return selector to choose only among ACHERON's top 1, 2, 3,
or all eligible relays. The selector receives the same causal telemetry and
its own queue state. Top-1 is exactly the ACHERON routing decision; top-all is
a relay-selection ceiling, not an implementable learned policy.

Report reward, failed-request exposure, p95 latency, cost, and relay churn.

## Practical-effect gates

Before results are observed, meaningful headroom is defined as at least 0.005
absolute mean reward. Secondary operational relevance requires either at least
one percentage-point lower failed-request exposure, or at least 5% lower p95
latency without more than 5% higher mean cost.

## Decision

- Choose contextual SLA/preference V2.3 only if context optima differ and a
  causal switch has meaningful gain over the best fixed compromise. A DQN
  remains unjustified if the rule switch captures at least 90% of the ceiling.
- Choose relay-aware residual V2.3 only if bounded top-k access has meaningful
  practical headroom over tuned ACHERON.
- If neither audit passes, stop the adaptive-superiority claim and retain
  routing adaptation as negative development evidence.
