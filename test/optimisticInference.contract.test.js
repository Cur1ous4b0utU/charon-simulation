const { expect } = require("chai");
const { ethers } = require("hardhat");
const {
    SCALE, quantize, tanhFixed,
} = require("../script/lib/canonical-fixed-actor");
const {
    vectorHash, neuronLeaf,
} = require("../script/lib/optimistic-fixed-inference");

describe("OptimisticInferenceRegistry", function () {
    const proposerBond = ethers.parseEther("0.01");
    const challengerBond = ethers.parseEther("0.001");
    // The repository's Hardhat network mines every two seconds. Keep the
    // challenge window comfortably larger than fixture deployment latency so
    // arithmetic tests cannot expire for wall-clock reasons.
    const challengeBlocks = 100;

    async function fixture(options = {}) {
        const [owner, proposer, challenger, outsider] = await ethers.getSigners();
        const verifier = await (await ethers.getContractFactory("FixedPointInferenceVerifier")).deploy();
        await verifier.waitForDeployment();
        const registry = await (await ethers.getContractFactory("OptimisticInferenceRegistry")).deploy(
            verifier.target, proposerBond, challengerBond, challengeBlocks,
        );
        await registry.waitForDeployment();

        const block = { layerIndex: 0, neuronIndex: 0, inputSize: 26, relu: true,
            bias: 0n, weights: Array(26).fill(0n) };
        block.weights[0] = SCALE;
        block.weights[1] = SCALE;
        const modelRoot = neuronLeaf(block);
        const canonicalModelCommitment = ethers.id("canonical-model-1");
        await (await registry.authorizeModel(canonicalModelCommitment, modelRoot)).wait();

        const inputVector = Array(26).fill(0n);
        inputVector[0] = SCALE;
        inputVector[1] = 2n * SCALE;
        const outputVector = Array(128).fill(0n);
        outputVector[0] = options.fraudulentOutput ? 4n * SCALE : 3n * SCALE;
        const contextualInferenceHash = options.contextualInferenceHash ?? ethers.id("contextual-inference-1");
        const proposalInput = {
            canonicalModelCommitment,
            canonicalInferenceHash: ethers.id("canonical-inference-1"),
            contextualInferenceHash,
            observationVectorHash: vectorHash(inputVector),
            layerOutputHashes: [vectorHash(outputVector), ethers.id("hidden-layer-2"), ethers.id("linear-output")],
            actionVectorHash: ethers.id("action-vector"),
            dataAvailabilityArtifactHash: ethers.id("available-artifact"),
        };
        const proposalId = await registry.connect(proposer).propose.staticCall(proposalInput, { value: proposerBond });
        await (await registry.connect(proposer).propose(proposalInput, { value: proposerBond })).wait();
        const challenge = { layerIndex: 0, neuronIndex: 0, relu: true, bias: 0n,
            neuronWeights: block.weights, inputVector, outputVector, modelLeafIndex: 0, modelProof: [] };
        return { owner, proposer, challenger, outsider, verifier, registry,
            block, modelRoot, canonicalModelCommitment, proposalInput, proposalId, challenge };
    }

    it("matches the canonical JavaScript fixed tanh exactly", async function () {
        const { verifier } = await fixture();
        for (const value of [-8, -2, -0.5, 0, 0.5, 2, 8]) {
            const fixed = quantize(value);
            expect(await verifier.tanhFixed(fixed)).to.equal(tanhFixed(fixed));
        }
    });

    it("does not reject a valid neuron and transfers a false challenge bond to the proposer", async function () {
        const { proposer, challenger, registry, proposalId, challenge } = await fixture();
        expect(await registry.connect(challenger).challengeNeuron.staticCall(
            proposalId, challenge, { value: challengerBond },
        )).to.equal(false);
        await (await registry.connect(challenger).challengeNeuron(
            proposalId, challenge, { value: challengerBond },
        )).wait();
        expect((await registry.getProposal(proposalId)).status).to.equal(1n);
        expect(await registry.credits(proposer.address)).to.equal(challengerBond);
    });

    it("rejects a fraudulent neuron output and credits both bonds to the challenger", async function () {
        const { challenger, registry, proposalId, challenge } = await fixture({ fraudulentOutput: true });
        expect(await registry.connect(challenger).challengeNeuron.staticCall(
            proposalId, challenge, { value: challengerBond },
        )).to.equal(true);
        await (await registry.connect(challenger).challengeNeuron(
            proposalId, challenge, { value: challengerBond },
        )).wait();
        expect((await registry.getProposal(proposalId)).status).to.equal(2n);
        expect(await registry.credits(challenger.address)).to.equal(proposerBond + challengerBond);
        await expect(registry.finalize.staticCall(proposalId))
            .to.be.revertedWithCustomError(registry, "InvalidStatus");
    });

    it("rejects malformed model proofs before adjudicating arithmetic", async function () {
        const { challenger, verifier, registry, proposalId, challenge } = await fixture();
        challenge.neuronWeights = [...challenge.neuronWeights];
        challenge.neuronWeights[0] += 1n;
        await expect(registry.connect(challenger).challengeNeuron.staticCall(
            proposalId, challenge, { value: challengerBond },
        )).to.be.revertedWithCustomError(verifier, "InvalidModelProof");
    });

    it("rejects truncated layer vectors even when the challenged coordinate exists", async function () {
        const { challenger, verifier, registry, proposalId, challenge } = await fixture();
        challenge.outputVector = [challenge.outputVector[0]];
        await expect(registry.connect(challenger).challengeNeuron.staticCall(
            proposalId, challenge, { value: challengerBond },
        )).to.be.revertedWithCustomError(verifier, "InvalidVectorWidth");
    });

    it("detects an incorrect committed action activation", async function () {
        const { proposer, challenger, registry, canonicalModelCommitment } = await fixture();
        const linear = [quantize(0.5), quantize(-0.5), quantize(1), quantize(-1), 0n, 0n, 0n, 0n];
        const action = linear.slice(0, 4).map(tanhFixed);
        action[2] += 1n;
        const input = { canonicalModelCommitment,
            canonicalInferenceHash: ethers.id("canonical-inference-action"),
            contextualInferenceHash: ethers.id("contextual-inference-action"),
            observationVectorHash: ethers.id("observation-action"),
            layerOutputHashes: [ethers.id("layer-a"), ethers.id("layer-b"), vectorHash(linear)],
            actionVectorHash: vectorHash(action), dataAvailabilityArtifactHash: ethers.id("action-da") };
        const proposalId = await registry.connect(proposer).propose.staticCall(input, { value: proposerBond });
        await (await registry.connect(proposer).propose(input, { value: proposerBond })).wait();
        expect(await registry.connect(challenger).challengeAction.staticCall(
            proposalId, linear, action, { value: challengerBond },
        )).to.equal(true);
        await (await registry.connect(challenger).challengeAction(
            proposalId, linear, action, { value: challengerBond },
        )).wait();
        expect((await registry.getProposal(proposalId)).status).to.equal(2n);
    });

    it("rejects unregistered models and contextual-statement replay", async function () {
        const { proposer, registry, proposalInput } = await fixture();
        const unknown = { ...proposalInput, canonicalModelCommitment: ethers.id("unknown-model"),
            contextualInferenceHash: ethers.id("unknown-context") };
        await expect(registry.connect(proposer).propose.staticCall(unknown, { value: proposerBond }))
            .to.be.revertedWithCustomError(registry, "UnknownModel");
        await expect(registry.connect(proposer).propose.staticCall(proposalInput, { value: proposerBond }))
            .to.be.revertedWithCustomError(registry, "StatementAlreadyUsed");
    });

    it("finalizes only after the block challenge window and refunds the proposer through credit", async function () {
        const { proposer, registry, proposalId } = await fixture();
        await expect(registry.finalize.staticCall(proposalId))
            .to.be.revertedWithCustomError(registry, "ChallengeWindowOpen");
        await ethers.provider.send("hardhat_mine", [ethers.toQuantity(challengeBlocks + 1)]);
        await (await registry.finalize(proposalId)).wait();
        expect((await registry.getProposal(proposalId)).status).to.equal(3n);
        expect(await registry.credits(proposer.address)).to.equal(proposerBond);
        await (await registry.connect(proposer).withdraw()).wait();
        expect(await registry.credits(proposer.address)).to.equal(0n);
        await expect(registry.finalize.staticCall(proposalId))
            .to.be.revertedWithCustomError(registry, "InvalidStatus");
    });
});
