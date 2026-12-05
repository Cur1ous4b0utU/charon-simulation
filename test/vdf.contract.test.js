const { expect } = require("chai");
const { ethers } = require("hardhat");
const { modularExponentiation } = require("../script/lib/sequentialWork");

describe("Legacy-named modular-exponentiation verifier", function () {
    it("accepts the exact implemented relation and rejects a wrong output", async function () {
        const Factory = await ethers.getContractFactory("WesolowskiVDF");
        const verifier = await Factory.deploy();
        await verifier.waitForDeployment();
        const seed = 123456n;
        const iterations = 1048577n;
        const expected = modularExponentiation(seed, iterations);
        expect(await verifier.verify(seed, iterations, expected, "0x")).to.equal(true);
        expect(await verifier.verify(seed, iterations, expected + 1n, "0x")).to.equal(false);
    });
});
