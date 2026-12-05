# CHARON E0--E5 Roadmap Status

Status date: 2026-08-09

| Stage | Status | Canonical evidence / remaining boundary |
|---|---|---|
| E0 fixed-point equivalence | Closed | E0-r2: 105,000 parameters, 2,250 decisions and 240,000 routed requests; zero gate disagreement, zero relay disagreement, zero utility delta |
| E1 trust binding | Core path closed | Model, inference, action, projected/accepted weights, candidate root and selected route are bound; telemetry/reporters remain an explicit trust boundary |
| E2 public vertical slice | Closed | Base Sepolia to Ethereum Sepolia, 10/10 complete lifecycle trials |
| E3 adversarial rejection | Closed locally | 12/12 predeclared attacks rejected; 13/13 focused contract regression tests passed |
| E4 deployment diversity | Closed publicly within the declared scope | E4a: 7/7 cases; E4 contracts: 10/10 tests. Two independent provider families and two ordered public chain pairs have successful evidence. Both clean Hyperlane atomic-acknowledgement lifecycles reached route status 5 with matching destination state |
| E5 paper campaign | Closed with qualified post-final evidence | V2.9.4 locked final, Byzantine evaluation and post-final component ablation remain primary. The seed-firewalled fresh-seed fixed-runtime replication has completed: Q1e9 and float64 were exactly decision-equivalent, while one predeclared profile/schedule performance sub-gate narrowly failed |
| Immutable artifact release | Closed locally; DOI handoff pending | Clean standalone Git snapshot, complete Git bundle, DOI-upload ZIP and SHA-256 manifest were generated; public DOI minting remains an owner action |

## Next gate

E4 must not be represented as complete merely because ten logical relay
candidates exist. E4a implements bounded retry, permissionless timeout
advancement and terminal failure propagation. E4b adds a genuinely independent
provider family: Hyperlane Mailboxes, ISM and relayer delivery rather than the
CHARON 2-of-3 reporter quorum. The clean public evidence is in
`evidence/e4b-public/e4b-hyperlane-atomic-ack-clean-pilot-01`.

The canonical clean Hyperlane sample uses explicit 400,000-gas metadata in both
directions and an atomic authenticated acknowledgement transition. It completed
eight on-chain transactions, consumed 2,365,326 gas across both chains, reached
the destination 14 seconds after Hyperlane dispatch, and completed the full
lifecycle in 666 seconds. The full duration includes the 300-block optimistic
inference challenge window and therefore is not a provider-only latency metric.
The collector was resumed only to reconstruct its checkpoint from already mined
receipts; no protocol retry, redispatch or gas top-up occurred.

Two non-canonical recovery runs remain preserved separately. The original
default-gas run required an IGP top-up after paying for 201,966 destination gas
when 316,211 was required. The explicit-gas predecessor exposed an
acknowledgement/source-confirmation ordering race and was recovered on resume.
Neither recovery duration is used as nominal latency evidence.

The second clean path, Arbitrum Sepolia -> Base Sepolia, is recorded in
`evidence/e4b-public/e4b-hyperlane-arbitrum-base-atomic-ack-clean-pilot-01`.
It completed nine on-chain transactions, consumed 2,421,314 gas across both
chains, delivered the Hyperlane forward message eight seconds after dispatch,
and completed the full inference-to-acknowledgement lifecycle in 3,726 seconds.
The long lifecycle is dominated by the 300-block registry challenge window,
which follows L1 block semantics on Arbitrum; it is not a provider-latency
measurement. No gas top-up, retry or redispatch occurred.

E4 is therefore closed for the declared claim of two provider families and two
ordered public testnet chain pairs. This does not establish arbitrary-chain
generality, production-mainnet finality, or a destination light client. No
intermediate Relay Chain is required by the implemented topology.

The E5 replication is recorded in
`evidence/e5-fixed-runtime/e5-fixed-runtime-replication-canonical-01`. Across
9,000 controller decisions and 960,000 routed requests, the exact Q1e9 runtime
had zero gate disagreement, zero relay disagreement and zero constrained-utility
delta relative to float64. Aggregate fixed-runtime differences were positive
against retuned static ACHERON and both delayed DAO policies, and within the
predeclared aggregate non-inferiority margin against causal MPC. However, the
`pareto_stress`/`persistent_blocks` subgroup was -0.005037 against causal MPC,
narrowly beyond the frozen -0.005000 subgroup margin. The canonical decision is
therefore retained as `E5_FIXED_RUNTIME_REPLICATION_NEGATIVE_NO_RETUNING`. This
is a performance-replication qualification, not a fixed-point deployment gap.
Locked final seeds 41--60 and validation seeds 61--80 were not reused.

All experimental gates in the declared E0--E5 scope are now closed or explicitly
qualified. The remaining owner actions are repository/Zenodo publication and
manuscript integration. The E5 result must be reported as post-final replication
evidence without retuning or threshold relaxation.

A later post-final action-coordinate diagnostic showed that the historical
dependent-fifth residual lift is asymmetric, while the centered-five lift is
exchangeable across all five MAUT objectives. The centered-five centralized
ensemble passed its frozen development gate. Its 30-worker coordinate-median
federated ensemble significantly exceeded tuned static routing and remained
non-inferior to causal MPC and the paired centralized initialization, but
captured 0.598081 of witness headroom against the predeclared 0.600000 gate.
The recorded decision remains a development stop (9/10 criteria passed); no
threshold was relaxed and validation/final seeds were not consumed.

The immutable local release is identified by its generated
`*-IMMUTABLE_COMMIT.txt`, `*-SHA256SUMS.json`, Git bundle and DOI-upload ZIP in
`release/`. A DOI is deliberately not minted by the automation because that
requires the artifact owner's repository account and publication authority.
