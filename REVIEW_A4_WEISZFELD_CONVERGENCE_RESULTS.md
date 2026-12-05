# A4 — Weiszfeld iteration-sensitivity diagnostic

## Status

`A4_WEISZFELD_ITERATION_SENSITIVITY_COMPLETE_RESULTS_REPORTABLE`

This is a post-review, frozen-tensor diagnostic. It did not retrain SAC or federation, rerun Phase 11, touch protected validation/final seeds, or change the Phase-5 attacks. The source is the retained 30-worker, 62,218-parameter Phase-5 terminal tensor checkpoint (SHA-256 `ec3edc5d8210442660e19f7aaeb9f07cd493e51bed1477c05aa9f49562386786`).

The canonical run is `intrinsic-four-weiszfeld-iteration-sensitivity-02`. Run `-01` is explicitly invalidated because its provenance assertion compared unequal tensor dimensions; none of its results should be cited.

## Frozen protocol

- Attacks: model replacement (scale 10), normalized (scale 2), and adaptive min-max (boundary fraction 1).
- Byzantine workers: 9/30, 12/30, and 14/30, using the same nested attacker order as Phase 5.
- Aggregation: joint actor+Q1+Q2, arithmetic-mean initialization.
- Profiles: exactly 10, 25, and 50 Weiszfeld iterations, plus a converged reference.
- Distance/coincidence tolerance: `1e-6`, matching Phase 5.
- Converged reference: first movement below `1e-12`, or exact-worker coincidence below `1e-6`; maximum 1,000 iterations.
- Downstream evaluation: the same two replicates, two relay profiles, and three schedule families used by the Phase-5 pilot (12 paired workload cells per condition/profile).
- Descriptive materiality thresholds frozen before A4 downstream evaluation: at least 0.005 absolute relay-disagreement reduction or at least 0.003 reduction in absolute utility effect.

## Provenance and convergence

All nine attacked Weiszfeld-10 actors reproduce the corresponding Phase-5 actor exactly (`maximum absolute difference = 0`). Every attacked condition reached the reference stopping rule; the maximum was 169 iterations.

| Attack | Byzantine | Iterations to reference | Movement after iteration 10 | Full-tensor L2 distance: iteration 10 to reference |
|---|---:|---:|---:|---:|
| Model replacement | 9/30 | 21 | 0.000006254 | 0.000001705 |
| Normalized | 9/30 | 22 | 0.000003056 | 0.000001105 |
| Min-max | 9/30 | 36 | 0.000027003 | 0.000027690 |
| Model replacement | 12/30 | 41 | 0.007080192 | 0.006641366 |
| Normalized | 12/30 | 45 | 0.001231830 | 0.001471281 |
| Min-max | 12/30 | 169 | 0.002196158 | 0.012472839 |
| Model replacement | 14/30 | 122 | 0.075097686 | 0.452917670 |
| Normalized | 14/30 | 149 | 0.006133795 | 0.037723174 |
| Min-max | 14/30 | 76 | 0.003386056 | 0.018137900 |

The min-max 14/30 reference terminates by exact-worker coincidence; the other listed attacked references terminate by the strict movement rule.

## Main 12/30 answer

Additional iterations do **not** materially improve the 12/30 downstream result under any of the three attacks.

| Attack at 12/30 | Relay disagreement, 10 | Relay disagreement, reference | Reference minus 10 | Utility delta, 10 | Utility delta, reference |
|---|---:|---:|---:|---:|---:|
| Model replacement | 3.4375% | 3.4427% | +0.0052 pp | +0.000444 | +0.000456 |
| Normalized | 3.7083% | 3.6927% | -0.0156 pp | +0.000516 | +0.000520 |
| Min-max | 3.5521% | 3.8177% | +0.2656 pp | +0.000479 | +0.000573 |

Accordingly, the Phase-5 12/30 degradation is not explained by ten-step truncation. For min-max, further convergence slightly increases rather than reduces relay disagreement.

## Boundary context

At 9/30, the 10-step and converged actors induce identical downstream summary values for all three attacks. At 14/30, iteration count can affect the model-replacement relay endpoint: disagreement changes from 10.6563% at 10 iterations to 6.1979% at the reference (a 4.4583 percentage-point reduction). This is not a uniform robustness improvement: its utility delta changes from +0.001818 to +0.002422, while normalized and min-max do not show the same large relay reduction.

Therefore the defensible conclusion is narrower than “ten iterations always suffice”: ten-step truncation does not cause the 12/30 boundary result, but it can change behavior in the more extreme 14/30 model-replacement diagnostic.

The coordinate-median-initialization follow-up has now been completed as A4-B. It finds no material downstream initializer effect for the three primary generic attacks at 9/30 or 12/30, while the targeted actor-bias diagnostic shows a boundary-specific relay-disagreement reduction at 12/30. See `REVIEW_A4B_WEISZFELD_INITIALIZATION_RESULTS.md`.

## Evidence and reproduction

- Protocol: `configs/review-a4-weiszfeld-convergence-v1.json`
- Runner: `script/run-review-a4-weiszfeld-convergence.ps1`
- Implementation: `script/audit_review_a4_weiszfeld_convergence.js`
- Canonical gate: `evidence/review-a4-weiszfeld-convergence/intrinsic-four-weiszfeld-iteration-sensitivity-02/gate.json`
- Exact convergence diagnostics: `evidence/review-a4-weiszfeld-convergence/intrinsic-four-weiszfeld-iteration-sensitivity-02/trajectory-diagnostics.csv`
- Downstream paired rows: `evidence/review-a4-weiszfeld-convergence/intrinsic-four-weiszfeld-iteration-sensitivity-02/policy-impact.csv`
- Summary: `evidence/review-a4-weiszfeld-convergence/intrinsic-four-weiszfeld-iteration-sensitivity-02/summary.csv`
- 12/30 materiality analysis: `evidence/review-a4-weiszfeld-convergence/intrinsic-four-weiszfeld-iteration-sensitivity-02/boundary-12of30-analysis.csv`

Reproduction command:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-a4-weiszfeld-convergence.ps1 `
  -Run `
  -RunId <fresh-run-id>
```

## Claim boundary

Supports: a frozen-tensor statement about iteration sensitivity for these three attacks and three corruption levels under the Phase-5 evaluation domain.

Does not support: universal Byzantine robustness; a federated-training guarantee; a new locked-final claim; or any claim about coordinate-median initialization.
