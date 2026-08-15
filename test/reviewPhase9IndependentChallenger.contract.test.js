const { expect } = require("chai");
const { ethers } = require("hardhat");

function pair(a, b) { return ethers.keccak256(ethers.concat([a, b])); }
function tree(leaves) {
  const levels = [leaves];
  while (levels.at(-1).length > 1) {
    const prior = levels.at(-1);
    const next = [];
    for (let i = 0; i < prior.length; i += 2) next.push(pair(prior[i], prior[i + 1]));
    levels.push(next);
  }
  return {
    root: levels.at(-1)[0],
    proof(index) {
      const proof = [];
      let cursor = index;
      for (let i = 0; i < levels.length - 1; i += 1) { proof.push(levels[i][cursor ^ 1]); cursor >>= 1; }
      return proof;
    }
  };
}

describe("Phase9IndependentChallengeRegistry", function () {
  it("cancels a faulty proposal and rejects replay", async function () {
    const [, proposer, challenger] = await ethers.getSigners();
    const leaves = Array.from({ length: 8 }, (_, i) => ethers.keccak256(ethers.toUtf8Bytes(`leaf-${i}`)));
    const canonical = tree(leaves);
    const proposedLeaves = leaves.slice();
    proposedLeaves[0] = ethers.keccak256(ethers.toUtf8Bytes("bad-init"));
    const proposed = tree(proposedLeaves);
    const bond = ethers.parseEther("0.01");
    const Registry = await ethers.getContractFactory("Phase9IndependentChallengeRegistry");
    const registry = await Registry.deploy(canonical.root, 120, 60, bond, bond, 3889, 62218, 62224);
    await registry.waitForDeployment();
    await registry.connect(proposer).propose(proposed.root, leaves[6], { value: bond });
    await registry.connect(challenger).openEvidenceChallenge(0, 0, 0, 0, 0, proposedLeaves[0], leaves[0], { value: bond });
    await registry.connect(challenger).resolveEvidenceChallenge(0, proposed.proof(0), canonical.proof(0));
    expect((await registry.proposals(0)).status).to.equal(4n);
    await expect(registry.connect(challenger).openEvidenceChallenge(0, 0, 0, 0, 0, proposedLeaves[0], leaves[0], { value: bond }))
      .to.be.revertedWithCustomError(registry, "InvalidStatus");
  });

  it("rejects out-of-range blocks and padding, and finalizes an honest proposal", async function () {
    const [, proposer, challenger] = await ethers.getSigners();
    const leaves = Array.from({ length: 8 }, (_, i) => ethers.keccak256(ethers.toUtf8Bytes(`leaf-${i}`)));
    const canonical = tree(leaves);
    const badLeaves = leaves.slice();
    badLeaves[1] = ethers.keccak256(ethers.toUtf8Bytes("bad-distance"));
    const bad = tree(badLeaves);
    const bond = ethers.parseEther("0.01");
    const Registry = await ethers.getContractFactory("Phase9IndependentChallengeRegistry");
    const registry = await Registry.deploy(canonical.root, 120, 60, bond, bond, 3889, 62218, 62224);
    await registry.waitForDeployment();
    await registry.connect(proposer).propose(bad.root, leaves[6], { value: bond });
    await expect(registry.connect(challenger).openEvidenceChallenge(0, 1, 1, 3889, 0, badLeaves[1], leaves[1], { value: bond }))
      .to.be.revertedWithCustomError(registry, "InvalidBlockIndex");
    await expect(registry.connect(challenger).openEvidenceChallenge(
      0, 5, 5, 0, 62217, ethers.keccak256(ethers.toUtf8Bytes("bad-padding")), leaves[5], { value: bond }
    )).to.be.revertedWithCustomError(registry, "InvalidCoordinate");
    await registry.connect(proposer).propose(canonical.root, leaves[6], { value: bond });
    await ethers.provider.send("evm_increaseTime", [121]);
    await ethers.provider.send("evm_mine", []);
    await registry.connect(proposer).finalize(1);
    expect((await registry.proposals(1)).status).to.equal(3n);
  });
});
