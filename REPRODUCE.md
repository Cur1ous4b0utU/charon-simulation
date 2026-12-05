# Reproducing the Charon Scope-Reset Artifact

## Current post-final closure workflow (2026-08-08)

The canonical frozen runtime is the V2.9.4 five-actor ensemble. The sections
below are retained as development provenance and are not the current execution
entry point. Run all read-only checks and preflights with:

```powershell
npm run reproduce:post-final -- -Mode Verify
```

Run fresh smoke evidence with:

```powershell
npm run reproduce:post-final -- -Mode Smoke
```

Run the complete, compute-intensive post-final safe-gate/OOD and normalized /
low-norm Byzantine aggregation campaigns with:

```powershell
npm run reproduce:post-final -- -Mode Canonical
npm run stats:post-final
```

After both canonical outputs exist, create the clean immutable snapshot commit,
Git bundle, DOI-upload ZIP, and SHA-256 manifest with:

```powershell
npm run freeze:q1-artifact
```

No command above sends a public-chain transaction. DOI publication remains a
manual account-authorized Zenodo/institutional-repository step. See
`POST_FINAL_EXPERIMENT_PROTOCOL.md` for the claim boundaries and seed firewall.

## Protocol V2.2 Gate B1 (retained historical provenance)

V2.0 and V2.1 are retained as negative development evidence and must not be
overwritten. See `DEVELOPMENT_NEGATIVE_EVIDENCE_V2_0.md` and
`DEVELOPMENT_NEGATIVE_EVIDENCE_V2_1.md`. V2.2 preserves the 15D state and seed
firewall but uses 11 signed/hold actions, infeasible-action masking, and
post-activation credit assignment. The model has 5,899 parameters. Load sweep
and final-test seeds 41--60 remain locked.

Run canonical seed 1 first:

```powershell
.\script\run-scenario5-v22.ps1 `
  -Seeds 1 `
  -Steps 2700 `
  -Rounds 200 `
  -RunId scenario5-v22-training-reevaluation-01 `
  -Run
```

After inspecting seed 1, resume the remaining training seeds with `-Resume`.
No full stack, deployed contract, aggregator service, or public RPC is required.
V2.2 outputs are isolated under `evidence/scenario5-v22/` and use `_v22`.

## Protocol V2.1 Gate B1 (retained negative-development provenance)

Protocol V2.0 is retained as negative development evidence and must not be
overwritten. See `DEVELOPMENT_NEGATIVE_EVIDENCE_V2_0.md`. V2.1 preserves the
15D state and 5,509-parameter model but uses a block-balanced independent-
disturbance curriculum. Load sweep and final-test seeds 41--60 remain locked.

Run canonical seed 1 first:

```powershell
.\script\run-scenario5-v21.ps1 `
  -Seeds 1 `
  -Steps 2700 `
  -Rounds 200 `
  -RunId scenario5-v21-training-reevaluation-01 `
  -Run
```

After validating seed 1, resume all training seeds without overwriting it:

```powershell
.\script\run-scenario5-v21.ps1 `
  -Seeds (1..20) `
  -Steps 2700 `
  -Rounds 200 `
  -RunId scenario5-v21-training-reevaluation-01 `
  -Resume `
  -Run
```

No full stack, relay node, aggregator, contract deployment, or public RPC is
required. V2.1 outputs are isolated under `evidence/scenario5-v21/` and use
the `_v21` filename tag.

## Protocol V2.0 sequence (retained negative-development provenance)

The older sections below are retained for provenance. New paper results must follow
`EXPERIMENT_PROTOCOL_V2.md` and must not be mixed with V1 outputs.

Scenario 5 V2 is a controlled synchronous simulation. It does **not** require
`script/start-all.bat`, relay nodes, an aggregator service, or deployed contracts.
Run one canonical training seed first:

```powershell
.\script\run-scenario5-v2.ps1 `
  -Seeds 1 `
  -Steps 2700 `
  -Rounds 200 `
  -RunId scenario5-v2-training-development-01 `
  -Run
```

After validating seed 1, resume the same immutable run directory for all training
seeds. Completed seeds are checked and skipped; partial seeds cause a fail-closed
error instead of append or overwrite:

```powershell
.\script\run-scenario5-v2.ps1 `
  -Seeds (1..20) `
  -Steps 2700 `
  -Rounds 200 `
  -RunId scenario5-v2-training-development-01 `
  -Resume `
  -Run
```

Seeds 21--40 are development-only. Seeds 41--60 remain locked until the V2
configuration and claims are frozen. Do not run the final-test seeds during tuning.

## 1. Which launcher should I use?

Do **not** use `script/start-all.bat` for every experiment.

| Task | Required services | Use `start-all.bat`? |
|---|---|---|
| Unit tests and MAUT/aggregation tests | None | No |
| Solidity verifier contract test | In-process Hardhat test network | No |
| Regenerate plots from complete CSV files | None | No |
| Scenario 1 common-workload Charon/Acheron comparison | None; discrete-event synthetic workload | No |
| Scenario 4 single-loop sensitivity | None; aggregator failure is modeled separately from the configured delay | No |
| Scenario 6 local recovery | Ten lightweight local Hardhat nodes | No; use `start-experiment-stack.ps1 -Nodes` |
| Scenario 6 swarm recovery | Ten nodes, aggregator, 29 workers | No; use `run-multiseed.ps1`, which starts a tracked lightweight stack per seed |
| Main dual-loop telemetry with on-chain metric submission | Ten nodes, deployed contracts, echo API, aggregator, watchtower/workers | Usually yes, or start the equivalent components manually |
| Full source-chain → relay-chain → destination-chain integration | Full deployed stack and both provers | Yes |
| Fresh public-testnet gas/deployment evidence | Public RPC and deployment/test scripts | No; use explicit Hardhat testnet commands |

Important: `start-all.bat` calls `taskkill /F /IM node.exe`, opens many windows, redeploys local contracts, and pauses for manual `.env` updates. It is a demonstration/full-integration launcher, not a deterministic multi-seed runner.

## 2. Environment setup

From `charon-simulation/`:

```powershell
npm ci
python -m pip install -r requirements.txt
npm run compile
npm test
```

Never publish `.env`, wallet keys, Reclaim secrets, or private RPC credentials.

## 3. Fast smoke checks

Run JavaScript unit tests only:

```powershell
npm run test:unit
```

Run the Solidity modular-exponentiation verifier test:

```powershell
npm run test:contract
```

The legacy file/contract name `WesolowskiVDF` is retained for deployment compatibility. Its documented predicate is now the narrower modular-exponentiation relation. It is not a physical-latency proof or complete Wesolowski proof.

## 4. Scenario 1: common-workload routing comparison

This revised runner pre-generates one request stream and ten-relay metric snapshot sequence per seed. Charon (DQN-adaptive MAUT) and Acheron (static balanced MAUT) consume the identical immutable workload. It uses a discrete-event clock and does not require relay nodes, deployed contracts, or `start-all.bat`.

Smoke test without contaminating `metrics/`:

```powershell
node script/scenario1_common_workload.js --seed 9101 --transactions 50 --output-dir scratch/scenario1-common-smoke-9101
```

The original Charon/Acheron outputs exist for seeds 1-10. Complete the 20-seed plan with:

```powershell
.\script\run-multiseed.ps1 -Scenario scenario1-common -Seeds 11,12,13,14,15,16,17,18,19,20 -Transactions 1000
```

Run the shared-workload baseline suite for all seeds:

```powershell
.\script\run-multiseed.ps1 -Scenario scenario1-baselines -Seeds (1..20) -Transactions 1000
```

Outputs per seed:

- `metrics/scenario1_common_workload_seed<seed>.json`
- `metrics/scenario1_charon_routing_seed<seed>.csv`
- `metrics/scenario1_acheron_routing_seed<seed>.csv`
- `metrics/scenario1_charon_weights_seed<seed>.csv`
- `metrics/scenario1_acheron_weights_seed<seed>.csv`
- `metrics/scenario1_{random|oracle|contextual_bandit}_routing_seed<seed>.csv`
- `metrics/scenario1_{layerzero_static|layerzero_reconfigured|zkbridge}_routing_seed<seed>.csv`
- a run manifest recording the policy definitions and provenance

Existing outputs are never appended or overwritten. Archive an incomplete seed before rerunning it. LayerZero and zkBridge are tagged `SYNTHETIC_PROTOCOL_ABSTRACTION`; they are not production implementations or measurements. Scenario 1 excludes DVN verification, proof generation, source/destination confirmation and finality delays for every policy so the shared metric covers routing/path selection only.

### 4.1 Frozen FRL held-out evaluation (recommended paper result)

Do not retrain one centralized DQN for the primary FRL claim. Use the 20 revised Scenario 5 FRL runs generated with `commitment_bound_quantized_coordinate_median_v1`. Each contains a global checkpoint produced by 30 DQN clients, 2,700 Non-IID observations per client, 200 federation rounds, and coordinate-median aggregation over all 4,869 neural parameters.

First validate all source checkpoints, then export the 20 frozen global models:

```powershell
node script/export_scenario5_frl_models.js `
  --training-seeds 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20 `
  --run-id scenario1-frl-frozen-ensemble-robust-v1

