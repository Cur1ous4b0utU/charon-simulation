# Scenario 6 Protocol V2 Ablation Guide

## Scientific scope

This is a controlled synthetic, Non-IID, 30-client DQN experiment. It does not
measure public-chain or physical end-to-end latency. Protocol V2 uses the same
15-dimensional controller state and 5,509-parameter DQN architecture as
Scenarios 1 and 5.

The primary endpoint is the L2 distance between every labeled faulty client's
MAUT vector and the coordinate-wise median of labeled healthy clients. Distance
to the declared vector `[20,20,20,20,20]`, reward, simulated routing latency,
recovery probability, and restricted mean recovery time are secondary
endpoints. Non-recovery is right-censored at the last experiment step.

The `controller` arms use an explicit convex pull toward the declared balanced
target at every step. They measure target-informed stabilization and must not be
described as purely emergent self-healing. The `swarm-no-controller` versus
`local-no-controller` contrast isolates federation-driven recovery.

The locked ten-cell matrix is:

| Fault count | local/no controller | local/controller | swarm/no controller | swarm/controller |
|---:|---:|---:|---:|---:|
| 1/30 | yes | yes | yes | yes |
| 5/30 | no | no | yes | yes |
| 9/30 | no | no | yes | yes |
| 15/30 | no | no | yes | yes |

Fault profiles rotate across MAUT coordinates. For a fixed seed, the faulty sets
are nested across 1, 5, 9, and 15 clients. Federation aggregates all 30 DQN
tensors and MAUT vectors by coordinate-wise median.

## Full-system requirement

Do not start `start-all.bat`, Hardhat nodes, HTTP aggregator, worker processes,
or deployment scripts. This runner executes the 30 DQN clients and synchronous
aggregation in one controlled process.

## Development preflight

Seeds 21--40 are development seeds. The command below prints a 200-run plan and
writes nothing:

```powershell
.\script\run-scenario6-ablation.ps1 `
  -ProtocolV2 `
  -Role development `
  -Suite full `
  -Seeds (21..40) `
  -Steps 250 `
  -Rounds 125 `
  -Workers 30 `
  -RunId scenario6-v2-development-01
```

Add `-Run` only after Gate B parameters have been reviewed:

```powershell
.\script\run-scenario6-ablation.ps1 `
  -ProtocolV2 `
  -Role development `
  -Suite full `
  -Seeds (21..40) `
  -Steps 250 `
  -Rounds 125 `
  -Workers 30 `
  -RunId scenario6-v2-development-01 `
  -Run
```

Outputs are isolated under
`evidence/scenario6-ablation/scenario6-v2-development-01/`. Existing V1 evidence
and `metrics/scenario6_*` files are not read or modified.

## Resume and analysis

Use `-Resume -Run` with the identical command to skip completed cells. A partial
cell is never appended; move the exact partial directory to `archive/` before
resuming.

```powershell
npm run stats:scenario6-ablation -- `
  --run `
  --input-dir evidence/scenario6-ablation/scenario6-v2-development-01
```

The analyzer emits per-seed results, bootstrap confidence intervals, paired
contrasts, recovery probability, right-censored restricted mean recovery time,
and controller effects at every fault ratio.

## Final-test firewall

Seeds 41--60 remain blocked until the development configuration, baseline
parameters, disturbances, recovery rule, statistics, code commit, and artifact
hashes are frozen in the immutable final lock. Do not bypass this firewall.

