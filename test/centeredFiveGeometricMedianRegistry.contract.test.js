"use strict";

const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("CenteredFiveGeometricMedianFraudProofRegistry", function () {
    async function fixture() {
        const [proposer, challenger] = await ethers.getSigners();
        const verifier = await (await ethers.getContractFactory("MockGeometricMedianVerifiers")).deploy();
        await verifier.waitForDeployment();
        const registry = await (await ethers.getContractFactory(
            "CenteredFiveGeometricMedianFraudProofRegistry")).deploy(
            verifier.target, verifier.target, verifier.target, verifier.target);
        await registry.waitForDeployment();
        const bond = await registry.BOND();
        async function propose(label) {
            const proposalId = await registry.proposalCount();
            await (await registry.connect(proposer).proposeTranscript(
                Array(11).fill(1n), Array(10).fill(2n), Array(10).fill(3n), 4n,
                ethers.id(`centered-five-registry:${label}`), { value: bond })).wait();
            return proposalId;
        }
        return { proposer, challenger, registry, bond, propose };
    }

    it("binds the exact 62,732-coordinate and 3,921-block profile", async function () {
        const f = await fixture();
        expect(await f.registry.MODEL_SIZE()).to.equal(62_732n);
        expect(await f.registry.NUM_BLOCKS()).to.equal(3_921n);
        const coordinateProposal = await f.propose("last-coordinate");
        await (await f.registry.connect(f.challenger).challenge(
            coordinateProposal, 3, 9, 0, 0, 62_731, { value: f.bond })).wait();
        expect((await f.registry.proposalSummary(coordinateProposal)).status).to.equal(2n);
        const blockProposal = await f.propose("last-block");
        await (await f.registry.connect(f.challenger).challenge(
            blockProposal, 1, 9, 29, 3_920, 0, { value: f.bond })).wait();
        expect((await f.registry.proposalSummary(blockProposal)).status).to.equal(2n);
    });

    it("rejects the first coordinate and block outside the centered-five profile", async function () {
        const f = await fixture();
        const coordinateProposal = await f.propose("coordinate-oob");
        await expect(f.registry.connect(f.challenger).challenge.staticCall(
            coordinateProposal, 3, 9, 0, 0, 62_732, { value: f.bond }))
            .to.be.revertedWithCustomError(f.registry, "InvalidIndex");
        const blockProposal = await f.propose("block-oob");
        await expect(f.registry.connect(f.challenger).challenge.staticCall(
            blockProposal, 1, 9, 29, 3_921, 0, { value: f.bond }))
            .to.be.revertedWithCustomError(f.registry, "InvalidIndex");
    });
});