node script/export_scenario5_frl_models.js `
  --run `
  --training-seeds 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20 `
  --run-id scenario1-frl-frozen-ensemble-robust-v1
```

The exporter fails unless every source has the expected parameters, workers, rounds, steps, aggregation rule, and matching original checkpoint hash. It records per-model and bundle SHA-256 digests.

Run the crossed evaluation: 20 independently trained FRL global models x 20 disjoint held-out workload seeds. Tensors remain frozen, `epsilon=0`, and no local or replay training occurs.

```powershell
node script/evaluate_scenario1_frl_heldout.js `
  --run `
  --model-bundle evidence/scenario1-training/scenario1-frl-frozen-ensemble-robust-v1/frozen-frl-models.json `
  --evaluation-seeds 21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40 `
  --transactions 1000 `
  --run-id scenario1-frl-heldout-robust-v1

node script/analyze_scenario1_frl_heldout.js `
  --run-id scenario1-frl-heldout-robust-v1 `
  --bootstrap-samples 10000 `
  --permutation-samples 100000 `
  --seed Charon2026-scenario1-frl-crossed-analysis-v1

npm run plots:scenario1-frl-heldout -- `
  --input-dir evidence/scenario1-heldout/scenario1-frl-heldout-robust-v1
```

The primary endpoint is fixed balanced evaluation utility. The 400 Charon cells are not treated as 400 independent samples: analysis resamples training-model seeds and evaluation-workload seeds as separate axes. It also reports separate training-seed and evaluation-seed sign-flip tests with Holm correction.

Run offered-load sensitivity as a separate immutable run:

```powershell
node script/evaluate_scenario1_frl_heldout.js `
  --run `
  --model-bundle evidence/scenario1-training/scenario1-frl-frozen-ensemble-robust-v1/frozen-frl-models.json `
  --evaluation-seeds 21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40 `
  --transactions 1000 `
  --offered-loads 1,2,5,10,20,40,50,60,80 `
  --run-id scenario1-frl-load-sweep-robust-v1

node script/analyze_scenario1_frl_heldout.js `
  --run-id scenario1-frl-load-sweep-robust-v1 `
  --bootstrap-samples 10000 `
  --permutation-samples 100000 `
  --seed Charon2026-scenario1-frl-load-analysis-v1

npm run plots:scenario1-frl-heldout -- `
  --input-dir evidence/scenario1-heldout/scenario1-frl-load-sweep-robust-v1
```

After the nominal run, the component lifecycle sensitivity command is:

```powershell
node script/analyze_scenario1_lifecycle_sensitivity.js `
  --heldout-run scenario1-frl-heldout-robust-v1 `
  --batch-size 100 `
  --seed Charon2026-lifecycle-sensitivity-v1
```

No node, contract deployment, aggregator, `.env` change, or `start-all.bat` is needed. Export takes seconds. Nominal crossed evaluation is expected to take roughly 5-15 minutes. The nine-load sweep may take 45-120 minutes and can produce more than one GiB of raw CSV.

The revised sweep records all nine offered loads in one immutable run. Preserve the preregistered interpretation: 1-40 tx/s is the canonical range and 50-80 tx/s is the high-load extension. Do not choose a new boundary after inspecting the results.

### 4.2 Centralized DQN frozen ablation (not FRL)

The section below is retained only as an optional centralized-DQN control. Do not label its output FRL and do not use it as the primary Charon result. Its default output namespace is `evidence/scenario1-ablation/`.

The legacy Scenario 1 runner learns and scores online on the same stream. Keep those results as an online-adaptation experiment, but do not use them as the primary evidence that a trained DQN generalizes. The following protocol trains once on seeds 101-110, freezes the neural parameters, and evaluates with `epsilon=0` on disjoint seeds 21-40. No node, contract deployment, aggregator, or `start-all.bat` is required.

First run the non-mutating training preflight, then add `--run`:

```powershell
node script/train_scenario1_frozen_policy.js `
  --train-seeds 101,102,103,104,105,106,107,108,109,110 `
  --steps-per-seed 3000 `
  --seed Charon2026-scenario1-frozen-v1 `
  --run-id scenario1-centralized-ablation-01

node script/train_scenario1_frozen_policy.js `
  --run `
  --train-seeds 101,102,103,104,105,106,107,108,109,110 `
  --steps-per-seed 3000 `
  --seed Charon2026-scenario1-frozen-v1 `
  --run-id scenario1-centralized-ablation-01
