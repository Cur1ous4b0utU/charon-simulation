# Phase 10 ACHERON/CHARON necessity-ablation protocol

This protocol is frozen before observing Phase-10 outcomes.

## Question and interpretation

The experiment asks which CHARON bindings are necessary for the
model-to-route integrity property. It compares a `CHARON BOUND` lifecycle with
an `UNBOUND` property ablation that deliberately removes model, action,
accepted-weight, candidate-root, provider, and contextual replay checks.

The unbound arm represents the interface available to a control-only system
without CHARON's cryptographic route-integrity layer. It is not presented as a
full reproduction of ACHERON and must not be interpreted as evidence that
ACHERON violates a security property it does not claim to provide.

## Frozen source statement

The canonical model, action, accepted-weight, candidate, provider, and context
hashes are read from the SHA-256-pinned Phase-8 intrinsic-four commitment graph.
The required architecture is `26 -> 128 -> 128 -> 8`, with 62,218 live
actor-plus-twin-critic parameters.

## Arms

1. `CHARON BOUND`: every component must equal its authorized value, the claimed
   route binding must match the domain-separated recomputation, and a context
   hash can be consumed only once.
2. `UNBOUND property ablation`: the same statement-shaped call is accepted
   without authorization, binding, or replay checks.

Both arms use the same canonical statement, mutated fields, local EVM, sender,
trial order, and gas-measurement procedure. No hyperparameter is tuned per
fault.

## Faults and replication

The six predeclared invalid-state families are:

1. model substitution;
2. action substitution;
3. accepted-weight substitution;
4. candidate mutation/omission, represented by omitting the committed candidate
   set and therefore supplying a zero candidate root;
5. provider substitution;
6. context replay, implemented by submitting an already accepted canonical
   contextual statement a second time.

Each fault is repeated 20 times per arm with deterministic domain-separated
trial contexts. Each arm also receives 20 honest controls. Thus each arm has
120 invalid attempts and 20 honest controls.

## Frozen acceptance criteria

- `CHARON BOUND`: 0/120 invalid-state acceptances and 120/120 rejections;
- `UNBOUND`: 120/120 invalid-state acceptances;
- both arms: 20/20 honest-control acceptances;
- every transaction outcome must be unambiguous and backed by a receipt or a
  mined revert receipt.

Primary outputs are invalid-state acceptance and rejection rates by arm and
fault. Gas is diagnostic. The result supports mechanism necessity for this
property only; it does not establish end-to-end bridge security or comparative
control utility.

