# Standalone Reclaim ZK-TLS Engineering Report

Date: 2026-07-22

## Decision and implemented scope

Charon does not implement, and should not claim, a combined VDF + ZK-TLS SNARK. The two mechanisms remain independent components. This revision adds a standalone, fail-closed Reclaim `zkFetch` benchmark rather than inventing a combined circuit.

The benchmark uses exact dependencies in `zktls-benchmark/package-lock.json`:

- `@reclaimprotocol/zk-fetch` 1.0.0;
- `@reclaimprotocol/js-sdk` 5.8.2;
- Node.js 24.14.0 for the completed run;
- non-TEE `stwo` engine explicitly selected for every request.

It performs a real HTTPS request, obtains a Reclaim proof package from the attestor network, checks the exact URL/method/response predicate and context binding, verifies the current witness signature with the Reclaim JS SDK, transforms the proof for Solidity, and requires the official Base Sepolia Reclaim verifier to accept an `eth_call`. It also records a gas estimate. No mock, synthetic fallback, TEE mode, or Charon full-stack service is used.

## Canonical completed result

Canonical directory: `evidence/zktls/reclaim-zktls-canonical-02`

- three warm-ups plus 30/30 measured proofs completed;
- mean end-to-end `zkFetch` generation: 877.623 ms;
- p95 end-to-end `zkFetch` generation: 971.192 ms;
- mean strict off-chain signed-proof verification: 116.256 ms;
- p95 strict off-chain signed-proof verification: 125.049 ms;
- mean serialized proof package: 1,246.7 bytes;
- mean sampled process peak RSS: 148,159,010.1 bytes;
- official Base Sepolia verifier: `0xF90085f5Fd1a3bEb8678623409b3811eCeC5f6A5` on chain 84532;
- 30/30 verifier static calls passed;
- mean estimated on-chain signed-claim verification gas: 191,776.4;
- no paid verification transaction was sent, so receipt gas and transaction hashes are intentionally absent.

The generation measurement is wall-clock service latency. It includes network transport, Reclaim attestor protocol, and proof generation. It is not a pure local-prover microbenchmark. The one-proof cold smoke and earlier 10-proof run remain retained but are not the canonical publication sample.

The frozen canonical bundle is `archive/zktls-reclaim-zktls-canonical-02-20260722-121555.zip`. It contains 50 raw-evidence/source-snapshot files and has SHA-256 `e1c15559d742159c337c0b26fa4c9a8a9d69dfe1a0b02a08b8b1a7f8aff5414f`.

## Base Sepolia receipt pilot

Run `reclaim-zktls-testnet-01` completed three additional measured proofs and three paid verification transactions against the official Base Sepolia Reclaim verifier. All proofs passed strict off-chain verification and pre-transaction static verification.

- transaction `0x55fad50278d72e31d9a7f0b7d3dfc7953643fbd96969f2979f1caf712fa79580`, block 44,382,578, gas used 189,066;
- transaction `0x0a2b12ac6afea9ddd30a70f8c4e7d050e48517b18beebafbe402a9df2f63dd7c`, block 44,382,581, gas used 189,078;
- transaction `0x2d0c684b8845fc19b35c7e0c3217c71a296c070d6804212d704bdd3dd050936b`, block 44,382,584, gas used 189,066.

Mean receipt gas was 189,070, compared with a mean pre-send estimate of 191,738. The three receipts record total execution plus L1 fees of 3,516,560,898,960 wei (`0.00000351656089896 ETH` testnet). This three-transaction pilot supports receipt and gas evidence only; it is not the statistical unit used for the 10-proof latency summary.

The frozen receipt bundle is `archive/zktls-reclaim-zktls-testnet-01-20260720-144652.zip`. It contains 20 raw-evidence/source-snapshot files and has SHA-256 `a56f6c03e9658b10f7e7dc709893ed3a0b70b0677b39a4367d1d86a4a0c09785`.

## Cryptographic disclosure

