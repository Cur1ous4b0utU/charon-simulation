const { expect } = require("chai");
const { ethers } = require("hardhat");
const { evaluate, fixedWidthHex, RSA_2048_MODULUS } = require("../script/lib/wesolowski-vdf");

describe("WesolowskiVDFV2", function () {
    this.timeout(180000);
    let verifier;

    before(async function () {
        verifier = await (await ethers.getContractFactory("WesolowskiVDFV2")).deploy();
        await verifier.waitForDeployment();
    });

    it("matches JavaScript modular multiplication", async function () {
        const left = 123456789012345678901234567890n;
        const right = 987654321098765432109876543210n;
        const actual = await verifier.modMultiply(fixedWidthHex(left), fixedWidthHex(right));
        expect(BigInt(actual)).to.equal(left * right % RSA_2048_MODULUS);
    });

    it("derives the same challenge and accepts a valid Wesolowski proof", async function () {
        const result = evaluate("contract-seed-valid", 256);
        const [challenge, attempts] = await verifier.deriveChallengePrime(
            result.seedBytes32, result.delay, result.outputHex
        );
        expect(challenge).to.equal(result.challengePrime);
        expect(attempts).to.equal(BigInt(result.hashToPrimeAttempts));
        expect(await verifier.verify(result.seedBytes32, result.delay, result.outputHex, result.proofHex)).to.equal(true);
    });

    it("keeps a calibrated T=65536 verification below four million local-EVM gas", async function () {
        const result = evaluate("contract-seed-calibrated-gas", 65536);
        const gas = await verifier.verify.estimateGas(result.seedBytes32, result.delay, result.outputHex, result.proofHex);
        expect(await verifier.verify(result.seedBytes32, result.delay, result.outputHex, result.proofHex)).to.equal(true);
        console.log(`    calibrated VDF v2 gas: ${gas} (hash-to-prime attempts: ${result.hashToPrimeAttempts})`);
        expect(gas).to.be.lessThan(4_000_000n);
    });

    it("rejects wrong proof, output, seed, delay, and malformed lengths", async function () {
        const result = evaluate("contract-seed-negative", 192);
        expect(await verifier.verify(result.seedBytes32, result.delay, result.outputHex, fixedWidthHex(result.proof + 1n))).to.equal(false);
        expect(await verifier.verify(result.seedBytes32, result.delay, fixedWidthHex(result.output + 1n), result.proofHex)).to.equal(false);
        expect(await verifier.verify(ethers.keccak256(ethers.toUtf8Bytes("other")), result.delay, result.outputHex, result.proofHex)).to.equal(false);
        expect(await verifier.verify(result.seedBytes32, result.delay + 1, result.outputHex, result.proofHex)).to.equal(false);
        expect(await verifier.verify(result.seedBytes32, result.delay, "0x01", result.proofHex)).to.equal(false);
    });

    it("can be installed in NewRelayRegistry without replacing the legacy verifier", async function () {
        const [dao, outsider] = await ethers.getSigners();
        const Registry = await ethers.getContractFactory("NewRelayRegistry");
        const registry = await Registry.deploy(dao.address, dao.address, dao.address, dao.address, dao.address);
        await registry.waitForDeployment();
        expect(outsider.address).to.not.equal(dao.address);
        await expect(registry.connect(outsider).setVdfVerifierV2.staticCall(await verifier.getAddress()))
            .to.be.revertedWithCustomError(registry, "OnlyDAO");
        await expect(registry.setVdfVerifierV2.staticCall(ethers.ZeroAddress))
            .to.be.revertedWithCustomError(registry, "ZeroAddress");
        await (await registry.setVdfVerifierV2(await verifier.getAddress())).wait();
        expect(await registry.vdfVerifierV2()).to.equal(await verifier.getAddress());
        expect(await registry.vdfVerifier()).to.equal(dao.address);
    });
});
