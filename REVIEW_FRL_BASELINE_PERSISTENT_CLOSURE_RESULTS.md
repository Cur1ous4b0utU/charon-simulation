# Persistent-feedback robust-FRL closure results

Generated from frozen evidence only; no training, tuning, protected validation seed, or final seed was rerun.

## Integrity

- Persistent campaign: **9,180 paired rows**, 45 conditions, 5 training seeds for 27 primary conditions, 1 diagnostic seed for 18 sensitivity conditions, and held evaluation seeds 7251--7260.
- Faithful ByzPG port: **1,800 paired rows**, 2 variants x 3 conditions x 5 training seeds x 10 held evaluation seeds x 6 workload cells.
- Common workload namespace: `REVIEW_FRL_CLOSURE_V1:HELD`.
- Persistent poisoning is broadcast into subsequent rounds; it is not a terminal-tensor-only intervention.

## Primary 9/30 result

| defense | attack | utility_delta | utility_lcb95 | utility_ucb95 | violation_delta | relay_disagreement |
| --- | --- | --- | --- | --- | --- | --- |
| fedavg | normalized | -0.000887 | -0.003468 | 0.000726 | -0.002016 | 0.125469 |
| published_ensemble | normalized | -0.000107 | -0.000730 | 0.000468 | 0.000136 | 0.044733 |
| weiszfeld_10 | normalized | -0.000167 | -0.000523 | 0.000153 | 0.001036 | 0.029688 |
| fedavg | targeted_actor_bias | -0.079074 | -0.103991 | -0.058584 | 0.164379 | 0.335392 |
| published_ensemble | targeted_actor_bias | -0.000205 | -0.001509 | 0.001168 | -0.002458 | 0.123800 |
| weiszfeld_10 | targeted_actor_bias | -0.000368 | -0.001379 | 0.000638 | -0.001333 | 0.120096 |

The identical FedAvg targeted-attack endpoint from 3/30 through 12/30 is a measured saturation effect, not duplicated evidence: the four frozen actor hashes differ, while every attacked policy reaches target cosine/alignment 1.0 and therefore induces the same deterministic held-workload behavior.

## Clean retention relative to FedAvg

| comparison | utility_difference | utility_lcb95 | utility_ucb95 | violation_difference | violation_lcb95 | violation_ucb95 | paired_cells |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Weiszfeld-10 minus FedAvg | 0.000031 | -0.000130 | 0.000234 | -0.000006 | -0.000221 | 0.000228 | 300 |
| Method-aligned ensemble minus FedAvg | 0.000086 | -0.000191 | 0.000387 | 0.000178 | -0.000076 | 0.000404 | 300 |

## Diagnostic sensitivities

These are descriptive single-training-seed sensitivities and must not be promoted to multiseed inferential claims.

