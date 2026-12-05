# Scenario 3 Geometric-Median Proof Smoke Results

## Status

This is engineering smoke evidence, not the 30-repetition publication result.

- Run: `scratch/scenario3-geomedian-registry-smoke-02`
- Workload: one measured challenge bundle
- Verified: 4/4 Groth16 proofs off-chain, by direct local EVM verifiers, and through the optimistic registry
- Full fixed-point transcript preparation: 650,616 ms (10.84 min)
- Observed peak Node RSS during proving: approximately 4.4 GB

## Component measurements

| Challenge type | Proving time (ms) | Direct verifier gas | Registry challenge gas | Registry resolution gas |
|---|---:|---:|---:|---:|
| Initial FedAvg coordinate | 12,182 | 235,197 | 76,241 | 258,695 |
| Distance block | 9,639 | 255,639 | 76,300 | 281,042 |
| Inverse distance | 644 | 241,799 | 56,405 | 267,493 |
| Coordinate update | 12,051 | 256,047 | 76,291 | 283,293 |
| Four-type diagnostic total | 34,516 | 988,682 | 285,237 | 1,090,523 |

The total row is not normal per-epoch gas. A proposer publishes commitments and normally finalizes after the challenge window; a dispute submits the proof for the challenged transition. Four different disputes in one bundle are measured only to exercise every verifier and registry branch.

## Circuit sizes

| Circuit | R1CS constraints |
|---|---:|
| Initial | 384,844 |
| Distance | 316,138 |
| Inverse | 15,224 |
| Coordinate | 499,306 |

All four fit Powers of Tau 19. The generated setup is a local development contribution, not a production MPC ceremony.
