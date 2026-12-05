# Centered-five E1/E3 trust chain V3

This local-only revision replaces no historical artifact. E1B-r2/E2/E3 remain evidence for the
historical `26->128->128->8`, 21,000-parameter, four-coordinate actor. V3 uses new contract names,
hash domains, config, tests, runner, and output directory for the current `26->128->128->10`,
21,258-parameter centered-five actor. The 62,732 value remains the actor/Q1/Q2 federation vector;
only the 21,258-parameter actor is executed in deterministic routing inference.

The V3 canonical statement binds the frozen model commitment and neuron Merkle root to the
observation, all three layer outputs, five deterministic tanh coordinates, their centered-five
lift, current/projected/accepted MAUT weights, accept/hold scores, the complete candidate snapshot
root, and route epoch. A contextual hash additionally binds chain ID, registry address, and nonce.
The router accepts only a finalized statement, recomputes the candidate root, scores and gate, and
requires the caller's expected relay and adapter to equal the deterministic selection.

Candidate membership is permissioned and epoch-scoped. Only the router owner may authorize a
snapshot. The snapshot commits the exact ordered candidate records, provider/adapter family,
ordered chain pair, validity interval, and maximum telemetry staleness. Mutation or omission of a
candidate changes the committed root; an unauthorized, out-of-window, or fully stale snapshot is
rejected. This is canonical-set integrity, not permissionless enrollment or Sybil-proof admission.

The reveal-or-slash path commits a 1,024-byte Merkle-chunked artifact containing the model,
trace, policy vectors, and candidate root. A valid reveal refunds the requester's bond; an invalid
proof is rejected; a pending reveal blocks finalization; and a missed response deadline rejects the
statement and credits proposer plus challenger bonds to the requester. Honest computational
challenges credit the challenge bond to the proposer, fraudulent challenges credit both bonds to
the challenger, late challenges are rejected, and a finalized honest proposal returns its bond.

Preflight only:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-centered-five-trust-v3-local.ps1
```

Local negative campaign (about one minute; no public deployment):

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-centered-five-trust-v3-local.ps1 `
  -Run `
  -RunId centered-five-e1-e3-trust-v3-local-01
```

The current public evidence binds the same centered-five actor and Trust V3 statement through two
ordered chain pairs and two provider models:

- Base Sepolia to Ethereum Sepolia through Hyperlane;
- Base Sepolia to Ethereum Sepolia through a 2-of-3 threshold-attested provider model;
- Arbitrum Sepolia to Base Sepolia through Hyperlane.

The public Hyperlane campaign includes an action-fraud challenge, DA reveal/missed-reveal slash,
route/receipt rejection checks, forward delivery, acknowledgement, and destination-finality state.
The Scenario 3 registry is separately deployed for the current 62,732-parameter aggregation trace
and records 12/12 public challenge-resolution chains.

The evidence still does not establish permissionless membership completeness, Sybil-resistant
admission, independent public replication of every DA chunk, economically optimized bond sizes, a
destination light client, or actively induced public-chain reorganizations. Public runs observe the
configured confirmation policy; reorganization behavior is tested only by a controlled local
rollback/replay regression. Liquidity is not applicable to these message-transport routes because
they do not use a token bridge or liquidity pool. Validation seeds 901-920 and locked-final seeds
921-940 were evaluated once under their frozen protocols and are not rerun by Trust V3 tests.