```

The frozen file contains the full tensor arrays, training seed list, hyperparameters, evaluation contract, and a canonical SHA-256 digest. The evaluator refuses any overlap between the embedded training seeds and requested evaluation seeds.

Run nominal held-out evaluation and paired statistics:

```powershell
node script/evaluate_scenario1_frozen_policy.js `
  --run `
  --model evidence/scenario1-ablation/scenario1-centralized-ablation-01/frozen-policy.json `
  --evaluation-seeds 21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40 `
  --transactions 1000 `
  --run-id scenario1-centralized-heldout-ablation-01

node script/analyze_scenario1_heldout.js `
  --run-id scenario1-centralized-heldout-ablation-01 `
  --bootstrap-samples 10000 `
  --permutation-samples 100000 `
  --seed Charon2026-scenario1-heldout-analysis-v1

npm run plots:scenario1-heldout -- `
  --input-dir evidence/scenario1-heldout/scenario1-centralized-heldout-ablation-01
```

The primary endpoint is fixed balanced evaluation utility. Latency, cost, success and queue delay are secondary endpoints. Comparisons use seed-paired bootstrap confidence intervals, sign-flip tests, and Holm correction within each metric family. Charon-minus-baseline effects are reported directly; the scripts do not convert mixed trade-offs into a blanket “Charon wins” label.

Run the offered-load sweep as a separate immutable run:

```powershell
node script/evaluate_scenario1_frozen_policy.js `
  --run `
  --model evidence/scenario1-ablation/scenario1-centralized-ablation-01/frozen-policy.json `
  --evaluation-seeds 21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40 `
  --transactions 1000 `
  --offered-loads 1,2,5,10,20,40 `
  --run-id scenario1-centralized-load-sweep-ablation-01

node script/analyze_scenario1_heldout.js `
  --run-id scenario1-centralized-load-sweep-ablation-01 `
  --bootstrap-samples 10000 `
  --permutation-samples 100000 `
  --seed Charon2026-scenario1-load-analysis-v1

npm run plots:scenario1-heldout -- `
  --input-dir evidence/scenario1-heldout/scenario1-centralized-load-sweep-ablation-01
```

“Maximum tested sustainable load” is an operational, preregistered simulation criterion: at least 80% of seeds must individually achieve success >= 0.99, delivered throughput >= 95% of actual offered load, p95 queue wait <= 1,000 ms, and queue-wait slope <= 0.5 ms/request. It is not a public-chain TPS claim.

For comparison with the earlier component-only design, the frozen routing outputs can still be combined with the separately measured Reclaim ZK-TLS, Groth16 and Wesolowski VDF trials:

```powershell
node script/analyze_scenario1_lifecycle_sensitivity.js `
  --heldout-run scenario1-centralized-heldout-ablation-01 `
  --batch-size 100 `
  --seed Charon2026-lifecycle-sensitivity-v1
```

This command reports route-only latency, asynchronous evidence freshness, synchronous-batch serial/ideal-parallel bounds, and a deliberately pessimistic per-message counterfactual. It is retained as a historical component-resampling sensitivity analysis and is not the canonical integrated Fast Loop measurement. The canonical atomic path is measured separately in Section 11. The implementation uses common-statement atomic composition rather than one recursive SNARK, and it does not invent LayerZero/zkBridge lifecycle delays.

Expected runtime on the recorded i5-12500H with pure TensorFlow.js is approximately 10-20 minutes for the 30,000-step training run, under a minute for nominal evaluation, and a few minutes for the six-load sweep. Treat these as planning estimates; the manifests record actual hardware and timestamps. The older all-day FRL run included many workers, federation rounds and wall-clock/service waits, whereas this protocol intentionally isolates single-policy training and discrete-event evaluation.

## 4a. Scenario 2: provenance negative tests

No full stack or network call is required. The runner replays a previously validated Reclaim proof fixture and checks request/context binding, local signature recovery, freshness, replay and deterministic signature mutations:

```powershell
npm run experiment:scenario2 -- --run-id scenario2-negative-canonical-01 --fuzz-count 100
```

Canonical run `scenario2-negative-canonical-01` completed 114/114 expected outcomes. Block-hash/reorg binding and provider-quorum/common-mode failures remain out of scope because the current endpoint statement does not bind them.

## 4b. Scenario 5: convergence and sensitivity

This is self-contained and synthetic; do not start `start-all.bat`. Scenario 5A runs seven DQN configurations on a shared 2,700-step workload. Scenario 5B trains 30 actual DQN workers with deterministic Non-IID latency/load/cost observations, performs 200 coordinate-median federation rounds over all 4,869 neural-network parameters, and applies Polyak personalization (`tau=0.3`). Full-tensor updates are replayed under FedAvg, coordinate median, trimmed mean and geometric median with clean, sign-flip, model-replacement, little-is-enough and in-distribution attacks.

The commitment-bound median revision changes the exact MAUT aggregation semantics. Archive any pre-revision Scenario 5 outputs before rerunning:

```powershell
.\script\archive-scenario5-results.ps1 -Label pre-commitment-bound-median

.\script\run-multiseed.ps1 `
  -Scenario scenario5-sensitivity `
  -Seeds (1..20) `
  -Steps 2700 `
  -Rounds 200
```

Each seed writes `scenario5_dqn_sensitivity_seed<seed>.csv`, `scenario5_aggregation_robustness_seed<seed>.csv`, `scenario5_frl_convergence_seed<seed>.csv`, `scenario5_worker_trace_seed<seed>.csv`, `scenario5_tensor_robustness_seed<seed>.csv`, five full neural-model checkpoints in JSON, a summary and a run manifest. The canonical MAUT path now quantizes all 30 worker vectors, computes the same coordinate-wise median and deterministic normalization used by the robust-aggregation circuit, and records `commitment_bound_quantized_coordinate_median_v1`. The model-tensor federation remains coordinate-wise median over all 4,869 DQN parameters. Attack success requires both at least 10% held-out action diversion and at least 1% mean clean-policy Q-regret; raw tensor NRMSE, cosine distance, action diversion and policy regret remain available so the binary threshold is not the sole evidence.

Attack rows are deterministic one-round replays over honest worker updates under a static 30% white-box Byzantine set; poisoned aggregates are not fed into subsequent training, so adaptive multi-round recovery remains out of scope. The event clock intentionally excludes RPC waits, block confirmation and `setInterval` sleeps: those are systems latency rather than learning computation and are evaluated separately in the E2E experiments.

The validated 30-worker/2,700-step/200-round reference pilot took approximately 6.3-6.5 minutes on the recorded Intel i5-12500H with pure `@tensorflow/tfjs`. The observed complete 20-seed run took approximately five hours once all seven sensitivity configurations, thermal throttling and filesystem overhead were included; allow 5-6 hours for a clean rerun. Every new summary and manifest records its measured per-seed elapsed time. A previous wall-clock swarm could take approximately 15 hours for 2,700 steps because each learning iteration waited 20 seconds; that elapsed time is not evidence of greater training fidelity.

If a complete Scenario 5 run must be superseded after a code/configuration correction, preserve it before rerunning:

```powershell
.\script\archive-scenario5-results.ps1
```

The archive script moves only Scenario 5 artifacts, records each original filename, byte count and SHA-256 digest, and never deletes the archived copy.

Because the frozen Scenario 1 ensemble is exported from Scenario 5 checkpoints, regenerate it only after all 20 revised Scenario 5 seeds finish:

```powershell
node script/export_scenario5_frl_models.js `
  --run `
  --training-seeds 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20 `
  --run-id scenario1-frl-frozen-ensemble-robust-v1

node script/evaluate_scenario1_frl_heldout.js `
  --run `
  --model-bundle evidence/scenario1-training/scenario1-frl-frozen-ensemble-robust-v1/frozen-frl-models.json `
  --evaluation-seeds 21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40 `
  --transactions 1000 `
  --run-id scenario1-frl-heldout-robust-v1

