const { expect } = require("chai");
const { ethers } = require("hardhat");
const path = require("path");
const snarkjs = require("snarkjs");
const {
    computeChallengeBinding,
    computeStatementHash,
    makeMetricsWitness,
} = require("../script/lib/integrated-fast-loop");
const { evaluate: evaluateVdf } = require("../script/lib/wesolowski-vdf");

describe("Integrated cryptographically verified Fast Loop", function () {
    let dao;
    let watchtower;
    let operator;
    let registry;
    let vdf;
    let metricsVerifier;
    let reclaimVerifier;
    let relayId;

    beforeEach(async function () {
        [dao, watchtower, operator] = await ethers.getSigners();
        vdf = await (await ethers.getContractFactory("MockWesolowskiVerifier")).deploy();
        metricsVerifier = await (await ethers.getContractFactory("MockMetricsAggregateVerifier")).deploy();
        reclaimVerifier = await (await ethers.getContractFactory("MockReclaimVerifier")).deploy();
        registry = await (await ethers.getContractFactory("NewRelayRegistry")).deploy(
            dao.address, dao.address, dao.address, dao.address, dao.address,
        );
        await registry.waitForDeployment();
        await (await registry.setVdfVerifierV2(await vdf.getAddress())).wait();
        await (await registry.setIntegratedVerifiers(
            await reclaimVerifier.getAddress(),
            await metricsVerifier.getAddress(),
        )).wait();
        await (await registry.setWatchtowerStatus(watchtower.address, true)).wait();
        relayId = ethers.keccak256(ethers.toUtf8Bytes("relay-integrated-1"));
        await (await registry.registerRelay(relayId, operator.address, "https://relay.example/metrics", 1n)).wait();
        await (await registry.activateRelay(relayId)).wait();
    });

    async function boundSubmission(identifier = ethers.keccak256(ethers.randomBytes(32))) {
        await (await registry.connect(watchtower).requestMetricUpdate(relayId)).wait();
        const rawChallenge = await registry.pendingChallenges(watchtower.address);
        const challenge = {
            targetRelayId: rawChallenge.targetRelayId,
            nonce: rawChallenge.nonce,
            timestamp: rawChallenge.timestamp,
            epoch: rawChallenge.epoch,
            exists: rawChallenge.exists,
        };
        const challengeBinding = await registry.computeChallengeBinding(watchtower.address, challenge);
        const values = {
            latency: 123,
            load: 2400,
            cost: 17,
            successRate: 9980,
            sampleCommitment: 123456789n,
        };
        const statementHash = await registry.computeIntegratedStatementHash(
            challengeBinding,
            values.latency,
            values.load,
            values.cost,
            values.successRate,
            values.sampleCommitment,
        );
        const block = await ethers.provider.getBlock("latest");
        const needle = statementHash.slice(2).toLowerCase();
        const proof = {
            claimInfo: {
                provider: "http",
                parameters: `{"responseMatches":[{"value":"${needle}"}]}`,
                context: `{"contextMessage":"charon-fast-loop:${needle}:${watchtower.address.toLowerCase().slice(2)}"}`,
            },
            signedClaim: {
                claim: {
                    identifier,
                    // Reclaim claim owner is not the Charon contextAddress.
                    owner: operator.address,
                    timestampS: block.timestamp,
                    epoch: 1,
                },
                signatures: ["0x01"],
            },
        };
        return { challenge, challengeBinding, statementHash, values, proof };
    }

    it("atomically accepts proofs bound to one challenge statement and updates metrics", async function () {
        const { values, proof } = await boundSubmission();
        const zeroA = [0, 0];
        const zeroB = [[0, 0], [0, 0]];
        const transaction = await registry.connect(watchtower).submitIntegratedMetrics(
            values.latency,
            values.load,
            values.cost,
            values.successRate,
            values.sampleCommitment,
            "0x01",
            "0x02",
            proof,
            zeroA,
            zeroB,
            zeroA,
        );
        const receipt = await transaction.wait();
        expect(receipt.status).to.equal(1);

        const relay = await registry.relays(relayId);
        expect(relay.metrics.latency).to.equal(values.latency);
        expect(relay.metrics.load).to.equal(values.load);
        expect(relay.metrics.transactionCost).to.equal(values.cost);
        expect(relay.metrics.successRate).to.equal(values.successRate);
        expect((await registry.pendingChallenges(watchtower.address)).exists).to.equal(false);
        expect(await registry.usedTelemetryClaims(proof.signedClaim.claim.identifier)).to.equal(true);
    });

    it("rejects missing statement binding, invalid Reclaim, invalid VDF, invalid Groth16, and replay", async function () {
        const zeroA = [0, 0];
        const zeroB = [[0, 0], [0, 0]];
        const first = await boundSubmission();
        const badContext = structuredClone(first.proof);
        badContext.claimInfo.context = "{}";
        await expect(registry.connect(watchtower).submitIntegratedMetrics.staticCall(
            first.values.latency, first.values.load, first.values.cost, first.values.successRate,
            first.values.sampleCommitment, "0x01", "0x02", badContext, zeroA, zeroB, zeroA,
        )).to.be.revertedWithCustomError(registry, "StatementBindingMissing");

        const missingWatchtowerBinding = structuredClone(first.proof);
        missingWatchtowerBinding.claimInfo.context =
            `{"contextMessage":"charon-fast-loop:${first.statementHash.slice(2).toLowerCase()}"}`;
        await expect(registry.connect(watchtower).submitIntegratedMetrics.staticCall(
            first.values.latency, first.values.load, first.values.cost, first.values.successRate,
            first.values.sampleCommitment, "0x01", "0x02",
            missingWatchtowerBinding, zeroA, zeroB, zeroA,
        )).to.be.revertedWithCustomError(registry, "WatchtowerBindingMissing");

        await (await reclaimVerifier.setShouldRevert(true)).wait();
        await expect(registry.connect(watchtower).submitIntegratedMetrics.staticCall(
            first.values.latency, first.values.load, first.values.cost, first.values.successRate,
            first.values.sampleCommitment, "0x01", "0x02", first.proof, zeroA, zeroB, zeroA,
        )).to.be.revertedWithCustomError(registry, "InvalidTelemetryProof");
        await (await reclaimVerifier.setShouldRevert(false)).wait();

        await (await vdf.setResult(false)).wait();
        await expect(registry.connect(watchtower).submitIntegratedMetrics.staticCall(
            first.values.latency, first.values.load, first.values.cost, first.values.successRate,
            first.values.sampleCommitment, "0x01", "0x02", first.proof, zeroA, zeroB, zeroA,
        )).to.be.revertedWithCustomError(registry, "InvalidVDFProof");
        await (await vdf.setResult(true)).wait();

        await (await metricsVerifier.setResult(false)).wait();
        await expect(registry.connect(watchtower).submitIntegratedMetrics.staticCall(
            first.values.latency, first.values.load, first.values.cost, first.values.successRate,
            first.values.sampleCommitment, "0x01", "0x02", first.proof, zeroA, zeroB, zeroA,
        )).to.be.revertedWithCustomError(registry, "InvalidZKProof");
        await (await metricsVerifier.setResult(true)).wait();

        await (await registry.connect(watchtower).submitIntegratedMetrics(
            first.values.latency, first.values.load, first.values.cost, first.values.successRate,
            first.values.sampleCommitment, "0x01", "0x02", first.proof, zeroA, zeroB, zeroA,
        )).wait();
        await (await registry.connect(watchtower).requestMetricUpdate(relayId)).wait();
        await expect(registry.connect(watchtower).submitIntegratedMetrics.staticCall(
            first.values.latency, first.values.load, first.values.cost, first.values.successRate,
            first.values.sampleCommitment, "0x01", "0x02", first.proof, zeroA, zeroB, zeroA,
        )).to.be.revertedWithCustomError(registry, "TelemetryReplay");
    });

    it("accepts a real metrics Groth16 proof and real Wesolowski proof in the atomic path", async function () {
        this.timeout(180000);
        const realVdf = await (await ethers.getContractFactory("WesolowskiVDFV2")).deploy();
        const realMetrics = await (await ethers.getContractFactory("MetricsAggregateVerifier")).deploy();
        const realRegistry = await (await ethers.getContractFactory("NewRelayRegistry")).deploy(
            dao.address, dao.address, dao.address, dao.address, dao.address,
        );
        await realRegistry.waitForDeployment();
        await (await realRegistry.setVdfVerifierV2(await realVdf.getAddress())).wait();
        await (await realRegistry.setIntegratedVerifiers(
            await reclaimVerifier.getAddress(),
            await realMetrics.getAddress(),
        )).wait();
        await (await realRegistry.setWatchtowerStatus(watchtower.address, true)).wait();
        await (await realRegistry.registerRelay(
            relayId, operator.address, "https://relay.example/metrics", 1n,
        )).wait();
        await (await realRegistry.activateRelay(relayId)).wait();
        await (await realRegistry.connect(watchtower).requestMetricUpdate(relayId)).wait();

        const raw = await realRegistry.pendingChallenges(watchtower.address);
        const challenge = {
            targetRelayId: raw.targetRelayId,
            nonce: raw.nonce,
            timestamp: raw.timestamp,
            epoch: raw.epoch,
            exists: raw.exists,
        };
        const network = await ethers.provider.getNetwork();
        const challengeBinding = computeChallengeBinding({
            chainId: Number(network.chainId),
            registryAddress: await realRegistry.getAddress(),
            watchtower: watchtower.address,
            relayId,
            nonce: challenge.nonce,
            epoch: challenge.epoch,
        });
        const samples = Array.from({ length: 8 }, (_, index) => [
            2000 + index, 20 + index, 100 + index, 9950 - index,
        ]);
        const witness = await makeMetricsWitness({
            challengeBinding,
            relayId,
            epoch: Number(challenge.epoch),
            samples,
            salt: 987654321n,
        });
        const statementHash = computeStatementHash({
            challengeBinding,
            latency: witness.reported.latency,
            load: witness.reported.load,
            cost: witness.reported.cost,
            successRate: witness.reported.successRate,
            sampleCommitment: witness.sampleCommitment,
        });
        const metricsProof = await snarkjs.groth16.fullProve(
            witness.input,
            path.join(__dirname, "..", "build", "zkp", "metrics_aggregate_js", "metrics_aggregate.wasm"),
            path.join(__dirname, "..", "build", "zkp", "metrics_aggregate_final.zkey"),
        );
        const pA = [metricsProof.proof.pi_a[0], metricsProof.proof.pi_a[1]];
        const pB = [
            [metricsProof.proof.pi_b[0][1], metricsProof.proof.pi_b[0][0]],
            [metricsProof.proof.pi_b[1][1], metricsProof.proof.pi_b[1][0]],
        ];
        const pC = [metricsProof.proof.pi_c[0], metricsProof.proof.pi_c[1]];
        const vdfProof = evaluateVdf(statementHash, 65536);
        const block = await ethers.provider.getBlock("latest");
        const needle = statementHash.slice(2).toLowerCase();
        const telemetryProof = {
            claimInfo: {
                provider: "http",
                parameters: `{"responseMatches":[{"value":"${needle}"}]}`,
                context: `{"contextMessage":"charon-fast-loop:${needle}:${watchtower.address.toLowerCase().slice(2)}"}`,
            },
            signedClaim: {
                claim: {
                    identifier: ethers.keccak256(ethers.toUtf8Bytes("real-crypto-integration")),
                    owner: operator.address,
                    timestampS: block.timestamp,
                    epoch: 1,
                },
                signatures: ["0x01"],
            },
        };
        const transaction = await realRegistry.connect(watchtower).submitIntegratedMetrics(
            witness.reported.latency,
            witness.reported.load,
            witness.reported.cost,
            witness.reported.successRate,
            witness.sampleCommitment,
            vdfProof.outputHex,
            vdfProof.proofHex,
            telemetryProof,
            pA,
            pB,
            pC,
            { gasLimit: 6_000_000 },
        );
        const receipt = await transaction.wait();
        expect(receipt.status).to.equal(1);
        const relay = await realRegistry.relays(relayId);
        expect(relay.metrics.latency).to.equal(witness.reported.latency);
        console.log(`    real integrated local gas (mock Reclaim only): ${receipt.gasUsed}`);
    });
});
