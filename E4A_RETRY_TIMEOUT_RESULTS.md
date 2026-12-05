# E4a Controlled Retry and Timeout Results

Canonical run: `e4a-retry-timeout-local-canonical-02`

## Result

The bounded-retry adapter passed all seven predeclared cases against the real
`CanonicalCandidateRouter` lifecycle:

- a transient provider failure advanced to attempt 2 and then reached
  destination finality;
- an expired attempt rejected a late source confirmation;
- a non-executor caller could permissionlessly advance an expired attempt,
  preventing executor-induced deadlock;
- exhausting all three attempts propagated a terminal `Failed` state to the
  router;
- an unauthorized failure report was rejected;
- an out-of-order destination confirmation was rejected; and
- a post-source terminal provider failure propagated to the router.

The campaign generated 34 local transactions and retained their transaction
hashes and gas receipts. The total local gas across deployment, setup and all
five route exercises was 7,048,869 gas. This total is a campaign accounting
number, not per-message public-chain gas.

## Lifecycle semantics

One router-bound message ID is retained across provider attempts:

```text
router dispatch
  -> attempt 1
  -> failure or timeout
  -> attempt 2 ... attempt N
  -> source confirmation -> destination execution -> destination finality
                              or
  -> retry exhaustion -> router Failed
```

Provider attempt state remains inside the adapter while the canonical router
stays in `Dispatched`. A timeout can be advanced by any caller after the block
deadline. Only the configured executor can submit receipts or explicit failure
reports.

## Claim boundary

This is controlled local evidence for one implemented bounded-retry adapter.
Together with E3, it covers timeout, destination revert, quorum failure and
ordered lifecycle rejection. It does **not** establish real-provider diversity
or a second public chain pair. The existing Base Sepolia to Ethereum Sepolia
happy-path evidence remains unchanged.

## Artifacts

- Protocol: `configs/e4a-retry-timeout-campaign-v1.json`
- Contract: `contracts/CanonicalRetryRelayAdapter.sol`
- Evidence: `evidence/e2e-e4/e4a-retry-timeout-local-canonical-02`
- Contract regression: `npm run test:e4-retry` (5/5 passing)
- Campaign: `npm run evidence:e4-retry -- --run --run-id <fresh-run-id>`
