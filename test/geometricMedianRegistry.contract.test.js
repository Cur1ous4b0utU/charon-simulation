const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("GeometricMedianFraudProofRegistry", function () {
    async function fixture() {
        const [proposer, challenger] = await ethers.getSigners();
        const verifier = await (await ethers.getContractFactory("MockGeometricMedianVerifiers")).deploy();
        await verifier.waitForDeployment();
        const registry = await (await ethers.getContractFactory("GeometricMedianFraudProofRegistry")).deploy(
            verifier.target, verifier.target, verifier.target, verifier.target,
        );
        await registry.waitForDeployment();
        const bond = await registry.BOND();
        const iterates = Array(11).fill(1n);
        const distance = Array(10).fill(2n);
        const inverse = Array(10).fill(3n);
        await (await registry.connect(proposer).proposeTranscript(
            iterates, distance, inverse, 4n, ethers.keccak256(ethers.toUtf8Bytes("available")), { value: bond },
        )).wait();
        return { proposer, challenger, verifier, registry, bond };
    }

    const pA = [0n, 0n];
    const pB = [[0n, 0n], [0n, 0n]];
    const pC = [0n, 0n];

    it("keeps other challenges open after one valid response", async function () {
        const { proposer, challenger, registry, bond } = await fixture();
        await (await registry.connect(challenger).challenge(0, 0, 0, 0, 0, 10, { value: bond })).wait();
        await (await registry.connect(challenger).challenge(0, 3, 2, 0, 0, 100, { value: bond })).wait();
        expect(await registry.openChallenges(0)).to.equal(2n);
        await (await registry.connect(proposer).resolve(0, 0, pA, pB, pC)).wait();
        expect((await registry.proposalSummary(0)).status).to.equal(1n);
        expect((await registry.challengeSummary(0, 0)).status).to.equal(2n);
        expect(await registry.openChallenges(0)).to.equal(1n);
    });

    it("cancels a proposal and pays the bonded dispute when verification fails", async function () {
        const { proposer, challenger, verifier, registry, bond } = await fixture();
        await (await verifier.setResult(false)).wait();
        await (await registry.connect(challenger).challenge(0, 2, 1, 4, 0, 0, { value: bond })).wait();
        await (await registry.connect(proposer).resolve(0, 0, pA, pB, pC)).wait();
        expect((await registry.proposalSummary(0)).status).to.equal(3n);
        expect((await registry.challengeSummary(0, 0)).status).to.equal(3n);
        expect(await registry.credits(challenger.address)).to.equal(bond * 2n);
    });

    it("does not finalize while a challenge is open", async function () {
        const { challenger, registry, bond } = await fixture();
        await (await registry.connect(challenger).challenge(0, 0, 0, 0, 0, 10, { value: bond })).wait();
        await ethers.provider.send("evm_increaseTime", [24 * 60 * 60 + 1]);
        await ethers.provider.send("evm_mine", []);
        await expect(registry.finalize.staticCall(0)).to.be.revertedWithCustomError(registry, "InvalidStatus");
    });

    it("finalizes only after the unchallenged window", async function () {
        const { registry } = await fixture();
        await ethers.provider.send("evm_increaseTime", [24 * 60 * 60 + 1]);
        await ethers.provider.send("evm_mine", []);
        await (await registry.finalize(0)).wait();
        expect((await registry.proposalSummary(0)).status).to.equal(2n);
    });
});