node script/evaluate_scenario1_frl_heldout.js `
  --run `
  --model-bundle evidence/scenario1-training/scenario1-frl-frozen-ensemble-robust-v1/frozen-frl-models.json `
  --evaluation-seeds 21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40 `
  --transactions 1000 `
  --offered-loads 1,2,5,10,20,40,50,60,80 `
  --run-id scenario1-frl-load-sweep-robust-v1
```

The exporter fails closed if a seed does not declare `commitment_bound_quantized_coordinate_median_v1`; therefore pre-revision checkpoints cannot silently enter the revised canonical ensemble.

## 5. Scenario 4: paired two-timescale sensitivity

The primary revised experiment is a paired common-trace discrete-event comparison. For each seed and offered load, Dual-loop and Single-loop consume identical arrival times, relay-service samples, and aggregation windows. Dual-loop continues dispatching with a cached model during background aggregation; Single-loop blocks its dispatcher during the same windows. No full system is required and the simulator does not sleep in wall-clock time.

Canonical paired run:

```powershell
.\script\run-scenario4-paired.ps1 `
  -Seeds (1..20) `
  -RunId scenario4-paired-canonical-01 `
  -DurationSeconds 180 `
  -OfferedLoads "1,2,5,10,20,40,60,80"
```

Run from Anaconda Prompt, or set `CHARON_PYTHON`, to generate the final two-panel plot automatically. If plotting dependencies are unavailable in the current PowerShell, add `-SkipPlots`; the raw evidence and paired statistical analysis are still completed, and plotting can be run later with:

```powershell
npm run plots:scenario4-paired -- `
  --input-dir evidence/scenario4-paired/scenario4-paired-canonical-01 `
  --output-dir evidence/scenario4-paired/scenario4-paired-canonical-01/plots
```

Primary outputs:

- `scenario4_paired_transactions_seed<seed>.csv`: raw paired transaction records;
- `scenario4_paired_summary_seed<seed>.csv`: per-policy/per-load summaries;
- `scenario4_paired_aggregation_windows_seed<seed>.csv`: shared blocking trace;
- `scenario4_paired_aggregate.csv`, `scenario4_paired_effects.csv`, and `scenario4_paired_capacity.csv`;
- one two-panel PNG/PDF under `plots/`.

All rows are labeled `SYNTHETIC_PAIRED_DISCRETE_EVENT`. The 8-15 second aggregation windows are explicit sensitivity parameters and are not represented as measured FedAvg, ZKML, consensus, or proof latency.

### Historical single-loop-only stress test

No full system is required. The scenario uses an in-memory synthetic relay environment. The aggregation delay is an explicit sensitivity parameter, not a measured ZK-ML latency.
The default `--aggregation-mode synthetic` does not contact an aggregator. Use `--aggregation-mode live` only for a separately labeled integration run with an aggregator already running; live connection failures abort instead of being recorded as latency.

Pilot with five seeds and 20 cycles:

```powershell
.\script\run-multiseed.ps1 -Scenario single-loop -Seeds 1,2,3,4,5 -Cycles 20 -DelayMinMs 8000 -DelayMaxMs 15000
```

Publication run with 20 seeds and 100 cycles:

```powershell
.\script\run-multiseed.ps1 -Scenario single-loop -Seeds (1..20) -Cycles 100 -DelayMinMs 8000 -DelayMaxMs 15000
```

Outputs:

- `metrics/scenario4_single_loop_routing_v2_seed<seed>.csv`
- `metrics/scenario4_single_loop_weights_v2_seed<seed>.csv`
- per-run manifest JSON files in `metrics/`

The CSV decomposes queue wait, synthetic relay delay, and aggregation wait. All rows are tagged `SYNTHETIC`.

Expected duration of the historical wall-clock run with default delays: roughly 30-40 minutes per 100-cycle seed. Twenty sequential seeds can take approximately 10-14 hours. These outputs are retained as a single-loop stress test and are not the primary paired architectural comparison.

## 6. Scenario 6: local recovery

The local mode needs relay RPC nodes for a valid run but does not need deployed registry contracts, watchtower, challenger, or provers. The multi-seed runner starts and tracks the ten nodes automatically.

Canonical run used by `configs/analysis-plan.json`:

```powershell
.\script\run-multiseed.ps1 -Scenario recovery-local -Seeds 1,2,3,4,5,6,7,8,9,10 -Steps 250
```

Outputs:

- `metrics/scenario6_local_routing_seed<seed>.csv`
- `metrics/scenario6_local_weights_seed<seed>.csv`
- `metrics/scenario6_global_convergence_seed<seed>.csv` when an aggregator is active

With an 8-second telemetry interval, 250 steps take about 34 minutes per seed. Runs are sequential on one machine; do not run parallel jobs against the same RPC ports or metrics directory.

Scenario 6 uses a compatibility-preserving canonical RNG mapping. `seedrandom` 3.0.5 maps the raw strings `"1"` and `"11"` to the same stream, so only canonical seed 11 is remapped to `scenario6:canonical-seed:11:collision-fix-v2`; all 19 non-colliding legacy streams remain unchanged and reproducible. Local and swarm retain paired randomness for the same seed label. Results produced before this correction must not retain both colliding trajectories as independent repetitions; archive and rerun seed 11 with `script/archive-scenario6-seed.ps1`.

## 7. Scenario 6: swarm recovery

Swarm mode requires 29 workers plus the scenario process, producing 30 clients. The runner starts ten nodes, one aggregator, and 29 workers per seed, then stops only the PIDs it created.

Canonical run used by `configs/analysis-plan.json`:

```powershell
.\script\run-multiseed.ps1 -Scenario recovery-swarm -Seeds 1,2,3,4,5,6,7,8,9,10 -Steps 250
```

Do not keep one worker swarm alive across different seeds: worker RNG streams are initialized at process startup. The supplied runner restarts the tracked stack for each seed.

Logs for lightweight services are written under `.run/logs/`. The stop script is:

```powershell
.\script\stop-experiment-stack.ps1
```

It does not kill unrelated Node processes.

Lightweight swarm experiments explicitly disable optional on-chain commitments. Their local logs and hashes are not deployment or testnet evidence.

## 8. Aggregation baselines

The aggregation server supports:

- `fedavg`
- `median`
- `trimmed_mean`
- `geometric_median`

Example manual launch:

```powershell
$env:AGGREGATION_STRATEGY = "trimmed_mean"
$env:EXPECTED_WORKERS = "30"
node script/aggregator_server.js
```

This manual command is off-chain by default. Set `ENABLE_EXPERIMENT_ONCHAIN=1` only when the registry is actually deployed at the configured address. `start-all.bat` sets it explicitly for full-integration runs; lightweight experiment launchers explicitly disable it.

The canonical circuit is `circuits/robust_aggregation.circom`. It opens one challenged DQN coordinate from all 30 committed worker models, proves the even-sample coordinate median against the committed global model, and verifies all five committed MAUT coordinates using the same quantization, median, rounding and normalization semantics as Scenario 5. `OptimisticModelRegistry` binds the proof to the proposal domain, worker-model-root tree, global-model root, worker-MAUT commitment, challenged coordinate and proposed MAUT vector. The older FedAvg circuit and runner remain available only as explicitly historical component evidence.

This is an optimistic coordinate-fraud proof, not a succinct proof of all 4,869 coordinates in one transaction. Sound challenge coverage assumes that committed worker/model data are available to challengers. Full DA/KZG is not implemented and must remain an explicit protocol assumption.

## 9. Controlled local E2E throughput and latency benchmark

Use this experiment for a repeatable 1,000-transaction pipeline benchmark. It starts twelve isolated Hardhat processes: one source chain on port 8548, ten relay chains, and one destination chain on port 8549. The SC->RC and RC->DC stages both generate and verify the repository's Groth16 batch proof. Relay metrics are fixed synthetic initialization values; FRL and public RPCs are not part of this benchmark.

Do not use `start-all.bat`. Start the tracked stack with a new run ID:

```powershell
.\script\start-local-e2e-benchmark.ps1 -RunId local-e2e-canonical-01
```

Run the non-mutating preflight. This configuration defines 10 independent trials x 100 measured transactions = 1,000 measured transactions, plus 10 warm-up transactions per trial:

```powershell
node script/run_local_e2e_benchmark.js `
  --transactions 100 `
  --trials 10 `
  --warmup 10 `
  --concurrency 25 `
  --timeout-seconds 7200
```

