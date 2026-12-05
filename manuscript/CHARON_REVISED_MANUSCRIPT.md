# Charon: Adaptive Cross-Chain Routing with Robust Federated Learning and Verifiable Telemetry

> Working revision source, 2026-07-26. This Markdown manuscript replaces the
> unsupported claims in the legacy `Charon.pdf`. Author names, venue template,
> citation keys, and final figure numbering will be restored when an editable
> LaTeX/Word source is supplied. Numeric results below are restricted to the
> canonical evidence listed in `PUBLICATION_EVIDENCE_MAP.md`.

## Abstract

Cross-chain applications must choose among heterogeneous relays whose latency,
cost, load, and reliability vary over time. Static routing is predictable but
cannot react to changing relay conditions, whereas adaptive routing introduces
new questions about training stability, telemetry provenance, and verifiable
model aggregation. We present Charon, a two-timescale cross-chain routing
prototype that decouples transaction dispatch from background federated
reinforcement learning (FRL). Thirty non-identically distributed DQN clients
train local policies whose full tensors are combined using coordinate-wise
median aggregation. An optimistic fraud-proof path commits complete worker and
global models and verifies a challenged coordinate together with all MAUT
weights. The Fast Loop atomically binds an official Reclaim signed HTTPS claim,
an RSA-2048 Wesolowski sequential-work proof, and a metrics Groth16 proof to the
same relay, challenge, epoch, metrics, and private-sample commitment.

We evaluate the implementation using six separated evidence classes rather
than treating all measurements as public-chain performance. In a crossed
simulation of 20 independently trained frozen models and 20 disjoint held-out
workloads, Charon preserves balanced utility relative to static Acheron and
reduces nominal median routing latency by 39.18 ms, at a 6.25-gwei synthetic
cost premium. The sustainable simulated-load threshold is 60 tx/s for both
systems. A controlled-local 1,000-message pipeline completes all transactions
at 1.48 tx/s mean trial throughput; this is not public-chain TPS. The robust
aggregation proof verifies 30/30 trials with 16.75-s mean proving time and
275,938 mean local-EVM gas. Three Base Sepolia Fast Loop submissions validate
atomic statement binding at 3.68 million mean total gas per telemetry epoch.
Finally, a 140-run ablation shows that median federation, rather than an
isolated local DQN, is the primary driver of consensus recovery under the
implemented synthetic Non-IID shift. Charon therefore offers an adaptive,
verifiable routing trade-off; it is not claimed to universally dominate static
routers or to prove physical network latency.

**Index Terms—** cross-chain routing, federated reinforcement learning,
robust aggregation, optimistic fraud proofs, verifiable telemetry,
zero-knowledge proofs, verifiable delay functions.

## I. Introduction

Cross-chain routing is a multi-objective decision problem. A route that is
cheap at one instant may become congested, unreliable, or slow, and the best
choice depends on application preferences. Multi-relay systems expose this
choice but often retain static weights or governance-mediated reconfiguration.
An adaptive controller can respond faster, yet it also expands the trusted
computing base: telemetry may be stale or replayed, federated clients may
submit inconsistent models, and learning may block transaction processing if
training and dispatch share a synchronous path.

Charon addresses these engineering issues through separation and explicit
binding. Its Fast Loop updates verified relay metrics and routes transactions
using the latest accepted policy. Its Slow Loop trains DQN policies across
Non-IID clients and periodically proposes a coordinate-median global model.
The two loops run independently. Cryptographic mechanisms are not collapsed
into an unspecified "aggregate proof": each proof retains its own semantics,
and the integrated contract accepts an update only when all proofs authenticate
the same statement.

This revision makes four contributions:

1. **Frozen-model held-out routing evaluation.** Twenty independent FRL models
   are crossed with 20 disjoint evaluation workloads without online learning,
   preventing evaluation-time adaptation from contaminating the comparison.
2. **Commitment-bound robust aggregation.** An optimistic Groth16 fraud proof
   binds 30 complete worker DQN models, a coordinate-median global model, all
   worker MAUT vectors, a proposal domain, and a data-availability digest.
3. **Atomic verifiable telemetry composition.** The Fast Loop verifies Reclaim
   provenance, Wesolowski sequential work, and private-sample metric
   aggregation against one common statement in one transaction. This is atomic
   composition, not a combined or recursive SNARK.
4. **Mechanism-separating ablations.** Paired dual-loop experiments isolate
   queueing effects, while a 2 x 2 self-healing ablation separates federation
   from the controller and tests several synthetic shift ratios.

The central empirical conclusion is deliberately narrower than in the legacy
manuscript: Charon provides an adaptive latency/cost trade-off and implemented
verification paths, but does not universally outperform every routing policy,
prove physical latency, or implement complete data availability.

## II. System and Claim Boundaries

Charon contains three distinct measurement domains:

