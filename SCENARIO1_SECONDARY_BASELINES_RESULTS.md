# Scenario 1 Secondary Protocol-Abstraction Results

## Evidence status

- Run: `scenario1-secondary-protocol-baselines-01`
- Environment seeds: 81–100
- Workload cells: 20 seeds × 3 schedule families × 2 relay profiles = 120
- CHARON actors: five checksum-verified frozen V2.9.4 clean actors (351–355)
- Primary locked-final evidence modified: no

## Paired constrained-utility results

| Comparison | Mean delta | Two-way bootstrap 95% CI |
|---|---:|---:|
| CHARON − ACHERON | +0.013492 | [+0.011460, +0.015633] |
| CHARON − LayerZero-inspired simulation | +0.017316 | [+0.014955, +0.019738] |
| CHARON − zkBridge-inspired simulation | +0.035876 | [+0.033623, +0.038202] |

## Aggregate simulator metrics

| Policy | Constrained utility | Mean cell p95 latency (ms) | Success rate | Mean cost (gwei) |
|---|---:|---:|---:|---:|
| CHARON | 0.058206 | 346.38 | 0.966490 | 31.62 |
| ACHERON | 0.044715 | 355.03 | 0.966089 | 29.51 |
| LayerZero-inspired (simulation) | 0.040890 | 353.78 | 0.966208 | 30.06 |
| zkBridge-inspired (simulation) | 0.022331 | 435.91 | 0.966495 | 31.18 |

## Interpretation boundary

These results support only a controlled routing-policy comparison on the common CHARON simulator. LayerZero and zkBridge are labelled abstractions. The experiment excludes their production message lifecycle, DVNs/executors, proof system, chain confirmation/finality, liquidity and live network conditions. It must not be written as “CHARON empirically outperforms production LayerZero/zkBridge.”

The defensible statement is:

> On the predeclared post-final synthetic workload, frozen CHARON achieved higher constrained routing utility than ACHERON and two explicitly documented LayerZero-/zkBridge-inspired routing abstractions.

Raw evidence is in `evidence/scenario1-secondary/scenario1-secondary-protocol-baselines-01/`.