When preflight passes, run the exact same command with explicit authorization:

```powershell
node script/run_local_e2e_benchmark.js `
  --run `
  --transactions 100 `
  --trials 10 `
  --warmup 10 `
  --concurrency 25 `
  --timeout-seconds 7200
```

Stop only the tracked processes after the runner exits:

```powershell
.\script\stop-local-e2e-benchmark.ps1
```

The run writes transaction-, destination-batch- and trial-level CSV/JSON under `evidence/local-e2e/<run-id>/`. Use `local_e2e_trials.csv` as the independent statistical unit for latency and completed pipeline throughput. Transaction rows that share a destination transaction are correlated and must not be treated as independent repetitions.

The provenance label is `CONTROLLED_LOCAL_HARDHAT_PIPELINE_WITH_REAL_GROTH16_PROOFS`. These measurements support controlled local pipeline latency/throughput claims, not public-network or physical cross-chain latency claims. Existing benchmark output is never appended or overwritten. If a run is interrupted, stop the stack, retain/archive its directory, and choose a new run ID.

Completed canonical run: `local-e2e-canonical-02`, with 10 x 100 measured transactions and 1,000/1,000 completions. Generate the deterministic trial-level bootstrap summary with:

```powershell
node script/summarize_local_e2e.js --run-id local-e2e-canonical-02 --bootstrap-samples 10000 --seed 20260720-local-e2e
```

Freeze only after stopping the tracked stack:

```powershell
.\script\freeze-local-e2e-evidence.ps1 -RunId local-e2e-canonical-02
```

## 10. Hybrid public-testnet/local Real E2E evidence

Freeze the canonical control-plane results before starting integration services:

```powershell
.\script\freeze-canonical-results.ps1
```

For transaction-linked evidence, use the tracked launcher instead of `start-all.bat`. It refuses occupied ports, never kills unrelated Node processes, deploys fresh contracts only to the ten local Hardhat relay nodes, injects their runtime addresses without editing `.env`, and redirects service output away from canonical `metrics/`.

```powershell
.\script\start-real-e2e-stack.ps1 -RunId pilot-e2e-01
```

The default evidence pipeline starts ten local relays, Echo API, Watchtower, SC→RC prover and RC→DC prover. FRL aggregation is not required to prove transaction traversal. To include the optional off-chain FRL services, use `-IncludeFRL -Workers 3`; their registry commitment remains disabled so it cannot pollute transaction gas evidence.

Run the non-paying preflight first. It checks chain IDs, signer balance, both public endpoint contracts, the local routing registry, all ten relay contracts, relay eligibility, and all ten local RPC endpoints:

```powershell
node script/collect_real_e2e_evidence.js
```

Only after preflight passes, authorize a three-transaction pilot:

```powershell
node script/collect_real_e2e_evidence.js --send --count 3 --timeout-seconds 900
```

For a later performance study, one running stack can isolate multiple paid trials without overwriting output. For example, `--trial-id t01` writes under `evidence/real-e2e/<stack-run-id>/trials/t01/`. Run each trial with a distinct ID. The collector records client-observed timing, prover stage timing and a destination-batch CSV; destination batch/trial, not individual messages sharing a batch, is the repetition unit.

Stop only the tracked stack after the collector exits:

```powershell
.\script\stop-real-e2e-stack.ps1
```

Evidence is stored under `evidence/real-e2e/<run-id>/`: source, selected-local-relay and destination transaction hashes; receipts; block numbers/hashes; gas; effective gas price; costs; chain IDs; redacted RPC provider identifiers; correlation nonces/data hashes; service logs; and run manifests. The collector refuses to append to a completed run.

This is a **hybrid** Base Sepolia → local Hardhat relay → Ethereum Sepolia integration with synthetic Watchtower telemetry. Its observed timing includes proving, RPC polling and chain cadence; do not label it physical network latency or a fully public three-chain deployment.

The legacy `script/start-all.bat` remains a manual demonstration launcher. It kills every `node.exe`, opens many windows and pauses for `.env` edits, so it is not the publication evidence path.

## 11. Scenario 3 cryptographic, hardware, and gas evidence

Scenario 3 is self-contained. Do **not** start `start-all.bat`, relay nodes, Watchtower, aggregator, or the local E2E stack.

### 11a. Commitment-bound robust aggregation proof

The canonical proof uses 30 committed worker models, coordinate-wise median, all five committed MAUT coordinates, and a proposal-bound optimistic challenge.

