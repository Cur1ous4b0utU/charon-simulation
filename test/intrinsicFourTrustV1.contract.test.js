"use strict";

const assert = require("assert");
const { describe, it } = require("mocha");
const { ethers } = require("hardhat");

const verifierArtifact = require("../artifacts/contracts/IntrinsicFourTrustVerifierV1.sol/IntrinsicFourTrustVerifierV1.json");
const registryArtifact = require("../artifacts/contracts/IntrinsicFourTrustRegistryV1.sol/IntrinsicFourTrustRegistryV1.json");
const routerArtifact = require("../artifacts/contracts/IntrinsicFourCandidateRouterV1.sol/IntrinsicFourCandidateRouterV1.json");
const { candidateSnapshotRoot } = require("../script/lib/intrinsic-four-trust-v1");
const { buildCandidates, rankCandidates } = require("../script/benchmark_intrinsic_four_local_latency");

async function deploy(artifact, signer, args = []) {
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, signer);
    const instance = await factory.deploy(...args);
    await instance.waitForDeployment();
    return instance;
}

describe("IntrinsicFour Trust V1 deployment artifacts", function () {
    it("deploys the 4D/21,000-parameter verifier, registry and router with immutable bindings", async function () {
        const [owner] = await ethers.getSigners();
        const verifier = await deploy(verifierArtifact, owner);
        const registry = await deploy(registryArtifact, owner, [verifier.target, 10n, 5n, 3, 2]);
        const router = await deploy(routerArtifact, owner, [registry.target]);

        assert.equal((await verifier.PARAMETER_COUNT()).toString(), "21000");
        assert.equal((await registry.verifier()).toLowerCase(), verifier.target.toLowerCase());
        assert.equal((await router.registry()).toLowerCase(), registry.target.toLowerCase());

        const lifted = await verifier.liftIntrinsic([1000000000n, -1000000000n, 0n, 0n]);
        assert.equal(lifted.length, 5);
        assert.equal(lifted.reduce((total, value) => total + value, 0n).toString(), "0");
    });

    it("matches the local microbenchmark candidate ranking to the public router", async function () {
        const [owner] = await ethers.getSigners();
        const verifier = await deploy(verifierArtifact, owner);
        const registry = await deploy(registryArtifact, owner, [verifier.target, 10n, 5n, 3, 2]);
        const router = await deploy(routerArtifact, owner, [registry.target]);
        const routeEpoch = 10_000;
        const adapterId = ethers.id("CHARON_INTRINSIC_FOUR_V1_HYPERLANE_BASE_TO_ETHEREUM_V1");
        const candidates = buildCandidates(30, adapterId, routeEpoch);
        const metadata = { substrateAdapterId: adapterId, version: 1,
            sourceChainId: 84532, destinationChainId: 11155111,
            validFrom: routeEpoch - 10, validUntil: routeEpoch + 14_400, maximumStaleness: 30 };
        const snapshot = candidateSnapshotRoot(candidates, metadata);
        const snapshotId = ethers.id("INTRINSIC_FOUR_MICROBENCHMARK_ROUTER_AGREEMENT");
        await (await router.authorizeSnapshot(snapshotId,
            { root: snapshot.root, ...metadata, authorized: true })).wait();
        const weights = [12_000_000_000n, 31_600_000_000n, 24_500_000_000n,
            12_000_000_000n, 19_900_000_000n];
        const local = rankCandidates(candidates, weights, routeEpoch, metadata.maximumStaleness);
        const [contractScore, contractIndex] = await router.bestScore(snapshotId, candidates, weights, routeEpoch);
        assert.equal(contractScore, local.score);
        assert.equal(candidates[Number(contractIndex)].relayId, local.candidate.relayId);
    });
});
