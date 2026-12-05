"use strict";

const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const fs = require("fs");
const path = require("path");
const {
    buildInferenceTrace, buildNeuronChallenge, centeredAction, vectorHash,
    canonicalInferenceHash, contextualInferenceHash, candidateSnapshotRoot,
    buildAvailabilityArtifact, buildPolicyDecision,
} = require("../script/lib/centered-five-trust-v3");

describe("CenteredFiveTrustRegistryV3 + CenteredFiveCandidateRouterV3", function () {
    const proposerBond = ethers.parseEther("0.01");
    const challengerBond = ethers.parseEther("0.001");
    const challengeBlocks = 30;
    const responseBlocks = 5;
    const SCALE = 1_000_000_000n;

    async function fixture() {
        const [owner, proposer, challenger] = await ethers.getSigners();
        const verifier = await (await ethers.getContractFactory("CenteredFiveTrustVerifierV3")).deploy();
        await verifier.waitForDeployment();
        const registry = await (await ethers.getContractFactory("CenteredFiveTrustRegistryV3")).deploy(
            verifier.target, proposerBond, challengerBond, challengeBlocks, responseBlocks);
        await registry.waitForDeployment();
        const router = await (await ethers.getContractFactory("CenteredFiveCandidateRouterV3")).deploy(registry.target);
        await router.waitForDeployment();
        const adapterContract = await (await ethers.getContractFactory("CenteredFiveRelayAdapterMockV3")).deploy();
        await adapterContract.waitForDeployment();

        const modelPath = path.join(__dirname, "..", "evidence", "e2e-e0",
            "centered-five-fixed-runtime-equivalence-canonical-01", "models", "algorithm-seed-801.fixed.json");
        const model = JSON.parse(fs.readFileSync(modelPath, "utf8"));
        const observation = Array.from({ length: 26 }, (_, index) => (index - 12) / 25);
        const trace = buildInferenceTrace(model, observation);
        await (await registry.authorizeModel(trace.modelTree.canonicalModelCommitment,
            trace.modelTree.modelNeuronRoot, trace.modelTree.modelBindingHash)).wait();

        const adapterId = ethers.id("centered-five-local-adapter-v3");
        await (await router.authorizeAdapter(adapterId, adapterContract.target)).wait();
        const candidates = [
            { relayId: ethers.id("v3-relay-a"), adapterId, securityBps: 9100,
                latencyMs: 220, costGwei: 28, loadBps: 3100, reliabilityBps: 9750, metricEpoch: 8, eligible: true },
            { relayId: ethers.id("v3-relay-b"), adapterId, securityBps: 8300,
                latencyMs: 90, costGwei: 45, loadBps: 2100, reliabilityBps: 9450, metricEpoch: 8, eligible: true },
            { relayId: ethers.id("v3-relay-c"), adapterId, securityBps: 9800,
                latencyMs: 620, costGwei: 16, loadBps: 5900, reliabilityBps: 9920, metricEpoch: 8, eligible: true },
        ].sort((a, b) => BigInt(a.relayId) < BigInt(b.relayId) ? -1 : 1);
        const snapshotId = ethers.id("centered-five-snapshot-v3"); const routeEpoch = 10;
        const metadata = { substrateAdapterId: adapterId, version: 3, sourceChainId: 84532,
            destinationChainId: 11155111, validFrom: 1, validUntil: 100, maximumStaleness: 5 };
        const jsSnapshot = candidateSnapshotRoot(candidates, metadata);
        expect(await router.candidateRecordRoot(candidates)).to.equal(jsSnapshot.recordRoot);
        expect(await router.computeSnapshotRoot(jsSnapshot.recordRoot, adapterId, 3,
            84532, 11155111, 1, 100, 5)).to.equal(jsSnapshot.root);
        await (await router.authorizeSnapshot(snapshotId, { root: jsSnapshot.root, ...metadata, authorized: true })).wait();

        const currentWeights = [20n, 28n, 28n, 12n, 12n].map(value => value * SCALE);
        const preliminary = buildPolicyDecision(currentWeights, trace.rawAction, {
            holdExpectedScore: 0n, proposedExpectedScore: 0n, maximumDegradation: 1n,
        }, jsSnapshot.root);
        const [holdExpectedScore] = await router.bestScore(snapshotId, candidates, currentWeights, routeEpoch);
        const [proposedExpectedScore] = await router.bestScore(snapshotId, candidates,
            preliminary.projectedWeights, routeEpoch);
        const decision = buildPolicyDecision(currentWeights, trace.rawAction, {
            holdExpectedScore, proposedExpectedScore, maximumDegradation: 5_000_000n,
        }, jsSnapshot.root);
        const artifact = buildAvailabilityArtifact(model, trace, decision);
        const network = await ethers.provider.getNetwork();

        async function inputFor(label, overrides = {}, malformedCanonical = false) {
            const input = {
                canonicalModelCommitment: trace.modelTree.canonicalModelCommitment,
                modelBindingHash: trace.modelTree.modelBindingHash,
                canonicalInferenceHash: ethers.ZeroHash, contextualInferenceHash: ethers.ZeroHash,
                contextNonce: ethers.id(`context:${label}`), observationHash: trace.observationHash,
                layerOutputHashes: [...trace.layerOutputHashes], rawActionHash: trace.rawActionHash,
                centeredActionHash: trace.centeredActionHash, currentWeightHash: vectorHash(decision.currentWeights),
                projectedWeightHash: vectorHash(decision.projectedWeights),
                acceptedWeightHash: vectorHash(decision.acceptedWeights),
                holdExpectedScore: decision.holdExpectedScore, proposedExpectedScore: decision.proposedExpectedScore,
                maximumDegradation: decision.maximumDegradation, accepted: decision.accepted,
                candidateSnapshotRoot: jsSnapshot.root, routeEpoch,
                dataArtifactHash: artifact.artifactHash, dataChunkRoot: artifact.root,
                dataChunkCount: artifact.chunkCount, dataByteLength: artifact.byteLength,
                ...overrides,
            };
            input.canonicalInferenceHash = canonicalInferenceHash(input);
            input.contextualInferenceHash = contextualInferenceHash(input.canonicalInferenceHash,
                network.chainId, registry.target, input.contextNonce);
            if (malformedCanonical) input.canonicalInferenceHash = ethers.id("malformed-canonical");
            return input;
        }

        async function propose(label, overrides = {}) {
            const input = await inputFor(label, overrides);
            const proposalId = await registry.connect(proposer).propose.staticCall(input, { value: proposerBond });
            await (await registry.connect(proposer).propose(input, { value: proposerBond })).wait();
            return { proposalId, input };
        }

        return { owner, proposer, challenger, verifier, registry, router, adapterContract, model, trace,
            candidates, snapshotId, routeEpoch, adapterId, currentWeights, decision,
            artifact, inputFor, propose };
    }

    it("finalizes one bound statement and selects exactly its deterministic relay/adapter", async function () {
        const f = await loadFixture(fixture); const { proposalId } = await f.propose("valid");
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await (await f.registry.finalize(proposalId)).wait();
        const weights = f.decision.accepted ? f.decision.projectedWeights : f.currentWeights;
        const [, bestIndex] = await f.router.bestScore(f.snapshotId, f.candidates, weights, f.routeEpoch);
        const selected = f.candidates[Number(bestIndex)];
        const routeHash = await f.router.connect(f.proposer).selectRoute.staticCall(proposalId,
            f.snapshotId, f.candidates, f.currentWeights, f.decision.projectedWeights,
            selected.relayId, selected.adapterId);
        await (await f.router.connect(f.proposer).selectRoute(proposalId, f.snapshotId,
            f.candidates, f.currentWeights, f.decision.projectedWeights,
            selected.relayId, selected.adapterId)).wait();
        const route = await f.router.getRoute(routeHash);
        expect(route.relayId).to.equal(selected.relayId);
        expect(route.adapterId).to.equal(f.adapterId);
        expect(route.acceptedWeightHash).to.equal(vectorHash(weights));
    });

    it("rejects wrong model, malformed statement and contextual replay", async function () {
        const f = await loadFixture(fixture);
        const malformed = await f.inputFor("malformed");
        malformed.canonicalInferenceHash = ethers.id("malformed-canonical-after-build");
        expect(await f.registry.computeCanonicalInferenceHash(malformed))
            .not.to.equal(malformed.canonicalInferenceHash);
        await expect(f.registry.connect(f.proposer).propose.staticCall(malformed, { value: proposerBond }))
            .to.be.revertedWithCustomError(f.registry, "InvalidStatement");
        const wrongModel = await f.inputFor("wrong-model", {
            canonicalModelCommitment: ethers.id("unauthorized-centered-model") });
        await expect(f.registry.connect(f.proposer).propose.staticCall(wrongModel, { value: proposerBond }))
            .to.be.revertedWithCustomError(f.registry, "UnknownModel");
        const input = await f.inputFor("replay");
        await (await f.registry.connect(f.proposer).propose(input, { value: proposerBond })).wait();
        await expect(f.registry.connect(f.proposer).propose.staticCall(input, { value: proposerBond }))
            .to.be.revertedWithCustomError(f.registry, "StatementAlreadyUsed");
    });

    it("rejects fraudulent neuron, action and centered projection/accept-hold commitments", async function () {
        const f = await loadFixture(fixture);
        const neuronTrace = { ...f.trace, layerOutputs: f.trace.layerOutputs.map(v => [...v]) };
        neuronTrace.layerOutputs[0][3] += 1n;
        const badNeuron = await f.propose("bad-neuron", {
            layerOutputHashes: [vectorHash(neuronTrace.layerOutputs[0]),
                f.trace.layerOutputHashes[1], f.trace.layerOutputHashes[2]] });
        const neuronChallenge = buildNeuronChallenge(f.trace, 0, 3);
        neuronChallenge.outputVector = neuronTrace.layerOutputs[0];
        await (await f.registry.connect(f.challenger).challengeNeuron(badNeuron.proposalId,
            neuronChallenge, { value: challengerBond })).wait();
        expect((await f.registry.getProposal(badNeuron.proposalId)).status).to.equal(2n);

        const rawAction = [...f.trace.rawAction]; rawAction[1] += 1n;
        const centered = centeredAction(rawAction);
        const badAction = await f.propose("bad-action", {
            rawActionHash: vectorHash(rawAction), centeredActionHash: vectorHash(centered) });
        await (await f.registry.connect(f.challenger).challengeAction(badAction.proposalId, {
            linearOutput: f.trace.layerOutputs[2], rawAction, centeredAction: centered,
        }, { value: challengerBond })).wait();
        expect((await f.registry.getProposal(badAction.proposalId)).status).to.equal(2n);

        const projected = [...f.decision.projectedWeights]; projected[0] += 1n;
        const acceptedWeights = f.decision.accepted ? projected : f.currentWeights;
        const badPolicy = await f.propose("bad-policy", {
            projectedWeightHash: vectorHash(projected), acceptedWeightHash: vectorHash(acceptedWeights) });
        await (await f.registry.connect(f.challenger).challengePolicy(badPolicy.proposalId, {
            currentWeights: f.currentWeights, rawAction: f.trace.rawAction,
            centeredAction: f.trace.centeredAction, projectedWeights: projected, acceptedWeights,
        }, { value: challengerBond })).wait();
        expect((await f.registry.getProposal(badPolicy.proposalId)).status).to.equal(2n);
    });

    it("rejects candidate mutation/omission and a caller-supplied wrong relay or adapter", async function () {
        const f = await loadFixture(fixture); const { proposalId } = await f.propose("route-negative");
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await (await f.registry.finalize(proposalId)).wait();
        const mutated = f.candidates.map(candidate => ({ ...candidate })); mutated[0].latencyMs += 1;
        await expect(f.router.bestScore.staticCall(f.snapshotId, mutated,
            f.currentWeights, f.routeEpoch)).to.be.revertedWithCustomError(f.router, "InvalidCandidateMaterial");
        await expect(f.router.bestScore.staticCall(f.snapshotId, f.candidates.slice(1),
            f.currentWeights, f.routeEpoch)).to.be.revertedWithCustomError(f.router, "InvalidCandidateMaterial");
        await expect(f.router.selectRoute.staticCall(proposalId, f.snapshotId, f.candidates,
            f.currentWeights, f.decision.projectedWeights, ethers.id("wrong-relay"), f.adapterId))
            .to.be.revertedWithCustomError(f.router, "WrongRelayOrAdapter");
        const weights = f.decision.accepted ? f.decision.projectedWeights : f.currentWeights;
        const [, index] = await f.router.bestScore(f.snapshotId, f.candidates, weights, f.routeEpoch);
        await expect(f.router.selectRoute.staticCall(proposalId, f.snapshotId, f.candidates,
            f.currentWeights, f.decision.projectedWeights, f.candidates[Number(index)].relayId,
            ethers.id("wrong-adapter"))).to.be.revertedWithCustomError(f.router, "WrongRelayOrAdapter");
    });

    it("binds dispatch and every receipt transition to the selected adapter", async function () {
        const f = await loadFixture(fixture); const { proposalId } = await f.propose("lifecycle");
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await (await f.registry.finalize(proposalId)).wait();
        const weights = f.decision.accepted ? f.decision.projectedWeights : f.currentWeights;
        const [, bestIndex] = await f.router.bestScore(f.snapshotId, f.candidates, weights, f.routeEpoch);
        const selected = f.candidates[Number(bestIndex)];
        const routeHash = await f.router.connect(f.proposer).selectRoute.staticCall(proposalId,
            f.snapshotId, f.candidates, f.currentWeights, f.decision.projectedWeights,
            selected.relayId, selected.adapterId);
        await (await f.router.connect(f.proposer).selectRoute(proposalId, f.snapshotId,
            f.candidates, f.currentWeights, f.decision.projectedWeights,
            selected.relayId, selected.adapterId)).wait();
        const payloadHash = ethers.id("centered-five-public-payload");
        expect((await f.router.getRoute(routeHash)).selectedBy).to.equal(f.proposer.address);
        await expect(f.router.connect(f.challenger).dispatch.staticCall(routeHash, payloadHash))
            .to.be.revertedWithCustomError(f.router, "UnauthorizedLifecycleCaller");
        const messageId = await f.router.connect(f.proposer).dispatch.staticCall(routeHash, payloadHash);
        await (await f.router.connect(f.proposer).dispatch(routeHash, payloadHash)).wait();
        await expect(f.router.connect(f.challenger).confirmSource.staticCall(routeHash, messageId, ethers.id("fake")))
            .to.be.revertedWithCustomError(f.router, "UnauthorizedLifecycleCaller");
        await (await f.adapterContract.confirmAll(f.router.target, routeHash, messageId)).wait();
        const route = await f.router.getRoute(routeHash);
        expect(route.messageId).to.equal(messageId);
        expect(route.payloadHash).to.equal(payloadHash);
        expect(route.status).to.equal(5n);
        expect(route.sourceReceiptHash).to.not.equal(ethers.ZeroHash);
        expect(route.destinationReceiptHash).to.not.equal(ethers.ZeroHash);
        expect(route.finalityReceiptHash).to.not.equal(ethers.ZeroHash);
    });

    it("retries a temporarily unavailable provider without permitting an adapter-binding swap", async function () {
        const f = await loadFixture(fixture);
        const unavailable = await (await ethers.getContractFactory("CenteredFiveAvailabilityAdapterMockV3")).deploy();
        await unavailable.waitForDeployment();
        await (await f.router.authorizeAdapter(f.adapterId, unavailable.target)).wait();
        const { proposalId } = await f.propose("provider-retry");
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await (await f.registry.finalize(proposalId)).wait();
        const weights = f.decision.accepted ? f.decision.projectedWeights : f.currentWeights;
        const [, index] = await f.router.bestScore(f.snapshotId, f.candidates, weights, f.routeEpoch);
        const selected = f.candidates[Number(index)];
        const routeHash = await f.router.connect(f.proposer).selectRoute.staticCall(proposalId,
            f.snapshotId, f.candidates, f.currentWeights, f.decision.projectedWeights,
            selected.relayId, selected.adapterId);
        await (await f.router.connect(f.proposer).selectRoute(proposalId, f.snapshotId,
            f.candidates, f.currentWeights, f.decision.projectedWeights,
            selected.relayId, selected.adapterId)).wait();
        const payloadHash = ethers.id("temporarily-unavailable-provider");
        expect((await f.router.getRoute(routeHash)).adapterAddress).to.equal(unavailable.target);
        expect(await unavailable.available()).to.equal(false);
        await expect(unavailable.dispatch.staticCall(routeHash, payloadHash))
            .to.be.revertedWithCustomError(unavailable, "ProviderUnavailable");
        await expect(f.router.connect(f.proposer).dispatch.staticCall(routeHash, payloadHash))
            .to.be.revertedWithCustomError(unavailable, "ProviderUnavailable");
        expect((await f.router.getRoute(routeHash)).status).to.equal(1n);
        // A later owner mapping change cannot redirect an already selected route.
        await (await f.router.authorizeAdapter(f.adapterId, f.adapterContract.target)).wait();
        await expect(f.router.connect(f.proposer).dispatch.staticCall(routeHash, payloadHash))
            .to.be.revertedWithCustomError(unavailable, "ProviderUnavailable");
        await (await unavailable.setAvailable(true)).wait();
        await (await f.router.connect(f.proposer).dispatch(routeHash, payloadHash)).wait();
        const route = await f.router.getRoute(routeHash);
        expect(route.adapterAddress).to.equal(unavailable.target);
        expect(route.status).to.equal(2n);
    });

    it("rolls destination lifecycle state back under a controlled local reorg and replays canonically", async function () {
        const f = await loadFixture(fixture); const { proposalId } = await f.propose("controlled-reorg");
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await (await f.registry.finalize(proposalId)).wait();
        const weights = f.decision.accepted ? f.decision.projectedWeights : f.currentWeights;
        const [, index] = await f.router.bestScore(f.snapshotId, f.candidates, weights, f.routeEpoch);
        const selected = f.candidates[Number(index)];
        const routeHash = await f.router.connect(f.proposer).selectRoute.staticCall(proposalId,
            f.snapshotId, f.candidates, f.currentWeights, f.decision.projectedWeights,
            selected.relayId, selected.adapterId);
        await (await f.router.connect(f.proposer).selectRoute(proposalId, f.snapshotId,
            f.candidates, f.currentWeights, f.decision.projectedWeights,
            selected.relayId, selected.adapterId)).wait();
        const messageId = await f.router.connect(f.proposer).dispatch.staticCall(routeHash, ethers.id("reorg-payload"));
        await (await f.router.connect(f.proposer).dispatch(routeHash, ethers.id("reorg-payload"))).wait();
        const snapshot = await ethers.provider.send("evm_snapshot", []);
        await (await f.adapterContract.confirmAll(f.router.target, routeHash, messageId)).wait();
        expect((await f.router.getRoute(routeHash)).status).to.equal(5n);
        expect(await ethers.provider.send("evm_revert", [snapshot])).to.equal(true);
        expect((await f.router.getRoute(routeHash)).status).to.equal(2n);
        await (await f.adapterContract.confirmAll(f.router.target, routeHash, messageId)).wait();
        expect((await f.router.getRoute(routeHash)).status).to.equal(5n);
    });

    it("supports valid DA reveal and slashes a proposer that misses the reveal deadline", async function () {
        const f = await loadFixture(fixture); const revealed = await f.propose("da-reveal");
        const proof = f.artifact.challenge(Math.floor(f.artifact.chunkCount / 2));
        const revealId = await f.registry.connect(f.challenger).requestAvailability.staticCall(
            revealed.proposalId, proof.chunkIndex, { value: challengerBond });
        await (await f.registry.connect(f.challenger).requestAvailability(
            revealed.proposalId, proof.chunkIndex, { value: challengerBond })).wait();
        await (await f.registry.connect(f.proposer).respondAvailability(revealed.proposalId,
            revealId, proof.chunk, proof.proof)).wait();
        expect(await f.registry.credits(f.challenger.address)).to.equal(challengerBond);

        const expired = await f.propose("da-expire"); const expiredId = await f.registry.connect(f.challenger)
            .requestAvailability.staticCall(expired.proposalId, 0, { value: challengerBond });
        await (await f.registry.connect(f.challenger).requestAvailability(
            expired.proposalId, 0, { value: challengerBond })).wait();
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(responseBlocks + 1)]);
        await (await f.registry.expireAvailability(expired.proposalId, expiredId)).wait();
        expect((await f.registry.getProposal(expired.proposalId)).status).to.equal(2n);
        expect(await f.registry.credits(f.challenger.address)).to.equal(
            challengerBond + proposerBond + challengerBond);
    });

    it("accounts for an honest challenge, closes challenges at the deadline and returns the proposer bond", async function () {
        const f = await loadFixture(fixture);
        const honest = await f.propose("honest-action-challenge");
        const challenge = {
            linearOutput: f.trace.layerOutputs[2],
            rawAction: f.trace.rawAction,
            centeredAction: f.trace.centeredAction,
        };
        expect(await f.registry.connect(f.challenger).challengeAction.staticCall(
            honest.proposalId, challenge, { value: challengerBond })).to.equal(false);
        await (await f.registry.connect(f.challenger).challengeAction(
            honest.proposalId, challenge, { value: challengerBond })).wait();
        expect((await f.registry.getProposal(honest.proposalId)).status).to.equal(1n);
        expect(await f.registry.credits(f.proposer.address)).to.equal(challengerBond);

        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await expect(f.registry.connect(f.challenger).challengeAction.staticCall(
            honest.proposalId, challenge, { value: challengerBond }))
            .to.be.revertedWithCustomError(f.registry, "ChallengeWindowClosed");
        await (await f.registry.finalize(honest.proposalId)).wait();
        expect(await f.registry.credits(f.proposer.address)).to.equal(challengerBond + proposerBond);
        await (await f.registry.connect(f.proposer).withdraw()).wait();
        expect(await f.registry.credits(f.proposer.address)).to.equal(0n);
    });

    it("blocks finalization during active DA, rejects an invalid proof and enforces the response deadline", async function () {
        const f = await loadFixture(fixture);
        const pending = await f.propose("active-da-finalization");
        const proof = f.artifact.challenge(0);
        const challengeId = await f.registry.connect(f.challenger).requestAvailability.staticCall(
            pending.proposalId, proof.chunkIndex, { value: challengerBond });
        await (await f.registry.connect(f.challenger).requestAvailability(
            pending.proposalId, proof.chunkIndex, { value: challengerBond })).wait();

        await expect(f.registry.connect(f.proposer).respondAvailability.staticCall(
            pending.proposalId, challengeId, "0x", proof.proof))
            .to.be.revertedWithCustomError(f.registry, "InvalidChunkProof");
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await expect(f.registry.finalize.staticCall(pending.proposalId))
            .to.be.revertedWithCustomError(f.registry, "AvailabilityPending");
        await expect(f.registry.connect(f.proposer).respondAvailability.staticCall(
            pending.proposalId, challengeId, proof.chunk, proof.proof))
            .to.be.revertedWithCustomError(f.registry, "ResponseWindowClosed");
        await (await f.registry.expireAvailability(pending.proposalId, challengeId)).wait();
        expect((await f.registry.getProposal(pending.proposalId)).status).to.equal(2n);
    });

    it("enforces owner-authorized, exact and fresh candidate membership snapshots", async function () {
        const f = await loadFixture(fixture);
        const metadata = {
            substrateAdapterId: f.adapterId, version: 4, sourceChainId: 84532,
            destinationChainId: 11155111, validFrom: 1, validUntil: 100, maximumStaleness: 5,
        };
        const unauthorizedId = ethers.id("unauthorized-snapshot");
        const currentRoot = candidateSnapshotRoot(f.candidates, metadata).root;
        const stranger = ethers.Wallet.createRandom().connect(ethers.provider);
        await (await f.owner.sendTransaction({ to: stranger.address, value: ethers.parseEther("1") })).wait();
        expect(stranger.address).to.not.equal(await f.router.owner());
        await expect(f.router.connect(stranger).authorizeSnapshot(unauthorizedId, {
            root: currentRoot, ...metadata, authorized: true,
        })).to.be.revertedWithCustomError(f.router, "OnlyOwner");
        await expect(f.router.bestScore.staticCall(unauthorizedId, f.candidates,
            f.currentWeights, f.routeEpoch)).to.be.revertedWithCustomError(f.router, "InvalidSnapshot");

        const staleCandidates = f.candidates.map(candidate => ({ ...candidate, metricEpoch: 1 }));
        const staleId = ethers.id("stale-snapshot");
        const staleRoot = candidateSnapshotRoot(staleCandidates, metadata).root;
        await (await f.router.authorizeSnapshot(staleId, {
            root: staleRoot, ...metadata, authorized: true,
        })).wait();
        await expect(f.router.bestScore.staticCall(staleId, staleCandidates,
            f.currentWeights, f.routeEpoch)).to.be.revertedWithCustomError(f.router, "NoEligibleCandidate");

        const outOfWindowId = ethers.id("out-of-window-snapshot");
        const outOfWindow = { ...metadata, validUntil: 9 };
        const outOfWindowRoot = candidateSnapshotRoot(f.candidates, outOfWindow).root;
        await (await f.router.authorizeSnapshot(outOfWindowId, {
            root: outOfWindowRoot, ...outOfWindow, authorized: true,
        })).wait();
        await expect(f.router.bestScore.staticCall(outOfWindowId, f.candidates,
            f.currentWeights, f.routeEpoch)).to.be.revertedWithCustomError(f.router, "InvalidSnapshot");
    });
});
