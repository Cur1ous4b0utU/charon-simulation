# Centered-five systems closure runbook

This campaign closes the experimental parts of reviewer concerns 1, 2, 3, and 11 for the
current `26 -> 128 -> 128 -> 10` actor, five-dimensional centered action, and the exact
`21,258 + 20,737 + 20,737 = 62,732` actor/twin-critic aggregation vector.

## Non-negotiable boundaries

- The old actor-351, 21,000-parameter, four-action public evidence remains historical only.
- `scenario3-centered-five-geometric-median-fraud-proof-canonical-01` is superseded because
  its registry still enforced the historical 62,218-coordinate/3,889-block boundary.
- The current registry is `CenteredFiveGeometricMedianFraudProofRegistry`, with exactly
  62,732 coordinates and 3,921 blocks. Do not overwrite or relabel the old run.
- Public campaigns are testnet systems evidence, not a formal safe-RL, light-client, or
  mainnet-economic guarantee.
- Run paid commands sequentially because they share one signer and source-chain nonce stream.

## 0. Funding check

The last read-only Base Sepolia preflight observed about 0.0333 ETH. Before the full paid
campaign, fund the signer to at least 0.06 Base Sepolia ETH so that the retained 0.01 ETH
Scenario-3 bond, deployments, negative lifecycle transactions, and two adapters do not race
for the remaining balance.

## 1. Corrected local Scenario 3 evidence

Before Scenario 3, regenerate the local Trust-V3 failure evidence. This now includes a
temporarily unavailable provider followed by a successful retry, an immutable adapter-address
binding after selection, and a controlled local reorg rollback/replay regression:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-centered-five-trust-v3-local.ps1 `
  -Run `
  -RunId centered-five-e1-e3-trust-v3-failure-campaign-03
```

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-scenario3-centered-five-geometric-median.ps1 `
  -Run `
  -Repetitions 30 `
  -Warmup 3 `
  -Seed Charon2026-centered-five-geometric-median-fraud-proof-r2 `
  -RunId scenario3-centered-five-geometric-median-fraud-proof-canonical-02
```

Expected: 120/120 verified proofs and `registryContract` equal to
`CenteredFiveGeometricMedianFraudProofRegistry` in `summary.json`.

## 2. Public Scenario 3 current-registry campaign

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-centered-five-geometric-median-testnet.ps1 `
  -Send `
  -DeployCurrent `
  -Count 3 `
  -Seed Charon2026-centered-five-geometric-median-testnet `
  -RunId scenario3-centered-five-geometric-median-testnet-canonical-01
```

If interrupted or the RPC times out:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-centered-five-geometric-median-testnet.ps1 `
  -Send `
  -Resume `
  -Count 3 `
  -Seed Charon2026-centered-five-geometric-median-testnet `
  -RunId scenario3-centered-five-geometric-median-testnet-canonical-01
```

## 3. Current Trust-V3 + Hyperlane, Base Sepolia to Ethereum Sepolia

The collector deliberately withdraws the adapter's provider-fee balance, verifies that the
public dispatch is rejected, refunds the adapter, and retries the same frozen route before
waiting for the forward and acknowledgement receipts. This is a real public on-chain
underfunded-provider failure/recovery test; it is not described as a simulated relayer outage.

```powershell
npm run deploy:centered-five-public -- `
  --send `
  --deploy-current `
  --run-id centered-five-public-base-ethereum-deployment-01

npm run evidence:centered-five-public -- `
  --send `
  --run-id centered-five-public-base-ethereum-canonical-01 `
  --timeout-seconds 7200
```

Resume the evidence collector by adding `--resume` to the second command.

## 4. Independent threshold-attested provider on the same current Trust-V3 source stack

This step uses the already generated three local reporter keys and enforces a 2-of-3 quorum.
It is operationally independent of Hyperlane, but is explicitly not a light client.
The current deployment also includes a reverting destination fixture. The collector sends one
mined failing destination execution, verifies rollback of the replay marker, then retries the
same message against the valid application and completes the confirmation policy.

```powershell
npm run deploy:centered-five-attested -- `
  --send `
  --deploy-current `
  --run-id centered-five-public-base-ethereum-attested-deployment-01

npm run evidence:centered-five-attested -- `
  --send `
  --run-id centered-five-public-base-ethereum-attested-canonical-01 `
  --timeout-seconds 3600
```

Resume the evidence collector by adding `--resume` to the second command.

## 5. Current Trust-V3 + Hyperlane, Arbitrum Sepolia to Base Sepolia

This second ordered pair repeats the same predeclared underfunded-dispatch rejection and
fee-recovery retry before completing the public Hyperlane round trip.

```powershell
npm run deploy:centered-five-public -- `
  --config configs/centered-five-public-hyperlane-arbitrum-base-v1.json `
  --send `
  --deploy-current `
  --run-id centered-five-public-arbitrum-base-deployment-01

npm run evidence:centered-five-public -- `
  --config configs/centered-five-public-hyperlane-arbitrum-base-v1.json `
  --deployment deployments/centered-five-public/arbitrumSepolia-baseSepolia-hyperlane-v1.json `
  --send `
  --run-id centered-five-public-arbitrum-base-canonical-01 `
  --timeout-seconds 7200
```

Resume the evidence collector by adding `--resume` to the second command.

## 6. Systems-contribution closure audit

```powershell
npm run audit:centered-five-systems-closure -- `
  --run `
  --run-id centered-five-systems-closure-canonical-01
```

The final decision must be `CENTERED_FIVE_SYSTEMS_CONTRIBUTION_EVIDENCE_CLOSED`.
This audit binds the locked actor result, exact float/fixed audits, Trust V3 negative tests,
corrected local/public optimistic aggregation evidence, two ordered public chain pairs, and
two provider trust models into one checksummed systems-contribution evidence graph.

Liquidity is intentionally reported as `not_applicable_message_transport_no_liquidity_pool`.
The public campaign observes confirmation policies; it does not claim that a public reorg was
induced. Reorg handling is covered only by the deterministic local rollback/replay regression.

## 7. Semantic Byzantine campaign (separate from systems closure)

First run the single-role pilot. Its reduced smoke output is an implementation check only and
cannot unlock the sweep:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-centered-five-signal-backdoor-pilot.ps1 `
  -Run
```

Only if the non-smoke pilot decision is
`CENTERED_FIVE_SIGNAL_BACKDOOR_PILOT_PASS_ADVANCE_TO_3_6_9_SWEEP`, run the predeclared
3/30, 6/30, and 9/30 campaign. At most two condition jobs run concurrently:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-centered-five-signal-backdoor-sweep.ps1 `
  -Stage All `
  -Run `
  -Parallelism 2
```

If interrupted, add `-Resume`. The sweep uses three independent training roles crossed with
ten frozen common-random-number evaluation roles, and reports a two-way bootstrap over
training roles and workload cells. It evaluates telemetry inversion, reward-sign poisoning,
and one trigger-conditioned targeted backdoor. Sybil creation is not simulated: the evaluated
federation has a fixed, permissioned 30-worker membership, so arbitrary identity enrollment is
outside the declared threat model.
