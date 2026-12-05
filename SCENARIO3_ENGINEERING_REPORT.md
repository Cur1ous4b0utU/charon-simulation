# Scenario 3 Engineering Report

Date: 2026-07-23

## Revision outcome

Scenario 3 is no longer based on the unbound 10-worker FedAvg circuit. The
canonical implementation now has two cryptographically linked subsystems:

1. a commitment-bound optimistic fraud proof matching Charon's 30-client
   coordinate-wise-median aggregation; and
2. an integrated Fast Loop transaction that binds Reclaim provenance, an
   RSA-2048 Wesolowski proof, and a private-sample metrics Groth16 proof to one
   relay/challenge/epoch/metrics statement.

The old `zkml_fedavg.circom` artifacts and old evidence directories remain only
for reproducibility. They are not canonical publication evidence after this
revision.

## Commitment-bound robust aggregation proof

Canonical source: `circuits/robust_aggregation.circom`.

The proposal commits to:

- 30 complete worker DQN models, each with 4,869 quantized coordinates;
- an outer Poseidon root over the 30 worker-model roots;
- the coordinate-wise-median global DQN model;
- all 30 x 5 worker MAUT vectors; and
- a data-availability digest recorded with the proposal.

When a proposal is challenged, the challenger selects one DQN coordinate. The
proof opens that coordinate from all 30 committed worker models, sorts the 30
values with a fixed odd-even network, and proves that the committed global value
is the exact even-sample median represented as the sum of the two middle
values. In the same proof it verifies all five MAUT coordinates, deterministic
normalization, rounding, and sum adjustment.

The proof is proposal-bound through a domain derived from chain id, registry
address, proposer, and proposal id. Changing the worker root, global root, MAUT
commitment, challenged coordinate, or any proposed MAUT weight invalidates the
proof.

Cryptographic profile:

- proving system: Groth16;
- curve: BN254/bn128;
- constraints: 477,005;
- wires: 474,492;
- private inputs: 734;
- public inputs: 10;
- workers: 30;
- committed DQN parameters per worker: 4,869;
- Phase 1: `powersOfTau28_hez_final_19.ptau`;
- Phase 2 zkey SHA-256:
  `94d252bce8c56c0aa95cf29cc284c759544a3752c1e1fe75294cc48fb8109d6d`.

`OptimisticModelRegistry.sol` now stores the roots and proof domain, accepts a
coordinate-specific challenge, and supplies the stored values as the verifier's
public signals. The old `modelId`-only soundness gap has been removed.

This is an optimistic coordinate fraud proof. Full correctness detection
assumes that committed model/update data are available to an honest challenger.
The repository still does not claim a complete DA/KZG or omission-resistant
publication protocol.

## Integrated cryptographically verified Fast Loop

Canonical contract entry point:
`NewRelayRegistry.submitIntegratedMetrics`.

One transaction verifies:

1. **Reclaim provenance.** The official Reclaim verifier validates the signed
   HTTPS claim. Its parameters and context must both contain the exact
   statement hash and lowercase Watchtower address; timestamp is checked;
   claim identifiers are replay-protected. Reclaim `claim.owner` is not the
   Charon Watchtower identity and is therefore not used as `contextAddress`.
2. **Wesolowski sequential work.** The RSA-2048 Wesolowski verifier uses the
   same statement hash as its seed at `T=65,536`.
3. **Private-sample metrics aggregation.** `metrics_aggregate.circom` proves
   integer means over eight private samples for load, cost, latency, and
   success rate. Its public signals include the challenge field, relay field,
   epoch, reported metrics, and private-sample commitment.

The statement hash covers:

- chain id and registry address;
- watchtower and relay;
- challenge nonce and relay epoch;
- latency, load, cost, and success rate; and
- private-sample commitment.

Therefore a proof or signed claim cannot be substituted across relay,
challenge, epoch, metrics, or sample commitment.

The proofs remain separate proof systems; integration does not require a
recursive or combined SNARK. The security property comes from common-statement
binding and atomic verification.

Metrics circuit profile:

- proving system: Groth16;
- curve: BN254/bn128;
- constraints: 19,058;
- wires: 19,054;
- private inputs: 33;
- public inputs: 8;
- Phase 2 zkey SHA-256:
  `ab1b7249b09d8756389ae1f367f82d047da6cd378c61648603b315f269e495fe`.

## Verification completed before canonical reruns

