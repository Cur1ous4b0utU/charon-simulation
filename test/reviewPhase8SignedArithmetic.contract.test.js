const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("ReviewPhase8SignedInt64Harness", function () {
    it("matches canonical signed residues and ties-away rounding", async function () {
        const Factory = await ethers.getContractFactory("ReviewPhase8SignedInt64Harness");
        const harness = await Factory.deploy();
        await harness.waitForDeployment();
        const field = await harness.SNARK_FIELD();
        expect(await harness.encode(-1n)).to.equal(field - 1n);
        expect(await harness.decode(field - 1n)).to.equal(-1n);
        expect(await harness.decode(await harness.encode(-(1n << 63n)))).to.equal(-(1n << 63n));
        for (const [numerator, divisor, expected] of [[5n, 2n, 3n], [-5n, 2n, -3n], [7n, 4n, 2n], [-7n, 4n, -2n]]) {
            const result = await harness.divideAndRound(numerator, divisor);
            expect(result.rounded).to.equal(expected);
        }
    });

    it("rejects int64 overflow and non-canonical middle residues", async function () {
        const Factory = await ethers.getContractFactory("ReviewPhase8SignedInt64Harness");
        const harness = await Factory.deploy();
        await harness.waitForDeployment();
        await expect(harness.encode(1n << 63n)).to.be.revertedWithCustomError(harness, "SignedInt64Overflow");
        await expect(harness.decode(1n << 63n)).to.be.revertedWithCustomError(harness, "NonCanonicalFieldResidue");
    });
});
