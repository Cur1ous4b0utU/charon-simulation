# V2.8.9 geometric-median federation pilot results

The passed single-model development pilot consists of federated training seed
311, paired V2.8.5 initialization seed 241 and frozen environment seed 321.
Raw evidence is preserved under:

- `evidence/scenario5-v289/v289-geometric-median-federated-sac-training-pilot-01`
- `evidence/scenario1-v289/v289-geometric-median-federated-sac-gate-pilot-01`

The training artifact contains 30 workers, 20 rounds, 600 worker episodes and
the complete geometric-median actor/twin-critic aggregation. Round 10 was
selected by the training-only maximin rule. Its paired LCB versus centralized
initialization was -0.001669 and its worst-cell mean delta was -0.002543, both
inside the predeclared margins.

Frozen pilot results were:

- SAC minus tuned static ACHERON: +0.018197, LCB95 +0.009606;
- SAC minus causal MPC: -0.001482, LCB95 -0.006209;
- SAC minus paired centralized initialization: -0.000106, LCB95 -0.001005;
- expected-witness headroom captured: 93.5%;
- positive gain over static in all six schedule/profile cells;
- safety veto rate 2.2%, mean accepted delta L1 4.842.

All five pilot advancement criteria passed, producing
`PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE`. The simultaneous
`GEOMETRIC_MEDIAN_FEDERATED_SAC_INFERIOR_STOP` is the stricter full/canonical
decision evaluated with only one algorithm seed; it failed causal-MPC LCB and
per-cell safeguards. It must not be reported as a canonical pass. The pilot
authorizes only the predeclared 10-model crossed development ensemble.
