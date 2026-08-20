# Phase 11: intrinsic-four final statistical expansion results

## Canonical result

Evidence:

`evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01`

Decision:
`PHASE11_FINAL_STATISTICAL_EXPANSION_REPORT_AND_NARROW_NO_RETUNING`.

The campaign used the frozen intrinsic-four controller (`26 -> 128 -> 128 ->
8`), 20 independently trained federated CHARON actors, 20 independently
trained ByzPG-inspired comparator actors, and 20 fresh common-random-number
workload seeds. Each actor was crossed with all workload seeds, three schedule
families, and two relay profiles. Validation/final evidence from the older
centered-five architecture was not reused.

The result is deliberately mixed. CHARON is superior to the refined static
policy and to the independent ByzPG-inspired engineering comparator, but it
does not satisfy the predeclared non-inferiority margin against the stronger
finite causal MPC comparator. No seed was replaced and no controller,
baseline, gate, margin, or aggregation rule was retuned after observing this
outcome.

## Primary policy contrasts

The three confirmatory contrasts use two-way actor/workload bootstrap and
Bonferroni-adjusted 98.3333% confidence intervals.

| Contrast | Mean constrained-utility difference | Adjusted 98.3333% CI | Predeclared conclusion |
|---|---:|---:|---|
| CHARON - continuous refined static | +0.014033 | [+0.013265, +0.014791] | CHARON superior |
| CHARON - finite causal MPC | -0.011466 | [-0.012051, -0.010901] | Non-inferiority fails at margin -0.003 |
| CHARON - ByzPG-inspired robust FRL | +0.010779 | [+0.009988, +0.011636] | CHARON superior |

The ByzPG-inspired comparator is an independently initialized engineering
implementation inspired by robust federated RL. It is not an exact,
author-validated reproduction of ByzPG or DecByzPG.

The frozen secondary diagnostic was also unfavorable to CHARON:

| Secondary contrast | Estimate | 95% CI |
|---|---:|---:|
| CHARON - objective-matched causal optimizer under equal simulator transitions | -0.005560 | [-0.006083, -0.005031] |

The final manuscript therefore may not claim that the learned CHARON policy
matches or beats the strongest evaluated causal optimization methods. Its
supported performance claim is narrower: it improves over the frozen refined
static policy and the evaluated independent learned comparator on the
predeclared workload family.

## Empirical gate result

The retained gate is an empirical accept/hold mechanism, not a formal safe-RL
guarantee.

| Current gate - no gate endpoint | Estimate | 95% CI |
|---|---:|---:|
| Mean constrained utility | +0.000019 | [-0.000026, +0.000067] |
| Aggregate operational violation | -0.000132 | [-0.000267, -0.000030] |

The utility lower bound is well above the frozen non-inferiority margin of
-0.003, while the operational-violation interval is strictly below zero.
Consequently, the predeclared empirical gate criterion passes. Across 36,000
classified decisions, the veto rate was 0.4722%, the harmful-acceptance rate
was 8.2778%, and the beneficial-rejection rate was 0%. These rates describe
the evaluated distribution only and must not be presented as a universal
safety guarantee.

## Terminal-round Byzantine aggregation

The terminal update reused identical local tensors for FedAvg and ten-step
Weiszfeld aggregation under the three frozen 9/30 attacks: model replacement,
normalized attack, and adaptive min-max.

| Operator | Mean relay-selection disagreement | Mean utility delta from its clean aggregate |
|---|---:|---:|
| FedAvg | 0.024482 | -0.000076 |
| Weiszfeld-10 | 0.014473 | -0.000021 |

`Weiszfeld-10 - FedAvg` relay disagreement was -0.010009 with 95% CI
[-0.012671, -0.007576]. Its clean-utility contrast was +0.000025 with 95% CI
[-0.000018, +0.000068]. Thus Weiszfeld retained clean utility and reduced the
evaluated attack-induced relay disagreement. This supports robustness only
for the named attacks, 9/30 corruption, the evaluated Non-IID process, and the
terminal-round sensitivity design; it does not establish universal Byzantine
robustness or superiority over every robust aggregator.

## Statistical and execution integrity

- Actor seeds: 7031--7050, paired to central initializations 7001--7020.
- Independent learned-comparator seeds: 7061--7080.
- Fresh shared evaluation seeds: 7091--7110.
- Complete policy-cell rows: 14,400.
- Completed main evaluator checkpoints: 2,520.
- Complete policy-decision rows: 180,000.
- Complete terminal-robustness rows: 14,400.
- The final gate records all 20 CHARON actors, all 20 learned actors, and all
  20 evaluation seeds.
- Actor-level mean variance was `4.4686e-7`; workload-level mean variance was
  `0.23644`, showing that workload heterogeneity dominated actor-replica
  variability in this campaign.

During execution, one deterministic objective-optimizer shard exhausted its
unique local-search neighborhood one transition short of the frozen budget.
The evaluator was corrected to spend the remaining transition by reevaluating
the incumbent without changing the selected target, objective, or search
trajectory. The exact equality `57,400/57,400` simulator transitions was then
enforced for every cell. This was a protocol-compliance repair, not a model or
hyperparameter retuning.

## Claim map

Supports:

- the intrinsic-four controller as the canonical non-redundant SAC action
  parameterization;
- superiority over the frozen continuous refined static comparator;
- superiority over the evaluated independent ByzPG-inspired learned
  comparator;
- a compensating empirical risk benefit from the current gate;
- lower terminal-round attack-induced relay disagreement for Weiszfeld-10
  than FedAvg under the three evaluated 9/30 attacks;
- crossed, multi-actor, multi-workload statistical reporting with a separated
  seed firewall.

Does not support:

- non-inferiority or superiority versus finite causal MPC;
- superiority versus the objective-matched causal optimizer;
- formal safe-RL guarantees;
- an exact ByzPG or DecByzPG reproduction;
- universal Byzantine, public-chain, reorganization, liquidity, or bridge
  security guarantees;
- a claim that federation increases nominal clean utility.

## Reproduction

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase11-final-statistical-expansion.ps1 `
  -Stage All `
  -Run `
  -Resume `
  -Parallelism 3
```

Use `gate.json` for the frozen decisions and intervals, `policy-cells.csv` for
cell-level estimates, `policy-decisions.csv` for decision-level diagnostics,
and `terminal-robustness.csv` for the aggregation comparison. Local integrity
and reproduction metadata are recorded in
`intrinsic-four-final-statistical-expansion-canonical-01_manifest.json`,
`SHA256SUMS.json`, and `REPRODUCE.md` in the same evidence directory. These
files document a verified local state; they are not an immutable public
deposit and do not imply that a DOI has been minted.
