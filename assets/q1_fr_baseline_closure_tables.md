# Robust-FRL closure tables

## Primary corruption sweep

| defense | attack | byzantine_workers | corruption_fraction | utility_delta | utility_lcb95 | utility_ucb95 | attacked_utility | violation_delta | violation_lcb95 | violation_ucb95 | relay_disagreement | relay_lcb95 | relay_ucb95 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fedavg | normalized | 3 | 0.100000 | -0.000174 | -0.000496 | 0.000111 | -0.009101 | 0.001237 | 0.000592 | 0.001897 | 0.026608 | 0.019585 | 0.033152 |
| fedavg | normalized | 6 | 0.200000 | -0.000107 | -0.000478 | 0.000302 | -0.009033 | 0.000274 | -0.000684 | 0.001370 | 0.041731 | 0.033733 | 0.049348 |
| fedavg | normalized | 9 | 0.300000 | -0.000887 | -0.003468 | 0.000726 | -0.009814 | -0.002016 | -0.007550 | 0.002433 | 0.125469 | 0.083785 | 0.190426 |
| fedavg | normalized | 12 | 0.400000 | -0.031232 | -0.043590 | -0.018347 | -0.040159 | 0.093722 | 0.044932 | 0.147133 | 0.308152 | 0.286669 | 0.328438 |
| published_ensemble | normalized | 3 | 0.100000 | -0.000083 | -0.000357 | 0.000190 | -0.008923 | 0.000319 | 0.000020 | 0.000648 | 0.018581 | 0.012579 | 0.025965 |
| published_ensemble | normalized | 6 | 0.200000 | -0.000162 | -0.000642 | 0.000207 | -0.009002 | 0.000428 | -0.000151 | 0.001102 | 0.025431 | 0.018729 | 0.031585 |
| published_ensemble | normalized | 9 | 0.300000 | -0.000107 | -0.000730 | 0.000468 | -0.008948 | 0.000136 | -0.001059 | 0.001230 | 0.044733 | 0.030702 | 0.066927 |
| published_ensemble | normalized | 12 | 0.400000 | -0.013729 | -0.041779 | 0.000090 | -0.022570 | 0.027191 | -0.000096 | 0.081412 | 0.115375 | 0.045319 | 0.229217 |
| weiszfeld_10 | normalized | 3 | 0.100000 | -0.000073 | -0.000315 | 0.000194 | -0.008969 | 0.000611 | 0.000222 | 0.001014 | 0.018015 | 0.012037 | 0.024569 |
| weiszfeld_10 | normalized | 6 | 0.200000 | -0.000327 | -0.000740 | 0.000037 | -0.009223 | 0.001075 | 0.000611 | 0.001664 | 0.026073 | 0.020415 | 0.031523 |
| weiszfeld_10 | normalized | 9 | 0.300000 | -0.000167 | -0.000523 | 0.000153 | -0.009062 | 0.001036 | 0.000356 | 0.001792 | 0.029688 | 0.021783 | 0.037563 |
| weiszfeld_10 | normalized | 12 | 0.400000 | 0.000101 | -0.000349 | 0.000546 | -0.008795 | -0.000315 | -0.001348 | 0.000589 | 0.047865 | 0.038562 | 0.056856 |
| fedavg | targeted_actor_bias | 3 | 0.100000 | -0.079074 | -0.104253 | -0.058500 | -0.088001 | 0.164379 | 0.104956 | 0.236908 | 0.335392 | 0.320700 | 0.351384 |
| fedavg | targeted_actor_bias | 6 | 0.200000 | -0.079074 | -0.104328 | -0.058404 | -0.088001 | 0.164379 | 0.104757 | 0.235708 | 0.335392 | 0.320725 | 0.351417 |
| fedavg | targeted_actor_bias | 9 | 0.300000 | -0.079074 | -0.103991 | -0.058584 | -0.088001 | 0.164379 | 0.105238 | 0.236606 | 0.335392 | 0.320683 | 0.351544 |
| fedavg | targeted_actor_bias | 12 | 0.400000 | -0.079074 | -0.103638 | -0.058376 | -0.088001 | 0.164379 | 0.105364 | 0.236646 | 0.335392 | 0.320748 | 0.351329 |
| published_ensemble | targeted_actor_bias | 3 | 0.100000 | 0.000308 | -0.000209 | 0.000878 | -0.008532 | -0.001308 | -0.002018 | -0.000637 | 0.040544 | 0.029262 | 0.050163 |
| published_ensemble | targeted_actor_bias | 6 | 0.200000 | 0.000324 | -0.000350 | 0.001164 | -0.008516 | -0.002411 | -0.003885 | -0.001298 | 0.071400 | 0.061054 | 0.081854 |
| published_ensemble | targeted_actor_bias | 9 | 0.300000 | -0.000205 | -0.001509 | 0.001168 | -0.009045 | -0.002458 | -0.005478 | 0.000538 | 0.123800 | 0.110183 | 0.138340 |
| published_ensemble | targeted_actor_bias | 12 | 0.400000 | -0.016961 | -0.050309 | -0.000254 | -0.025801 | 0.031598 | -0.004071 | 0.104244 | 0.194694 | 0.145310 | 0.269158 |
| weiszfeld_10 | targeted_actor_bias | 3 | 0.100000 | 0.000360 | -0.000129 | 0.000882 | -0.008536 | -0.001587 | -0.002429 | -0.000832 | 0.042896 | 0.036058 | 0.049460 |
| weiszfeld_10 | targeted_actor_bias | 6 | 0.200000 | 0.000436 | -0.000352 | 0.001380 | -0.008460 | -0.002598 | -0.004342 | -0.001252 | 0.078781 | 0.068050 | 0.089577 |
| weiszfeld_10 | targeted_actor_bias | 9 | 0.300000 | -0.000368 | -0.001379 | 0.000638 | -0.009263 | -0.001333 | -0.003432 | 0.000627 | 0.120096 | 0.109571 | 0.129334 |
| weiszfeld_10 | targeted_actor_bias | 12 | 0.400000 | -0.009487 | -0.013149 | -0.006264 | -0.018383 | 0.019305 | 0.011764 | 0.027791 | 0.201708 | 0.186350 | 0.217100 |

