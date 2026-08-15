# Phase 9: independent challenger lifecycle results

## Canonical evidence

The measurement-corrected canonical run is:

`evidence/review-phase9-independent-challenger/intrinsic-four-independent-challenger-canonical-02`

Run `canonical-01` established the same lifecycle result but recorded one
combined localization/recomputation duration in both columns. It is retained as
an implementation-development record and is superseded for performance
reporting by `canonical-02`, which measures the two intervals separately.

## Result

Decision: `PHASE9_INDEPENDENT_CHALLENGER_LIFECYCLE_PASS`.

- All 11 predeclared faults produced the expected outcome.
- Every faulty proposal ended in `CANCELLED`; no rejected call was counted as a
  successful defense while leaving the faulty proposal finalizable.
- The honest authorized-root control finalized.
- The proposer and challenger used distinct funded accounts and distinct OS
  processes communicating only through the local JSON-RPC node.
- The source Phase-8 gate and commitment graph matched their predeclared SHA-256
  hashes.

The fault set covered initialization, distance, inverse weight, coordinate
update, final actor, block localization, padding, withholding, late reveal,
malformed proof, and replay. The wrong-index, malformed-proof, and replay cases
first observed the required rejection and then completed cancellation through a
valid independent challenge.

## Operational measurements

The challenger downloaded and parsed the 21,358-byte Phase-8 commitment graph
for every case. Across the 11 cases:

- mean leaf localization time: 0.00272 ms; maximum: 0.00510 ms;
- mean ordered-root recomputation time: 0.591 ms; maximum: 1.186 ms;
- mean challenge-opening gas: 130,302;
- mean resolution/timeout gas: 56,300;
- maximum challenger-process RSS: 55,156,736 bytes;
- honest finalization gas: 36,910.

Evidence and availability cases have different lifecycle costs. Evidence
challenge openings used 133,054--153,173 gas (145,342 for the first cold-state
case), while DA challenge openings used 91,511 gas. Evidence resolutions used
58,643--58,715 gas; DA timeout resolution used 45,590 gas.

## Interpretation boundary

This run supports the claim that an independently keyed challenger process can
download the authorized graph, localize a mismatch, submit an on-chain ordered
Merkle opening, and drive the proposal to cancellation or timeout slashing. It
also validates honest finalization and replay/status guards.

It does **not** show public-testnet challenger latency, permissionless
reconstruction of the authorized Phase-8 graph, source-chain consensus
finality, or one monolithic SNARK for the entire signed-int64 aggregation. The
authorized root is an immutable trust anchor in this controlled local audit.

## Reproduction

```powershell
node script/audit_review_phase9_independent_challenger.js `
  --config configs/review-phase9-independent-challenger-v1.json `
  --run `
  --run-id intrinsic-four-independent-challenger-canonical-02
```

Raw per-case fields are in `case-results.csv` and `case-results.json`; role-level
receipts, process IDs, CPU/RSS measurements, and rejected transactions are in
`role-processes/`. `deployment.json`, `compiler.json`, `gate.json`, and
`complete.json` provide the deployment and acceptance records.

