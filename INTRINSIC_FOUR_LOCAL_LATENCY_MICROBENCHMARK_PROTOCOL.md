# Intrinsic-four local latency microbenchmark protocol

## Purpose

This experiment measures local CHARON processing overhead. It does not reinterpret the recorded public-testnet transaction-set spans as message latency and does not change any Phase-11 model or statistical result.

## Frozen architecture

- Phase-11 intrinsic-four actor seed: `7031`.
- Actor: `26 -> 128 -> 128 -> 8`, 21,000 parameters, four intrinsic action coordinates.
- Control epoch: 100 requests.
- Static comparator: the frozen refined feasible MAUT vector `[12, 31.6, 24.5, 12, 19.9]`.
- Candidate counts: `3, 10, 30, 100`. Three reproduces the public vertical-slice candidate-set size; larger sets are scaling sensitivities.

## Timing boundary

The benchmark separates three timing domains.

1. **Control-epoch update**: exact Q1e9 actor inference, Helmert lift, bounded-simplex/rate-box projection, candidate snapshot binding, empirical gate scoring/decision, and accepted-policy/inference binding update. This is an unamortized epoch-boundary cost and is not called per-request latency.
2. **Request path**: candidate normalization/scoring/ranking plus the route and payload hashes required for a request binding. Both static MAUT and CHARON use the same implementation; the only difference is the frozen weight source.
3. **Cold setup**: construction of the 21,000-parameter model commitment/Merkle binding. The deployed model commitment is cacheable, so this cost is reported separately and excluded from hot-path and amortized request latency.

The primary derived endpoint is

```text
CHARON amortized latency/request
  = CHARON request-path latency
  + control-epoch update latency / 100.
```

The incremental endpoints subtract the paired static-MAUT request latency. No latency acceptance threshold or pass/fail cutoff is declared; results are descriptive.

## Sampling

- Warm-up: 2,000 iterations per candidate-set size.
- Measured: 20,000 paired iterations per candidate-set size.
- Cold model binding: 3 warm-up and 30 measured reconstructions.
- Clock: `process.hrtime.bigint()`; timer overhead is measured separately.
- Statistics: median, P95, and P99 in milliseconds.
- Static and CHARON request-path execution order alternates by iteration to reduce ordering/JIT bias.
- Warm-up completes for every candidate-set size before measurement. Measured iterations interleave the four sizes and alternate forward/reverse size order to avoid confounding candidate-set size with JIT, thermal, or background-load drift.

The report records CPU, logical-core count, total RAM, operating system, architecture, Node.js/V8 versions, process identifier, and run timestamps.

## Interpretation boundary

Configured values of 95, 170, and 430 ms are only provider-telemetry references used by the public candidate profile. They are not measured cross-chain transport latency. Public values of 2.27, 8.33, and 4.03 minutes remain complete recorded transaction-set lifecycle spans.

The experiment may support a hardware-qualified statement about measured local processing overhead. It cannot support a universal claim of no latency impact or a claim about cross-chain transport latency.
