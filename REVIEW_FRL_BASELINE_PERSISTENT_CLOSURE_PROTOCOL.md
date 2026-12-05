# Robust-FRL baseline and persistent-training closure protocol

## Status and purpose

This protocol addresses two reviewer concerns without changing Phase 11/11A, retraining the final CHARON actors, or consuming validation/final seeds 901--940:

1. recent robust-FRL methods must be confronted with explicit implementation lineage; and
2. Byzantine robustness must be evaluated with poisoned aggregates feeding back into later training rounds.

The frozen machine-readable protocol is
[`configs/review-frl-baseline-persistent-closure-v1.json`](configs/review-frl-baseline-persistent-closure-v1.json).
No result from this closure may be used to retune attack strengths, grouping, aggregation, timing, participation, Non-IID severity, or local-episode counts.

## Baseline lineage

### Authors' ByzPG/DecByzPG code

- Repository: <https://github.com/philip-jordan/decentralized-byzantine-RL>
- Pinned commit: `e023935b27ccdeff66ec3b184420da6efde70c5b`
- Source hashes and semantic invariants: `configs/byzpg-authors-upstream-lock-v1.json`
- Audit: `node script/audit_byzpg_upstream.js --checkout external/byzpg-authors`
- Native discrete-action reproduction wrapper: `script/run-byzpg-authors-native.ps1`

The pinned public code supports CartPole and LunarLander with discrete actions. It does not provide a continuous-action CHARON environment. The native run is therefore an exact execution of the pinned authors' code on its own domain, not a direct CHARON comparator.

### CHARON-domain ByzPG port

`script/train_byzpg_intrinsic_four_port.js` separately implements the authors' loopless large/small-batch policy-gradient control flow, variance-reduced small step, centralized parameter synchronization, and RFA (`T=8`, `nu=0.1`) for the 26D/4D CHARON domain.

It must always be labeled:

> faithful CHARON-domain port of the authors' public centralized ByzPG control flow; not exact or author-validated ByzPG/DecByzPG.

No theorem or convergence guarantee from the discrete-action implementation is transferred to this port.

### Provably robust FRL ensemble

The `published_ensemble` branch is an independent method-aligned implementation of the continuous-action ensemble construction described in *Provably Robust Federated Reinforcement Learning* (WWW 2025, arXiv:2502.08123): workers are assigned to five frozen disjoint groups, each group trains one policy, and deterministic intrinsic actions are combined by a geometric median. It is not author validated, and its theorem is not transferred to CHARON.

### BR-DeFedRL applicability

BR-DeFedRL (INFOCOM 2024, DOI `10.1109/INFOCOM52122.2024.10621347`) targets a decentralized communication topology and different algorithmic assumptions. No official implementation suitable for a source-pinned reproduction was located during this audit. It is therefore cited and discussed but is not represented as an executed direct comparator. Substituting a generic decentralized optimizer would not constitute BR-DeFedRL.

## Persistent-feedback experiment

The primary design uses 30 workers and 20 rounds. Unlike the terminal-tensor Phase 11 analysis and the no-feedback Phase 4/5 diagnostics, every attacked aggregate is broadcast to all workers and becomes the initialization for the next round. Replay buffers persist. Static nested attacker identities are retained across rounds.

Frozen factors:

| Factor | Values |
|---|---|
| Corruption | 3, 6, 9, 12 of 30 |
| Primary attacks | Normalized; targeted intrinsic-action bias |
| Defenses | FedAvg; Weiszfeld-10; five-policy ensemble |
| Primary timing | Persistent from round 1 |
| Timing diagnostics | Late onset at round 11; odd-round intermittent |
| Non-IID | 4/20, 8/20, 14/20 private rounds |
| Participation | 100% primary; 70% diagnostic |
| Local episodes | 1 primary; 3 diagnostic |
| Evaluation rounds | 5, 10, 15, 20 |
| Primary endpoints | constrained utility, operational violation, failure, unserved |
| Behavior endpoints | relay disagreement, intrinsic-action deviation, targeted alignment |

Seed 7201 runs the full 45-condition diagnostic matrix. The four held training seeds 7211--7214 run the 27 primary conditions (three clean defenses plus defense x two attacks x four corruption levels). Timing, Non-IID, participation, and local-episode factorials remain descriptive single-seed sensitivity analyses. Seeds 7251--7260 are fresh paired evaluation workloads. Primary multiseed evaluation uses 20,000 two-way training/evaluation-seed bootstrap replicates.

## Commands

Preflight only:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-frl-closure-parallel.ps1 `
  -Stage All `
  -Parallelism 2
```

Run the full diagnostic matrix first:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-review-frl-closure-parallel.ps1 `
  -Stage Training `
  -Run `
  -Resume `
  -TrainingScope Diagnostic `
  -Parallelism 2
```

Only after the diagnostic evidence passes integrity/potency review, run the predeclared primary confirmation matrix by changing `-TrainingScope` to `Confirmation`. Then run `-Stage Evaluation -Run`. `-Stage All -TrainingScope All -Run` is available, but intentionally not recommended because it bypasses the diagnostic review point.

`-Resume` skips completed condition/seed outputs. An incomplete condition directory is never overwritten because an exact replay-buffer/optimizer checkpoint is not currently serialized; archive that isolated directory before rerunning only that condition.

Smoke tests use separate seeds and run IDs and do not authorize manuscript claims.

## Allowed interpretation

The closure can support only empirical statements for the named attacks, corruption levels, timing schedules, participation rates, local-episode counts, Non-IID regimes, and independently implemented baselines. It does not establish a formal federated-training guarantee, universal Byzantine robustness, an exact continuous-action ByzPG reproduction, or author validation of either adapted comparator.

Consequently, this protocol substantially strengthens but does not literally close a demand for an exact or author-validated recent robust-FRL implementation in the CHARON domain. That stronger requirement remains dependent on compatible author code or external author validation. Manuscript language must say exactly which native reproduction, port, and independent implementation were evaluated.