```powershell
node script/run_robust_aggregation_benchmark.js `
  --run `
  --repetitions 30 `
  --warmup 3 `
  --seed Charon2026-robust-aggregation-v1 `
  --run-id scenario3-robust-aggregation-canonical-01
```

The runner verifies the R1CS, Powers of Tau and final zkey, generates fresh commitment-bound witnesses, verifies every proof off-chain and in the local EVM, records gas/hardware/checkpoints, and refuses to append to a non-empty run directory. The canonical Groth16/BN254 circuit has 477,005 constraints, 734 private inputs and 10 public inputs.

The proof opens all 30 workers for one challenged model coordinate rather than proving all 4,869 coordinates at once. This is the intended optimistic fraud-proof design. Sound challenge coverage assumes the committed worker/model data are available to challengers; full DA/KZG is not implemented.

### 11b. RSA-2048 Wesolowski VDF

The complete VDF benchmark remains:

```powershell
node script/run_wesolowski_vdf_benchmark.js `
  --run `
  --repetitions 30 `
  --warmup 3 `
  --vdf-delay 65536 `
  --seed Charon2026-wesolowski-optimized `
  --run-id scenario3-wesolowski-canonical-01
```

The source contract retains the filename `WesolowskiVDFV2.sol` and historical evidence retains `vdfv2` run IDs for provenance. Paper-facing labels should use “RSA-2048 Wesolowski VDF,” not “VDF v2.” The result proves sequential work, not physical or geographic latency.

### 11c. Integrated cryptographically verified Fast Loop

The canonical Fast Loop is an atomic, common-statement-bound composition. A single `submitIntegratedMetrics` transaction accepts an update only if the official Reclaim verifier accepts the bound fresh ZK-TLS claim, the RSA-2048 Wesolowski proof verifies for the same statement hash, and the metrics Groth16 proof verifies the committed eight-sample aggregate for the same challenge, relay, epoch and public metric vector.

This is an integrated cryptographically verified acceptance path. It is not one recursive or combined SNARK; atomic common-statement composition is the implemented architecture.

Read-only Base Sepolia preflight:

```powershell
.\script\run-integrated-fast-loop.ps1 `
  -Count 3 `
  -Warmup 0 `
  -RunId scenario3-integrated-fast-loop-canonical-01
```

Fresh paid deployment/evidence run:

```powershell
.\script\run-integrated-fast-loop.ps1 `
  -Send `
  -DeployCurrent `
  -Count 3 `
  -Warmup 0 `
  -RunId scenario3-integrated-fast-loop-canonical-01 `
  -TimeoutSeconds 900
```

Each trial requests a registry challenge, builds the bound metrics witness, obtains a real Reclaim `zkFetch` proof from a public echo endpoint carrying the statement hash, generates the real metrics Groth16 and Wesolowski proofs, and submits all three atomically. The endpoint demonstrates authenticated statement transport and binding; it is not a production relay-telemetry source. The runner requires Node 22 or newer through the isolated `zktls-benchmark` lockfile. No full system is needed.

### 11d. Historical component benchmark

The older `run_scenario3_crypto_benchmark.js` and its 185,023-constraint FedAvg circuit remain reproducible historical component evidence. They are not the canonical model-fraud-proof or integrated Fast Loop result.

Run a read-only local preflight:

```powershell
node script/run_scenario3_crypto_benchmark.js `
  --repetitions 30 `
  --warmup 3 `
  --vdf-delay 65536 `
  --seed Charon2026-scenario3 `
  --run-id scenario3-crypto-reproduction-01
```

Run a fresh controlled-local reproduction with a new run ID (the canonical directory is immutable):

```powershell
node script/run_scenario3_crypto_benchmark.js `
  --run `
  --repetitions 30 `
  --warmup 3 `
  --vdf-delay 65536 `
  --seed Charon2026-scenario3 `
  --run-id scenario3-crypto-reproduction-01

node script/summarize_scenario3.js `
  --run-id scenario3-crypto-reproduction-01 `
  --samples 10000 `
  --seed 20260720-scenario3
```

Runs produced before the complete Wesolowski revision record only the legacy `seed^exponent mod N` statement and must remain labelled as such. The historical combined run records real FedAvg Groth16 generation/verification plus a complete RSA-2048 Wesolowski proof equation with local Hardhat EVM receipts. It remains component evidence only. The new robust-aggregation and integrated Fast Loop runs above are the canonical evidence for model binding and atomic proof composition.

The completed `scenario3-crypto-vdfv2-canonical-01` run remains a historical 30-repetition FedAvg Groth16 profile. Its VDF receipt measurements predate the optimized verifier and are superseded by the separate VDF-only run. Run the optimized VDF benchmark without starting any other service:

```powershell
node script/run_wesolowski_vdf_benchmark.js `
  --run `
  --repetitions 30 `
  --warmup 3 `
  --vdf-delay 65536 `
  --seed Charon2026-wesolowski-v2-optimized `
  --run-id scenario3-vdfv2-optimized-canonical-01

node script/summarize_wesolowski_vdf.js `
  --run-id scenario3-vdfv2-optimized-canonical-01 `
  --samples 10000 `
  --seed 20260722-vdf
```

The verifier gas varies with the deterministic hash-to-prime search. Report the full 30-trial distribution and its relation to `hashToPrimeAttempts`, rather than quoting one calibrated transaction as a fixed cost. Even when a receipt fits the chain transaction limit, the intended engineering scope is one VDF verification per epoch/batch/challenge or dispute, amortized across routed messages—not one VDF verification per message.

Archive a completed legacy run before reusing its role in the analysis:

```powershell
.\script\archive-scenario3-run.ps1 `
  -RunId scenario3-crypto-canonical-02 `
  -Label legacy-modexp
```

## 12. Standalone Reclaim ZK-TLS component benchmark

This independent benchmark isolates Reclaim proof-generation and verification cost from the integrated transaction in Section 11c. Do not start `start-all.bat`; it does not require the relays, aggregator, Watchtower, or local chains. Current Reclaim dependencies require Node 22 or newer and are isolated under `zktls-benchmark` so the Node 20 Charon stack remains unchanged.

Install the pinned package once with Node 22/24:

```powershell
cd "E:\Dai Hoc\NCKH\Charon\charon-simulation\zktls-benchmark"
npm ci
```

Return to the repository root. Preflight performs no proof request and no transaction:

```powershell
cd "E:\Dai Hoc\NCKH\Charon\charon-simulation"
.\script\run-zktls-benchmark.ps1 -Count 1 -Warmup 0 -RunId reclaim-zktls-preflight-01
```

Run a fresh 30-proof benchmark without paid transactions:

```powershell
.\script\run-zktls-benchmark.ps1 `
  -Run `
  -Count 30 `
  -Warmup 3 `
  -RunId reclaim-zktls-canonical-02
