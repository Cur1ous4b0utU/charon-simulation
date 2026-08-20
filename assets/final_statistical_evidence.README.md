# Final statistical evidence figure

Caption: Held-out comparison of CHARON with static, causal, and independently
trained learned comparators; the retained empirical gate's utility/risk
trade-off; and terminal-round relay-selection disagreement under three
representative model-update attacks. Points are paired estimates and interval
bars are the predeclared confidence intervals. Confirmatory policy intervals
are Bonferroni-adjusted 98.3333% intervals; the objective-matched causal
diagnostic and the gate/robustness intervals are 95% intervals.

Data provenance: generated directly from the frozen gate plus raw policy-cell
and terminal-robustness tables in `evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01`.
The generator validates 14,400 policy rows (2,400 per policy), 14,400
robustness rows, all raw policy point estimates, and both raw operator means
against the gate before writing any artifact.

Source SHA-256:

- `gate.json`: `a8a218c3faa54093b67aee3d06fc0f8351d2718238e59396467541942af95d5e`
- `policy-cells.csv`: `1cece649e26fa55d0b4fba140082a07d86b5e3bf27b917315bba9594ffd19cc7`
- `terminal-robustness.csv`: `905afa7a86f3e22af959a8a6e8b5fcaa3b35e966f43c96d9a91f46c91b2092cc`

Regenerate from the repository root (the wrapper selects a compatible Python
runtime without changing package metadata):

```powershell
node script/run-review-final-statistical-evidence.js
```

Outputs: `final_statistical_evidence.png`, `final_statistical_evidence.pdf`, and `final_statistical_evidence.csv` in both `assets/current/`
and `assets/`. Visible figure text intentionally excludes internal protocol or
release identifiers. The figure reports estimates and intervals rather than a
PASS/BOUND dashboard; interpretation remains in the protocol/results text.
