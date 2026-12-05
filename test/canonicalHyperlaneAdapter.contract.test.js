const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

describe("CanonicalHyperlaneAdapter", function () {
    const SCALE = 1_000_000_000n;
    const weights = [20n, 28n, 28n, 12n, 12n].map(value => value * SCALE);
    const sourceDomain = 84532;
    const destinationDomain = 11155111;
    const providerFee = 1_000_000_000_000n;

    function addressBytes32(address) {
        return ethers.zeroPadValue(address, 32);
    }

    function metadataGasLimit(metadata) {
        const bytes = ethers.getBytes(metadata);
        expect(bytes.length).to.equal(86);
        return BigInt(ethers.hexlify(bytes.slice(34, 66)));
    }

    async function expectMinedRevert(transactionPromise) {
        let reverted = false;
        try {
            const transaction = await transactionPromise;
            await transaction.wait();
        } catch (error) {
            reverted = error?.receipt?.status === 0 || error?.code === "CALL_EXCEPTION";
        }
        expect(reverted).to.equal(true);
    }

    async function fixture() {
        const [owner, proposer, outsider] = await ethers.getSigners();
        const sourceMailbox = await (await ethers.getContractFactory("HyperlaneMailboxMock"))
            .deploy(sourceDomain, providerFee);
        const destinationMailbox = await (await ethers.getContractFactory("HyperlaneMailboxMock"))
            .deploy(destinationDomain, providerFee);
        await Promise.all([sourceMailbox.waitForDeployment(), destinationMailbox.waitForDeployment()]);
        await (await sourceMailbox.setRemoteMailbox(destinationDomain, destinationMailbox.target)).wait();
        await (await destinationMailbox.setRemoteMailbox(sourceDomain, sourceMailbox.target)).wait();

        const registry = await (await ethers.getContractFactory("CanonicalDecisionRegistryMock")).deploy();
        const router = await (await ethers.getContractFactory("CanonicalCandidateRouter")).deploy(registry.target);
        await Promise.all([registry.waitForDeployment(), router.waitForDeployment()]);
        const weightHash = await router.vectorHash(weights);
        let nonce = 0;

        async function deployPath(label, { fundSource = true, fundDestination = true } = {}) {
            const destination = await (await ethers.getContractFactory("CanonicalHyperlaneDestination"))
                .deploy(destinationMailbox.target, sourceDomain);
            await destination.waitForDeployment();
            const adapter = await (await ethers.getContractFactory("CanonicalHyperlaneAdapter"))
                .deploy(router.target, sourceMailbox.target, destinationDomain,
                    addressBytes32(destination.target));
            await adapter.waitForDeployment();
            await (await destination.bindSourceAdapter(addressBytes32(adapter.target))).wait();
            if (fundSource) await (await owner.sendTransaction({ to: adapter.target, value: providerFee * 4n })).wait();
            if (fundDestination) await (await owner.sendTransaction({ to: destination.target, value: providerFee * 4n })).wait();

            const adapterId = ethers.id(`${label}:hyperlane-adapter`);
            await (await router.authorizeAdapter(adapterId, adapter.target)).wait();
            const candidates = [{ relayId: ethers.id(`${label}:relay`), adapterId,
                securityBps: 9800, latencyMs: 180, costGwei: 18, loadBps: 2600,
                reliabilityBps: 9950, metricEpoch: 9, eligible: true }];
            const snapshotId = ethers.id(`${label}:snapshot`);
            const recordRoot = await router.candidateRecordRoot(candidates);
            const root = await router.computeSnapshotRoot(recordRoot, adapterId, 1,
                sourceDomain, destinationDomain, 1, 100, 5);
            await (await router.authorizeSnapshot(snapshotId, { root,
                substrateAdapterId: adapterId, version: 1, sourceChainId: sourceDomain,
                destinationChainId: destinationDomain, validFrom: 1, validUntil: 100,
                maximumStaleness: 5, authorized: true })).wait();
            const [score] = await router.bestScore(snapshotId, candidates, weights, 10);

            async function selectRoute(routeLabel) {
                const proposalId = ethers.id(`${label}:${routeLabel}:proposal:${nonce++}`);
                await (await registry.setDecisionBinding(proposalId, {
                    status: 3, currentWeightHash: weightHash, projectedWeightHash: weightHash,
                    acceptedWeightHash: weightHash, holdExpectedScore: score,
                    proposedExpectedScore: score, maximumDegradation: 0, accepted: true,
                })).wait();
                const selected = await router.connect(proposer).selectRoute.staticCall(
                    proposalId, snapshotId, candidates, weights, weights, 10);
                await (await router.connect(proposer).selectRoute(
                    proposalId, snapshotId, candidates, weights, weights, 10)).wait();
                return { proposalId, routeDecisionHash: selected.routeDecisionHash,
                    payloadHash: ethers.id(`${label}:${routeLabel}:payload`) };
            }
            return { adapter, destination, selectRoute };
        }

        return { owner, proposer, outsider, sourceMailbox, destinationMailbox,
            registry, router, deployPath };
    }

    async function dispatchAndConfirmSource(f, path, route) {
        const messageId = await f.router.connect(f.proposer).dispatch.staticCall(
            route.routeDecisionHash, route.payloadHash);
        await (await f.router.connect(f.proposer).dispatch(
            route.routeDecisionHash, route.payloadHash)).wait();
        await (await path.adapter.confirmProviderDispatch(messageId)).wait();
        return { messageId, providerMessageId: (await path.adapter.getMessage(messageId)).providerMessageId };
    }

    it("completes router-bound forward delivery and authenticated Hyperlane acknowledgement", async function () {
        const f = await loadFixture(fixture);
        const path = await f.deployPath("complete");
        const route = await path.selectRoute("message");
        const message = await dispatchAndConfirmSource(f, path, route);
        expect((await f.router.getRoute(route.routeDecisionHash)).status).to.equal(3n);
        expect(metadataGasLimit((await f.sourceMailbox.getMessage(
            message.providerMessageId)).metadata)).to.equal(400_000n);

        await (await f.sourceMailbox.relay(message.providerMessageId)).wait();
        expect(await path.destination.appliedPayloads(message.messageId)).to.equal(route.payloadHash);
        const acknowledgementId = await path.destination.acknowledgementProviderMessages(message.messageId);
        expect(acknowledgementId).to.not.equal(ethers.ZeroHash);
        expect(metadataGasLimit((await f.destinationMailbox.getMessage(
            acknowledgementId)).metadata)).to.equal(400_000n);
        await (await f.destinationMailbox.relay(acknowledgementId)).wait();

        expect((await f.router.getRoute(route.routeDecisionHash)).status).to.equal(5n);
        expect((await path.adapter.getMessage(message.messageId)).status).to.equal(3n);
        expect(await path.destination.appliedCount()).to.equal(1n);
    });

    it("rejects direct acknowledgement injection and provider-message replay", async function () {
        const f = await loadFixture(fixture);
        const path = await f.deployPath("authentication");
        const route = await path.selectRoute("message");
        const message = await dispatchAndConfirmSource(f, path, route);
        await expect(path.adapter.connect(f.outsider).handle.staticCall(
            destinationDomain, addressBytes32(path.destination.target), "0x"))
            .to.be.revertedWithCustomError(path.adapter, "OnlyMailbox");
        await (await f.sourceMailbox.relay(message.providerMessageId)).wait();
        await expect(f.sourceMailbox.relay.staticCall(message.providerMessageId))
            .to.be.revertedWithCustomError(f.sourceMailbox, "AlreadyRelayed");
    });

    it("atomically confirms source when an authenticated acknowledgement wins the collector race", async function () {
        const f = await loadFixture(fixture);
        const path = await f.deployPath("fast-acknowledgement");
        const route = await path.selectRoute("message");
        const messageId = await f.router.connect(f.proposer).dispatch.staticCall(
            route.routeDecisionHash, route.payloadHash);
        await (await f.router.connect(f.proposer).dispatch(
            route.routeDecisionHash, route.payloadHash)).wait();
        const providerMessageId = (await path.adapter.getMessage(messageId)).providerMessageId;
        expect((await f.router.getRoute(route.routeDecisionHash)).status).to.equal(2n);
        expect((await path.adapter.getMessage(messageId)).status).to.equal(1n);

        await (await f.sourceMailbox.relay(providerMessageId)).wait();
        const acknowledgementId = await path.destination.acknowledgementProviderMessages(messageId);
        await (await f.destinationMailbox.relay(acknowledgementId)).wait();

        expect((await f.router.getRoute(route.routeDecisionHash)).status).to.equal(5n);
        expect((await path.adapter.getMessage(messageId)).status).to.equal(3n);
        await expect(path.adapter.confirmProviderDispatch.staticCall(messageId))
            .to.be.revertedWithCustomError(path.adapter, "InvalidStatus");
    });

    it("leaves the router Selected when the source adapter cannot pay the provider quote", async function () {
        const f = await loadFixture(fixture);
        const path = await f.deployPath("source-underfunded", { fundSource: false });
        expect(await ethers.provider.getBalance(path.adapter.target)).to.equal(0n);
        const route = await path.selectRoute("message");
        expect(await path.adapter.quote(route.routeDecisionHash, route.payloadHash)).to.equal(providerFee);
        expect(await ethers.provider.getBalance(path.adapter.target)).to.equal(0n);
        await expectMinedRevert(f.router.connect(f.proposer).dispatch(
            route.routeDecisionHash, route.payloadHash));
        expect((await f.router.getRoute(route.routeDecisionHash)).status).to.equal(1n);
    });

    it("retries destination processing after acknowledgement funding is restored", async function () {
        const f = await loadFixture(fixture);
        const path = await f.deployPath("destination-underfunded", { fundDestination: false });
        expect(await ethers.provider.getBalance(path.destination.target)).to.equal(0n);
        const route = await path.selectRoute("message");
        const message = await dispatchAndConfirmSource(f, path, route);
        expect(await ethers.provider.getBalance(path.destination.target)).to.equal(0n);
        await expectMinedRevert(f.sourceMailbox.relay(message.providerMessageId));
        expect(await path.destination.appliedCount()).to.equal(0n);
        expect((await f.sourceMailbox.getMessage(message.providerMessageId)).relayed).to.equal(false);

        await (await f.owner.sendTransaction({ to: path.destination.target, value: providerFee * 2n })).wait();
        await (await f.sourceMailbox.relay(message.providerMessageId)).wait();
        const acknowledgementId = await path.destination.acknowledgementProviderMessages(message.messageId);
        await (await f.destinationMailbox.relay(acknowledgementId)).wait();
        expect((await f.router.getRoute(route.routeDecisionHash)).status).to.equal(5n);
    });
});