- **routing simulation**, used for policy comparison and offered-load studies;
- **controlled-local execution**, used to measure the implemented multi-stage
  pipeline without public-chain consensus noise; and
- **public-testnet evidence**, used to establish deployment, receipt, gas, and
  end-to-end integration feasibility.

These domains are reported separately. Simulated throughput is not blockchain
TPS, controlled-local latency is not public-chain finality, and a three-receipt
testnet pilot is not used as an inferential latency sample.

The threat model likewise separates mechanisms. Reclaim proves that a signed
claim was produced for specified HTTPS data and context; it does not make an
adversarial endpoint truthful. The Wesolowski construction establishes
sequential work for a declared delay parameter; it does not establish a
hardware-independent wall-clock, geographic distance, or physical network
latency. The optimistic model proof detects a challenged inconsistent
coordinate only when committed model/update data are available to a challenger.
Charon currently records a data-availability digest but does not implement a
complete DA/KZG publication protocol.

## III. Architecture

### A. Two-timescale execution

The Fast Loop consumes the latest accepted telemetry and global scoring policy
without waiting for local DQN training or federation. The Slow Loop collects
local learning updates, constructs a robust global proposal, and updates the
cached policy after verification. Transaction dispatch is therefore not
serialized behind a federation window.

### B. Federated routing policy

Each of 30 workers runs a DQN over relay observations. The revised experiments
aggregate all 4,869 DQN parameters coordinate-wise using the median. Training
data are synthetic and Non-IID. Scenario 1 evaluation freezes each exported
global tensor, sets epsilon to zero, and disables replay/local training.

### C. Robust model proposal

The robust-aggregation circuit commits the 30 full worker models, the proposed
global model, and all 30 x 5 MAUT values. A challenge selects a DQN coordinate;
the circuit opens that coordinate for all workers, sorts the values, and checks
the even-sample median. It also checks MAUT median aggregation,
normalization/rounding, and proposal binding. This is an optimistic
coordinate-challenge protocol, not a proof of every coordinate in one receipt.

### D. Integrated Fast Loop

For a challenged relay epoch, the statement includes chain and registry,
Watchtower and relay, challenge nonce, relay epoch, reported metrics, and the
private-sample commitment. `submitIntegratedMetrics` accepts the update only if
the official Reclaim verifier, RSA-2048 Wesolowski verifier, and metrics
Groth16 verifier all accept artifacts bound to this statement. Replays and
cross-statement substitution fail closed.

## IV. Experimental Methodology

The experimental suite comprises six scenarios.

1. **Routing quality and load:** crossed frozen-model/held-out-workload
   simulation, 20 x 20 cells and 1,000 transactions per cell/load.
2. **Security negative tests:** 14 deterministic and 100 fuzzed mutations of a
   previously validated signed ZK-TLS fixture.
3. **Cryptographic feasibility:** 30-proof robust-aggregation, standalone
   Reclaim and Wesolowski benchmarks, local EVM verification, and public-testnet
   gas/integration receipts.
4. **Two-loop ablation:** paired common-random-number discrete-event comparison
   over 20 seeds and offered loads from 1 to 80 simulated tx/s.
5. **FRL training:** 20 independent seeds, 30 DQN clients, 2,700 local
   observations/client, 200 federation rounds, hyperparameter sensitivity, and
   one-round deterministic attack replay.
6. **Self-healing mechanisms:** 140 runs covering four causal arms and four
   synthetic shift ratios.

Confidence intervals are computed over the independent unit declared for each
scenario. Crossed Scenario 1 inference resamples both training-model and
workload axes. Testnet pilots with three receipts are reported descriptively.

## V. Results

### A. Scenario 1: frozen FRL routing

At the nominal 5.12-tx/s simulated workload, Charon obtains utility 0.79470,
median latency 146.30 ms, p95 latency 331.63 ms, and synthetic cost 29.05 gwei.
Acheron obtains 0.79605, 185.48 ms, 397.86 ms, and 22.81 gwei, respectively.
The Charon-minus-Acheron utility difference is -0.00135 (crossed 95% CI
[-0.00966, 0.00563]). Median latency is 39.18 ms lower (95% CI
[21.24, 58.06] reduction; Holm p=0.00141), while synthetic cost is 6.25 gwei
higher (95% CI [3.25, 9.22]). The p95 reduction does not remain significant
after Holm adjustment (p=0.0794).

The maximum tested sustainable simulated load under the declared 80%-of-cells
criterion is 60 tx/s for both Charon and Acheron. At 80 tx/s, Charon's
sustainable-cell rate falls to 0.605 and its mean p95 reaches 7.43 s. Thus the
data support a nominal median-latency/cost trade-off, not throughput dominance.
LayerZero and zkBridge values are reported only as fixed-path routing
abstractions that exclude their production protocol lifecycles.

