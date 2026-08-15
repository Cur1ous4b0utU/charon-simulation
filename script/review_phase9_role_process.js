"use strict";

const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function main() {
  const jobFile = process.argv[2];
  const outputFile = process.argv[3];
  if (!jobFile || !outputFile) throw new Error("Usage: node review_phase9_role_process.js <job.json> <output.json>");
  const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
  const privateKey = process.env.PHASE9_ROLE_PRIVATE_KEY;
  if (!privateKey) throw new Error("Missing PHASE9_ROLE_PRIVATE_KEY");

  const provider = new ethers.JsonRpcProvider(job.rpcUrl, undefined, { staticNetwork: true });
  const wallet = new ethers.Wallet(privateKey, provider);
  const registry = new ethers.Contract(job.registry, job.abi, wallet);
  const cpuStart = process.cpuUsage();
  const start = process.hrtime.bigint();
  let rejected = false;
  let rejection = null;
  let receipt = null;
  let result = null;

  try {
    let tx;
    if (job.action === "propose") {
      const proposalId = await registry.nextProposalId();
      tx = await registry.propose(job.graphRoot, job.dataRoot, { value: job.value });
      receipt = await tx.wait();
      result = { proposalId: proposalId.toString() };
    } else if (job.action === "finalize") {
      tx = await registry.finalize(job.proposalId, { gasLimit: job.gasLimit || 500000 });
      receipt = await tx.wait();
    } else if (job.action === "openEvidence") {
      const challengeId = await registry.nextChallengeId();
      tx = await registry.openEvidenceChallenge(
        job.proposalId, job.kind, job.leafIndex, job.blockIndex || 0,
        job.coordinate || 0, job.proposedLeaf, job.canonicalLeaf,
        { value: job.value, gasLimit: job.gasLimit || 800000 }
      );
      receipt = await tx.wait();
      result = { challengeId: challengeId.toString() };
    } else if (job.action === "resolveEvidence") {
      tx = await registry.resolveEvidenceChallenge(
        job.proposalId, job.proposedProof, job.canonicalProof,
        { gasLimit: job.gasLimit || 1000000 }
      );
      receipt = await tx.wait();
    } else if (job.action === "openAvailability") {
      const challengeId = await registry.nextChallengeId();
      tx = await registry.openAvailabilityChallenge(job.proposalId, job.chunkIndex || 0, {
        value: job.value, gasLimit: job.gasLimit || 500000
      });
      receipt = await tx.wait();
      result = { challengeId: challengeId.toString() };
    } else if (job.action === "revealAvailability") {
      tx = await registry.revealAvailability(job.proposalId, job.chunk, { gasLimit: job.gasLimit || 500000 });
      receipt = await tx.wait();
    } else if (job.action === "resolveAvailabilityTimeout") {
      tx = await registry.resolveAvailabilityTimeout(job.proposalId, { gasLimit: job.gasLimit || 500000 });
      receipt = await tx.wait();
    } else {
      throw new Error(`Unknown action ${job.action}`);
    }
  } catch (error) {
    rejected = true;
    rejection = {
      code: error.code || null,
      shortMessage: error.shortMessage || null,
      message: String(error.message || error).slice(0, 2000),
      transactionHash: error.receipt?.hash || error.transactionHash || null,
      gasUsed: error.receipt?.gasUsed?.toString?.() || null
    };
    if (!job.expectRevert) throw error;
  }

  if (job.expectRevert && !rejected) throw new Error(`Expected ${job.action} to revert`);
  if (!job.expectRevert && rejected) throw new Error(`${job.action} unexpectedly reverted`);

  let localAudit = null;
  if (job.localAudit) {
    const downloadStart = process.hrtime.bigint();
    const document = fs.readFileSync(job.localAudit.documentPath);
    const parsed = JSON.parse(document.toString("utf8"));
    const downloadMilliseconds = Number(process.hrtime.bigint() - downloadStart) / 1e6;
    const proposedLeaves = job.localAudit.proposedLeaves;
    const canonicalLeaves = job.localAudit.canonicalLeaves;
    const localizationStart = process.hrtime.bigint();
    let localized = -1;
    for (let i = 0; i < canonicalLeaves.length; i += 1) {
      if (canonicalLeaves[i] !== proposedLeaves[i]) { localized = i; break; }
    }
    const localizationMilliseconds = Number(process.hrtime.bigint() - localizationStart) / 1e6;
    const hashPair = (a, b) => ethers.keccak256(ethers.concat([a, b]));
    const rootOf = (leaves) => {
      let level = leaves.slice();
      while (level.length > 1) {
        const next = [];
        for (let i = 0; i < level.length; i += 2) next.push(hashPair(level[i], level[i + 1]));
        level = next;
      }
      return level[0];
    };
    const recomputationStart = process.hrtime.bigint();
    const recomputedProposedRoot = rootOf(proposedLeaves);
    const recomputedCanonicalRoot = rootOf(canonicalLeaves);
    const recomputationMilliseconds = Number(process.hrtime.bigint() - recomputationStart) / 1e6;
    // Touch the parsed graph so the measurement includes parsing and graph access.
    const graphNodesRead = Array.isArray(parsed.iterations) ? parsed.iterations.length : 0;
    localAudit = {
      challengerDownloadBytes: document.length,
      localizedLeafIndex: localized,
      graphNodesRead,
      recomputedProposedRoot,
      recomputedCanonicalRoot,
      downloadMilliseconds,
      localizationMilliseconds,
      recomputationMilliseconds
    };
  }

  const elapsedMilliseconds = Number(process.hrtime.bigint() - start) / 1e6;
  const cpu = process.cpuUsage(cpuStart);
  const output = {
    schemaVersion: 1,
    role: job.role,
    action: job.action,
    pid: process.pid,
    address: wallet.address,
    rejected,
    rejection,
    transactionHash: receipt?.hash || null,
    gasUsed: receipt?.gasUsed?.toString?.() || rejection?.gasUsed || null,
    blockNumber: receipt?.blockNumber || null,
    elapsedMilliseconds,
    cpuUserMicroseconds: cpu.user,
    cpuSystemMicroseconds: cpu.system,
    peakRssBytes: process.memoryUsage().rss,
    localAudit,
    result
  };
  writeJson(outputFile, output);
}

main().catch((error) => {
  const outputFile = process.argv[3];
  if (outputFile) writeJson(outputFile, {
    schemaVersion: 1,
    pid: process.pid,
    fatal: true,
    message: error.stack || String(error)
  });
  console.error(error.stack || String(error));
  process.exitCode = 1;
});
