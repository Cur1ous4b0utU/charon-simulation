# Phase 8 intrinsic-four optimistic-verification audit results

## Decision

`PHASE8_INTRINSIC_FOUR_OPTIMISTIC_VERIFICATION_AUDIT_PASS`

The audit used the 30 ordered worker tensors from the held Phase-5 diagnostic
seed 1182. The source binary checksum was
`68da4017de39f8ed4886a2e4a6db4a1268cbdf815392afa52ab17b032d13d243`.

## Architecture and padding correction

The canonical intrinsic-four tensor contains 21,000 actor, 20,609 Q1, and
20,609 Q2 parameters, or 62,218 live values. At 16 values per block this is
3,889 blocks and 62,224 allocated slots. The final block contains ten live
values and six explicit zero padding values. The old 62,732 / 3,921 / four
padding statement belongs to the retired centered-five controller.

All six padding indices (62,218 through 62,223) were checked. Zero padding did
not change the distance, was excluded from aggregation and the final model, and
a non-zero padding mutation was rejected.

## Signed arithmetic agreement

- signed fixed-point format: Q1e9 in signed int64;
- field mapping: canonical signed residues in the BN254 scalar field;
- division: truncation toward zero;
- remainder: same sign as the dividend;
- rounding: nearest with exact ties away from zero;
- overflow/non-canonical field inputs: rejected.

Nine boundary and signed arithmetic vectors agreed exactly between the BigInt
reference, an actually compiled Circom audit circuit, and an actually executed
Solidity int256 harness. The circuit rejected an invalid rounding witness; the
contract rejected signed-int64 overflow and the non-canonical field middle.
The associated unit tests passed 7/7 and contract tests passed 2/2.

## Commitment graph

The evidence materializes the following local graph:

```text
30-worker ordered membership root
  -> 30 signed Q1e9 worker tensor roots
  -> aggregation-input commitment
  -> 11 iterate roots plus 10 distance/inverse-weight commitment pairs
  -> final 21,000-parameter actor root
  -> authorized intrinsic-four model hash
  -> action/weight/candidate/provider/context routing binding
```

All 30 deterministic audit-worker signatures recovered to their declared
addresses. These are local audit identities, not public-testnet worker keys.

The signed fixed-point actor and the saved float64 ten-step Weiszfeld actor had
RMS parameter difference `2.932e-10` and maximum absolute difference
`8.673e-10`. This is a deployment-profile quantization diagnostic, not a claim
of bit-identical float64 execution.

## Reproduction

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-phase8-optimistic-verification.ps1 `
  -Run `
  -RunId intrinsic-four-optimistic-verification-audit-01
```

Resume/verify an existing completed run with `-Resume`.

Canonical evidence:

- `evidence/review-phase8-optimistic-verification/intrinsic-four-optimistic-verification-audit-01/gate.json`
- `evidence/review-phase8-optimistic-verification/intrinsic-four-optimistic-verification-audit-01/commitment-graph.json`
- `evidence/review-phase8-optimistic-verification/intrinsic-four-optimistic-verification-audit-01/circuit-agreement.json`
- `evidence/review-phase8-optimistic-verification/intrinsic-four-optimistic-verification-audit-01/contract-agreement.json`

The gate and commitment-graph SHA-256 values are respectively
`844e56a0490a09f4d2b642983d8d8b8a31204d1ecb476bd390e8ff20a22a4de0`
and `f0de0b5f65f3c75539d3d40660a9bb5747572e30153af2df844b545321cb3e7f`.

## Claim boundary and next phase

Phase 8 establishes a deterministic local signed-arithmetic and commitment-graph
audit for the intrinsic-four tensor. It does not establish independent
challenger behavior, public-testnet operation, or production finality. Phase 9
must use separate proposer/challenger keys and processes, inject each specified
invalid transition/padding/DA/replay case, and measure localization,
recomputation, resource use, gas, and outcome.