- Proving path: Reclaim `zkFetch`, non-TEE, `stwo` engine.
- Circuit/source ownership: upstream Reclaim packages, not a Charon-authored circuit.
- Curve and R1CS constraint count: not applicable as a Charon Groth16/R1CS circuit and not exposed by the returned proof package.
- Trusted setup: no Charon setup ceremony, Powers of Tau, or `.zkey` is used by this STWO run.
- Proving/verifying keys: not distributed as Charon artifacts by this workflow.
- Returned artifact: HTTP claim data, context, witness identity, and witness signature. It does not expose the underlying low-level STWO transcript for independent local verification.
- Off-chain verification semantics: current-witness signature verification plus strict hash/content binding through the Reclaim JS SDK.
- On-chain verification semantics: Reclaim signed-claim/witness-attestation verification. It is not direct execution of a STWO or SNARK verifier inside the EVM.

Consequently, the defensible paper wording is “third-party Reclaim zkFetch integration and signed proof-package verification,” not “Charon implements a ZK-TLS circuit,” not “the EVM verifies a TLS SNARK,” and not “VDF and ZK-TLS are combined in one SNARK.”

## Reproduction

The benchmark is intentionally separate from the Node 20 Charon stack because current Reclaim dependencies require Node 22 or newer. It does not require `start-all.bat`, relays, aggregator, Watchtower, local chains, or contract redeployment.

Install once from `zktls-benchmark` using Node 22/24:

```powershell
cd "E:\Dai Hoc\NCKH\Charon\charon-simulation\zktls-benchmark"
npm ci
```

The parent `.env` must contain `RECLAIM_ID`, `RECLAIM_SECRET`, and `BASE_SEPOLIA_RPC_URL`. `MY_PRIVATE_KEY` is not required for the completed no-transaction run.

Read-only preflight:

```powershell
cd "E:\Dai Hoc\NCKH\Charon\charon-simulation"
.\script\run-zktls-benchmark.ps1 -Count 1 -Warmup 0 -RunId reclaim-zktls-preflight-01
```

Fresh 30-proof run without paid transactions:

```powershell
.\script\run-zktls-benchmark.ps1 `
  -Run `
  -Count 30 `
  -Warmup 3 `
  -RunId reclaim-zktls-canonical-02
```

Every run requires a new `RunId`; the collector refuses to append to or overwrite a non-empty output directory. `-Send` is a separate paid step and must not be used until testnet transaction count/cost is explicitly authorized.

Freeze a completed canonical no-transaction run only after validating its 30/30 result:

```powershell
.\script\freeze-zktls-evidence.ps1 -RunId reclaim-zktls-canonical-02
```

## Integrated Fast Loop path

The standalone benchmark above remains useful for isolating Reclaim proof-generation and verification cost. The canonical Fast Loop path is now implemented separately in `NewRelayRegistry.submitIntegratedMetrics` and `zktls-benchmark/run_integrated_fast_loop.js`.

For each challenged relay epoch, one atomic submission:

- verifies the official Reclaim signed claim and rejects stale or replayed identifiers;
- requires the exact Fast Loop statement hash in the authenticated Reclaim parameters or context;
- verifies an RSA-2048 Wesolowski proof whose seed is that statement hash;
- verifies a metrics Groth16 proof bound to the same challenge, relay, epoch, metrics and private-sample commitment;
- updates the relay metrics only if every check succeeds.

This supports the claim “integrated cryptographically verified Fast Loop” as atomic common-statement composition. It is deliberately not described as a single combined or recursive SNARK. The public echo endpoint used by the evidence runner validates authenticated statement transport and binding; it is not a production relay telemetry source.

The integrated Base Sepolia run `scenario3-integrated-fast-loop-canonical-01`
is complete with 3/3 atomic common-statement submissions. Mean atomic
submission gas was 3,570,333 and mean total on-chain gas per telemetry epoch,
including the request transaction, was 3,684,415. This three-submission result
supports integration feasibility and receipt/gas evidence; the standalone
30-proof Reclaim run remains the statistical source for ZK-TLS generation and
verification timing.

The isolated dependency audit currently reports 25 transitive findings (13 low, 8 moderate, 4 high). No automated `npm audit fix --force` was applied because it would destroy the pinned, tested dependency graph. This supply-chain risk must be included in Threats to Validity.
