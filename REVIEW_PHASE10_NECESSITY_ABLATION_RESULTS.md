# Phase 10: CHARON binding-necessity ablation results

## Canonical result

Evidence:

`evidence/review-phase10-necessity-ablation/intrinsic-four-charon-necessity-ablation-canonical-01`

Decision: `PHASE10_CHARON_BINDING_NECESSITY_ABLATION_PASS`.

The source statement was checksum-bound to the Phase-8 intrinsic-four graph
(`26 -> 128 -> 128 -> 8`, 62,218 live parameters). The experiment executed 20
trials for each of six invalid-state families in each arm, plus 20 honest
controls per arm.

| Arm | Invalid accepted | Invalid rejected | Honest accepted |
|---|---:|---:|---:|
| CHARON BOUND | 0/120 (0%) | 120/120 (100%) | 20/20 (100%) |
| UNBOUND property ablation | 120/120 (100%) | 0/120 (0%) | 20/20 (100%) |

Every recorded outcome had a transaction hash, mined receipt, status, block,
and gas value. Replay setup transactions were reported separately and were not
counted as either invalid attempts or honest controls.

## Mechanism/evidence matrix

| Fault | CHARON mechanism | BOUND invalid acceptance | UNBOUND invalid acceptance | Necessity evidence |
|---|---|---:|---:|---|
| Model substitution | Authorized model hash | 0/20 | 20/20 | Supported |
| Action substitution | Action-to-statement binding | 0/20 | 20/20 | Supported |
| Accepted-weight substitution | Accepted-weight binding | 0/20 | 20/20 | Supported |
| Candidate mutation/omission | Ordered candidate-root binding | 0/20 | 20/20 | Supported |
| Provider substitution | Selected-provider binding | 0/20 | 20/20 | Supported |
| Context replay | One-time contextual hash | 0/20 | 20/20 | Supported |

Candidate omission was represented by replacing the committed candidate root
with the zero root after statement construction. Candidate mutation and
omission share the same root-integrity mechanism; neither was treated as a
separate tunable condition.

## Gas diagnostics

Mean gas for a rejected BOUND invalid attempt ranged from 29,122.5 to 30,109.5
across fault families. Mean gas for an accepted UNBOUND invalid attempt ranged
from 31,331.2 to 31,727.2. These values are diagnostic only: a reverting call
terminates earlier than an accepted state transition, so they do not imply a
general cost advantage for the bound design.

## Claim boundary

The result supports the narrow systems claim that CHARON's cryptographic
component bindings and contextual replay guard are necessary for the evaluated
model-to-route integrity property: when these mechanisms are deliberately
removed, all predeclared substitutions are admitted.

The `UNBOUND` arm is a property ablation, not a full ACHERON implementation.
The manuscript may state that ACHERON supplies a control baseline but does not
supply CHARON's evaluated cryptographic route-integrity layer. It must not say
that this experiment found a vulnerability in ACHERON or that ACHERON promised
this property. The run also does not compare control utility, bridge finality,
or public-network security.

## Reproduction

```powershell
node script/audit_review_phase10_necessity_ablation.js `
  --config configs/review-phase10-necessity-ablation-v1.json `
  --run `
  --run-id intrinsic-four-charon-necessity-ablation-canonical-01
```

Use `transactions.csv` for individual receipts, `fault-summary.csv` for the
per-fault rates, `mechanism-matrix.json` for the property mapping, and
`gate.json` for the acceptance decision.

