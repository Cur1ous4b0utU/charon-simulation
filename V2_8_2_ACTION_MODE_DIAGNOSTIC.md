# V2.8.2.1 Rate-Aligned Action-Mode Diagnostic

## Why this diagnostic exists

The original V2.8.1/V2.8.2 controller could change any MAUT coordinate by at
most four points per epoch. Its causal teacher and causal-MPC comparator were
nevertheless optimized under the inherited V2.7 limit of eight points. On the
consumed seed-191 pilot, the wider action envelope is worth about 0.01008 mean
constrained utility. That is nearly the entire gap previously attributed to
the 26D/116D observation representation.

Therefore, the old V2.8.2 result remains valid as negative development
evidence, but it cannot establish that representation loss caused the gap.

## Corrected diagnostic

The teacher, hard classifier, soft classifier, and causal-MPC comparator all
use the same plus/minus-four per-coordinate action envelope. Candidate targets
that produce the same accepted next weight after projection and rate limiting
are treated as one effective mode. Exact hold remains a separate mode.

The causal score is an expected score computed from observed history and the
announced next application context. It is not a future-return Q value and does
not inspect future telemetry or outcome draws.

The utility-aware soft target is:

`p(mode_i) proportional to exp((score_i - max_score) / tau)`.

`tau` is fixed from the median positive top-1/top-2 margin on the consumed
training diagnostic data. At frozen evaluation, both classifiers use argmax;
the soft classifier never averages incompatible residual actions.

## Scope and governance

- Seeds 181 and 191 are already-consumed development diagnostics.
- Seeds 201--210 and 211--220 are reserved for a possible V2.8.3 protocol.
- Validation seeds 61--80 and final seeds 41--60 remain blocked.
- This diagnostic performs behavior classification only. It does not train
  SAC, federate models, rebuild circuits, or support a publication claim.
- All V2.0--V2.8.2 evidence remains unchanged.

## Commands

Preflight:

```powershell
npm run audit:v282-action-modes -- `
  --run-id v282-action-mode-diagnostic-01
```

Short smoke run:

```powershell
npm run audit:v282-action-modes -- `
  --run `
  --smoke `
  --run-id v282-action-mode-smoke-01
```

Full consumed-seed diagnostic:

```powershell
npm run audit:v282-action-modes -- `
  --run `
  --training-seeds 181 `
  --evaluation-seeds 191 `
  --run-id v282-action-mode-diagnostic-01
```
