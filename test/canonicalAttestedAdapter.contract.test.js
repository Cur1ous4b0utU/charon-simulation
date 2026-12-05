const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

describe("CanonicalAttestedSourceAdapter and destination receiver", function () {
    async function signQuorum(digest, signers) {
        const pairs = [];
        for (const signer of signers) {
            pairs.push({ address: (await signer.getAddress()).toLowerCase(),
                signature: await signer.signMessage(ethers.getBytes(digest)) });
        }
        pairs.sort((a, b) => BigInt(a.address) < BigInt(b.address) ? -1 : 1);
        return pairs.map(pair => pair.signature);
    }

    async function fixture() {
        const [owner, reporter1, reporter2, reporter3, outsider] = await ethers.getSigners();
        const reporters = [reporter1.address, reporter2.address, reporter3.address];
        const receiver = await (await ethers.getContractFactory("CanonicalDestinationReceiver"))
            .deploy(84532, reporters, 2);
        await receiver.waitForDeployment();
        const harness = await (await ethers.getContractFactory("AttestedAdapterRouterHarness"))
            .deploy(11155111, receiver.target, reporters, 2, 12);
        await harness.waitForDeployment();
        const adapterAddress = await harness.adapter();
        const adapter = await ethers.getContractAt("CanonicalAttestedSourceAdapter", adapterAddress);
        await (await receiver.bindSourceAdapter(adapterAddress)).wait();
        const app = await (await ethers.getContractFactory("CanonicalDestinationApplication"))
            .deploy(receiver.target);
        await app.waitForDeployment();
        return { owner, reporter1, reporter2, reporter3, outsider,
            reporters: [reporter1, reporter2, reporter3], receiver, harness, adapter, app };
    }

    async function dispatch(f, label = "message") {
        const routeHash = ethers.id(`${label}:route`);
        const requestKey = ethers.id(`${label}:request`);
        const value = ethers.id(`${label}:value`);
        const payload = f.app.interface.encodeFunctionData("applyValue", [requestKey, value]);
        const payloadHash = ethers.keccak256(payload);
        const messageId = await f.harness.dispatch.staticCall(routeHash, payloadHash);
        await (await f.harness.dispatch(routeHash, payloadHash)).wait();
        return { routeHash, requestKey, value, payload, payloadHash, messageId };
    }

    it("executes a real destination call and advances only on ordered quorum attestations", async function () {
        const f = await loadFixture(fixture);
        const m = await dispatch(f);
        const sourceReceipt = ethers.id("source-receipt");
        const sourceDigest = await f.adapter.sourceAttestationDigest(m.messageId, sourceReceipt, 100);
        await (await f.adapter.confirmSource(m.messageId, sourceReceipt, 100,
            await signQuorum(sourceDigest, [f.reporter1, f.reporter2]))).wait();
        expect(await f.harness.status()).to.equal(2n);

        const receiverDigest = await f.receiver.executionDigest(m.messageId, m.routeHash,
            f.app.target, m.payloadHash, sourceReceipt);
        await (await f.receiver.execute(m.messageId, m.routeHash, f.app.target, m.payload,
            sourceReceipt, await signQuorum(receiverDigest, [f.reporter1, f.reporter3]))).wait();
        expect(await f.app.values(m.requestKey)).to.equal(m.value);
        expect(await f.app.appliedCount()).to.equal(1n);
        const executionReceipt = await f.receiver.executionReceipts(m.messageId);
        expect(executionReceipt).to.not.equal(ethers.ZeroHash);

        const executionDigest = await f.adapter.destinationExecutionDigest(m.messageId, executionReceipt, 200);
        await (await f.adapter.confirmDestinationExecution(m.messageId, executionReceipt, 200,
            await signQuorum(executionDigest, [f.reporter2, f.reporter3]))).wait();
        expect(await f.harness.status()).to.equal(3n);

        const finalityReceipt = ethers.id("destination-finality-receipt");
        const finalityDigest = await f.adapter.destinationFinalityDigest(
            m.messageId, finalityReceipt, 200, 12);
        await (await f.adapter.confirmDestinationFinality(m.messageId, finalityReceipt, 200, 12,
            await signQuorum(finalityDigest, [f.reporter1, f.reporter2]))).wait();
        expect(await f.harness.status()).to.equal(4n);
        expect((await f.adapter.getMessage(m.messageId)).status).to.equal(4n);
    });

    it("rejects insufficient, unauthorized, duplicate and cross-stage attestations", async function () {
        const f = await loadFixture(fixture);
        const m = await dispatch(f, "negative");
        expect(await f.adapter.threshold()).to.equal(2n);
        const receipt = ethers.id("source-negative");
        const digest = await f.adapter.sourceAttestationDigest(m.messageId, receipt, 101);
        await expect(f.adapter.confirmSource.staticCall(m.messageId, receipt, 101,
            await signQuorum(digest, [f.reporter1])))
            .to.be.revertedWithCustomError(f.adapter, "InvalidAttestation");
        await expect(f.adapter.confirmSource.staticCall(m.messageId, receipt, 101,
            await signQuorum(digest, [f.reporter1, f.outsider])))
            .to.be.revertedWithCustomError(f.adapter, "InvalidAttestation");
        const duplicate = await f.reporter1.signMessage(ethers.getBytes(digest));
        await expect(f.adapter.confirmSource.staticCall(m.messageId, receipt, 101, [duplicate, duplicate]))
            .to.be.revertedWithCustomError(f.adapter, "InvalidAttestation");
        const wrongStage = await f.adapter.destinationExecutionDigest(m.messageId, receipt, 101);
        await expect(f.adapter.confirmSource.staticCall(m.messageId, receipt, 101,
            await signQuorum(wrongStage, [f.reporter1, f.reporter2])))
            .to.be.revertedWithCustomError(f.adapter, "InvalidAttestation");
    });

    it("enforces destination replay protection and the declared finality depth", async function () {
        const f = await loadFixture(fixture);
        const m = await dispatch(f, "replay");
        const sourceReceipt = ethers.id("source-replay");
        let digest = await f.adapter.sourceAttestationDigest(m.messageId, sourceReceipt, 120);
        await (await f.adapter.confirmSource(m.messageId, sourceReceipt, 120,
            await signQuorum(digest, [f.reporter1, f.reporter2]))).wait();
        digest = await f.receiver.executionDigest(m.messageId, m.routeHash,
            f.app.target, m.payloadHash, sourceReceipt);
        const receiverSignatures = await signQuorum(digest, [f.reporter1, f.reporter2]);
        await (await f.receiver.execute(m.messageId, m.routeHash, f.app.target, m.payload,
            sourceReceipt, receiverSignatures)).wait();
        await expect(f.receiver.execute.staticCall(m.messageId, m.routeHash, f.app.target, m.payload,
            sourceReceipt, receiverSignatures)).to.be.revertedWithCustomError(f.receiver, "AlreadyExecuted");
        const executionReceipt = await f.receiver.executionReceipts(m.messageId);
        digest = await f.adapter.destinationExecutionDigest(m.messageId, executionReceipt, 220);
        await (await f.adapter.confirmDestinationExecution(m.messageId, executionReceipt, 220,
            await signQuorum(digest, [f.reporter1, f.reporter2]))).wait();
        const finalityReceipt = ethers.id("finality-replay");
        digest = await f.adapter.destinationFinalityDigest(m.messageId, finalityReceipt, 220, 11);
        await expect(f.adapter.confirmDestinationFinality.staticCall(m.messageId, finalityReceipt, 220, 11,
            await signQuorum(digest, [f.reporter1, f.reporter2])))
            .to.be.revertedWithCustomError(f.adapter, "InsufficientFinality");
    });
});
