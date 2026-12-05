# E4b Hyperlane Provider Integration

Status: implementation, local regression and clean public bidirectional
provider lifecycles on two ordered chain pairs are complete.

## Why this is a distinct provider family

The existing public vertical slice uses a fixed CHARON 2-of-3 reporter quorum.
The E4b adapter instead dispatches through deployed Hyperlane Mailboxes. A
forward provider message applies the route-bound payload hash at the destination;
the destination then sends a Hyperlane acknowledgement back to the source.
Only the source Mailbox can invoke the adapter acknowledgement handler.

```text
CanonicalCandidateRouter (source)
  -> CanonicalHyperlaneAdapter
  -> source Hyperlane Mailbox
  -> Hyperlane ISM + relayer
  -> destination Hyperlane Mailbox
  -> CanonicalHyperlaneDestination
  -> acknowledgement through Hyperlane
  -> CanonicalHyperlaneAdapter.handle
  -> router DestinationExecuted -> DestinationFinalized
```

This path does not reuse the threshold-attested adapter's reporter signatures.
It does retain Hyperlane's configured ISM, hooks, validators and relayer path as
explicit external trust and liveness dependencies.

## Implemented paths

1. Base Sepolia -> Ethereum Sepolia
   - source Mailbox: `0x6966b0E55883d49BFB24539356a2f8A673E02039`
   - destination Mailbox: `0xfFAEF09B3cd11D9b20d1a19bECca54EEC2884766`
   - reuses the frozen canonical CHARON source router and registry.

2. Arbitrum Sepolia -> Base Sepolia
   - source Mailbox: `0x598facE78a4302f11E3de0bee1894Da0b2Cb71F8`
   - destination Mailbox: `0x6966b0E55883d49BFB24539356a2f8A673E02039`
   - deploys a new canonical fixed-point inference registry and router bound to
     the same authorized model commitment.

The second path has been deployed and executed with a fresh canonical source
stack and the same authorized fixed-point actor commitment.

## Local verification

`npm run test:e4` passes ten contract tests:

- five bounded retry/timeout lifecycle tests;
- bidirectional Mailbox delivery and acknowledgement;
- direct acknowledgement injection and replay rejection;
- source provider-fee underfunding; and
- destination acknowledgement underfunding followed by successful retry.

The tenth regression verifies the atomic-acknowledgement path: if the
authenticated acknowledgement reaches the source Mailbox before the collector
submits its source-confirmation transaction, the adapter atomically confirms the
source and advances destination execution exactly once. Direct injection and
replay remain rejected.

## Public execution order

Deploy the Base Sepolia -> Ethereum Sepolia path first:

```powershell
npm run deploy:e4b-hyperlane -- `
  --send `
  --deploy-current `
  --run-id e4b-hyperlane-base-ethereum-deployment-01
```

Then run one resumable public pilot:

```powershell
npm run evidence:e4b-hyperlane -- `
  --send `
  --run-id e4b-hyperlane-base-ethereum-pilot-01 `
  --timeout-seconds 7200
```

If interrupted after a checkpoint:

```powershell
npm run evidence:e4b-hyperlane -- `
  --send `
  --resume `
  --run-id e4b-hyperlane-base-ethereum-pilot-01 `
  --timeout-seconds 7200
```

The pilot passed:

- deployment evidence:
  `evidence/e4b-deployment/e4b-hyperlane-base-ethereum-deployment-01`;
- public lifecycle evidence:
  `evidence/e4b-public/e4b-hyperlane-base-ethereum-pilot-01`;
- forward provider message:
  `0xec65029f16dd184e2660ef4183223fa272ceb14881ac16d5bccdac933b5af11d`;
- acknowledgement provider message:
  `0xae770f80ca8feb08294cdbff9d8c5acd9f117d0302de9ff31cbf1589908c4aa3`;
- final router status: `5`; and
- destination state matched: `true`.

The first forward attempt was intentionally preserved as recoverable operational
evidence. Its default payment covered 201,966 destination gas, below the
relayer's 316,211-gas requirement. A 200,000-gas IGP top-up recovered the same
message without redispatch. Therefore the recorded 10,350-second lifecycle is a
failure/recovery duration and is not a nominal provider-latency measurement.

## Explicit-gas clean profile

The follow-up profile uses Hyperlane StandardHookMetadata with a 400,000-gas
limit in both directions. `quoteDispatch` and `dispatch` receive the identical
packed metadata, so prefunding is checked against the delivery gas limit that
the relayer will enforce. It uses separate config and deployment files and does
not overwrite the recovered pilot:

