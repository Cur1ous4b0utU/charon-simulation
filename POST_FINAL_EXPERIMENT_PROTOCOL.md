# CHARON post-final experimental closure

This package closes five experimental concerns without changing or retuning the locked final evaluation.

1. `audit:post-final-safe-gate-ood` first crosses five frozen actors with fresh seeds 601--620, three schedule families, two relay profiles, and seven nominal/OOD cells. It reports predicted-versus-realized action deltas, harmful acceptances, beneficial rejections, calibration bins, and paired gate-versus-no-gate outcomes. A second frozen run uses seeds 601--610 only to choose a 95% one-sided residual margin and evaluates that margin, without retuning, on disjoint seeds 611--620. The artifact retains both the original and calibrated gates. These are empirical calibration measurements, not a formal safety guarantee.
2. `audit:post-final-byzantine-aggregation` trains common local SAC tensors and applies nested normalized and low-norm collusion attacks at 1, 3, 6, 9, 12, and 15 corrupted workers out of 30. The 15/30 condition is a breakdown-boundary characterization, not a robustness pass condition.
3. The same aggregation campaign records fixed-iteration and converged Weiszfeld objective gaps, movement and stationarity residuals for the joint tensor and actor/Q1/Q2 modules, plus paired task utility for joint-10, converged-joint, and converged-module-wise aggregation.
4. `reproduce:post-final` provides Verify, Smoke, and Canonical modes. `freeze:q1-artifact` creates a clean standalone Git snapshot commit, Git bundle, ZIP, SHA-256 manifest, and DOI handoff note. It never includes `.env` and never mints a DOI or sends public transactions.
5. The action-coordinate audit identifies the dependent-fifth residual lift as asymmetric and verifies the centered-five lift. A fresh centered-five centralized ensemble passes its development gate. The corresponding 30-worker coordinate-median federated ensemble passes 9/10 predeclared criteria and significantly exceeds tuned static routing, but captures 0.598081 of witness headroom against a frozen 0.600000 threshold. The federated branch is therefore retained as a development near-miss with its stop decision unchanged; validation/final seeds and proof/runtime artifacts are not reopened.

Canonical execution:

```powershell
npm run reproduce:post-final -- -Mode Canonical
npm run stats:post-final
npm run freeze:q1-artifact
```

The canonical attack campaign is intentionally expensive because it performs fresh 30-worker SAC training before applying paired attacks. All results remain post-final diagnostics and cannot be used for post-hoc tuning of the already consumed final seeds.
