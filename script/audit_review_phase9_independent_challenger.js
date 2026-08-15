"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { ethers } = require("ethers");
const solc = require("solc");

const ROOT = path.resolve(__dirname, "..");

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function has(name) { return process.argv.includes(name); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}
function sha256(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function hashPair(a, b) { return ethers.keccak256(ethers.concat([a, b])); }

function merkleTree(leaves) {
  if (leaves.length === 0 || (leaves.length & (leaves.length - 1)) !== 0) throw new Error("Leaf count must be a power of two");
  const levels = [leaves.slice()];
  while (levels[levels.length - 1].length > 1) {
    const prior = levels[levels.length - 1];
    const next = [];
    for (let i = 0; i < prior.length; i += 2) next.push(hashPair(prior[i], prior[i + 1]));
    levels.push(next);
  }
  return {
    root: levels[levels.length - 1][0],
    proof(index) {
      const proof = [];
      let cursor = index;
      for (let level = 0; level < levels.length - 1; level += 1) {
        proof.push(levels[level][cursor ^ 1]);
        cursor >>= 1;
      }
      return proof;
    }
  };
}

function canonicalLeaves(graph, config, dataChunk) {
  const iterations = graph.iterations || [];
  if (iterations.length < 2) throw new Error("Phase-8 graph has fewer than two iterations");
  const paddingPolicy = ethers.keccak256(ethers.toUtf8Bytes(JSON.stringify({
    liveParameters: config.architecture.liveParameters,
    blockSize: config.architecture.blockSize,
    blockCount: config.architecture.blockCount,
    allocatedSlots: config.architecture.allocatedSlots,
    paddingCoordinates: config.architecture.paddingCoordinates,
    rule: "all allocated coordinates at indices >= liveParameters are signed int64 zero"
  })));
  return [
    iterations[0].commitment,
    iterations[1].distanceTraceRootsRoot,
    iterations[1].inverseWeightRoot,
    iterations[1].commitment,
    graph.finalAggregatedActor.root,
    paddingPolicy,
    ethers.keccak256(dataChunk),
    ethers.ZeroHash
  ];
}

function mutateLeaf(leaves, caseId, index) {
  const copy = leaves.slice();
  copy[index] = ethers.keccak256(ethers.toUtf8Bytes(`phase9:${caseId}:mutated-leaf:${index}`));
  return copy;
}

function compileRegistry() {
  const sourceName = "Phase9IndependentChallengeRegistry.sol";
  const sourcePath = path.join(ROOT, "contracts", sourceName);
  const input = {
    language: "Solidity",
    sources: { [sourceName]: { content: fs.readFileSync(sourcePath, "utf8") } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      viaIR: true,
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object", "metadata"] } }
    }
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (output.errors || []).filter((entry) => entry.severity === "error");
  if (errors.length) throw new Error(`Solidity compilation failed\n${errors.map((entry) => entry.formattedMessage).join("\n")}`);
  const contract = output.contracts[sourceName].Phase9IndependentChallengeRegistry;
  return {
    abi: contract.abi,
    bytecode: `0x${contract.evm.bytecode.object}`,
    deployedBytecodeSha256: crypto.createHash("sha256").update(Buffer.from(contract.evm.deployedBytecode.object, "hex")).digest("hex"),
    compilerVersion: solc.version(),
    sourceSha256: sha256(sourcePath)
  };
}

async function waitForRpc(url, child) {
  for (let i = 0; i < 80; i += 1) {
    if (child.exitCode !== null) throw new Error(`Hardhat node exited with ${child.exitCode}`);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] })
      });
      if (response.ok) return;
    } catch (_) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for the Phase-9 Hardhat JSON-RPC node");
}

