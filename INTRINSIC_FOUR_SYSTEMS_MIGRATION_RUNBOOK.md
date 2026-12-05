# Intrinsic-four systems migration

This is an architecture-consistency migration only.  It uses the frozen Phase-11
intrinsic-four actor (seed 7031) and its exact terminal witness.  It must not
retrain a controller, alter Phase 11/11A evidence, change scoring, or retune a
public run after observing an outcome.

## Local preparation

```powershell
cd "E:\Dai Hoc\NCKH\Charon\charon-simulation"
node script/compile_intrinsic_four_public_artifacts.js --run
```

The compiler writes only the three new intrinsic-four deployment artifacts.
The source and destination adapter artifacts are the existing canonical
Hyperlane/attested contracts.

## Public Hyperlane paths

Run deployment and evidence collection sequentially for each path.  These are
paid testnet commands and deliberately require both `--send` and a fresh
`--run-id`.

```powershell
node script/deploy_intrinsic_four_public_hyperlane.js --send --deploy-current --run-id intrinsic-four-public-base-ethereum-deployment-01
node script/collect_intrinsic_four_public_hyperlane.js --send --run-id intrinsic-four-public-base-ethereum-canonical-01 --timeout-seconds 7200
```

```powershell
node script/deploy_intrinsic_four_public_hyperlane.js --config configs/intrinsic-four-public-hyperlane-arbitrum-base-v1.json --send --deploy-current --run-id intrinsic-four-public-arbitrum-base-deployment-01
node script/collect_intrinsic_four_public_hyperlane.js --config configs/intrinsic-four-public-hyperlane-arbitrum-base-v1.json --deployment deployments/intrinsic-four-public/arbitrumSepolia-baseSepolia-hyperlane-v1.json --send --run-id intrinsic-four-public-arbitrum-base-canonical-01 --timeout-seconds 7200
```

If a collector is interrupted, rerun the identical command with `--resume`.
It resumes the checkpoint; it does not create a second proposal.

## Threshold-attested path

This deployment is intentionally after the Base-to-Ethereum Hyperlane source
stack exists, because it binds that V1 registry/router.

```powershell
node script/deploy_intrinsic_four_public_attested.js --send --deploy-current --run-id intrinsic-four-public-base-ethereum-attested-deployment-01
node script/collect_intrinsic_four_public_attested.js --send --run-id intrinsic-four-public-base-ethereum-attested-canonical-01 --timeout-seconds 3600
```

If collection is interrupted, rerun the same collector command with `--resume`.

## Claim boundary

Successful runs support that the frozen intrinsic-four architecture executes
through the evaluated public paths with the stated negative lifecycle checks.
They do not establish production reorg resilience, liquidity semantics,
permissionless data availability, or a light-client trust model.