```

The parent `.env` requires `RECLAIM_ID`, `RECLAIM_SECRET`, and `BASE_SEPOLIA_RPC_URL`. Never publish those values. The collector refuses to overwrite a non-empty run directory. Legacy run `reclaim-zktls-canonical-01` completed 10/10 measured non-TEE STWO proof packages. Publication mode now requires `reclaim-zktls-canonical-02` with 30 measured proofs. These runs record gas estimates only and send no paid transaction.

Receipt pilot `reclaim-zktls-testnet-01` subsequently completed 3/3 paid Base Sepolia verification transactions. Use that run only for transaction/receipt gas evidence; retain the 10-proof canonical run as the latency sample.

The exact claim boundary, results, dependency risk, and permitted paper wording are in `ZKTLS_ENGINEERING_REPORT.md`.

Freeze the completed 30-proof run into a hashed source/evidence ZIP:

```powershell
.\script\freeze-zktls-evidence.ps1 -RunId reclaim-zktls-canonical-02
```

## 13. Public testnet evidence

For fresh Scenario 3 deployment evidence, do not use either integration launcher or the legacy full deployment script. The fail-closed collector deploys only artifacts whose recorded testnet bytecode is absent or stale. A new public deployment spends testnet funds and should be run only when fresh deployment evidence is required.

Historical run `scenario3-testnet-gas-02` remains valid evidence for the legacy ModExp component only. The complete RSA-2048 Wesolowski VDF requires its own deployment and receipt run. Start with a no-cost preflight:

```powershell
node script/collect_scenario3_testnet_gas.js `
  --network baseSepolia `
  --count 3 `
  --vdf-delay 65536 `
  --run-id scenario3-testnet-vdfv2-preflight-01
```

To collect Wesolowski VDF evidence, explicitly authorize deployment of any missing/stale artifact followed by six paid calls and always use a fresh run ID:

```powershell
node script/collect_scenario3_testnet_gas.js `
  --send `
  --deploy-current `
  --network baseSepolia `
  --count 3 `
  --vdf-delay 65536 `
  --run-id scenario3-testnet-vdfv2-gas-01
```

Do not rerun merely to increase the gas sample count: the completed three calls per component reuse identical valid calldata and are repeated receipt observations. They are sufficient for transaction/gas evidence but not independent proving-time samples.

Freeze a completed fresh-deployment run with its circuit, trusted-setup and proving artifacts:

```powershell
.\script\freeze-scenario3-testnet-evidence.ps1 -RunId scenario3-testnet-vdfv2-gas-01
```

The retired `script/test_sepolia_gas_only.js` must not be used: it mixed `estimateGas` with receipt language and used a dummy invalid MetricsVerifier proof.

## 14. Publication plot generation

The publication entry point fails closed when revised seed outputs are missing:

```powershell
$env:CHARON_PUBLICATION_MODE = "1"
npm run plots:publication
```

`configs/analysis-plan.json` now marks the scoped canonical matrix ready. The entry point checks all 20 frozen-FRL nominal files, all 20 canonical-load files, all 20 exploratory-load files, their summaries/manifests, and the existing Scenario 2-6 inputs before plotting. It writes the primary frozen-FRL plots and compact CSV tables under `metrics/scenario1_frl_heldout/` and `metrics/scenario1_frl_load/`. The old VDF scatter and legacy standalone LayerZero/zkBridge CSV folders are never accepted; the only LayerZero/zkBridge rows used are the explicitly tagged shared-workload abstractions.

Generate seed-level summaries and bootstrap confidence intervals before plotting:

```powershell
npm run stats:multiseed
npm run tables:scenario1-frl
```

The legacy multi-seed summary treats seeds, not individual time steps, as independent repetitions. The primary frozen-FRL analysis instead resamples training-model and held-out-workload seeds as two crossed axes. Raw rows remain unsmoothed.

Create a SHA-256 review inventory without duplicating the large raw files:

```powershell
.\script\package-review-artifacts.ps1
```

Use `-CreateArchives` only after checking disk space. It creates a small source ZIP and separate evidence ZIPs so reviewers need not download all raw load-sweep rows to inspect the code or summary tables. See `PACKAGE_MAP.md`.

## 15. What still requires new experimental engineering

The current revision implements the safety/reproducibility foundation, but the following cannot be produced merely by rerunning old scripts:

- a fully public multi-chain lifecycle trace (the implemented collector is hybrid public/local/public);
- production LayerZero/zkBridge execution rather than the documented abstractions;
- deep-RL routing baselines beyond the implemented Charon DQN;
- adaptive multi-round full-neural-tensor poisoning and backdoor attacks beyond the implemented one-round replay;
- block/reorg-bound endpoint fixtures and multi-provider quorum/common-mode failure tests;
- explorer/debug traces beyond the completed Base Sepolia deployment/receipt bundles;
- full ablation and economic sensitivity matrices.

The commitment-bound robust aggregation proof and the atomic Reclaim + Wesolowski + metrics-Groth16 Fast Loop are implemented. Their smoke/contract tests establish implementation correctness, but publication claims require the fresh canonical runs in Section 11. The revised Scenario 5 and dependent Scenario 1 ensemble must also be rerun because the exact MAUT aggregation semantics changed.

Do not present old outputs as satisfying those revised items. Run the new canonical commands, validate the manifests and raw receipts, then freeze the resulting evidence.
## 16. Protocol V2.8.6 federated SAC development gate

V2.8.6 is a controlled synchronous simulation and does not require
`start-all.bat`, blockchain nodes, contracts, RPC access, or deployment. The
canonical worker/model object is specified in `EXPERIMENT_PROTOCOL_V2_8_6.md`.

Run the single-replica canonical-budget pilot first:

```powershell
npm run train:v286-federated-sac -- `
  --run `
  --federation-seeds 261 `
  --run-id v286-federated-sac-training-pilot-01
```

Evaluate that frozen global actor only on the predeclared pilot development
seed:

```powershell
npm run evaluate:v286-federated-sac -- `
  --run `
  --pilot `
  --algorithm-seeds 261 `
  --environment-seeds 271 `
  --training-dir evidence/scenario5-v286/v286-federated-sac-training-pilot-01 `
  --run-id v286-federated-sac-gate-pilot-01
```

Do not train seeds 262--270 until the pilot has been reviewed. Passing the
pilot does not authorize validation seeds 61--80 or final seeds 41--60.

## 17. Protocol V2.8.7 coverage-aware federation pilot

V2.8.6 is preserved as negative development evidence. V2.8.7 keeps its
30-worker tensor and interaction budget but alternates eight private Non-IID
rounds with twelve uniformly rotated shared-coverage rounds. Run only the
predeclared pilot replica first:

```powershell
npm run train:v287-coverage-federated-sac -- `
  --run `
  --federation-seeds 281 `
  --run-id v287-coverage-federated-sac-training-pilot-01
