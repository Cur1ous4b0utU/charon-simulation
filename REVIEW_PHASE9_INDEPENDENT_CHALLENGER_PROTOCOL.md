# Phase 9 independent challenger protocol

This protocol is frozen before observing Phase 9 outcomes.

## Roles and execution boundary

The proposer and challenger use different funded accounts and different OS
processes connected to an external local Hardhat JSON-RPC node. The orchestrator
may deploy the registry and prepare deterministic case inputs, but it may not
submit proposer or challenger lifecycle transactions on their behalf.

The authorized truth is the immutable Phase-8 intrinsic-four commitment graph.
Phase 9 tests independent detection, localization, proof transport, dispute
state transitions, timeout behavior, bonds, and gas. It does not claim that the
authorized graph is a permissionless consensus light client.

## Frozen graph and architecture

- intrinsic-four joint tensor: 62,218 live parameters;
- 3,889 blocks of 16 values;
- 62,224 allocated slots and six zero padding coordinates;
- eight graph leaves, seven active and one reserved zero leaf;
- leaf order: initialization, distance, inverse weight, coordinate update,
  final actor, padding policy, DA chunk, reserved zero.

Both the canonical and proposed graph roots use ordered Keccak Merkle trees.
Evidence resolution verifies membership of the canonical leaf in the authorized
root and the mutated leaf in the proposed root. A mismatch cancels the proposal.
Availability challenges instead require a timely chunk reveal authenticated to
the proposed DA root.

## Predeclared cases

The campaign contains one honest finalization control and eleven faults:

1. incorrect initialization;
2. incorrect distance;
3. incorrect inverse weight;
4. incorrect coordinate update;
5. wrong final actor;
6. wrong block index;
7. invalid padding;
8. withheld chunk;
9. late reveal;
10. malformed proof;
11. replayed challenge.

Malformed proof, replay, and wrong-index tests must first observe the expected
rejection and then complete a valid cancellation, so an isolated rejected call
cannot leave a faulty proposal counted as safe. In the wrong-index case, block
3,889 is rejected and the independently localized valid block 3,888 is then
used to cancel the proposal. Withheld and late-reveal cases must end in timeout
slashing.

## Measurements and acceptance

For each case the challenger process records downloaded bytes, localization and
recomputation time, user/system CPU time, maximum RSS, challenge gas, resolution
gas, and final outcome. The honest control must finalize. Every invalid
transition must fail to finalize, every case must match its predeclared outcome,
and proposer/challenger addresses and process IDs must be distinct.
