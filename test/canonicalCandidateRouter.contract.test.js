const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { SCALE, quantize, projectWeightsFixed } = require("../script/lib/canonical-fixed-actor");
const { vectorHash } = require("../script/lib/optimistic-fixed-inference");

describe("CanonicalCandidateRouter", function () {
    const proposerBond = ethers.parseEther("0.01");
    const challengerBond = ethers.parseEther("0.001");
    const challengeBlocks = 300;

    async function fixture() {
        const [owner, proposer] = await ethers.getSigners();
        const inference = await (await ethers.getContractFactory("FixedPointInferenceVerifier")).deploy();
        const policy = await (await ethers.getContractFactory("FixedPointPolicyVerifier")).deploy();
        const registry = await (await ethers.getContractFactory("OptimisticInferenceRegistryV2")).deploy(
            inference.target, policy.target, proposerBond, challengerBond, challengeBlocks, 20);
        const router = await (await ethers.getContractFactory("CanonicalCandidateRouter")).deploy(registry.target);
        await Promise.all([inference.waitForDeployment(), policy.waitForDeployment(),
            registry.waitForDeployment(), router.waitForDeployment()]);
        const modelCommitment = ethers.id("e2-model");
        await (await registry.authorizeModel(modelCommitment, ethers.id("e2-neuron-root"))).wait();

        const adapter = ethers.id("canonical-local-adapter");
        const adapterContract = await (await ethers.getContractFactory("CanonicalRelayAdapterMock")).deploy(router.target);
        await adapterContract.waitForDeployment();
        await (await router.authorizeAdapter(adapter, adapterContract.target)).wait();
        const candidates = [
            { relayId: ethers.id("relay-1"), adapterId: adapter, securityBps: 9000,
                latencyMs: 240, costGwei: 30, loadBps: 3200, reliabilityBps: 9700, metricEpoch: 8, eligible: true },
            { relayId: ethers.id("relay-2"), adapterId: adapter, securityBps: 8200,
                latencyMs: 110, costGwei: 42, loadBps: 2500, reliabilityBps: 9400, metricEpoch: 8, eligible: true },
            { relayId: ethers.id("relay-3"), adapterId: adapter, securityBps: 9800,
                latencyMs: 600, costGwei: 18, loadBps: 6100, reliabilityBps: 9900, metricEpoch: 8, eligible: true },
        ].sort((a,b) => BigInt(a.relayId) < BigInt(b.relayId) ? -1 : 1);
        const snapshotId = ethers.id("e2-snapshot-1"); const routeEpoch = 10;
        const metadata = { root: ethers.ZeroHash, substrateAdapterId: adapter, version: 1,
            sourceChainId: 84532, destinationChainId: 11155111,
            validFrom: 1, validUntil: 100, maximumStaleness: 5, authorized: true };
        const recordRoot = await router.candidateRecordRoot(candidates);
        metadata.root = await router.computeSnapshotRoot(recordRoot, metadata.substrateAdapterId,
            metadata.version, metadata.sourceChainId, metadata.destinationChainId,
            metadata.validFrom, metadata.validUntil, metadata.maximumStaleness);
        await (await router.authorizeSnapshot(snapshotId, metadata)).wait();

        const current = [20n,28n,28n,12n,12n].map(value => value * SCALE);
        const action = [0.8,-0.4,0.2,-0.1].map(quantize);
        const projected = projectWeightsFixed(current.map(value => Number(value) / Number(SCALE)), action).quantizedWeights;
        const [holdScore] = await router.bestScore(snapshotId, candidates, current, routeEpoch);
        const [proposedScore] = await router.bestScore(snapshotId, candidates, projected, routeEpoch);
        const degradation = quantize(0.005);
        const accepted = proposedScore >= holdScore - degradation;
        const acceptedWeights = accepted ? projected : current;

        async function makeProposal(label, scoreOverride = {}) {
            const input = { canonicalModelCommitment: modelCommitment,
                canonicalInferenceHash: ethers.id(`${label}:inference`),
                contextualInferenceHash: ethers.id(`${label}:context`),
                observationVectorHash: ethers.id(`${label}:observation`),
                layerOutputHashes: [ethers.id(`${label}:l1`),ethers.id(`${label}:l2`),ethers.id(`${label}:l3`)],
                actionVectorHash: vectorHash(action), currentWeightHash: vectorHash(current),
                projectedWeightHash: vectorHash(projected), acceptedWeightHash: vectorHash(acceptedWeights),
                holdExpectedScore: holdScore, proposedExpectedScore: proposedScore,
                maximumDegradation: degradation, accepted, dataArtifactHash: ethers.id(`${label}:artifact`),
                dataChunkRoot: ethers.id(`${label}:chunk-root`), dataChunkCount: 1, dataByteLength: 1,
                ...scoreOverride };
            const proposalId = await registry.connect(proposer).propose.staticCall(input, { value: proposerBond });
            await (await registry.connect(proposer).propose(input, { value: proposerBond })).wait();
            return proposalId;
        }
        return { owner, proposer, registry, router, adapterContract, candidates, snapshotId, routeEpoch,
            current, projected, acceptedWeights, holdScore, proposedScore, degradation, accepted, makeProposal };
    }

    it("recomputes the causal gate and selects the deterministic authorized relay", async function () {
        const f = await loadFixture(fixture); const proposalId = await f.makeProposal("valid-route");
        await expect(f.router.selectRoute.staticCall(proposalId, f.snapshotId, f.candidates,
            f.current, f.projected, f.routeEpoch)).to.be.revertedWithCustomError(f.router, "InferenceNotFinalized");
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await (await f.registry.finalize(proposalId)).wait();
        const expectedWeights = f.accepted ? f.projected : f.current;
        const [, expectedIndex] = await f.router.bestScore(f.snapshotId, f.candidates, expectedWeights, f.routeEpoch);
        const result = await f.router.selectRoute.staticCall(proposalId, f.snapshotId, f.candidates,
            f.current, f.projected, f.routeEpoch);
        expect(result.relayId).to.equal(f.candidates[Number(expectedIndex)].relayId);
        const receipt = await (await f.router.selectRoute(proposalId, f.snapshotId, f.candidates,
            f.current, f.projected, f.routeEpoch)).wait();
        expect(receipt.status).to.equal(1);
    });

    it("rejects candidate omission/mutation and a finalized inference with ungrounded gate scores", async function () {
        const f = await loadFixture(fixture);
        const mutated = f.candidates.map(candidate => ({ ...candidate })); mutated[0].latencyMs += 1;
        await expect(f.router.bestScore.staticCall(f.snapshotId, mutated, f.current, f.routeEpoch))
            .to.be.revertedWithCustomError(f.router, "InvalidCandidateMaterial");
        await expect(f.router.bestScore.staticCall(f.snapshotId, f.candidates.slice(1), f.current, f.routeEpoch))
            .to.be.revertedWithCustomError(f.router, "InvalidCandidateMaterial");

        const badId = await f.makeProposal("bad-score", { holdExpectedScore: f.holdScore + 1n });
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await (await f.registry.finalize(badId)).wait();
        await expect(f.router.selectRoute.staticCall(badId, f.snapshotId, f.candidates,
            f.current, f.projected, f.routeEpoch)).to.be.revertedWithCustomError(f.router, "PolicyBindingMismatch");
    });

    it("excludes stale/ineligible candidates and uses lowest relayId as exact-score tie break", async function () {
        const f = await loadFixture(fixture);
        const tie = f.candidates.map((candidate, index) => ({ ...candidate,
            securityBps: 8000, latencyMs: 400, costGwei: 40, loadBps: 3000,
            reliabilityBps: 9500, eligible: index !== 2, metricEpoch: index === 1 ? 1 : 8 }));
        const recordRoot = await f.router.candidateRecordRoot(tie);
        const snapshotId = ethers.id("e2-tie-snapshot"); const adapter = tie[0].adapterId;
        const root = await f.router.computeSnapshotRoot(recordRoot, adapter, 2, 84532, 11155111, 1, 100, 5);
        await (await f.router.authorizeSnapshot(snapshotId, { root, substrateAdapterId: adapter,
            version: 2, sourceChainId: 84532, destinationChainId: 11155111,
            validFrom: 1, validUntil: 100, maximumStaleness: 5, authorized: true })).wait();
        const [, index] = await f.router.bestScore(snapshotId, tie, f.current, f.routeEpoch);
        expect(tie[Number(index)].relayId).to.equal(tie[0].relayId);
    });

    it("enforces ordered adapter dispatch, source confirmation, execution and finality", async function () {
        const f = await loadFixture(fixture); const proposalId = await f.makeProposal("lifecycle");
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await (await f.registry.finalize(proposalId)).wait();
        const selected = await f.router.connect(f.proposer).selectRoute.staticCall(proposalId, f.snapshotId, f.candidates,
            f.current, f.projected, f.routeEpoch);
        await (await f.router.connect(f.proposer).selectRoute(proposalId, f.snapshotId, f.candidates,
            f.current, f.projected, f.routeEpoch)).wait();
        const payloadHash = ethers.id("canonical-payload");
        const messageId = await f.router.connect(f.proposer).dispatch.staticCall(selected.routeDecisionHash, payloadHash);
        await (await f.router.connect(f.proposer).dispatch(selected.routeDecisionHash, payloadHash)).wait();
        expect((await f.router.getRoute(selected.routeDecisionHash)).status).to.equal(2n);
        await expect(f.adapterContract.executeDestination.staticCall(selected.routeDecisionHash, ethers.id("too-early")))
            .to.be.revertedWithCustomError(f.router, "InvalidRouteStatus");
        await (await f.adapterContract.confirmSource(selected.routeDecisionHash, ethers.id("source-receipt"))).wait();
        await (await f.adapterContract.executeDestination(selected.routeDecisionHash, ethers.id("execution-receipt"))).wait();
        await (await f.adapterContract.finalizeDestination(selected.routeDecisionHash, ethers.id("finality-receipt"))).wait();
        const route = await f.router.getRoute(selected.routeDecisionHash);
        expect(route.status).to.equal(5n);
        expect(route.messageId).to.equal(messageId);
        await expect(f.adapterContract.fail.staticCall(selected.routeDecisionHash, ethers.id("late-failure")))
            .to.be.revertedWithCustomError(f.router, "InvalidRouteStatus");
    });
});