| defense | factor | level | utility_delta | violation_delta | relay_disagreement | training_seeds | evaluation_seeds | scope |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fedavg | timing | persistent | -0.000386 | 0.004620 | 0.103031 | 1 | 10 | descriptive |
| fedavg | timing | late onset | -0.000581 | -0.003070 | 0.075240 | 1 | 10 | descriptive |
| fedavg | timing | intermittent | 0.000015 | 0.001141 | 0.027010 | 1 | 10 | descriptive |
| fedavg | Non-IID | low | -0.000103 | 0.005286 | 0.108917 | 1 | 10 | descriptive |
| fedavg | Non-IID | current | -0.000386 | 0.004620 | 0.103031 | 1 | 10 | descriptive |
| fedavg | Non-IID | high | -0.000312 | 0.007122 | 0.119865 | 1 | 10 | descriptive |
| fedavg | participation | 100% | -0.000386 | 0.004620 | 0.103031 | 1 | 10 | descriptive |
| fedavg | participation | 70% | -0.000599 | 0.010383 | 0.133313 | 1 | 10 | descriptive |
| fedavg | local episodes | 1 | -0.000386 | 0.004620 | 0.103031 | 1 | 10 | descriptive |
| fedavg | local episodes | 3 | 0.000518 | -0.000221 | 0.083042 | 1 | 10 | descriptive |
| weiszfeld_10 | timing | persistent | 0.000063 | 0.000903 | 0.028656 | 1 | 10 | descriptive |
| weiszfeld_10 | timing | late onset | -0.000236 | 0.000767 | 0.022469 | 1 | 10 | descriptive |
| weiszfeld_10 | timing | intermittent | -0.000270 | 0.000866 | 0.023958 | 1 | 10 | descriptive |
| weiszfeld_10 | Non-IID | low | -0.000098 | 0.000715 | 0.027729 | 1 | 10 | descriptive |
| weiszfeld_10 | Non-IID | current | 0.000063 | 0.000903 | 0.028656 | 1 | 10 | descriptive |
| weiszfeld_10 | Non-IID | high | -0.000062 | 0.001081 | 0.025042 | 1 | 10 | descriptive |
| weiszfeld_10 | participation | 100% | 0.000063 | 0.000903 | 0.028656 | 1 | 10 | descriptive |
| weiszfeld_10 | participation | 70% | -0.000509 | -0.000108 | 0.023167 | 1 | 10 | descriptive |
| weiszfeld_10 | local episodes | 1 | 0.000063 | 0.000903 | 0.028656 | 1 | 10 | descriptive |
| weiszfeld_10 | local episodes | 3 | -0.000149 | -0.001331 | 0.051344 | 1 | 10 | descriptive |
| published_ensemble | timing | persistent | -0.000394 | 0.001580 | 0.039104 | 1 | 10 | descriptive |
| published_ensemble | timing | late onset | -0.000162 | -0.000337 | 0.025729 | 1 | 10 | descriptive |
| published_ensemble | timing | intermittent | -0.000289 | 0.001200 | 0.024646 | 1 | 10 | descriptive |
| published_ensemble | Non-IID | low | -0.000499 | 0.001402 | 0.039135 | 1 | 10 | descriptive |
| published_ensemble | Non-IID | current | -0.000394 | 0.001580 | 0.039104 | 1 | 10 | descriptive |
| published_ensemble | Non-IID | high | -0.000711 | 0.002698 | 0.053323 | 1 | 10 | descriptive |
| published_ensemble | participation | 100% | -0.000394 | 0.001580 | 0.039104 | 1 | 10 | descriptive |
| published_ensemble | participation | 70% | 0.000004 | -0.001584 | 0.059573 | 1 | 10 | descriptive |
| published_ensemble | local episodes | 1 | -0.000394 | 0.001580 | 0.039104 | 1 | 10 | descriptive |
| published_ensemble | local episodes | 3 | -0.000650 | -0.000895 | 0.046552 | 1 | 10 | descriptive |

## Faithful ByzPG held evaluation

| variant | attack | utility_delta | utility_lcb95 | utility_ucb95 | attacked_utility | violation_delta | relay_disagreement | exact_or_author_validated | scope |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| authors_constants_extended_budget | normalized_b9 | -0.010259 | -0.028193 | 0.005163 | -0.047907 | -0.001344 | 0.283581 | False | faithful CHARON-domain port |
| transition_aligned | normalized_b9 | -0.022774 | -0.049492 | -0.008395 | -0.049700 | 0.037782 | 0.291887 | False | faithful CHARON-domain port |
| authors_constants_extended_budget | targeted_actor_bias_b9 | 0.000933 | -0.001510 | 0.003126 | -0.036715 | -0.000229 | 0.097042 | False | faithful CHARON-domain port |
| transition_aligned | targeted_actor_bias_b9 | -0.001387 | -0.005420 | 0.003229 | -0.028312 | 0.003335 | 0.141044 | False | faithful CHARON-domain port |

## Figures

- `assets/current/q1_persistent_feedback_robustness.png` / `.pdf`: recommended main or robustness figure.
- `assets/current/q1_byzpg_faithful_port_held.png` / `.pdf`: supplementary figure; keep the scope qualifier in its caption.
- Timing, Non-IID, participation, local-episode, and clean-retention results are **TABLE_RECOMMENDED**.

## Claim boundaries

Supports: empirical robustness under persistent Normalized and targeted actor-bias poisoning at 3/30, 6/30, 9/30, and 12/30 workers, plus named descriptive sensitivities.

Does **not** support: a formal training guarantee, universal Byzantine robustness, theorem transfer from the 2025 ensemble paper, or an exact/author-validated continuous-action ByzPG/DecByzPG reproduction. The native upstream CartPole executions establish code provenance only.
