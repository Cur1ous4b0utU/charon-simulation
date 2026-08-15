"use strict";

const assert = require("assert");
const { ethers } = require("ethers");
const { computeBinding, canonicalStatement, mutateStatement } = require("../script/audit_review_phase10_necessity_ablation");

describe("Phase-10 necessity-ablation statement helpers", function () {
  const source = {
    modelHash: ethers.keccak256(ethers.toUtf8Bytes("model")),
    actionHash: ethers.keccak256(ethers.toUtf8Bytes("action")),
    acceptedWeightHash: ethers.keccak256(ethers.toUtf8Bytes("weights")),
    candidateRoot: ethers.keccak256(ethers.toUtf8Bytes("candidates")),
    providerHash: ethers.keccak256(ethers.toUtf8Bytes("provider"))
  };

  it("binds all six route-statement fields deterministically", function () {
    const context = ethers.keccak256(ethers.toUtf8Bytes("context"));
    const statement = canonicalStatement(source, context);
    assert.equal(statement.claimedBinding, computeBinding(statement));
    for (const field of ["modelHash", "actionHash", "acceptedWeightHash", "candidateRoot", "providerHash", "contextHash"]) {
      const changed = { ...statement, [field]: ethers.keccak256(ethers.toUtf8Bytes(`changed-${field}`)) };
      assert.notEqual(computeBinding(changed), statement.claimedBinding);
    }
  });

  it("applies exactly one predeclared substitution while retaining the original claim", function () {
    const statement = canonicalStatement(source, ethers.keccak256(ethers.toUtf8Bytes("context")));
    const faults = ["model_substitution", "action_substitution", "accepted_weight_substitution", "candidate_mutation_or_omission", "provider_substitution"];
    for (const fault of faults) {
      const changed = mutateStatement(statement, fault, 0);
      assert.equal(changed.claimedBinding, statement.claimedBinding);
      const changedFields = ["modelHash", "actionHash", "acceptedWeightHash", "candidateRoot", "providerHash", "contextHash"]
        .filter((field) => changed[field] !== statement[field]);
      assert.equal(changedFields.length, 1, fault);
    }
  });
});

