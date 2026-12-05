# CHARON Protocol V2.5: Time-Varying Application Objectives

## Research question

V2.5 asks whether dynamic global MAUT weights improve routing when application
constraints vary slowly and are announced causally before activation. It does
not claim that CHARON already beats retuned ACHERON, and it does not train SAC
or federated SAC.

V2.0--V2.4 remain immutable negative development evidence. V2.5 uses new seeds
81--90 for development tuning and 91--100 for a frozen development gate. Seeds
61--80 remain locked validation and 41--60 remain locked final evidence.

## Application context

Each epoch contract declares constraints, not a target weight vector:

- latency deadline;
- maximum acceptable transaction cost;
- required reliability;
- required security;
- high-value/risk transaction fraction;
- cumulative cost and risk budgets.

The context follows continuous, persistent trajectories rather than discrete
SLA labels. The next contract is announced at an epoch boundary, and the new
weight vector activates for the following epoch. Fast-loop routing never waits
for slow-loop control.

## Evaluation and comparators

Outcomes are evaluated by normalized constraint satisfaction and terminal
budget/violation penalties. The application never supplies the controller with
the MAUT weights that would optimize this endpoint.

The audit retunes and freezes:

1. the best static ACHERON-style MAUT vector;
2. a continuous causal SLA rule;
3. a causal primal-dual controller;
4. a rolling causal MPC;
5. an expected-outcome dynamic witness that may inspect future telemetry but
   never future success draws.

All adaptive policies start from the selected best static vector, obey the same
bounded simplex, rate limit, queue continuity, and one-epoch activation timing.

## Gate A

Before any SAC training, the expected-outcome witness must:

- beat best static by at least 0.005;
- beat the best simple adaptive comparator by at least 0.005;
- have a positive paired-bootstrap lower confidence bound;
- show positive gain in at least three of four workload families.

Failure freezes V2.5 as negative evidence. Passing Gate A only authorizes a
centralized SAC experiment; it does not establish a CHARON superiority claim.

## Reproduction

```powershell
npm run audit:v25-gate-a -- --run --smoke --run-id v25-gate-a-smoke-01
npm run audit:v25-gate-a -- --run --run-id v25-gate-a-canonical-01
```

Use `--resume` with identical arguments after interruption. The audit is a
controlled simulation and does not require `start-all.bat` or blockchain nodes.