- Full robust model commitments were constructed for 30 x 4,869 worker
  coordinates.
- A real robust-aggregation Groth16 proof verified off-chain and in the local
  EVM.
- The root-tampering negative test was rejected.
- Smoke proving time was 12.585 seconds and local verifier gas was 275,892.
  This is a one-proof engineering smoke result, not the publication statistic.
- The metrics circuit generated and verified a real Groth16 proof.
- The local atomic path accepted a real metrics Groth16 proof and a real
  Wesolowski proof; only Reclaim was mocked locally. That transaction used
  2,859,861 gas.
- The official Base Sepolia Reclaim verifier preflight passed at
  `0xF90085f5Fd1a3bEb8678623409b3811eCeC5f6A5`.
- Unit tests: 47/47.
- Contract tests: 11/11, including fail-closed statement binding, invalid
  Reclaim, invalid VDF, invalid Groth16, replay, model-root binding, and
  out-of-range challenges.

Canonical robust-aggregation run
`scenario3-robust-aggregation-canonical-01` is complete:

- 3 warm-up plus 30/30 verified measured proofs;
- 30 distinct challenged coordinates;
- mean proving time 16.747 s, bootstrap 95% CI 15.997-17.501 s;
- mean off-chain verification 19.289 ms;
- mean local-EVM verification gas 275,938;
- mean peak RSS 4.733 GB; and
- tampered-global-root negative test rejected.

Canonical integrated Base Sepolia run
`scenario3-integrated-fast-loop-canonical-01` is complete:

- 3/3 atomic measured submissions completed;
- mean Reclaim generation time 1.920 s;
- mean metrics-Groth16 proving time 0.907 s;
- mean VDF evaluation time 0.194 s and proof-generation time 0.338 s;
- mean atomic submission gas 3,570,333;
- mean total on-chain gas per telemetry epoch, including the request
  transaction, 3,684,415; and
- common-statement binding validated for every submission.

This is feasibility and receipt evidence over three testnet submissions. The
latency sample is too small for a population performance claim, and the gas
cost motivates epoch/batch amortization rather than per-transaction use.

## Canonical rerun commands

No `start-all.bat`, relay swarm, Watchtower process, or aggregator server is
required for these Scenario 3 runs.

### 1. Robust aggregation proof benchmark

```powershell
node script/run_robust_aggregation_benchmark.js `
  --run `
  --repetitions 30 `
  --warmup 3 `
  --seed Charon2026-robust-aggregation-v1 `
  --run-id scenario3-robust-aggregation-canonical-01
```

Expected duration on the recorded laptop is roughly 10-15 minutes. Commitment
construction is performed once; proof trials challenge independently sampled
coordinates of the same fully committed model.

### 2. Integrated Fast Loop read-only preflight

```powershell
.\script\run-integrated-fast-loop.ps1 `
  -Count 3 `
  -Warmup 0 `
  -RunId scenario3-integrated-fast-loop-canonical-01
```

### 3. Integrated Fast Loop Base Sepolia evidence

This command is paid and deploys current artifacts. It generates three real
Reclaim proofs, three metrics Groth16 proofs, three Wesolowski proofs, and three
atomic verification receipts.

```powershell
.\script\run-integrated-fast-loop.ps1 `
  -Send `
  -DeployCurrent `
  -Count 3 `
  -Warmup 0 `
  -RunId scenario3-integrated-fast-loop-canonical-01 `
  -TimeoutSeconds 900
```

Do not run `start-all.bat`. Do not reuse an existing non-empty evidence
directory. Preserve the deployment receipts and proof JSON files produced under
`evidence/scenario3/scenario3-integrated-fast-loop-canonical-01`.

## Scenario 5/Scenario 1 dependency

The exact MAUT aggregation now matches the circuit's quantization, even-sample
median, rounding, and normalization. This changes Scenario 5's training
semantics slightly, so the old Scenario 5 outputs and the frozen Scenario 1
models exported from them are historical. Scenario 5 seeds 1-20, the frozen
ensemble export, and the Scenario 1 held-out evaluation must be regenerated
before publication.

## Remaining claim boundary

- The VDF proves sequential work, not physical/geographic latency.
- Reclaim authenticates the configured HTTPS statement; it does not establish
  endpoint honesty or provider quorum.
- Full DA/KZG remains separate engineering work.
- “Integrated Fast Loop” is supported as atomic common-statement composition.
  Do not call it a single combined or recursive SNARK.
