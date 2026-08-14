# Phase 5 held-seed robust-aggregation confirmation

This protocol was frozen after the Phase-5 seed-1181 pilot and its Krum
selection audit, but before running any held Phase-5 seed (1182--1185).

The pilot established that the corruption sweep is informative. It did not
select an operator. The confirmation therefore repeats all seven predeclared
operators, all three representative attacks and the complete 0/3/6/9/12/14
sweep. Operator definitions, attack strengths, aggregation scopes, common
local tensors and evaluation workloads remain those in
`REVIEW_PHASE5_ROBUST_AGGREGATION_PROTOCOL.md`.

## Confirmatory analysis

The only primary scope remains the joint 62,218-parameter actor+Q1+Q2 tensor.
The primary endpoint is relay-selection disagreement, macro-averaged with
equal weight over model replacement, normalized and min-max attacks and over
3/30, 6/30 and 9/30 corruption. Levels 12/30 and 14/30 are boundary
diagnostics and cannot determine the primary conclusion.

Weiszfeld-10 is the canonical candidate, Multi-Krum is the strong challenger,
and FedAvg is the undefended control. All other operators remain reported so
that the held-seed campaign does not drop unfavorable pilot arms. The paired
Weiszfeld-minus-Multi-Krum contrast is estimated by a deterministic
hierarchical bootstrap over held diagnostic seeds and then common workload
cells (20,000 replicates, 95% interval). Lower relay disagreement is better.

Clean retention is assessed as the paired clean constrained-utility difference
from FedAvg with a non-inferiority margin of -0.003. Action RMS, accepted-weight
L1, absolute utility change, operational violations and failures are secondary.
If candidate superiority is inconclusive, Weiszfeld may remain the deployed
choice only for implementation/proof continuity; no statistical superiority
claim is permitted.

## Seed and execution firewall

- Pilot 1181 is consumed and is not part of confirmatory inference.
- Held confirmation seeds are exactly 1182, 1183, 1184 and 1185.
- Each seed writes to a distinct run directory, so at most two seed processes
  may run in parallel without sharing checkpoints.
- Validation 901--920 and final 921--940 remain untouched.
- Low/high Non-IID severity is still blocked until this multi-seed confirmation
  is reviewed.
- This phase cannot create a broad Byzantine guarantee.