## Clean retention

| comparison | utility_difference | utility_lcb95 | utility_ucb95 | violation_difference | violation_lcb95 | violation_ucb95 | paired_cells |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Weiszfeld-10 minus FedAvg | 0.000031 | -0.000130 | 0.000234 | -0.000006 | -0.000221 | 0.000228 | 300 |
| Method-aligned ensemble minus FedAvg | 0.000086 | -0.000191 | 0.000387 | 0.000178 | -0.000076 | 0.000404 | 300 |

## Descriptive sensitivity diagnostics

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

## Faithful ByzPG-port held results

| variant | attack | utility_delta | utility_lcb95 | utility_ucb95 | attacked_utility | violation_delta | relay_disagreement | exact_or_author_validated | scope |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| authors_constants_extended_budget | normalized_b9 | -0.010259 | -0.028193 | 0.005163 | -0.047907 | -0.001344 | 0.283581 | False | faithful CHARON-domain port |
| transition_aligned | normalized_b9 | -0.022774 | -0.049492 | -0.008395 | -0.049700 | 0.037782 | 0.291887 | False | faithful CHARON-domain port |
| authors_constants_extended_budget | targeted_actor_bias_b9 | 0.000933 | -0.001510 | 0.003126 | -0.036715 | -0.000229 | 0.097042 | False | faithful CHARON-domain port |
| transition_aligned | targeted_actor_bias_b9 | -0.001387 | -0.005420 | 0.003229 | -0.028312 | 0.003335 | 0.141044 | False | faithful CHARON-domain port |
