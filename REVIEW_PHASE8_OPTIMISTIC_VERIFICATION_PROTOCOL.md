# Phase 8 intrinsic-four optimistic-verification audit

This protocol is frozen before the Phase 8 result is produced. It supersedes the
parameter counts in the review checklist that referred to the retired
centered-five controller.

## Canonical architecture correction

The canonical controller is now intrinsic-four. Its joint online tensor is:

- actor: 21,000 parameters;
- Q1: 20,609 parameters;
- Q2: 20,609 parameters;
- total: 62,218 live parameters.

With blocks of 16 coordinates, the trace has 3,889 blocks and 62,224 allocated
slots. Therefore the final block has ten active coordinates and exactly six
padding coordinates. The old 62,732 / 3,921 / four-padding statement applies
only to the superseded centered-five controller and must not be reused.

## Frozen source and arithmetic

The audit reads the 30 ordered worker tensors from held diagnostic seed 1182 and
requires the predeclared SHA-256 of the binary checkpoint. Every finite float64
parameter is quantized to signed Q1e9 using nearest rounding with ties away from
zero. Values must fit signed int64 before any commitment is created.

Signed int64 values use the canonical BN254 residue mapping: non-negative values
map to themselves and negative values map to `p + x`, where `p` is the BN254
scalar field. Decoding rejects the non-canonical middle of the field. Integer
division truncates toward zero, the remainder has the dividend's sign, and
rounding to nearest resolves exact ties away from zero. Overflow and malformed
field residues are rejected rather than wrapped.

## Commitment graph

The audit must materialize and verify this graph:

```text
ordered canonical worker membership
  -> signed worker tensor roots and worker signatures
  -> ordered aggregation-input commitment
  -> active-count-bound iteration/block commitments
  -> final aggregated actor root
  -> authorized model hash
  -> model/action/weight/candidate/provider/context routing binding
```

The last block commits an explicit active count of ten. Its six padding slots
must be zero. Padding is excluded by the active mask from distance and
aggregation arithmetic, cannot appear in the final actor, and cannot be
challenged as a live coordinate. Mutating any padded value must invalidate the
block/trace commitment and be rejected by validation.

## Acceptance and claim boundary

The result is reportable only if boundary and randomized arithmetic vectors
agree across the JavaScript BigInt reference, circuit-semantics adapter, and
Solidity-int256 semantics; all worker signatures and graph edges verify; and all
padding mutation tests reject.

This is a local deterministic integrity audit. It does not replace the Phase 9
independent proposer/challenger lifecycle, and it does not by itself establish a
public-testnet or production-finality claim.
