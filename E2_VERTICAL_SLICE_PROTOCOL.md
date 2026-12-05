# CHARON E2 Vertical-Slice Protocol

E2A defines a deployable causal routing statement. A versioned snapshot commits the
complete, strictly relay-ID-sorted candidate material, source/destination chain IDs,
validity interval, and telemetry staleness bound. Each candidate commits its immutable
relay/adapter identifiers plus security, latency, cost, load, reliability, metric epoch,
and eligibility.

Utilities are fixed basis-point values. Security and reliability are benefits; latency
is capped at 2,000 ms, cost at 200 gwei, and load is a cost. The router scores all
non-stale eligible candidates with the E1B accepted Q=1e9 MAUT weights and breaks an
exact tie by the lowest `relayId`.

The deployed accept/hold score is the best authorized eligible candidate score under
current versus projected weights. This uses only the bound snapshot available at the
decision epoch. It deliberately replaces the simulator-only prototype-request score;
the new deployed gate must be evaluated separately before being used for performance
claims.

`selectRoute` requires a finalized E1B-r2 proposal, recomputes both committed gate
scores from the full candidate material, checks the accepted-weight hash, and emits a
route decision bound to proposal, snapshot, relay, adapter, score, and epoch.

E2B registers an adapter implementation for each committed `adapterId`. A selected
route can be dispatched only once by its selector. The adapter returns a message ID,
then exclusively advances the ordered lifecycle `Dispatched -> SourceConfirmed ->
DestinationExecuted -> DestinationFinalized`, or records a terminal failure. Every
transition binds the route decision, message ID, and nonzero receipt/failure hash.

The local mock adapter validates interface and ordering semantics only. Independent
provider execution and chain-specific confirmation/finality policies still require a
real adapter profile and public-network evidence.
