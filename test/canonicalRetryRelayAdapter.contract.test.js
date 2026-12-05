const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, mine } = require("@nomicfoundation/hardhat-network-helpers");

describe("CanonicalRetryRelayAdapter", function () {
    const SCALE = 1_000_000_000n;
    const current = [20n, 28n, 28n, 12n, 12n].map(value => value * SCALE);

    async function fixture() {
        const [owner, proposer, executor, outsider] = await ethers.getSigners();
        const registry = await (await ethers.getContractFactory("CanonicalDecisionRegistryMock")).deploy();
        const router = await (await ethers.getContractFactory("CanonicalCandidateRouter")).deploy(registry.target);
        const adapter = await (await ethers.getContractFactory("CanonicalRetryRelayAdapter"))
            .deploy(router.target, executor.address, 3, 5);
        await Promise.all([registry.waitForDeployment(), router.waitForDeployment(), adapter.waitForDeployment()]);

        const adapterId = ethers.id("retry-provider-adapter");
        await (await router.authorizeAdapter(adapterId, adapter.target)).wait();
        const candidates = [{
            relayId: ethers.id("retry-relay"), adapterId, securityBps: 9800,
            latencyMs: 140, costGwei: 12, loadBps: 2400,
            reliabilityBps: 9950, metricEpoch: 9, eligible: true,
        }];
        const snapshotId = ethers.id("retry-snapshot");
        const recordRoot = await router.candidateRecordRoot(candidates);
        const snapshot = { root: ethers.ZeroHash, substrateAdapterId: adapterId, version: 1,
            sourceChainId: 84532, destinationChainId: 11155111, validFrom: 1,
            validUntil: 100, maximumStaleness: 5, authorized: true };
        snapshot.root = await router.computeSnapshotRoot(recordRoot, adapterId, 1,
            84532, 11155111, 1, 100, 5);
        await (await router.authorizeSnapshot(snapshotId, snapshot)).wait();

        let routeNonce = 0;
        async function createRoute(label) {
            const proposalId = ethers.id(`${label}:proposal:${routeNonce++}`);
            const [score] = await router.bestScore(snapshotId, candidates, current, 10);
            const weightHash = await router.vectorHash(current);
            await (await registry.setDecisionBinding(proposalId, {
                status: 3, currentWeightHash: weightHash, projectedWeightHash: weightHash,
                acceptedWeightHash: weightHash, holdExpectedScore: score,
                proposedExpectedScore: score, maximumDegradation: 0, accepted: true,
            })).wait();
            const selected = await router.connect(proposer).selectRoute.staticCall(
                proposalId, snapshotId, candidates, current, current, 10);
            await (await router.connect(proposer).selectRoute(
                proposalId, snapshotId, candidates, current, current, 10)).wait();
            const payloadHash = ethers.id(`${label}:payload`);
            const messageId = await router.connect(proposer).dispatch.staticCall(
                selected.routeDecisionHash, payloadHash);
            await (await router.connect(proposer).dispatch(selected.routeDecisionHash, payloadHash)).wait();
            return { routeDecisionHash: selected.routeDecisionHash, messageId, payloadHash };
        }
        return { owner, proposer, executor, outsider, registry, router, adapter, createRoute };
    }

    it("retries a transient provider failure while preserving one router message binding", async function () {
        const f = await loadFixture(fixture);
        const route = await f.createRoute("transient");
        await (await f.adapter.connect(f.executor).reportAttemptFailure(
            route.messageId, ethers.id("provider-503"))).wait();
        let message = await f.adapter.getMessage(route.messageId);
        expect(message.attempt).to.equal(2n);
        expect(message.status).to.equal(1n);
        expect((await f.router.getRoute(route.routeDecisionHash)).status).to.equal(2n);

        await (await f.adapter.connect(f.executor).confirmSource(
            route.messageId, ethers.id("source-receipt"))).wait();
        await (await f.adapter.connect(f.executor).confirmDestinationExecution(
            route.messageId, ethers.id("execution-receipt"))).wait();
        await (await f.adapter.connect(f.executor).confirmDestinationFinality(
            route.messageId, ethers.id("finality-receipt"))).wait();
        message = await f.adapter.getMessage(route.messageId);
        expect(message.status).to.equal(4n);
        const routerRoute = await f.router.getRoute(route.routeDecisionHash);
        expect(routerRoute.status).to.equal(5n);
        expect(routerRoute.messageId).to.equal(route.messageId);
    });

    it("allows permissionless timeout advancement and rejects confirmation after a deadline", async function () {
        const f = await loadFixture(fixture);
        const route = await f.createRoute("timeout");
        await mine(6);
        await expect(f.adapter.connect(f.executor).confirmSource.staticCall(
            route.messageId, ethers.id("late-source")))
            .to.be.revertedWithCustomError(f.adapter, "AttemptExpired");
        await (await f.adapter.connect(f.outsider).expireAttempt(route.messageId)).wait();
        const message = await f.adapter.getMessage(route.messageId);
        expect(message.attempt).to.equal(2n);
        expect(message.status).to.equal(1n);
    });

    it("fails the canonical router route after exhausting the bounded attempt budget", async function () {
        const f = await loadFixture(fixture);
        const route = await f.createRoute("exhaustion");
        for (let attempt = 1; attempt <= 3; attempt++) {
            await (await f.adapter.connect(f.executor).reportAttemptFailure(
                route.messageId, ethers.id(`failure-${attempt}`))).wait();
        }
        expect((await f.adapter.getMessage(route.messageId)).status).to.equal(5n);
        expect((await f.router.getRoute(route.routeDecisionHash)).status).to.equal(6n);
        await expect(f.adapter.connect(f.executor).reportAttemptFailure.staticCall(
            route.messageId, ethers.id("late-failure")))
            .to.be.revertedWithCustomError(f.adapter, "InvalidStatus");
    });

    it("rejects unauthorized lifecycle mutation and out-of-order execution", async function () {
        const f = await loadFixture(fixture);
        const route = await f.createRoute("authorization");
        await expect(f.adapter.connect(f.outsider).reportAttemptFailure.staticCall(
            route.messageId, ethers.id("forged-failure")))
            .to.be.revertedWithCustomError(f.adapter, "OnlyExecutor");
        await expect(f.adapter.connect(f.outsider).confirmSource.staticCall(
            route.messageId, ethers.id("forged-source")))
            .to.be.revertedWithCustomError(f.adapter, "OnlyExecutor");
        await expect(f.adapter.connect(f.executor).confirmDestinationExecution.staticCall(
            route.messageId, ethers.id("too-early")))
            .to.be.revertedWithCustomError(f.adapter, "InvalidStatus");
        expect((await f.adapter.getMessage(route.messageId)).attempt).to.equal(1n);
        expect((await f.router.getRoute(route.routeDecisionHash)).status).to.equal(2n);
    });

    it("propagates a terminal post-source provider failure to the canonical router", async function () {
        const f = await loadFixture(fixture);
        const route = await f.createRoute("terminal");
        await (await f.adapter.connect(f.executor).confirmSource(
            route.messageId, ethers.id("source-ok"))).wait();
        await (await f.adapter.connect(f.executor).reportTerminalFailure(
            route.messageId, ethers.id("destination-provider-failed"))).wait();
        expect((await f.adapter.getMessage(route.messageId)).status).to.equal(5n);
        expect((await f.router.getRoute(route.routeDecisionHash)).status).to.equal(6n);
    });
});
