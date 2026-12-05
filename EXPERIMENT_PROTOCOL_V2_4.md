# CHARON Protocol V2.4: Constrained Headroom Gate

## Status and purpose

V2.4 is a development-only feasibility protocol. It does not claim that CHARON
beats ACHERON and it does not train SAC or federated SAC. Gate A first asks
whether a causal trajectory of global MAUT weights has enough value to justify
learning it.

All V2.0--V2.3 evidence remains immutable. Seeds 41--60 (locked final) and
61--80 (locked validation) are forbidden in this audit.

## Control problem

The fast loop routes every request with the currently active five-dimensional
MAUT vector. The slow controller decides only at 100-request epoch boundaries.
Its decision is activated atomically for the following epoch; routing never
waits for the controller.

Unlike V2.3, actions now affect episode state through:

- cumulative cost budget;
- cumulative failure budget;
- relay queues;
- time-varying latency and reliability service contracts.

The primary endpoint is cumulative constrained utility. It is the mean common
utility minus predeclared penalties for cost overshoot, failure-budget excess,
latency violation area, and reliability shortfall area. Recovery rate alone is
not an endpoint.

## Causality and fairness

The next epoch's service contract and transaction-mix distribution are
announced at the boundary. No policy receives future relay telemetry, future
success draws, or realized future queue state. Every policy receives the same
immutable request stream and common per-request/per-relay outcome draws.

The causal dynamic oracle searches the same bounded weight simplex and obeys
the same one-epoch activation delay and per-coordinate rate limit as all other
adaptive controllers. Its look-ahead uses only the last observed relay snapshot,
the announced next-epoch contract, and expected (not realized) outcomes.

Comparators are:

1. the previously tuned static ACHERON vector;
2. a best static vector retuned only on development tuning seeds 21--30;
3. a predeclared delay-matched rule controller;
4. a delay-matched primal-dual controller;
5. the causal dynamic oracle.

## Gate A

Evaluation uses development gate seeds 31--40 and four independent workload
families. Advancement to centralized SAC requires all of the following:

- oracle gain over tuned ACHERON is at least 0.005;
- oracle gain over the best simple adaptive comparator is at least 0.005;
- the oracle has positive gain in at least three of four families;
- aggregate operational violation is lower than tuned ACHERON.

Failure closes Gate A. It is reported as negative development evidence and no
SAC/FRL training is authorized by this protocol.

## Gate A.1 diagnostic

The canonical Gate A run showed that the component originally labelled
`causal_dynamic_oracle` was a causal model-predictive heuristic rather than a
mathematical oracle. Gate A.1 therefore preserves Gate A unchanged and applies
two corrections in a new output namespace:

- it renames that component `causal_mpc`;
- it initializes every adaptive controller from the strongest development-tuned
  static vector, so holding exactly reproduces the fair static comparator.

Gate A.1 also adds a non-causal hindsight search. At each epoch boundary it
evaluates every bounded-grid target over the complete realized remainder while
preserving queue continuity, common outcome draws, activation timing, rate
limits and the bounded simplex. The selected trajectory is feasible, but it is
a lower-bound witness on the unknown dynamic optimum—not a mathematical upper
bound and not a deployable policy.

If this witness beats best static by at least 0.005, dynamic representational
headroom exists. If causal MPC still fails, the next task is improving causal
state/forecast/control, not training SAC. If the hindsight witness itself does
not clear the threshold, the control problem must be redesigned.

## Gate A.2 predictable-headroom diagnostic

Gate A.2 separates two sources of the Gate A.1 hindsight gain. The
`expected_telemetry_witness` may inspect future request metadata and relay
telemetry but is prohibited from reading future success draws; failures are
integrated using relay reliability. The `safe_empirical_mpc` is fully causal:
it forecasts from rolling telemetry already observed, evaluates deterministic
subwindows, applies an uncertainty penalty, and changes weights only when its
conservative score exceeds exact hold by a frozen margin.

The empirical forecast hyperparameters are selected on seeds 21--30. They are
then frozen before reevaluation on seeds 31--40. Gate A.2 still does not access
validation seeds 61--80 or final seeds 41--60.

## Reproduction

Run a small smoke test first:

```powershell
npm run audit:v24-gate-a -- --run --smoke --run-id v24-gate-a-smoke-01
```

Then run the canonical development audit:

```powershell
npm run audit:v24-gate-a -- --run --run-id v24-gate-a-canonical-01
```

After canonical Gate A completes, run its separate diagnostic:

```powershell
npm run audit:v24-gate-a1 -- --run --smoke --run-id v24-gate-a1-smoke-01
npm run audit:v24-gate-a1 -- --run --run-id v24-gate-a1-canonical-01
```

After Gate A.1 completes:

```powershell
npm run audit:v24-gate-a2 -- --run --smoke --run-id v24-gate-a2-smoke-01
npm run audit:v24-gate-a2 -- --run --run-id v24-gate-a2-canonical-01
```

The canonical script is fail-closed on seed governance and refuses to overwrite
an existing output directory.
