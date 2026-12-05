# Scenario 3 geometric-median testnet runbook

This run collects public Base Sepolia evidence for the four challenge types in
the optimistic fixed-point geometric-median deployment profile. It does not
require `start-all.bat`, relay nodes, SAC training, or the full CHARON stack.

## Claim boundary

The run supports claims about public-testnet deployment and successful
challenge-resolution execution, including observed receipt gas. It does not
measure blockchain-independent latency or throughput, prove bit-identical
JavaScript `float64` aggregation, validate the challenger economics, or turn
the four circuits into one monolithic SNARK.

The configured signer plays both proposer and test challenger. The transcript
proposal locks a `0.01 ETH` bond until it can be finalized after the challenge
window, while each challenge temporarily requires another `0.01 ETH` before
resolution returns it. Use at least `0.021 ETH` plus deployment/execution gas
for a fresh deployment; `0.025 ETH` is the recommended starting balance.

## 1. Read-only preflight

```powershell
.\script\run-geometric-median-testnet.ps1 `
  -Count 3 `
  -RunId scenario3-geometric-median-testnet-preflight-01
```

This sends no transaction and does not build the large transcript.

## 2. Canonical paid run

Run only after preflight shows a sufficient balance. A fresh run ID is
mandatory because the evidence collector refuses to overwrite output.

```powershell
.\script\run-geometric-median-testnet.ps1 `
  -Send `
  -DeployCurrent `
  -Count 3 `
  -Seed Charon2026-geometric-median-testnet `
  -RunId scenario3-geometric-median-testnet-canonical-01
```

The first canonical run deploys four current Groth16 verifiers and the
registry, builds one testnet-bound transcript, proposes it, and submits three
valid challenge-resolution chains for each of the four proof types (12 real
proofs, 24 challenge/resolution transactions, plus one proposal transaction).
The local transcript/proof work is expected to take tens of minutes.

## 3. Freeze completed evidence

```powershell
npm run freeze:scenario3-geometric-median-testnet -- `
  -RunId scenario3-geometric-median-testnet-canonical-01
```

Freezing validates proof/receipt counts, successful status, unique transaction
hashes, raw proof material, static-call checks, and fee/bond accounting before
writing `SHA256SUMS.json`.

## Failure handling

Do not launch a fresh non-resume run against an existing evidence directory or
edit its checkpoint manually. Deployment files are updated only after confirmed
deployments. If failure occurs while the proposal is still
`PENDING`, resume the same immutable evidence folder instead of creating a
second bonded proposal:

```powershell
.\script\run-geometric-median-testnet.ps1 `
  -Send `
  -Resume `
  -Count 3 `
  -Seed Charon2026-geometric-median-testnet `
  -RunId scenario3-geometric-median-testnet-canonical-01
```

Resume rebuilds and checks all commitments against the existing proposal,
retains confirmed receipts, and skips completed proof records. It refuses to
continue if the proposal is no longer `PENDING`.
