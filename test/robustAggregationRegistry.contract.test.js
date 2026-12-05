const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("Commitment-bound robust aggregation registry", function () {
    it("binds a coordinate challenge to proposal roots and applies the proved MAUT weights", async function () {
        const [proposer, challenger] = await ethers.getSigners();
        const target = await (await ethers.getContractFactory("MockRelayWeightTarget")).deploy();
        const verifier = await (await ethers.getContractFactory("MockRobustAggregationVerifier")).deploy();
        const registry = await (await ethers.getContractFactory("OptimisticModelRegistry")).deploy(
            await target.getAddress(),
            await verifier.getAddress(),
        );
        const weights = [19, 20, 21, 18, 22];
        await (await registry.proposeModel(
            0,
            weights,
            101,
            202,
            303,
            ethers.keccak256(ethers.toUtf8Bytes("available-model-data")),
            { value: ethers.parseEther("0.1") },
        )).wait();
        const proposal = await registry.proposals(0);
        expect(proposal.proofDomain).to.equal(await registry.proofDomainFor(proposer.address, 0));
        expect(proposal.workerModelRootsRoot).to.equal(101);
        expect(proposal.globalModelRoot).to.equal(202);

        await (await registry.connect(challenger).challengeModel(0, 321, {
            value: ethers.parseEther("0.1"),
        })).wait();
        await (await registry.resolveChallenge(0, [0, 0], [[0, 0], [0, 0]], [0, 0])).wait();
        expect((await registry.proposals(0)).status).to.equal(2);
        expect(await target.latestWeights(0)).to.equal(weights[0]);
        expect(await target.latestWeights(4)).to.equal(weights[4]);
    });

    it("rejects out-of-range coordinates and cancels a proposal when proof verification fails", async function () {
        const [proposer, challenger] = await ethers.getSigners();
        const target = await (await ethers.getContractFactory("MockRelayWeightTarget")).deploy();
        const verifier = await (await ethers.getContractFactory("MockRobustAggregationVerifier")).deploy();
        const registry = await (await ethers.getContractFactory("OptimisticModelRegistry")).deploy(
            await target.getAddress(),
            await verifier.getAddress(),
        );
        await (await registry.proposeModel(
            0, [20, 20, 20, 20, 20], 101, 202, 303,
            ethers.keccak256(ethers.toUtf8Bytes("data")),
            { value: ethers.parseEther("0.1") },
        )).wait();
        expect(await registry.MODEL_SIZE()).to.equal(5509);
        await expect(registry.connect(challenger).challengeModel.staticCall(0, 5509, {
            value: ethers.parseEther("0.1"),
        })).to.be.revertedWithCustomError(registry, "InvalidCoordinate");

        await (await registry.connect(challenger).challengeModel(0, 12, {
            value: ethers.parseEther("0.1"),
        })).wait();
        await (await verifier.setResult(false)).wait();
        await (await registry.resolveChallenge(0, [0, 0], [[0, 0], [0, 0]], [0, 0])).wait();
        expect((await registry.proposals(0)).status).to.equal(3);
    });
});