```

After training integrity review, evaluate only frozen development seed 291.
Do not run seeds 282--290, validation, final, proof, or full-stack experiments
before pilot review.

## 18. Protocol V2.8.8 aggregation-operator diagnostic

V2.8.7 is preserved as mixed/negative development evidence. V2.8.8 isolates
the aggregation operator: all four candidates consume the same local models,
none is broadcast, and workers return to a common centralized anchor after
each round. It does not require the full stack.

Run only diagnostic seed 301:

```powershell
npm run audit:v288-aggregation -- `
  --run `
  --diagnostic-seeds 301 `
  --run-id v288-aggregation-operator-pilot-01
```

Do not run seeds 302--310 or start another federated ensemble before reviewing
`candidate-summary.csv` and `gate.json`. Validation seeds 61--80, final seeds
41--60, proof rebuilds and full-system experiments remain blocked.

## 19. Protocol V2.8.9 geometric-median federation pilot

The V2.8.8 diagnostic selected geometric median for one fresh cumulative
federation pilot. Run only training seed 311:

```powershell
npm run train:v289-geometric-median-sac -- `
  --run `
  --federation-seeds 311 `
  --run-id v289-geometric-median-federated-sac-training-pilot-01
```

After inspecting its checkpoints, evaluate only frozen seed 321:

```powershell
npm run evaluate:v289-geometric-median-sac -- `
  --run `
  --pilot `
  --algorithm-seeds 311 `
  --environment-seeds 321 `
  --training-dir evidence/scenario5-v289/v289-geometric-median-federated-sac-training-pilot-01 `
  --run-id v289-geometric-median-federated-sac-gate-pilot-01
```

Seeds 312--320 and 322--330 are rejected by the current pilot-locked config.
The full stack, validation/final roles and proof rebuild are not required or
authorized.

## 20. V2.8.9 full crossed development ensemble

The seed-311/321 pilot passed every pilot advancement criterion. The advancement
config reuses the exact completed seed-311 artifact and trains only the nine
remaining models. Use the complete ordered seed list and `--resume`; the runner
copies and verifies seed 311 in the new canonical output before continuing:

```powershell
npm run train:v2891-geometric-median-ensemble -- `
  --run `
  --resume `
  --federation-seeds 311,312,313,314,315,316,317,318,319,320 `
  --run-id v289-geometric-median-federated-sac-training-canonical-01
```

Do not launch the 10x10 frozen evaluation until all ten training artifacts and
their hashes have been checked. Validation seeds 61--80 and final seeds 41--60
remain locked.

## 21. V2.9 paired Byzantine geometric-median audit

The canonical V2.8.9 development gate is frozen before this audit. First run
only the predeclared seed-341 operator diagnostic; no blockchain stack is
required:

```powershell
npm run audit:v29-byzantine-geometric-median -- `
  --run `
  --diagnostic-seeds 341 `
  --run-id v29-byzantine-geometric-median-pilot-01
```

The run uses 30 real SAC workers and evaluates sign-flip, model-replacement,
and ALIE attacks at 1, 5, 9, and 15 Byzantine workers. The first three counts
are gate conditions. Fifteen of thirty is reported only as the geometric
median's 50% breakdown boundary. Review `condition-summary.csv`,
`parameter-distance.csv`, and `gate.json` before authorizing any feedback-aware
poisoned-federation run. Seeds 342--350, validation/final seeds, proof rebuilds,
and the full stack remain blocked.

## 22. V2.9.1 feedback-aware Byzantine pilot

Stage A seed 341 passed. Run the complete paired Stage B pilot with one wrapper:

```powershell
.\script\run-v291-feedback-pilot.ps1
```

This sequentially trains clean, sign-flip, model-replacement and ALIE branches
at 9/30 Byzantine workers, then evaluates all four frozen final-round actors on
identical workloads. A blockchain stack is not required. Expect several hours
because this is four complete 30-worker federation paths.

If PowerShell or the computer is stopped, rerun safely with:

```powershell
.\script\run-v291-feedback-pilot.ps1 -Resume
```

Completed condition folders are skipped; an incomplete current condition is
archived and restarted. Do not start seeds beyond 351/361, validation/final,
proof rebuilds, or the full stack before reviewing the V2.9.1 gate.

## 23. V2.9.2 five-by-five robustness development ensemble

The V2.9.1 feedback pilot passed. V2.9.2 copies and hash-verifies the completed
seed-351 artifact in every condition, then trains only seeds 352--355. Run:

```powershell
.\script\run-v292-robustness-ensemble.ps1
```

The four conditions are sequential. Based on the V2.9.1 timings, the remaining
16 full training paths require roughly 10--12 hours. If interrupted, rerun:

```powershell
.\script\run-v292-robustness-ensemble.ps1 -Resume
```

After training, the wrapper crosses five models with development workload seeds
361--365, producing 150 paired observations per attack. This is still
development evidence. Validation seeds 61--80 and final seeds 41--60 remain
untouched until the V2.9.2 gate is reviewed.

## 24. V2.9.3 locked one-time validation

The V2.9.2 five-by-five ensemble passed its predeclared development gate. First
run the read-only preflight; this loads and validates all frozen actors but does
not evaluate a validation seed:

```powershell
npm run evaluate:v293-robustness-validation
```

The V2.9.3 config freezes actor seeds 351--355, all thresholds, the tuned static
ACHERON and causal-MPC comparators, and the fixed output path. When ready to
consume validation seeds 61--80 exactly once, run:

```powershell
npm run evaluate:v293-robustness-validation -- --run
```

The evaluation checkpoints after every validation seed. If and only if the
same run is interrupted, resume it without changing the run ID or output path:

```powershell
npm run evaluate:v293-robustness-validation -- --run --resume
```

Do not delete a partial validation directory and do not launch a second run ID.
The gate jointly tests clean CHARON against tuned static ACHERON and causal MPC,
and each 9/30 Byzantine training condition against its paired clean actor.
Regardless of outcome, seeds 61--80 become consumed. Final seeds 41--60, proof
rebuilds, the full stack, and publication claims remain blocked pending review.

## 25. V2.9.4 locked final evaluation

V2.9.3 passed and consumed validation seeds 61--80. V2.9.4 reuses the exact
hash-locked actors and unchanged thresholds on untouched final seeds 41--60.
It also adds the predeclared periodic-DAO and event-DAO comparators at the same
five-epoch governance delay used by Gate 0. First run the read-only preflight:

```powershell
npm run evaluate:v294-locked-final
```

Then consume the final seeds exactly once:

```powershell
npm run evaluate:v294-locked-final -- --run
```

If the same final run is interrupted, resume only its checkpoints:

```powershell
npm run evaluate:v294-locked-final -- --run --resume
```

Never delete the final output directory, select a different run ID, or retune
after inspecting a final result. This remains a controlled synthetic routing
evaluation; real E2E, cryptographic, and testnet evidence retain their separate
claim scopes.
