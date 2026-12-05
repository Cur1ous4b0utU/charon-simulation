# CHARON E2C Attested Testnet Profile

## Scope

E2C connects the finalized E1B decision and E2 candidate router on Base Sepolia
to an executable receiver on Ethereum Sepolia. It is a threshold-attested
transport profile. It is not a light-client bridge and does not claim that an
Ethereum consensus proof is verified on Base.

The historical `SourceApp -> local Hardhat relays -> TargetReceiver` collector
remains useful integration evidence, but its centralized prover selected a relay
outside the canonical E1B/E2 route binding. E2C does not reinterpret that trace.

## Contracts and trust boundary

`CanonicalAttestedSourceAdapter` is authorized under one E2 adapter ID. It creates
a message ID that commits to both chain IDs, both adapter endpoints, the E2 route
decision, the payload hash, and a monotonic nonce. A fixed reporter set then
attests to three ordered facts:

1. source transaction confirmation;
2. destination receiver execution;
3. destination finality under the configured confirmation-depth policy.

Every attestation is domain-, chain-, contract-, message-, stage-, block-, and
receipt-bound. Signatures must be from distinct authorized reporters and supplied
in increasing signer-address order. E2C uses a 2-of-N threshold by default.

`CanonicalDestinationReceiver` verifies the same reporter quorum, prevents
message replay, executes actual destination calldata, and commits its return data
into the execution receipt. Its source-adapter address is bound exactly once
after cross-chain deployment.

`CanonicalDestinationApplication` is the canonical state-changing E2C target.
Only the bound receiver may write a request key, and each key is single-use.

The reporter quorum can lie or censor. Consequently, E2C supports the claim
"threshold-attested two-chain execution with explicit 12-confirmation destination
policy", not "trustless cross-chain finality". Replacing reporters with a light
client or an independently secured messaging provider is a future adapter profile,
not an assumption hidden by this implementation.

## Confirmation policy

- Source confirmation: a quorum signs the source transaction receipt hash and
  Base Sepolia block number.
- Destination execution: a quorum signs the destination receiver receipt hash
  and Ethereum Sepolia execution block number.
- Destination finality: the same execution block must have at least 12 successor
  confirmations; a quorum signs the confirmation count and immutable policy hash.
- Failure: before finalization, a quorum can record one terminal failure hash.

The 12-confirmation rule is an operational confirmation policy. It is not an
Ethereum finalized-checkpoint proof.

## Safe deployment workflow

Generate three unfunded local reporter wallets (2-of-3 threshold) once:

```powershell
npm run setup:e2c-reporters -- --run
```

Private keys are stored in `.run/e2c-reporters.local.json`, which is excluded by
`.gitignore`; only public addresses are printed. Never upload or archive the local
secret file. The deployer and evidence collector read it automatically.

Set `E2C_SOURCE_ROUTER_ADDRESS` to an already frozen Base Sepolia
`CanonicalCandidateRouter`, or explicitly request deployment of the complete
current E1B-r2/E2 source stack. Set `E2C_REPORTER_ADDRESSES` to at least two distinct,
comma-separated reporter addresses. Reporter keys do not require gas and must not
be committed to the repository.

Read-only preflight:

```powershell
npm run deploy:e2c-attested
```

Paid deployment is deliberately double-gated and requires a new run ID:

```powershell
npm run deploy:e2c-attested -- `
  --send `
  --deploy-current `
  --router-address <BASE_SEPOLIA_CANONICAL_ROUTER> `
  --run-id e2c-attested-deployment-01
```

This deploys and binds the destination receiver and source adapter, then authorizes
the adapter in the frozen router. It does not submit a routed application message.
That remains a separate paid evidence stage so deployment and experiment receipts
cannot be conflated.

If no public router exists yet, deploy the complete current source stack instead:

```powershell
npm run deploy:e2c-attested -- `
  --send `
  --deploy-current `
  --deploy-full-source-stack `
  --run-id e2c-full-stack-deployment-01
```

The full-stack mode deploys the fixed inference verifier, policy verifier,
E1B-r2 registry, and E2 router on Base Sepolia; authorizes the canonical seed-351
model/root from the frozen E1B evidence; then deploys and binds E2C. Its challenge
window is 300 Base Sepolia blocks. It still does not submit experimental messages.

After deployment, run the evidence collector in read-only mode first:

```powershell
npm run evidence:e2c-attested
```

For the paid routed request, set `E2C_REPORTER_PRIVATE_KEYS` to the comma-separated
private keys corresponding to the deployed reporter addresses, then use a fresh
run ID:

```powershell
npm run evidence:e2c-attested -- `
  --send `
  --run-id e2c-public-vertical-slice-01 `
  --timeout-seconds 1800
```

The collector authorizes a complete candidate snapshot, proposes and waits out
the E1B challenge window, finalizes inference, recomputes the causal gate, selects
and dispatches one route, executes the destination application, waits for the
declared confirmation depth, and finalizes the source lifecycle. It checkpoints
each paid stage and refuses to overwrite an existing run ID.
