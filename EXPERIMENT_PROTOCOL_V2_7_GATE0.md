# CHARON V2.7.1 Gate 0: Automated Weight-Governance Replacement

V2.7 preserves all V2.0--V2.6 evidence. It does not train SAC. Gate 0 first
tests whether dynamic global MAUT weights have a meaningful job to perform.

## Scope

ACHERON already adapts relay selection to changing telemetry because relay
utilities vary per request. V2.7 therefore varies causal application
preferences and constraints: latency deadline, cost limit, required trust,
maximum load, risk mix, payload, and offered load. Diagnostic regime labels
never enter a controller observation and no target weight vector is supplied.

Two relay-profile families are reported separately. `trace_grounded` preserves
the existing Scenario 1 generator. `pareto_stress` is an explicitly synthetic
controlled stress test with stronger latency/cost/trust/capacity trade-offs. A
favorable stress result cannot be described as measured deployment evidence.
Regime-optimal diagnostic weights are fitted on 800-request development
workloads; the frozen mixed-regime gate uses the full 1,600-request workload.

## Seed firewall

- Profile and Gate 0 development: 121--130.
- Frozen Gate 0: 131--140.
- Reserved residual-SAC training: 141--150.
- Reserved frozen residual-SAC gate: 151--160.
- Validation 61--80 and final 41--60 remain locked.

## Governance comparators

Every adaptive governance baseline uses the same causal rolling-history
optimizer, bounded simplex, rate limit, announced next application contract,
and queue state. They differ only in trigger and activation timing:

The exact current (possibly off-grid) weight vector is always evaluated as a
hold candidate. A controller is never forced to move merely because the
bounded grid omits its current interpolated vector. V2.7.0 canonical-01 did
not evaluate this hold candidate and is retained only as superseded historical
development evidence.

- ideal zero-delay governance: the same frozen event trigger as the delayed
  event-governance comparator, with next-epoch activation and no extra wait;
- periodic governance: proposal every two epochs plus 1/3/5/10 waiting epochs;
- event-triggered governance: proposal after a frozen context-distance trigger plus the same delays;
- causal MPC: re-optimizes every epoch with next-epoch activation;
- expected dynamic witness: sees next-epoch relay telemetry but never future success draws;
- best static: distribution-tuned safety reference.

The zero-delay policy is an ideal reference, not a deployable DAO claim. Delay
results must be reported as a sensitivity curve. Future CHARON measurements
must include inference, aggregation, verification, and activation delay.

## Gates

Gate 0A establishes representational relevance: witness gain over static,
positive paired uncertainty bound, profile-specific gains, separated
regime-optimal weights, and actual relay-selection disagreement.

Gate 0B establishes a governance gap: causal MPC must reduce constrained loss
relative to periodic and event-triggered governance at the predeclared
five-epoch reference delay. All delay results remain visible.

Gate 0C establishes causal learnability: causal MPC must improve over static,
remain non-inferior to ideal zero-delay governance, and change actions at a
nontrivial rate. Witness-minus-MPC is diagnostic only. MPC may consume most
structural headroom while residual SAC remains useful as a faster,
federatable, verifiable surrogate.

Only a full pass authorizes centralized safe residual SAC. It does not
authorize federation, cryptographic rebuild, validation, final evaluation, or
full-system reruns.