function runRole(job, roleKey, workDir, sequence) {
  return new Promise((resolve, reject) => {
    const jobFile = path.join(workDir, `job-${String(sequence).padStart(3, "0")}-${job.role}-${job.action}.json`);
    const outputFile = path.join(workDir, `role-${String(sequence).padStart(3, "0")}-${job.role}-${job.action}.json`);
    writeJson(jobFile, job);
    const child = spawn(process.execPath, [path.join(ROOT, "script", "review_phase9_role_process.js"), jobFile, outputFile], {
      cwd: ROOT,
      windowsHide: true,
      env: { ...process.env, PHASE9_ROLE_PRIVATE_KEY: roleKey },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.on("exit", (code) => {
      if (code !== 0) return reject(new Error(`Role process ${job.role}/${job.action} failed (${code})\n${stderr}\n${stdout}`));
      const output = readJson(outputFile);
      if (output.fatal) return reject(new Error(output.message));
      resolve(output);
    });
  });
}

async function increaseTime(provider, seconds) {
  await provider.send("evm_increaseTime", [seconds]);
  await provider.send("evm_mine", []);
}

function toCsv(rows) {
  const headers = [
    "case_id", "expected", "outcome", "matched", "proposal_id", "proposer_address", "challenger_address",
    "proposer_pid", "challenger_pid", "challenger_download_bytes", "localization_ms", "recomputation_ms",
    "cpu_user_microseconds", "cpu_system_microseconds", "peak_rss_bytes", "challenge_gas", "resolution_gas",
    "rejected_transition_observed", "final_status"
  ];
  const esc = (value) => {
    const s = value == null ? "" : String(value);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${headers.join(",")}\n${rows.map((row) => headers.map((h) => esc(row[h])).join(",")).join("\n")}\n`;
}

async function main() {
  const configPath = path.resolve(ROOT, arg("--config", "configs/review-phase9-independent-challenger-v1.json"));
  const config = readJson(configPath);
  const runId = arg("--run-id", config.outputDefaults.runId);
  const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
  const phase8Dir = path.join(ROOT, config.sourceEvidence.phase8Run);
  const gateFile = path.join(phase8Dir, config.sourceEvidence.gate);
  const graphFile = path.join(phase8Dir, config.sourceEvidence.commitmentGraph);
  if (sha256(gateFile) !== config.sourceEvidence.expectedGateSha256) throw new Error("Phase-8 gate SHA-256 mismatch");
  if (sha256(graphFile) !== config.sourceEvidence.expectedCommitmentGraphSha256) throw new Error("Phase-8 graph SHA-256 mismatch");
  const gate = readJson(gateFile);
  const decision = gate.decision || gate.summary?.decision;
  if (decision !== config.requiredPhase8Decision) throw new Error(`Phase-8 gate decision mismatch: ${decision}`);
  const graph = readJson(graphFile);
  const dataChunk = ethers.toUtf8Bytes(`CHARON Phase-9 canonical DA chunk|${config.sourceEvidence.expectedCommitmentGraphSha256}`);
  const leaves = canonicalLeaves(graph, config, dataChunk);
  const canonicalTree = merkleTree(leaves);

  console.log(`CHARON Phase-9 independent challenger preflight for ${runId}`);
  console.log(`  Roles:       separate proposer/challenger OS processes over JSON-RPC`);
  console.log(`  Graph:       ${leaves.length} leaves; root=${canonicalTree.root}`);
  console.log(`  Architecture:${config.architecture.liveParameters} live; ${config.architecture.blockCount}x${config.architecture.blockSize}; ${config.architecture.paddingCoordinates} padding`);
  console.log(`  Faults:      ${config.cases.length}; honest finalization control=1`);
  console.log(`  Bonds:       ${ethers.formatEther(config.chain.proposalBondWei)} proposal + ${ethers.formatEther(config.chain.challengeBondWei)} challenge ETH`);
  console.log(`  Scope:       controlled local lifecycle, not public testnet or permissionless graph reconstruction`);
  console.log(`  Output:      ${outputDir}`);
  if (!has("--run")) {
    console.log("Preflight passed. No node was started and no transaction was sent (add --run).");
    return;
  }
  if (fs.existsSync(path.join(outputDir, "complete.json"))) throw new Error(`Refusing to overwrite completed run ${outputDir}`);
  fs.mkdirSync(outputDir, { recursive: true });
  const roleDir = path.join(outputDir, "role-processes");
  fs.mkdirSync(roleDir, { recursive: true });

  const artifact = compileRegistry();
  writeJson(path.join(outputDir, "compiler.json"), {
    compilerVersion: artifact.compilerVersion,
    sourceSha256: artifact.sourceSha256,
    deployedBytecodeSha256: artifact.deployedBytecodeSha256,
    optimizer: { enabled: true, runs: 200 },
    viaIR: true
  });

  const nodeLog = fs.openSync(path.join(outputDir, "hardhat-node.log"), "a");
  const hardhatCli = path.join(ROOT, "node_modules", "hardhat", "internal", "cli", "cli.js");
  const hardhatAppData = path.join(outputDir, ".hardhat-appdata");
  const hardhatLocalAppData = path.join(outputDir, ".hardhat-localappdata");
  fs.mkdirSync(hardhatAppData, { recursive: true });
  fs.mkdirSync(hardhatLocalAppData, { recursive: true });
  const node = spawn(process.execPath, [
    hardhatCli, "node", "--config", path.join(ROOT, "configs", "review-phase9-hardhat.config.js"),
    "--hostname", "127.0.0.1", "--port", String(config.chain.rpcPort)
  ], {
    cwd: ROOT, windowsHide: true, stdio: ["ignore", nodeLog, nodeLog],
    env: { ...process.env, APPDATA: hardhatAppData, LOCALAPPDATA: hardhatLocalAppData }
  });
  const rpcUrl = `http://127.0.0.1:${config.chain.rpcPort}`;
  const phrase = "test test test test test test test test test test test junk";
  const wallets = [0, 1, 2].map((i) => ethers.HDNodeWallet.fromPhrase(phrase, undefined, `m/44'/60'/0'/0/${i}`));
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  let sequence = 0;
  const allRoleResults = [];
  const nextRole = async (job, walletIndex) => {
    const result = await runRole({ ...job, rpcUrl, registry: registryAddress, abi: artifact.abi }, wallets[walletIndex].privateKey, roleDir, ++sequence);
    allRoleResults.push(result);
    return result;
  };
  let registryAddress;
  try {
    await waitForRpc(rpcUrl, node);
    const deployer = wallets[config.roles.deployerAccountIndex].connect(provider);
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, deployer);
    const registry = await factory.deploy(
      canonicalTree.root,
      config.chain.challengePeriodSeconds,
      config.chain.responsePeriodSeconds,
      config.chain.proposalBondWei,
      config.chain.challengeBondWei,
      config.architecture.blockCount,
      config.architecture.liveParameters,
      config.architecture.allocatedSlots
    );
    await registry.waitForDeployment();
    registryAddress = await registry.getAddress();
    const deploymentReceipt = await registry.deploymentTransaction().wait();
    writeJson(path.join(outputDir, "deployment.json"), {
      registry: registryAddress,
      authorizedGraphRoot: canonicalTree.root,
      transactionHash: deploymentReceipt.hash,
      gasUsed: deploymentReceipt.gasUsed.toString(),
      chainId: Number((await provider.getNetwork()).chainId),
      deployer: deployer.address
    });

    const kindNumber = { INITIALIZATION: 0, DISTANCE: 1, INVERSE_WEIGHT: 2, COORDINATE_UPDATE: 3, FINAL_ACTOR: 4, PADDING: 5, AVAILABILITY: 6 };
    const rows = [];
    for (const testCase of config.cases) {
      const isAvailability = testCase.kind === "AVAILABILITY";
      const proposedLeaves = isAvailability ? leaves.slice() : mutateLeaf(leaves, testCase.id, testCase.leafIndex);
      const proposedTree = merkleTree(proposedLeaves);
      const proposer = await nextRole({
        role: "proposer", action: "propose", graphRoot: proposedTree.root,
        dataRoot: leaves[6], value: config.chain.proposalBondWei
      }, config.roles.proposerAccountIndex);
      const proposalId = proposer.result.proposalId;
      let challenger = null;
      let resolution = null;
      let rejectedTransitionObserved = false;
      let outcome = null;

      if (isAvailability) {
        challenger = await nextRole({
          role: "challenger", action: "openAvailability", proposalId,
          chunkIndex: testCase.chunkIndex || 0, value: config.chain.challengeBondWei,
          localAudit: { documentPath: graphFile, proposedLeaves, canonicalLeaves: leaves }
        }, config.roles.challengerAccountIndex);
        await increaseTime(provider, config.chain.responsePeriodSeconds + 1);
        if (testCase.id === "late_reveal") {
          await nextRole({
            role: "proposer", action: "revealAvailability", proposalId,
            chunk: ethers.hexlify(dataChunk), expectRevert: true
          }, config.roles.proposerAccountIndex);
          rejectedTransitionObserved = true;
        }
        resolution = await nextRole({ role: "challenger", action: "resolveAvailabilityTimeout", proposalId }, config.roles.challengerAccountIndex);
        outcome = testCase.id === "late_reveal" ? "REJECTED_LATE_REVEAL_THEN_CANCELLED" : "CANCELLED_TIMEOUT";
      } else {
        if (testCase.id === "wrong_block_index") {
          await nextRole({
            role: "challenger", action: "openEvidence", proposalId,
            kind: kindNumber[testCase.kind], leafIndex: testCase.leafIndex,
            blockIndex: testCase.blockIndex, coordinate: testCase.coordinate || 0,
            proposedLeaf: proposedLeaves[testCase.leafIndex], canonicalLeaf: leaves[testCase.leafIndex],
            value: config.chain.challengeBondWei, expectRevert: true
          }, config.roles.challengerAccountIndex);
          rejectedTransitionObserved = true;
        }
        challenger = await nextRole({
          role: "challenger", action: "openEvidence", proposalId,
          kind: kindNumber[testCase.kind], leafIndex: testCase.leafIndex,
          blockIndex: testCase.recoveryBlockIndex ?? testCase.blockIndex ?? 0,
          coordinate: testCase.coordinate || 0,
          proposedLeaf: proposedLeaves[testCase.leafIndex], canonicalLeaf: leaves[testCase.leafIndex],
          value: config.chain.challengeBondWei,
          localAudit: { documentPath: graphFile, proposedLeaves, canonicalLeaves: leaves }
        }, config.roles.challengerAccountIndex);
        if (testCase.id === "malformed_proof") {
          await nextRole({
            role: "challenger", action: "resolveEvidence", proposalId,
            proposedProof: proposedTree.proof(testCase.leafIndex).slice(0, 2),
            canonicalProof: canonicalTree.proof(testCase.leafIndex), expectRevert: true
          }, config.roles.challengerAccountIndex);
          rejectedTransitionObserved = true;
        }
        resolution = await nextRole({
          role: "challenger", action: "resolveEvidence", proposalId,
          proposedProof: proposedTree.proof(testCase.leafIndex),
          canonicalProof: canonicalTree.proof(testCase.leafIndex)
        }, config.roles.challengerAccountIndex);
        if (testCase.id === "replayed_challenge") {
          await nextRole({
            role: "challenger", action: "openEvidence", proposalId,
            kind: kindNumber[testCase.kind], leafIndex: testCase.leafIndex,
            proposedLeaf: proposedLeaves[testCase.leafIndex], canonicalLeaf: leaves[testCase.leafIndex],
            value: config.chain.challengeBondWei, expectRevert: true
          }, config.roles.challengerAccountIndex);
          rejectedTransitionObserved = true;
        }
        outcome = testCase.id === "wrong_block_index" ? "REJECTED_INVALID_INDEX_THEN_CANCELLED"
          : testCase.id === "malformed_proof" ? "REJECTED_MALFORMED_THEN_CANCELLED"
            : testCase.id === "replayed_challenge" ? "CANCELLED_THEN_REPLAY_REJECTED" : "CANCELLED";
      }
      const p = await registry.proposals(proposalId);
      const audit = challenger.localAudit || {};
      rows.push({
        case_id: testCase.id,
        expected: testCase.expected,
        outcome,
        matched: outcome === testCase.expected,
        proposal_id: proposalId,
        proposer_address: proposer.address,
        challenger_address: challenger.address,
        proposer_pid: proposer.pid,
        challenger_pid: challenger.pid,
        challenger_download_bytes: audit.challengerDownloadBytes || 0,
        localization_ms: audit.localizationMilliseconds || 0,
        recomputation_ms: audit.recomputationMilliseconds || 0,
        cpu_user_microseconds: challenger.cpuUserMicroseconds,
        cpu_system_microseconds: challenger.cpuSystemMicroseconds,
        peak_rss_bytes: challenger.peakRssBytes,
        challenge_gas: challenger.gasUsed,
        resolution_gas: resolution.gasUsed,
        rejected_transition_observed: rejectedTransitionObserved,
        final_status: Number(p.status)
      });
      console.log(`  ${testCase.id}: ${outcome} gas=${challenger.gasUsed}+${resolution.gasUsed}`);
    }

    const honestProposer = await nextRole({
      role: "proposer", action: "propose", graphRoot: canonicalTree.root,
      dataRoot: leaves[6], value: config.chain.proposalBondWei
    }, config.roles.proposerAccountIndex);
    await increaseTime(provider, config.chain.challengePeriodSeconds + 1);
    const honestFinalize = await nextRole({ role: "proposer", action: "finalize", proposalId: honestProposer.result.proposalId }, config.roles.proposerAccountIndex);
    const honestState = await registry.proposals(honestProposer.result.proposalId);

    const proposerAddresses = new Set(allRoleResults.filter((r) => r.role === "proposer").map((r) => r.address.toLowerCase()));
    const challengerAddresses = new Set(allRoleResults.filter((r) => r.role === "challenger").map((r) => r.address.toLowerCase()));
    const proposerPids = new Set(allRoleResults.filter((r) => r.role === "proposer").map((r) => r.pid));
    const challengerPids = new Set(allRoleResults.filter((r) => r.role === "challenger").map((r) => r.pid));
    const pidOverlap = [...proposerPids].filter((pid) => challengerPids.has(pid));
    const allMatched = rows.every((row) => row.matched === true && row.final_status === 4);
    const distinctAddresses = [...proposerAddresses].every((address) => !challengerAddresses.has(address));
    const distinctProcesses = pidOverlap.length === 0 && proposerPids.size > 0 && challengerPids.size > 0;
    const honestFinalized = Number(honestState.status) === 3;
    const pass = allMatched && distinctAddresses && distinctProcesses && honestFinalized;
    const gate = {
      schemaVersion: 1,
      protocolVersion: config.protocolVersion,
      runId,
      decision: pass ? "PHASE9_INDEPENDENT_CHALLENGER_LIFECYCLE_PASS" : "PHASE9_INDEPENDENT_CHALLENGER_LIFECYCLE_FAIL",
      pass,
      authorizedGraphRoot: canonicalTree.root,
      registry: registryAddress,
      casesMatched: rows.filter((row) => row.matched).length,
      casesTotal: rows.length,
      allInvalidTransitionsCancelled: rows.every((row) => row.final_status === 4),
      honestControlFinalized: honestFinalized,
      honestFinalizeGas: honestFinalize.gasUsed,
      proposerAddresses: [...proposerAddresses],
      challengerAddresses: [...challengerAddresses],
      distinctAddresses,
      proposerProcessIds: [...proposerPids],
      challengerProcessIds: [...challengerPids],
      distinctProcesses,
      sourceChecksums: { gateSha256: sha256(gateFile), commitmentGraphSha256: sha256(graphFile) },
      claimScope: config.claimScope
    };
    writeJson(path.join(outputDir, "case-results.json"), rows);
    fs.writeFileSync(path.join(outputDir, "case-results.csv"), toCsv(rows));
    writeJson(path.join(outputDir, "gate.json"), gate);
    writeJson(path.join(outputDir, "complete.json"), {
      schemaVersion: 1, runId, decision: gate.decision,
      completedAt: new Date().toISOString(), cases: rows.length
    });
    if (!pass) throw new Error(`Phase-9 gate failed: ${JSON.stringify(gate)}`);
    console.log(`Phase-9 independent challenger evidence written to ${outputDir}`);
    console.log(`  Fault lifecycle: ${gate.casesMatched}/${gate.casesTotal} matched; all cancelled=${gate.allInvalidTransitionsCancelled}`);
    console.log(`  Honest control:  finalized=${gate.honestControlFinalized}`);
    console.log(`  Role isolation:   addresses=${gate.distinctAddresses}; processes=${gate.distinctProcesses}`);
    console.log(`  Decision:         ${gate.decision}`);
  } finally {
    node.kill();
    fs.closeSync(nodeLog);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.stack || String(error));
    process.exitCode = 1;
  });
}

module.exports = { merkleTree, canonicalLeaves, mutateLeaf };
