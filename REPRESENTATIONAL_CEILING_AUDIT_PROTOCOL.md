# CHARON Representational-Ceiling Audit Protocol

Status: diagnostic only; no advancement and no final-test evidence.  
Source diagnosis: `CHARON_V2_2_AUDIT.md`.  
Allowed workload seeds: 21--40, now treated as development/debug evidence.  
Reserved validation seeds: 61--80; **not run by this audit**.  
Final-test seeds: 41--60; **remain blocked**.

## A. Bounded weight-space ceiling

Enumerate the five-dimensional bounded MAUT simplex with weights summing to
100, bounds [12,38], and a predeclared grid step. Every vector is evaluated on
the exact same immutable workloads and common per-relay outcome draws. Report
the best global fixed vector, the best fixed vector per cell, tuned ACHERON,
and the attainable per-cell/global reward improvement. Results are diagnostic
because seeds 21--40 have already informed V2.0--V2.2.

The canonical first pass uses step 4. A finer local refinement may be designed
only after inspecting the coarse surface; it must use a new run ID and retain
the coarse output.

## B. Counterfactual action-effect ceiling

At each controller decision on the tuned-ACHERON trajectory, enumerate every
feasible V2.2 signed/hold action. Starting from the same queue state, simulate
the activation delay and the next complete affected interval using expected
reliability loss rather than sampled success. Report cumulative reward range,
best-versus-second margin, best-versus-hold advantage, relay-sequence switch
rate, behavioral action equivalence, and the fraction of states with a
meaningful action margin.

Hard-coded regime target actions are not correctness labels in this audit.

## C. Focused pre/post ceiling

After the coarse grid is frozen, re-evaluate only tuned ACHERON, the global
coarse-grid optimum, and the per-cell coarse-grid optima. Preserve queue state
across the disturbance boundary and report pre-shift and post-shift outcomes
separately. Keep raw per-seed rows and compute paired post-shift headroom
against tuned ACHERON. This follow-up does not search additional weights and
therefore must not be presented as independent confirmation of the selected
vectors; it is a diagnostic decomposition of the coarse audit.

## D. Decision rule

Do not train V2.3 unless the two audits show a reproducible, state-dependent
weight/action advantage. If weight-space and action headroom are negligible,
the adaptive action layer must change (for example, direct relay selection or
per-relay residuals) or the paper claim must be repositioned. If headroom is
material, run a common-RNG centralized/local/FedAvg/median training-dynamics
ablation before selecting another federated controller.
