# CHARON E1B Revision-2 Protocol

Status: implementation profile under local verification

Revision 2 retains the revision-1 neuron/action fraud proofs and adds two missing bindings.

## Canonical policy transition

The proposal commits the current five MAUT weights, four-dimensional actor action,
projected weights, accepted weights, expected hold score, expected proposal score,
maximum degradation tolerance, and accept/hold bit. The verifier reproduces the E0
integer residual lift and bounded-simplex projection exactly. It then checks:

```text
accept = proposedExpectedScore >= holdExpectedScore - tolerance
acceptedWeights = accept ? projectedWeights : currentWeights
```

The scores are committed values in E1B. Their causal derivation from authenticated
telemetry, queue state, and the authorized candidate snapshot is an E2 routing-statement
obligation; revision 2 does not pretend that scalar commitment alone proves them.

## Data availability

The complete inference artifact is encoded deterministically and split into ordered
chunks. The proposal commits the artifact hash, chunk Merkle root, chunk count, and
byte length. Generic chunk revelation is retained for artifact transport auditing.

Chunk availability alone is insufficient because available bytes could be unrelated to
the inference commitments. Revision 2 therefore also supports semantic preimage
requests for the observation vector, each layer-output vector, the action vector,
current/projected/accepted weight vectors, or any model-neuron block. A response is accepted only if its exact canonical width and
hash/Merkle membership match the proposal's model or vector commitment.

During the main challenge window a challenger can bond a request. The proposer must
reveal the requested preimage before a shorter response deadline. A correct response
pays the challenger bond to the proposer. Failure to respond rejects the inference
proposal and pays both bonds to the challenger.

Only one availability request may be active per proposal. This keeps settlement
unambiguous; after a successful response another chunk may be requested while the main
window remains open. Finalization is impossible with a pending availability request.

This is an enforceable availability-challenge mechanism, not a claim that the artifact
is permanently stored by the chain. It guarantees reveal-or-slash for a specifically
requested committed chunk during the configured window.

## Remaining boundary

After revision 2, actor arithmetic, projection arithmetic, accept/hold consistency, and
challenge-window artifact revelation are locally enforceable. E2 must still recompute
the committed expected scores from authenticated inputs, bind the candidate set, select
the relay deterministically, dispatch through an adapter, and bind destination finality.
