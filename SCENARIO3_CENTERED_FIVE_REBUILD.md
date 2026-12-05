# Centered-five Scenario 3 rebuild

The historical geometric-median circuits and evidence bind a 62,218-parameter
joint vector. They must not be reused for the centered-five actor. The current
profile binds, in order:

- actor: 21,258 parameters;
- online Q1: 20,737 parameters;
- online Q2: 20,737 parameters;
- total: 62,732 parameters.

It retains 30 workers, ten Weiszfeld iterations, 16 coordinates per distance
block, 3,921 blocks, model-tree depth 16, and trace-tree depth 12. Generated
circuits, Groth16 artifacts, and verifier contracts use the isolated
`centered_five_geometric_median_*` namespace. Legacy artifacts are rejected by
profile ID, circuit name, shape, and source hashes.

## Cheap preflight and tests

```powershell
node --test test/centeredFiveGeometricMedianFraudProof.unit.test.js test/geometricMedianFraudProof.unit.test.js
powershell -ExecutionPolicy Bypass -File script/run-scenario3-centered-five-geometric-median.ps1
```

## Exact artifact rebuild and local benchmark

The following is intentionally not run automatically because circuit setup is
expensive and creates a fresh phase-2 contribution:

```powershell
powershell -ExecutionPolicy Bypass `
  -File script/run-scenario3-centered-five-geometric-median.ps1 `
  -Compile `
  -Run `
  -Repetitions 30 `
  -Warmup 3 `
  -Seed Charon2026-centered-five-geometric-median-fraud-proof `
  -RunId scenario3-centered-five-geometric-median-fraud-proof-canonical-01
```

Do not deploy or collect public-testnet receipts until the rebuilt manifests
and the local 30-repetition benchmark have been reviewed.
