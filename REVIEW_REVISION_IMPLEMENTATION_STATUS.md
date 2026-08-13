# CHARON Q1 review-revision implementation status

Date: 2026-08-13
Scope: implementation and experimental governance; the manuscript is not edited here.

## Review disposition

The new review assigns **Weak Reject (58/100)** and explicitly requests major re-experimentation. The six minimum
conditions at the end of the review agree with the dependency order in
`CHARON_Q1_revision_coding_agent_prompt.md`:

1. correct the intrinsic SAC action space;
2. replace coarse/asymmetric baselines;
3. add independently measured trace replay and real switching evidence;
4. add attack-potency controls and aggregation sweeps;
5. close commitment/circuit/challenger semantics;
6. expand independent training seeds and publish a new immutable artifact.

The current manuscript still uses a 10-output actor (five means and five log standard deviations), evaluates the
SAC density before five-dimensional mean centering, and feeds the five-dimensional pre-centering residual to the
critics. Therefore Major Concern 2 is an implementation issue, not merely a writing issue.

## Phase 1: intrinsic-four SAC preflight

### 1. Files changed or added

- `script/lib/intrinsic-four-action.js`
- `script/lib/v28-cumulative-sac-environment.js`
- `script/SACResidualAgentV28.js`
- `script/train_v28_cumulative_sac.js`
- `script/evaluate_intrinsic_four_action_pilot.js`
- `configs/review-intrinsic-four-sac-pilot-v1.json`
- `configs/review-intrinsic-four-sac-pilot-seeds-v1.json`
- `test/intrinsicFourSac.unit.test.js`

No frozen centered-five actor, validation evidence, locked-final evidence, proof artifact, or public deployment was
modified.

### 2. Architecture

- Fixed normalized Helmert basis `B in R^(5x4)` with `B^T B = I_4` and `1^T B = 0`.
- Actor output: four means and four log standard deviations (8 outputs total).
- Squashed intrinsic action: `z = tanh(u) in R^4`.
- Exact pre-projection displacement: `Bz in R^5`; no common-mode normalization is applied.
- Existing bounded-simplex and per-epoch rate-box projection remains the only environment-facing clipping map.
- Replay and both critics consume only the four-dimensional intrinsic squashed action.
- SAC log probability is the diagonal Gaussian density minus the elementwise tanh log-Jacobian, evaluated in the
  intrinsic coordinates.
- Teacher targets are mapped with `B^T`; targets outside the rotated intrinsic box are deterministically scaled to
  the nearest collinear reachable target and the actual projected weights are scored.

### 3. Tests completed

- Basis orthonormality and zero-sum invariants.
- Exact `Bz` pre-projection mapping.
- No equal-coordinate null direction in intrinsic coordinates.
- Teacher inversion and reachable-target accounting.
- Four-dimensional actor distribution, replay, and critic input.
- Tanh log-Jacobian check at a known deterministic point.
- TD-error logging.
- Deterministic covariance/eigenvalue audit.
- Regression tests for legacy dependent-fifth and centered-five mappings.

Result: **22/22 focused unit/regression tests pass**. A canonical-network-shape smoke run and paired comparison
pipeline also complete. The smoke decision is intentionally `INTRINSIC_FOUR_SMOKE_PIPELINE_COMPLETE_NOT_A_GATE`;
its six-episode actor is not a performance result.

### 4. Expected runtime

The pilot trains five independent centralized actors with the existing 200-episode/3,000-transition schedule.
Based on the existing centered-five runs, expect approximately 12--16 minutes per actor on the current TensorFlow.js
backend, or roughly **60--90 minutes sequentially**. The paired frozen evaluation is much shorter. Do not run the
five training processes concurrently against the same output index without a dedicated shard/promote runner.

### 5. Seeds and config

- Training: 1101--1105.
- Frozen development evaluation: 1111--1115.
- Paired frozen centered-five comparator: 661--665.
- Smoke only: 1191/1192.
- Protected and untouched: validation 901--920; locked final 921--940.
- Config: `configs/review-intrinsic-four-sac-pilot-v1.json`.
- Seed manifest: `configs/review-intrinsic-four-sac-pilot-seeds-v1.json`.

### 6. Output schema

Training adds:

- `intrinsic_action`, `centered_residual`, `centered_common_mode`;
- `delta_weights`, proposed and accepted weights;
- gate outcome, projection activation, bound-clipping count, pre-projection rate overflow;
- log probability, sampled entropy, TD-error mean/maximum;
- `intrinsic-action-audit.json` with covariance and ordered eigenvalues.

Paired evaluation writes:

- `endpoint-cells.csv`;
- `decision-trace.csv`;
- `paired-deltas.csv`;
- `gate.json` with a two-way actor/workload bootstrap and advancement criteria.

### 7. GO / NO-GO

- **Technical GO:** code, invariants, regression tests, canonical-shape smoke, checkpointing, and paired-evaluation
  plumbing pass.
- **Governance NO-GO until source freeze:** the working tree contains extensive pre-existing uncommitted and
  untracked work. The full five-seed pilot should start only after the exact Phase-1 files/config are committed or
  otherwise frozen with a reviewed source snapshot. Do not fold unrelated workspace changes into that commit.

### 8. Effect on manuscript claims

If the five-seed pilot passes, the paper may state that the controller was reimplemented with a mathematically
well-defined four-dimensional SAC distribution and critic action. It may report empirical comparison with the
historical centered-five controller. It still may not claim formal safe RL, production external validity, federation
benefit, or final performance until later phases and new validation/final campaigns are complete.

## Commands after source freeze

Training:

```powershell
node script/train_v28_cumulative_sac.js `
  --config configs/review-intrinsic-four-sac-pilot-v1.json `
  --run
```

Resume after interruption:

```powershell
node script/train_v28_cumulative_sac.js `
  --config configs/review-intrinsic-four-sac-pilot-v1.json `
  --run `
  --resume
```

Paired frozen evaluation after all five actors exist:

```powershell
node script/evaluate_intrinsic_four_action_pilot.js `
  --config configs/review-intrinsic-four-sac-pilot-v1.json `
  --run `
  --run-id intrinsic-four-action-comparison-pilot-01
```

Resume evaluation with `--resume` if interrupted.

## Later phases not yet authorized

Static-resolution/continuous optimization, objective-matched causal optimization, attack-potency/aggregator sweeps,
gate triage, external trace replay, circuit-semantic audit, independent challenger experiments, ACHERON necessity
ablations, and the 20-training-seed final expansion remain pending. They must not be run against the historical
centered-five final seeds or presented as repaired by the Phase-1 pilot.
