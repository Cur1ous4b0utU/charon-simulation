# Phase 7 external trace replay protocol

This phase uses two independently operated public explorer data sources: the
Hyperlane Explorer GraphQL API and LayerZero Scan. The frozen acquisition
window, temporal split, provider/path set, normalization, policies, telemetry
perturbations, endpoints, and claim boundary are recorded in
`configs/review-phase7-external-trace-replay-v1.json` before complete trace
acquisition or any policy replay result is inspected.

The experiment is an **external operational trace replay**, not prospective
production validation. Policies at six-hour bucket `t` see only causal summaries
through bucket `t-1`. Quantile transforms are fit only on 1--3 August 2026 UTC;
3--5 August is held out. A replay bucket is eligible only if both Hyperlane and
LayerZero contain at least one observation for the same directed chain path.

The primary comparison covers the strongest Phase-2 static policy, five frozen
intrinsic-four CHARON actors, and an objective-matched causal optimizer. Raw
latency, success, availability, payment/value proxy, traffic count, security
configuration when observable, source query, retrieval time, and hashes are
retained. Missing Hyperlane security configuration receives an equal neutral
score for both providers, so this phase makes no comparative security claim.

Telemetry attacks alter only the causal observation presented to the policy;
they never alter the held-out realized outcome. Each attack is applied once
with Hyperlane as target and once with LayerZero as target. Parameters are fixed
globally and are not tuned per provider, path, or observed result.

The canonical run must stop rather than silently relax the protocol if fewer
than 18 eligible held-out provider/path buckets remain after schema validation.

## R2 scoring correction

The first implementation diagnostic exposed a scoring error before its result
was accepted: it used each adaptive policy's mutable MAUT weights to score that
policy's realized outcome. Consequently, policies selecting the same provider
could receive different reported utility. The R2 overlay was frozen before the
corrected replay. Selection and gate calculations still use each policy's own
causal weights, while all realized outcomes and the realized oracle use the one
Phase-2 reporting vector `[12, 31.6, 24.5, 12, 19.9]`. The raw trace and its
SHA-256 remain unchanged. The first replay is diagnostic and superseded.

## R3 UTC normalization correction

A post-acquisition boundary audit found 216 Hyperlane rows shifted seven hours
before the frozen window. Hyperlane's Hasura UTC timestamp values omit a zone
suffix; the first normalizer therefore used the host UTC+07 zone. R3 appends
`Z` only to timezone-naive Hyperlane timestamps, while preserving explicit
offsets. Canonical records were regenerated solely from the already hashed raw
page checkpoints. The corrected trace contains 7,624 unique records, zero
duplicates, and zero timestamps outside the frozen window. R1 and R2 replay
outputs are superseded diagnostics; only R3 may be reported.
