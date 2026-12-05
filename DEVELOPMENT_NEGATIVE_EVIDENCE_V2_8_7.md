# V2.8.7 coverage-aware federation: preserved development evidence

V2.8.7 was evaluated as a single-model development pilot. It is not canonical
publication evidence and it did not authorize the remaining ensemble,
validation, final, proof or full-system runs.

## Preserved runs

- Training: `evidence/scenario5-v287/v287-coverage-federated-sac-training-pilot-01`
- Frozen pilot gate: `evidence/scenario1-v287/v287-coverage-federated-sac-gate-pilot-01`
- Federated seed: 281, paired V2.8.5 initialization seed: 241
- Frozen environment seed: 291

Training completed 20 rounds, 30 workers and 600 worker episodes. The planned
eight private Non-IID and twelve uniformly rotated shared-coverage rounds were
executed. No non-finite output occurred and validation/final seeds were not
touched.

## Result

The frozen actor exceeded tuned static ACHERON in all six schedule/profile
cells. Mean SAC minus static was 0.007639 with paired bootstrap 95% interval
[0.004830, 0.011899], and the actor captured 65.9% of expected-witness
headroom. This is positive development evidence for autonomous dynamic weights.

The predeclared gate nevertheless failed:

- SAC minus causal MPC: -0.003353, 95% interval [-0.011016, 0.005227].
- SAC minus paired centralized initialization: -0.002182, 95% interval
  [-0.004235, -0.000231].
- Four of six cells were below the centralized initialization; the largest
  losses were trace-grounded/random-persistent (-0.006537) and
  Pareto-stress/alternating-blocks (-0.004259).
- All four training checkpoints were below the paired initialization on the
  fixed training-only selection workloads. Round 5 was selected only because
  it had the least-negative maximin score.

The recorded decision is `COVERAGE_AWARE_FEDERATED_SAC_INFERIOR_STOP` and the
pilot decision is `PILOT_FAIL_REVIEW_BEFORE_FULL_ENSEMBLE`. Seeds 282--290 were
therefore not run. V2.8.8 may diagnose the server aggregation operator, but it
must not overwrite or relabel this result.
