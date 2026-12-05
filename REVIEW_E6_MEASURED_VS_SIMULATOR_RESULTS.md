# E6 measured-trace versus simulator competitiveness results

## Status

`E6 = CLOSED FOR THE REVIEWER-REQUESTED DESCRIPTIVE SCOPE`.

The audit compares the held-out measured-provider trace with the locked Phase-11 simulator using one common score definition. It does not retrain a model, rerun federation, alter Phase 11, or make a confirmatory distributional-equivalence claim.

## Why a second margin endpoint was required

The measured-only E6 diagnostic used the actual Phase-7 selection objective, which includes failure and availability penalties. The simulator's historical `best_vs_second_best_utility_gap` feature is derived from relay-ranking MAUT scores before endpoint penalties. A direct comparison of those two numbers would therefore mix different semantics.

For the cross-domain comparison, both datasets use:

```text
normalized five-attribute MAUT(top-1)
minus
normalized five-attribute MAUT(top-2)
```

The score is normalized to `[0,1]`. Phase-7-only failure and availability endpoint penalties are excluded from this common diagnostic. The original measured-only result remains preserved separately.

## Frozen sources

### Measured trace

- 7,624 independently measured records.
- 48 held-out eligible epochs across six paths.
- Hyperlane and LayerZero as the two candidates.
- Five frozen CHARON actors plus one refined-static and one causal trajectory.
- Causal telemetry through bucket `t-1`.

### Simulator

- Phase-11 evaluation seeds 7091--7110.
- Three schedule families and two relay profiles.
- 1,600 requests per workload cell and 100 requests per control epoch.
- Twenty frozen CHARON actors.
- Refined static and the objective-equal-transitions causal optimizer.
- One margin observation at each actual controller decision state after epochs 0--14.
- States with fewer than two eligible relays remain in coverage accounting but are excluded from top-two margin quantiles.

## Common-score results

| Policy | Dataset | States with at least two candidates | P25 | Median | P75 | P95 | `<0.01` | `<0.02` | `<0.05` |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Refined static | Measured trace | 48/48 | 0.183945 | 0.245080 | 0.331689 | 0.470641 | 0.00% | 6.25% | 6.25% |
| Refined static | Simulator | 1,646/1,800 | 0.005643 | 0.014484 | 0.029325 | 0.054942 | 38.70% | 62.33% | 93.07% |
| CHARON | Measured trace | 240/240 | 0.176055 | 0.246299 | 0.335703 | 0.461269 | 0.42% | 4.58% | 7.50% |
| CHARON | Simulator | 32,920/36,000 | 0.004813 | 0.011466 | 0.022625 | 0.048403 | 45.55% | 71.03% | 95.59% |
| Causal optimizer | Measured trace | 48/48 | 0.170531 | 0.212868 | 0.284981 | 0.360082 | 2.08% | 6.25% | 12.50% |
| Causal optimizer | Simulator | 1,646/1,800 | 0.005723 | 0.012615 | 0.024555 | 0.050807 | 42.04% | 67.19% | 94.90% |

The clean measured trace is therefore substantially less ranking-competitive than the simulator under all three policy trajectories. For example, under the single frozen refined-static reference, only `6.25%` of measured epochs have margin below `0.02`, compared with `62.33%` of paired-candidate simulator decision states.

## Competitive-state divergence

| Dataset | Static-reference states with at least two candidates | Static margin `<0.02` | Competitive states with a policy/actor choice difference | Any state with a policy/actor choice difference |
|---|---:|---:|---:|---:|
| Measured trace | 48 | 3 (6.25%) | 0 | 0 |
| Simulator | 1,646 | 1,026 (62.33%) | 623 | 842 |

Thus, the simulator not only contains more close top-two states; many of those states are decision-relevant. In `623/1,026` static-reference competitive simulator states, at least one evaluated policy or CHARON actor selects a different relay. In contrast, none of the three measured competitive windows produces a provider-choice difference.

## Lineage verification

- Reconstructed Phase-11 CHARON route sequences: 2,400.
- Reconstructed objective-equal-transitions route sequences: 120.
- Total retained route sequences checked: 2,520.
- Route-sequence mismatches: 0.
- Measured common-score top-1 provider: Hyperlane in all 336 policy/actor decisions, matching the original Phase-7 selections.

These checks establish that the simulator margins were extracted from the same frozen workload and policy trajectories used by Phase 11 rather than from a new or retuned simulation.

## Interpretation and claim boundary

The result supports the following external-validity explanation:

> Under a common normalized MAUT ranking score, the locked simulator contains substantially more close top-two decision states than the two-provider measured trace. The measured replay usually presents a clear winner and therefore offers few opportunities for policy-weight adaptation to alter provider choice. This explains the measured no-switch result but does not establish that the simulator distribution is representative of production or that CHARON provides a causal adaptive benefit on the measured trace.

Do not claim:

- that public networks generally lack competitive routing windows;
- that the simulator matches the production state distribution;
- that measured-trace adaptation improves utility;
- that Hyperlane universally dominates LayerZero;
- comparative provider security.

## Evidence and reproduction

- Protocol: `configs/review-e6-simulator-margin-comparison-v1.json`
- Code: `script/audit_review_e6_simulator_margin_comparison.js`
- Evidence: `evidence/review-e6-simulator-margin-comparison/intrinsic-four-measured-vs-simulator-margin-diagnostic-01`
- Side-by-side table: `domain-margin-summary.csv`
- Competitive-state table: `competitive-state-summary.csv`
- Row-level common margins: `common-margin-observations.csv`
- Machine-readable summary: `summary.json`

Preflight only:

```powershell
npm run audit:review-e6-simulator
```

The completed evidence is immutable by default. A new diagnostic extraction requires a fresh run ID:

```powershell
npm run audit:review-e6-simulator -- --run --run-id <fresh-run-id>
```