- config: `configs/e4b-hyperlane-base-ethereum-sepolia-explicit-gas.json`;
- deployment: `deployments/e4b/baseSepolia-ethereumSepolia-hyperlane-explicit-gas.json`.

The explicit-gas suite inspects the packed
metadata to confirm a 400,000-gas limit for both forward and acknowledgement
messages.

That explicit-gas predecessor delivered successfully but exposed a collector
ordering race: the acknowledgement could arrive before the separate
source-confirmation transaction. It is retained as recovery evidence in
`evidence/e4b-public/e4b-hyperlane-explicit-gas-clean-pilot-01`, not as the
canonical clean sample.

## Canonical atomic-acknowledgement public sample

The current profile keeps the explicit 400,000-gas limits and closes the
ordering race inside the adapter. An authenticated acknowledgement received
while the route is still `Dispatched` atomically performs source confirmation
before advancing destination execution and finalization. The clean deployment
is recorded in:

- config: `configs/e4b-hyperlane-base-ethereum-sepolia-atomic-ack.json`;
- deployment: `deployments/e4b/baseSepolia-ethereumSepolia-hyperlane-atomic-ack.json`;
- deployment evidence:
  `evidence/e4b-deployment/e4b-hyperlane-atomic-ack-deployment-01`;
- lifecycle evidence:
  `evidence/e4b-public/e4b-hyperlane-atomic-ack-clean-pilot-01`.

The public result is:

- forward provider message:
  `0x2b5791961edc727d0d0f21cde9327ae18d4908b1a4b3a61754d21e3bca8a5529`;
- acknowledgement provider message:
  `0xfe8312e99a908ceee211f9b585d4a8b2cfe0015f7b2468e6f754b58188b11498`;
- final router status: `5`;
- destination state matched: `true`;
- eight transactions and 2,365,326 total gas across both chains;
- Hyperlane dispatch to destination delivery: 14 seconds; and
- full lifecycle: 666 seconds, including the 300-block inference challenge
  window.

No interchain-gas top-up, protocol retry or redispatch occurred. The final
`--resume` invocation only reconstructed a collector checkpoint from successful
on-chain receipts after an RPC read-after-write lag; it did not alter the
protocol lifecycle. This v3 run is the canonical Hyperlane correctness sample.

## Second clean public chain pair

The Arbitrum Sepolia -> Base Sepolia deployment and lifecycle are recorded in:

- config: `configs/e4b-hyperlane-arbitrum-base-sepolia.json`;
- deployment: `deployments/e4b/arbitrumSepolia-baseSepolia-hyperlane-atomic-ack.json`;
- deployment evidence:
  `evidence/e4b-deployment/e4b-hyperlane-arbitrum-base-atomic-ack-deployment-01`;
- lifecycle evidence:
  `evidence/e4b-public/e4b-hyperlane-arbitrum-base-atomic-ack-clean-pilot-01`.

The public result is:

- source router: `0x9E1fD754f7395c4fF1FdcdbCB2753FF1673acCAc`;
- source adapter: `0xf6a28b65214974ad8752B6BAB9Be5b863497d96b`;
- destination receiver: `0x420b6617C05151bb2B1c56DE6EB6CE2232D5a402`;
- forward provider message:
  `0x09b4706c5bab2c09c408bde88f6768a54f074e260db9754bdf6ca92bf8e3334f`;
- acknowledgement provider message:
  `0x935cc0e8c748ccd5e41880bd72de6aaf316564931a00ec48d15c7629da1acecf`;
- final router status: `5`;
- destination state matched: `true`;
- nine transactions and 2,421,314 total gas across both chains;
- Hyperlane dispatch to destination delivery: eight seconds; and
- full inference-proposal to acknowledgement lifecycle: 3,726 seconds.

The lifecycle duration is dominated by the 300-block optimistic inference
challenge window. On Arbitrum, the registry's Solidity `block.number` follows
L1 block semantics, so this window took approximately one hour even though the
forward Hyperlane delivery took eight seconds. The collector now probes the
registry's exact `finalize` transition rather than comparing the L2 JSON-RPC
block number with an L1-clock deadline. No gas top-up, protocol retry or
redispatch occurred, and all evidence checksums pass.

Together with the threshold-attested Base Sepolia -> Ethereum Sepolia campaign,
these runs close the declared E4 scope of two independent provider families and
two ordered public testnet chain pairs. They do not imply arbitrary-chain or
production-mainnet generality.
