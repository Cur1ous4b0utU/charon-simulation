# Q1 revision figure and table package

Generated only from frozen Phase 1–11A gates and summaries. No training,
retuning, seed replacement, or evidence mutation occurs. Visible figure titles
omit internal protocol/version/run identifiers.

Figures:

- `q1_methods_evidence`: intrinsic action correctness and comparator fairness. Panel (c) includes both the objective equal-transitions and objective equal-time diagnostics.
- `q1_robustness_evidence`: attack potency, aggregation operators, and Non-IID sensitivity.
- `q1_gate_external_evidence`: empirical gate trade-off and public-trace perturbation sensitivity.
- `final_statistical_evidence`: final control/gate/robustness figure, generated separately and including both rate-4 and rate-8 MPC.

Terminology for manuscript integration: use `Federated Controller Construction`
in Fig. 1, report Fig. 8 chart values as percentages, and label the associated
table column `Mean disagreement (fraction)`.

Engineering outcomes for arithmetic, challenger lifecycle, necessity binding,
ACHERON overlap, and resource accounting are emitted as exact tables rather
than PASS/BOUND dashboards.

Regenerate:

```powershell
node script/run-q1-revision-evidence.js
node script/run-review-final-statistical-evidence.js
```
