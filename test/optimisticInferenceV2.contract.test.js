const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { SCALE, quantize, projectWeightsFixed } = require("../script/lib/canonical-fixed-actor");
const { vectorHash, neuronLeaf } = require("../script/lib/optimistic-fixed-inference");
const { buildAvailabilityArtifact } = require("../script/lib/inference-data-availability");

describe("OptimisticInferenceRegistryV2", function () {
    const proposerBond = ethers.parseEther("0.01");
    const challengerBond = ethers.parseEther("0.001");
    const challengeBlocks = 300;
    const responseBlocks = 20;

    async function deployedFixture() {
        const [owner, proposer, challenger, outsider] = await ethers.getSigners();
        const inference = await (await ethers.getContractFactory("FixedPointInferenceVerifier")).deploy();
        await inference.waitForDeployment();
        const policy = await (await ethers.getContractFactory("FixedPointPolicyVerifier")).deploy();
        await policy.waitForDeployment();
        const registry = await (await ethers.getContractFactory("OptimisticInferenceRegistryV2")).deploy(
            inference.target, policy.target, proposerBond, challengerBond, challengeBlocks, responseBlocks,
        );
        await registry.waitForDeployment();
        const modelCommitment = ethers.id("v2-model");
        const modelBlock = { layerIndex: 0, neuronIndex: 0, inputSize: 26, relu: true,
            bias: 0n, weights: Array(26).fill(0n) };
        const modelRoot = neuronLeaf(modelBlock);
        await (await registry.authorizeModel(modelCommitment, modelRoot)).wait();

        const current = [20n,28n,28n,12n,12n].map(value => value * SCALE);
        const action = [0.8,-0.4,0.2,-0.1].map(quantize);
        const projected = projectWeightsFixed(current.map(value => Number(value) / Number(SCALE)), action)
            .quantizedWeights;
        const availability = buildAvailabilityArtifact(
            { modelCommitmentSha256: "1".repeat(64), flatParameters: Array(900).fill("7") },
            { observation: Array(26).fill(1n),
                layerOutputs: [Array(128).fill(2n), Array(128).fill(3n), Array(8).fill(4n)],
                action },
        );
        const baseInput = {
            canonicalModelCommitment: modelCommitment,
            canonicalInferenceHash: ethers.id("v2-inference"),
            contextualInferenceHash: ethers.id("v2-context-1"),
            observationVectorHash: ethers.id("v2-observation"),
            layerOutputHashes: [ethers.id("v2-l1"), ethers.id("v2-l2"), ethers.id("v2-l3")],
            actionVectorHash: vectorHash(action),
            currentWeightHash: vectorHash(current),
            projectedWeightHash: vectorHash(projected),
            acceptedWeightHash: vectorHash(projected),
            holdExpectedScore: quantize(0.5),
            proposedExpectedScore: quantize(0.496),
            maximumDegradation: quantize(0.005),
            accepted: true,
            dataArtifactHash: availability.artifactHash,
            dataChunkRoot: availability.root,
            dataChunkCount: availability.chunkCount,
            dataByteLength: availability.byteLength,
        };
        async function propose(input = baseInput) {
            const proposalId = await registry.connect(proposer).propose.staticCall(input, { value: proposerBond });
            await (await registry.connect(proposer).propose(input, { value: proposerBond })).wait();
            return proposalId;
        }
        return { owner, proposer, challenger, outsider, inference, policy, registry,
            modelCommitment, modelRoot, modelBlock, current, action, projected, availability, baseInput, propose };
    }

    it("matches the canonical JavaScript bounded-simplex projection", async function () {
        const { policy, current, action, projected } = await loadFixture(deployedFixture);
        expect(await policy.projectWeights(current, action)).to.deep.equal(projected);
        const boundaryCurrent = [12n,12n,12n,26n,38n].map(value => value * SCALE);
        const boundaryAction = [SCALE,-SCALE,SCALE,-SCALE];
        const expected = projectWeightsFixed(boundaryCurrent.map(value => Number(value) / Number(SCALE)),
            boundaryAction).quantizedWeights;
        expect(await policy.projectWeights(boundaryCurrent, boundaryAction)).to.deep.equal(expected);
    });

    it("accepts a correct policy transition and rejects a committed projection error", async function () {
        const { proposer, challenger, registry, current, action, projected, baseInput, propose } =
            await loadFixture(deployedFixture);
        const proposalId = await propose();
        const valid = { currentWeights: current, action, projectedWeights: projected, acceptedWeights: projected };
        expect(await registry.connect(challenger).challengePolicy.staticCall(
            proposalId, valid, { value: challengerBond })).to.equal(false);
        await (await registry.connect(challenger).challengePolicy(
            proposalId, valid, { value: challengerBond })).wait();
        expect(await registry.credits(proposer.address)).to.equal(challengerBond);

        const wrong = [...projected]; wrong[0] += 1n; wrong[1] -= 1n;
        const badInput = { ...baseInput, contextualInferenceHash: ethers.id("v2-context-bad-policy"),
            projectedWeightHash: vectorHash(wrong), acceptedWeightHash: vectorHash(wrong) };
        const badId = await propose(badInput);
        const bad = { currentWeights: current, action, projectedWeights: wrong, acceptedWeights: wrong };
        expect(await registry.connect(challenger).challengePolicy.staticCall(
            badId, bad, { value: challengerBond })).to.equal(true);
        await (await registry.connect(challenger).challengePolicy(badId, bad, { value: challengerBond })).wait();
        expect((await registry.getProposal(badId)).status).to.equal(2n);
    });

    it("reveals a requested committed chunk and transfers a false DA challenge bond", async function () {
        const { proposer, challenger, outsider, registry, availability, propose } = await loadFixture(deployedFixture);
        const proposalId = await propose(); const index = availability.chunkCount - 1;
        const challengeId = await registry.connect(challenger).requestAvailability.staticCall(
            proposalId, index, { value: challengerBond });
        await (await registry.connect(challenger).requestAvailability(
            proposalId, index, { value: challengerBond })).wait();
        const response = availability.challenge(index);
        await expect(registry.connect(outsider).respondAvailability.staticCall(
            proposalId, response.chunk, response.proof)).to.be.revertedWithCustomError(registry, "OnlyProposer");
        const corrupt = "0x" + "00" + response.chunk.slice(4);
        await expect(registry.connect(proposer).respondAvailability.staticCall(
            proposalId, corrupt, response.proof)).to.be.revertedWithCustomError(registry, "InvalidChunkProof");
        await (await registry.connect(proposer).respondAvailability(
            proposalId, response.chunk, response.proof)).wait();
        expect((await registry.getAvailabilityChallenge(challengeId)).status).to.equal(2n);
        expect((await registry.getProposal(proposalId)).activeAvailabilityChallenge).to.equal(ethers.ZeroHash);
        expect(await registry.credits(proposer.address)).to.equal(challengerBond);
    });

    it("rejects and slashes a proposal that misses a chunk response deadline", async function () {
        const { challenger, registry, propose } = await loadFixture(deployedFixture);
        const proposalId = await propose();
        await (await registry.connect(challenger).requestAvailability(
            proposalId, 0, { value: challengerBond })).wait();
        await expect(registry.finalize.staticCall(proposalId))
            .to.be.revertedWithCustomError(registry, "AvailabilityPending");
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(responseBlocks + 1)]);
        await (await registry.expireAvailability(proposalId)).wait();
        expect((await registry.getProposal(proposalId)).status).to.equal(2n);
        expect(await registry.credits(challenger.address)).to.equal(proposerBond + challengerBond);
    });

    it("requires semantic vector and neuron preimages to match their committed statements", async function () {
        const { proposer, challenger, registry, action, current, modelBlock, baseInput, propose } = await loadFixture(deployedFixture);
        const actionId = await propose();
        await (await registry.connect(challenger).requestSemanticAvailability(
            actionId, 4, 0, 0, 0, { value: challengerBond })).wait();
        const wrongAction = [...action]; wrongAction[0] += 1n;
        await expect(registry.connect(proposer).respondVectorAvailability.staticCall(actionId, wrongAction))
            .to.be.revertedWithCustomError(registry, "InvalidChunkProof");
        await (await registry.connect(proposer).respondVectorAvailability(actionId, action)).wait();

        const neuronInput = { ...baseInput,
            contextualInferenceHash: ethers.id("v2-context-neuron-da") };
        const neuronId = await propose(neuronInput);
        await (await registry.connect(challenger).requestSemanticAvailability(
            neuronId, 5, 0, 0, 0, { value: challengerBond })).wait();
        await (await registry.connect(proposer).respondNeuronAvailability(
            neuronId, 0, 0, true, modelBlock.bias, modelBlock.weights, 0, [])).wait();
        expect((await registry.getProposal(neuronId)).activeAvailabilityChallenge).to.equal(ethers.ZeroHash);

        const weightsInput = { ...baseInput, contextualInferenceHash: ethers.id("v2-context-weight-da") };
        const weightsId = await propose(weightsInput);
        await (await registry.connect(challenger).requestSemanticAvailability(
            weightsId, 7, 0, 0, 0, { value: challengerBond })).wait();
        await (await registry.connect(proposer).respondVectorAvailability(weightsId, current)).wait();
        expect((await registry.getProposal(weightsId)).activeAvailabilityChallenge).to.equal(ethers.ZeroHash);
    });

    it("rejects inconsistent availability metadata at proposal time", async function () {
        const { proposer, registry, baseInput } = await loadFixture(deployedFixture);
        const malformed = { ...baseInput, contextualInferenceHash: ethers.id("bad-da"),
            dataChunkCount: baseInput.dataChunkCount + 1 };
        await expect(registry.connect(proposer).propose.staticCall(malformed, { value: proposerBond }))
            .to.be.revertedWithCustomError(registry, "InvalidDataAvailability");
    });
});
