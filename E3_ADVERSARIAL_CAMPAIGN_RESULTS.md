# CHARON E3 Canonical Adversarial Campaign Results

Run ID: `e3-adversarial-local-canonical-01`  
Runtime: local Hardhat, chain ID 31337  
Public transactions: none  
Decision: `E3_CANONICAL_ADVERSARIAL_CAMPAIGN_PASS`

## Coverage

All 12 predeclared cases passed:

| Trust-chain mutation | Enforced result |
|---|---|
| Unauthorized model commitment | `UnknownModel` |
| Incorrect committed action | Arithmetic fraud challenge succeeded and proposal was rejected |
| Incorrect projected weights | Policy fraud challenge succeeded and proposal was rejected |
| Mutated candidate material/root | `InvalidCandidateMaterial` |
| Fabricated route for a non-selected relay | `InvalidRouteStatus` |
| Reused contextual inference statement | `StatementAlreadyUsed` |
| One reporter for a 2-of-3 policy | `InvalidAttestation` |
| Source receipt changed after signing | `InvalidAttestation` |
| Destination application revert | `TargetExecutionFailed` with no execution receipt persisted |
| Replayed destination message | `AlreadyExecuted` |
| Destination receipt changed after signing | `InvalidAttestation` |
| Eleven confirmations under a twelve-confirmation policy | `InsufficientFinality` |

The positive control finalized the authorized model proposal, selected the
deterministic relay, applied the destination state transition exactly once, and
reached the terminal destination-finalized status.

## Integrity and regression checks

- Evidence: `evidence/e2e-e3/e3-adversarial-local-canonical-01/evidence.json`
- Case table: `evidence/e2e-e3/e3-adversarial-local-canonical-01/cases.csv`
- Receipt log: `evidence/e2e-e3/e3-adversarial-local-canonical-01/receipts.json`
- SHA-256 manifest: 3 files, zero mismatches.
- Focused contract regression: 13/13 tests passed across
  `OptimisticInferenceRegistryV2`, `CanonicalCandidateRouter`, and the
  threshold-attested source/destination adapter path.

## Trust boundary

The receipt tests establish cryptographic binding between an external fact and
the exact digest signed by the reporters. A changed receipt with signatures for
the original digest is rejected. They do not establish that a threshold of
authorized reporters reported a truthful external fact. A colluding 2-of-3
quorum can still attest false information; this profile is not a light client.

## Reproduction

```powershell
npm run evidence:e3-adversarial -- `
  --run `
  --run-id <fresh-run-id>

npm run test:e3-adversarial
```

The evidence runner refuses to overwrite an existing run directory.
