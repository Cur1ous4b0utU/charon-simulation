"use strict";

const assert = require("assert");
const { ethers } = require("ethers");
const { merkleTree, mutateLeaf } = require("../script/audit_review_phase9_independent_challenger");

describe("Phase-9 independent challenger helpers", function () {
  it("builds deterministic ordered proofs for every graph leaf", function () {
    const leaves = Array.from({ length: 8 }, (_, i) => ethers.keccak256(ethers.toUtf8Bytes(`leaf-${i}`)));
    const tree = merkleTree(leaves);
    for (let index = 0; index < leaves.length; index += 1) {
      let h = leaves[index];
      let cursor = index;
      for (const sibling of tree.proof(index)) {
        h = (cursor & 1) === 0
          ? ethers.keccak256(ethers.concat([h, sibling]))
          : ethers.keccak256(ethers.concat([sibling, h]));
        cursor >>= 1;
      }
      assert.equal(h, tree.root);
    }
  });

  it("mutates exactly the predeclared leaf", function () {
    const leaves = Array.from({ length: 8 }, (_, i) => ethers.keccak256(ethers.toUtf8Bytes(`leaf-${i}`)));
    const mutated = mutateLeaf(leaves, "incorrect_distance", 1);
    assert.notEqual(mutated[1], leaves[1]);
    for (let i = 0; i < leaves.length; i += 1) if (i !== 1) assert.equal(mutated[i], leaves[i]);
  });
});