### B. Scenario 2: fail-closed behavior

All 114 controlled negative cases pass. The suite covers URL, method, response
predicate, context, packaged witness signature, freshness, and replay binding.
It does not cover chain reorganization, provider quorum, or common-mode oracle
failure.

### C. Scenario 3: cryptographic feasibility

The commitment-bound robust-aggregation circuit contains 477,005 constraints.
All 30 measured proofs verify. Mean proving time is 16.747 s (bootstrap 95% CI
15.997-17.501 s), mean off-chain verification is 19.289 ms, and mean local-EVM
verification is 275,938 gas. Constructing commitments for the complete 30 x
4,869 worker model set takes 81.73 s and mean peak RSS is 4.73 GB. These costs
fit an optimistic background/dispute path rather than per-transaction routing.

The standalone RSA-2048 Wesolowski benchmark at `T=65,536` verifies 30/30
trials. Mean evaluation and proof-generation times are 0.953 s and 1.478 s;
mean local receipt gas is 2.65 million. The result supports sequential work and
epoch/batch amortization, not physical latency.

The standalone Reclaim run completes 30/30 proof packages with 0.878-s mean
end-to-end generation and 116-ms mean strict off-chain verification. Three
integrated Base Sepolia submissions then validate common-statement binding.
Mean atomic submission gas is 3.57 million and mean total on-chain gas per
telemetry epoch is 3.68 million. This small testnet sample establishes
integration feasibility and gas, not a population latency distribution.

### D. Scenario 4: two-timescale decoupling

The paired simulation applies identical arrivals and relay conditions to both
architectures. The dual loop sustains every tested load through 80 simulated
tx/s, whereas the sequential single loop meets the declared criterion through
40 tx/s. At 80 tx/s, dual-loop delivered throughput exceeds single-loop
throughput by 14.91 tx/s (paired 95% CI 13.42-16.48), and its p95 latency is
32.94 s lower. The result demonstrates queueing consequences of the modeled
coupling. The 8-15 s aggregation window is a sensitivity parameter, not a
measured proof or federation latency.

### E. Scenario 5: FRL training behavior

Across 20 seeds, full-tensor coordinate-median federation contracts worker
model disagreement and parameter-update magnitude. Reward does not increase
monotonically, so the result is described as stability and adaptation rather
than proof of optimal-policy convergence. The robustness evaluation is a
one-round deterministic replay with 30% attacked workers. Because attacked
outputs are not fed into subsequent rounds, it supports only one-round robust
aggregation sensitivity, not persistent or adaptive poisoning resistance.

### F. Scenario 6: self-healing mechanisms

With one shifted worker, local DQN without controller recovers in 0/20 seeds
and ends at mean consensus gap 19.022. Enabling the controller produces 20/20
sustained recovery and gap 0.577. Median federation without controller also
produces 20/20 sustained recovery, at gap 0.273; adding the controller reduces
this to 0.190 and advances sustained recovery from step 29 to step 25.

At controller-off parity, federation reduces final gap by 18.749 points
(paired 95% CI 17.597-19.849 in absolute improvement). The controller's
additional swarm effect is 0.083 points (95% CI 0.052-0.113). Controller-free
median swarms retain 100% sustained recovery for 1, 5, 9, and 15 shifted
workers, with final gaps from 0.273 to 0.301. These are synthetic Non-IID shifts,
not adaptive Byzantine attacks. A small consensus gap also does not imply
return to the original target: the one-worker median-swarm target deviation is
8.267.

## VI. Threats to Validity

The main routing and learning experiments use synthetic traces, costs, and
Non-IID shifts. LayerZero and zkBridge are routing abstractions, not production
deployments. Training seed materially affects high-load behavior. Controlled
local E2E results share batches within trials and exclude public consensus and
finality. Testnet receipt counts are intentionally small. Reclaim is a
third-party dependency and its on-chain verifier validates a signed claim
rather than a Charon-authored TLS circuit. Wesolowski timing depends on the
benchmark hardware. The robust aggregation challenge assumes model/update data
availability, while complete DA/KZG is future work. Scenario 5 attacks are
one-round replays, and Scenario 6 shifts are not Byzantine adversaries.

## VII. Conclusion

Charon demonstrates that adaptive cross-chain routing, robust federated model
aggregation, and verifiable telemetry can be engineered as explicitly bounded
subsystems. Held-out simulation shows a median-latency advantage over Acheron
at nominal load with similar balanced utility and higher synthetic cost, but no
sustainable-load advantage. Cryptographic benchmarks establish real proof and
verification paths, while their costs place them in background, epoch, or
challenge workflows. Mechanism-separating ablations show that federation is the
primary source of consensus recovery under the implemented shift and that the
controller adds a smaller complementary benefit. Future work should integrate
complete data availability, persistent adaptive attack training, production
telemetry sources, and larger public-network measurements.

