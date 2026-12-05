# E6 measured-trace competitiveness results

> This file records the measured-only component of E6. The reviewer-requested
> measured-versus-simulator comparison is completed in
> `REVIEW_E6_MEASURED_VS_SIMULATOR_RESULTS.md`.

## Outcome

The diagnostic completed without retraining, federation, testnet transactions, or changes to canonical results.

Across the frozen two-day Phase-7 temporal holdout, the two measured candidates were usually well separated under all three policy trajectories. The primary refined-static reference margin was below `0.02` in only `3/48` eligible epochs (`6.25%`). All three competitive epochs belonged to the Ethereum-to-Arbitrum path on 2026-08-04. CHARON, refined static, and the objective-matched causal policy still selected Hyperlane in every one of those windows.

This explains the clean no-switch result as limited measured competitiveness in the evaluated trace. It does **not** demonstrate prospective adaptive switching or a causal benefit from adaptation.

## Frozen protocol

- Source records: 7,624 independently measured explorer observations.
- Held-out epochs: 48 across six directional paths.
- Candidate set: Hyperlane and LayerZero.
- Selection telemetry: causal EWMA summaries through bucket `t-1`.
- Margin: selection-time `MAUT(top-1) - MAUT(top-2)` under each saved decision row's `weights_after`.
- Descriptive thresholds: `<0.01`, `<0.02`, and `<0.05`.
- Primary competitive-window rule: refined-static reference margin `<0.02`.
- Inferential role: post-hoc descriptive external-validity diagnostic.

## Margin distribution

| Policy | Decisions | P25 | Median | P75 | P95 | `<0.01` | `<0.02` | `<0.05` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Refined static | 48 | 0.210127 | 0.301859 | 0.355738 | 0.470641 | 0.00% | 6.25% | 6.25% |
| CHARON | 240 | 0.208083 | 0.302688 | 0.362417 | 0.463859 | 0.42% | 4.58% | 7.08% |
| Objective-matched causal | 48 | 0.191972 | 0.260282 | 0.317462 | 0.370339 | 2.08% | 6.25% | 12.50% |

The CHARON row contains five frozen actors crossed over the same 48 epochs; the other two rows contain one trajectory each.

## Primary competitive windows

| Epoch | Refined-static margin | Minimum policy/actor margin | Maximum policy/actor margin | CHARON median margin | Choice divergence |
|---|---:|---:|---:|---:|---:|
| Ethereum to Arbitrum, 2026-08-04 12:00 UTC | 0.010646 | 0.006826 | 0.014529 | 0.011804 | No |
| Ethereum to Arbitrum, 2026-08-04 18:00 UTC | 0.018041 | 0.014926 | 0.021677 | 0.019825 | No |
| Ethereum to Arbitrum, 2026-08-04 00:00 UTC | 0.019982 | 0.011850 | 0.024806 | 0.019722 | No |

## Provenance checks

- Recomputed top-1 provider mismatches versus Phase 7: `0/336`.
- Recomputed predicted-utility mismatches at tolerance `1e-12`: `0/336`.
- Maximum absolute predicted-utility difference: `0`.
- Selected provider in the clean replay: Hyperlane for all 336 policy/actor decisions.
- Phase-7 policy-decision SHA-256: `6b6d023cfc75c97fe4acb4d21e8924c721852b8d4e654ea1a9c1136f6b0d3776`.
- Canonical measured-record SHA-256: `51715203f640c772d14aa76eca21d2edd7d67c0a4fce21f04891231757de7e70`.

## Evidence and reproduction

- Protocol: `configs/review-e6-measured-trace-competitiveness-v1.json`
- Diagnostic code: `script/audit_review_e6_measured_trace_competitiveness.js`
- Tested helper code: `script/lib/measured-trace-competitiveness.js`
- Evidence directory: `evidence/review-e6-measured-trace-competitiveness/intrinsic-four-measured-trace-competitiveness-diagnostic-01`
- Machine-readable result: `summary.json`
- Row-level margins: `score-margins.csv`
- Policy summary: `policy-margin-summary.csv`
- Per-path summary: `path-margin-summary.csv`
- Competitive-window table: `competitive-windows.csv`

Preflight:

```powershell
npm run audit:review-e6
```

The completed evidence directory is immutable by default. A new extraction requires a fresh run ID:

```powershell
npm run audit:review-e6 -- --run --run-id <fresh-run-id>
```

## Safe manuscript claim

> On the two-day held-out measured replay, the top-two provider score margin was typically large (median 0.302 for CHARON), and only 3 of 48 epochs met the pre-specified descriptive competitive-window threshold under the frozen refined-static reference. All evaluated policies still selected the same provider in those windows. Thus, the replay characterizes limited measured competitiveness but does not demonstrate natural adaptive switching or its causal benefit.
