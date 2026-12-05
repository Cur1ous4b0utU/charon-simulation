# Final statistical evidence figure

Caption: Held-out comparison of CHARON with static, matched-authority and
stronger-rate causal MPC, an objective equal-transitions diagnostic, and an
independently trained learned comparator; the retained empirical gate's utility/risk
trade-off; and terminal-round relay-selection disagreement under three
representative model-update attacks. Points are paired estimates and interval
bars are frozen confidence intervals. Policy intervals are Bonferroni-adjusted
98.3333% intervals; the objective equal-transitions diagnostic and the
gate/robustness intervals are 95% intervals. The rate-4 MPC comparison is the
matched-authority primary comparison under the previously frozen -0.003
non-inferiority margin; the adverse rate-8 result remains visible as a
stronger-comparator sensitivity.

Data provenance: generated directly from the frozen gate plus raw policy-cell
and terminal-robustness tables in `evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01`.
The generator validates 14,400 policy rows (2,400 per policy), 14,400
robustness rows, all raw policy point estimates, and both raw operator means
against the gate before writing any artifact.
The generator also validates exact reproduction of the original finite-MPC
branch against `evidence/review-phase11-mpc-rate-alignment-audit/intrinsic-four-mpc-rate-init-factorial-01` before adding
the rate-aligned branch.

Source SHA-256:

- `gate.json`: `a8a218c3faa54093b67aee3d06fc0f8351d2718238e59396467541942af95d5e`
- `policy-cells.csv`: `1cece649e26fa55d0b4fba140082a07d86b5e3bf27b917315bba9594ffd19cc7`
- `terminal-robustness.csv`: `905afa7a86f3e22af959a8a6e8b5fcaa3b35e966f43c96d9a91f46c91b2092cc`
- `Phase-11A gate.json`: `23d9284d71ad9139a4af5ec63f4ed6c75d3b871fd2dfa25c8f86f3094351742c`

Regenerate from the repository root (the wrapper selects a compatible Python
runtime without changing package metadata):

```powershell
node script/run-review-final-statistical-evidence.js
```

Outputs: `final_statistical_evidence.png`, `final_statistical_evidence.pdf`, and `final_statistical_evidence.csv` in both `assets/current/`
and `assets/`. Visible figure text intentionally excludes internal protocol or
release identifiers. The figure reports estimates and intervals rather than a
PASS/BOUND dashboard; interpretation remains in the protocol/results text.
