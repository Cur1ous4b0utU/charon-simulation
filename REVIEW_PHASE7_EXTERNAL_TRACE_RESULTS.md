# Phase 7 external trace replay results

## Canonical evidence

- Raw acquisition/checkpoints: `evidence/review-phase7-external-trace-replay/public-provider-traces-20260801-20260805-v1`
- Reportable replay: `evidence/review-phase7-external-trace-replay/intrinsic-four-external-trace-replay-heldout-r3-01`
- Protocol: `configs/review-phase7-external-trace-replay-r3.json`
- Collector: `script/collect_review_phase7_external_traces.js`
- Replay: `script/evaluate_review_phase7_external_trace_replay.js`

R1 used mutable policy weights as the reporting objective; R2 corrected that
error but exposed a host-time-zone parse error. Both are superseded diagnostic
runs. R3 is the only reportable replay.

## Dataset and temporal protocol

The canonical trace contains 7,624 unique public explorer message records:
3,427 Hyperlane and 4,197 LayerZero. It covers six directed mainnet paths among
Ethereum, Base, and Arbitrum. The raw page set contains 35 Hyperlane GraphQL
pages and 317 LayerZero Scan pages. The canonical JSONL SHA-256 is
`51715203f640c772d14aa76eca21d2edd7d67c0a4fce21f04891231757de7e70`.

The 1--3 August 2026 UTC interval is calibration-only; 3--5 August is held out.
After six-hour bucketing, 48 held-out path/bucket epochs contain observations
from both providers. At bucket `t`, each policy sees EWMA telemetry only through
`t-1`. Calibration quantiles never use the held-out interval.

## Clean replay

| Policy | Decisions | Mean realized operational utility | Success | Availability | Switches | Mean realized-oracle regret |
|---|---:|---:|---:|---:|---:|---:|
| Strongest static | 48 | 0.779373 | 1.000 | 1.000 | 0 | 0.003556 |
| CHARON (5 frozen actors) | 240 | 0.779373 | 1.000 | 1.000 | 0 | 0.003556 |
| Objective-matched causal | 48 | 0.779373 | 1.000 | 1.000 | 0 | 0.003556 |

Every clean policy selected Hyperlane in every eligible bucket. Therefore:

- CHARON minus strongest static: `0.000000 [0.000000, 0.000000]`;
- CHARON minus objective-matched causal: `0.000000 [0.000000, 0.000000]`.

This is a valid negative result, not evidence that adaptive control improves
this trace. The held-out interval is provider-dominant and does not elicit a
clean provider switch. CHARON accepted 204/240 proposed weight updates and held
36/240, but those weight changes did not alter the selected provider.

## Strategic telemetry perturbations

The attacks modify only the causal telemetry view; realized buckets remain
unchanged. The clearest result is candidate omission. When LayerZero is the
strategic target and Hyperlane is omitted, every policy changes choice in all
held-out epochs and loses `0.262770` realized operational utility on average.
Omitting LayerZero while Hyperlane is target has no effect because clean replay
already selects Hyperlane.

LayerZero-targeted collusion changes 29.17% of strongest-static and causal
choices and 30.83% of CHARON actor decisions. Its mean utility effects are
`-0.039506`, `-0.034075`, and `-0.038988`, respectively. LayerZero-targeted
latency/cost understatement changes 12.5% of choices and has a smaller mean
effect (`-0.000448`). Other fixed perturbations do not change the selected
provider in this trace.

## Allowed interpretation

This phase demonstrates a reproducible, causal replay interface over genuinely
independent public provider/path measurements, including actual selection,
switch counts, realized outcomes, and strategic telemetry perturbations. It
does **not** demonstrate a clean-trace advantage for CHARON, comparative
security, prospective production performance, formal safe RL, or a causal
effect of provider choice. LayerZero Scan did not expose a comparable fee field
for these records, so its cost input is neutral and no cross-provider fee claim
is permitted. Hyperlane security configuration was also unavailable in the
selected explorer view, so security is neutral for both providers.

## Reproduction

The existing immutable raw checkpoints can be verified and replayed without a
network refetch:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase7-external-trace-replay.ps1 `
  -Stage All `
  -Run `
  -Resume
```

For a clean acquisition on another machine, omit `-Resume`; this performs
public network reads and refuses to overwrite an existing output directory.
