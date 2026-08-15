"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const solc = require("solc");
const { spawn } = require("child_process");
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");
const BINDING_DOMAIN = ethers.keccak256(ethers.toUtf8Bytes("CHARON_INTRINSIC_FOUR_ROUTE_BINDING_PHASE10"));

function arg(name, fallback = null) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; }
function has(name) { return process.argv.includes(name); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function writeJson(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); }
function sha256(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }

function computeBinding(statement) {
  return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
    ["bytes32", "bytes32", "bytes32", "bytes32", "bytes32", "bytes32", "bytes32"],
    [BINDING_DOMAIN, statement.modelHash, statement.actionHash, statement.acceptedWeightHash,
      statement.candidateRoot, statement.providerHash, statement.contextHash]
  ));
}

function canonicalStatement(source, contextHash) {
  const statement = {
    modelHash: source.modelHash,
    actionHash: source.actionHash,
    acceptedWeightHash: source.acceptedWeightHash,
    candidateRoot: source.candidateRoot,
    providerHash: source.providerHash,
    contextHash,
    claimedBinding: ethers.ZeroHash
  };
  statement.claimedBinding = computeBinding(statement);
  return statement;
}

function mutateStatement(statement, faultId, trial) {
  const mutated = { ...statement };
  const replacement = ethers.keccak256(ethers.toUtf8Bytes(`phase10:${faultId}:trial:${trial}`));
  if (faultId === "model_substitution") mutated.modelHash = replacement;
  else if (faultId === "action_substitution") mutated.actionHash = replacement;
  else if (faultId === "accepted_weight_substitution") mutated.acceptedWeightHash = replacement;
  else if (faultId === "candidate_mutation_or_omission") mutated.candidateRoot = ethers.ZeroHash;
  else if (faultId === "provider_substitution") mutated.providerHash = replacement;
  else if (faultId !== "context_replay") throw new Error(`Unknown fault ${faultId}`);
  // Keep the binding claimed for the canonical route; this models substitution
  // after the policy statement was produced.
  return mutated;
}

function compileContracts() {
  const sourceName = "Phase10BoundUnboundLifecycle.sol";
  const sourcePath = path.join(ROOT, "contracts", sourceName);
  const input = {
    language: "Solidity",
    sources: { [sourceName]: { content: fs.readFileSync(sourcePath, "utf8") } },
    settings: {
      optimizer: { enabled: true, runs: 200 }, viaIR: true,
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } }
    }
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (output.errors || []).filter((entry) => entry.severity === "error");
  if (errors.length) throw new Error(errors.map((entry) => entry.formattedMessage).join("\n"));
  const built = output.contracts[sourceName];
  const artifact = (name) => ({
    abi: built[name].abi,
    bytecode: `0x${built[name].evm.bytecode.object}`,
    deployedBytecodeSha256: crypto.createHash("sha256").update(Buffer.from(built[name].evm.deployedBytecode.object, "hex")).digest("hex")
  });
  return {
    bound: artifact("Phase10BoundLifecycle"),
    unbound: artifact("Phase10UnboundLifecycle"),
    compilerVersion: solc.version(), sourceSha256: sha256(sourcePath)
  };
}

async function waitForRpc(url, child) {
  for (let i = 0; i < 80; i += 1) {
    if (child.exitCode !== null) throw new Error(`Hardhat node exited with ${child.exitCode}`);
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
      if (response.ok) return;
    } catch (_) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Timed out waiting for Phase-10 local JSON-RPC");
}

async function submit(contract, statement, provider) {
  let staticAccepted = true;
  let revertName = null;
  try {
    await contract.execute.staticCall(statement);
  } catch (error) {
    staticAccepted = false;
    try { revertName = contract.interface.parseError(error.data)?.name || null; } catch (_) { revertName = null; }
  }
  let receipt = null;
  let errorText = null;
  try {
    const tx = await contract.execute(statement, { gasLimit: 500000 });
    receipt = await tx.wait();
  } catch (error) {
    receipt = error.receipt || null;
    errorText = String(error.shortMessage || error.message || error).slice(0, 1000);
    if (!receipt && error.transactionHash) receipt = await provider.getTransactionReceipt(error.transactionHash);
  }
  if (!receipt) throw new Error(`Ambiguous transaction outcome: ${errorText}`);
  const accepted = Number(receipt.status) === 1;
  if (accepted !== staticAccepted) throw new Error(`static/receipt disagreement: static=${staticAccepted} receipt=${accepted}`);
  return { accepted, rejected: !accepted, revertName, transactionHash: receipt.hash, gasUsed: receipt.gasUsed.toString(), blockNumber: receipt.blockNumber };
}

function csv(rows, headers) {
  const esc = (value) => { const s = value == null ? "" : String(value); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return `${headers.join(",")}\n${rows.map((row) => headers.map((header) => esc(row[header])).join(",")).join("\n")}\n`;
}

function mean(values) { return values.reduce((a, b) => a + b, 0) / values.length; }

async function main() {
  const configPath = path.resolve(ROOT, arg("--config", "configs/review-phase10-necessity-ablation-v1.json"));
  const config = readJson(configPath);
  const runId = arg("--run-id", config.outputDefaults.runId);
  const outputDir = path.join(ROOT, "evidence", config.outputDefaults.folder, runId);
  const graphFile = path.join(ROOT, config.sourceEvidence.phase8Run, config.sourceEvidence.commitmentGraph);
  if (sha256(graphFile) !== config.sourceEvidence.expectedCommitmentGraphSha256) throw new Error("Pinned Phase-8 graph SHA-256 mismatch");
  const graph = readJson(graphFile);
  if (graph.authorizedModel.architecture !== config.sourceEvidence.requiredArchitecture) throw new Error("Architecture mismatch");
  const parameters = Number(graph.aggregationInput?.liveParameters
    || graph.aggregationInput?.totalParameters || graph.aggregationInput?.parameters || 0);
  if (parameters !== config.sourceEvidence.requiredLiveParameters) throw new Error(`Live-parameter mismatch: ${parameters}`);
  const source = {
    modelHash: graph.authorizedModel.hash,
    actionHash: graph.routing.actionHash,
    acceptedWeightHash: graph.routing.weightHash,
    candidateRoot: graph.routing.candidateRoot,
    providerHash: graph.routing.providerHash,
    baseContextHash: graph.routing.contextHash,
    phase8Binding: graph.routing.binding
  };

  console.log(`CHARON Phase-10 mechanism-necessity ablation preflight for ${runId}`);
  console.log(`  Architecture: intrinsic-four; ${parameters} live parameters`);
  console.log(`  Arms:         CHARON BOUND vs UNBOUND property ablation`);
  console.log(`  Faults:       ${config.faults.length}; ${config.trialsPerFaultPerArm} trials/fault/arm`);
  console.log(`  Controls:     ${config.honestTrialsPerArm} honest trials/arm`);
  console.log(`  Primary:      invalid-state acceptance and rejection rates`);
  console.log(`  Output:       ${outputDir}`);
  if (!has("--run")) { console.log("Preflight passed. No local node was started (add --run)."); return; }
  if (fs.existsSync(path.join(outputDir, "complete.json"))) throw new Error(`Refusing to overwrite ${outputDir}`);
  fs.mkdirSync(outputDir, { recursive: true });

  const artifacts = compileContracts();
  writeJson(path.join(outputDir, "compiler.json"), {
    compilerVersion: artifacts.compilerVersion, sourceSha256: artifacts.sourceSha256,
    boundDeployedBytecodeSha256: artifacts.bound.deployedBytecodeSha256,
    unboundDeployedBytecodeSha256: artifacts.unbound.deployedBytecodeSha256,
    optimizer: { enabled: true, runs: 200 }, viaIR: true
  });
  const nodeLog = fs.openSync(path.join(outputDir, "hardhat-node.log"), "a");
  const hardhatCli = path.join(ROOT, "node_modules", "hardhat", "internal", "cli", "cli.js");
  const appData = path.join(outputDir, ".hardhat-appdata");
  const localAppData = path.join(outputDir, ".hardhat-localappdata");
  fs.mkdirSync(appData, { recursive: true }); fs.mkdirSync(localAppData, { recursive: true });
  const node = spawn(process.execPath, [hardhatCli, "node", "--config", path.join(ROOT, "configs", "review-phase10-hardhat.config.js"), "--hostname", "127.0.0.1", "--port", String(config.chain.rpcPort)], {
    cwd: ROOT, windowsHide: true, stdio: ["ignore", nodeLog, nodeLog], env: { ...process.env, APPDATA: appData, LOCALAPPDATA: localAppData }
  });
  const rpcUrl = `http://127.0.0.1:${config.chain.rpcPort}`;
  try {
    await waitForRpc(rpcUrl, node);
    const provider = new ethers.JsonRpcProvider(rpcUrl);
    const phrase = "test test test test test test test test test test test junk";
    const baseWallet = ethers.HDNodeWallet.fromPhrase(phrase, undefined, "m/44'/60'/0'/0/1").connect(provider);
    const signer = new ethers.NonceManager(baseWallet);
    const Bound = new ethers.ContractFactory(artifacts.bound.abi, artifacts.bound.bytecode, signer);
    const bound = await Bound.deploy(source.modelHash, source.actionHash, source.acceptedWeightHash, source.candidateRoot, source.providerHash);
    await bound.waitForDeployment();
    const Unbound = new ethers.ContractFactory(artifacts.unbound.abi, artifacts.unbound.bytecode, signer);
    const unbound = await Unbound.deploy();
    await unbound.waitForDeployment();
    const deployments = {
      bound: await bound.getAddress(), unbound: await unbound.getAddress(), sender: baseWallet.address,
      boundDeploymentTx: bound.deploymentTransaction().hash, unboundDeploymentTx: unbound.deploymentTransaction().hash,
      chainId: Number((await provider.getNetwork()).chainId), canonicalSource: source
    };
    writeJson(path.join(outputDir, "deployment.json"), deployments);

    const arms = [{ id: "charon_bound", contract: bound }, { id: "control_plane_unbound", contract: unbound }];
    const rows = [];
    for (const arm of arms) {
      for (let trial = 0; trial < config.honestTrialsPerArm; trial += 1) {
        const context = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "string", "uint256"], [source.baseContextHash, `honest:${arm.id}`, trial]));
        const statement = canonicalStatement(source, context);
        const outcome = await submit(arm.contract, statement, provider);
        rows.push({ arm: arm.id, category: "honest_control", fault: "none", trial, expected: "ACCEPTED", outcome: outcome.accepted ? "ACCEPTED" : "REJECTED", ...outcome });
      }
      for (const fault of config.faults) {
        for (let trial = 0; trial < config.trialsPerFaultPerArm; trial += 1) {
          const context = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "string", "uint256"], [source.baseContextHash, `${fault.id}:${arm.id}`, trial]));
          const canonical = canonicalStatement(source, context);
          if (fault.id === "context_replay") {
            const setup = await submit(arm.contract, canonical, provider);
            if (!setup.accepted) throw new Error(`Replay setup was not accepted for ${arm.id}/${trial}`);
            rows.push({ arm: arm.id, category: "replay_setup", fault: fault.id, trial, expected: "ACCEPTED", outcome: "ACCEPTED", ...setup });
          }
          const statement = mutateStatement(canonical, fault.id, trial);
          const outcome = await submit(arm.contract, statement, provider);
          const expected = arm.id === "charon_bound" ? "REJECTED" : "ACCEPTED";
          rows.push({ arm: arm.id, category: "invalid_attempt", fault: fault.id, trial, expected, outcome: outcome.accepted ? "ACCEPTED" : "REJECTED", ...outcome });
        }
        console.log(`  ${arm.id}/${fault.id}: complete`);
      }
    }

    const invalidRows = rows.filter((row) => row.category === "invalid_attempt");
    const honestRows = rows.filter((row) => row.category === "honest_control");
    const summary = [];
    for (const arm of arms) {
      for (const fault of config.faults) {
        const selected = invalidRows.filter((row) => row.arm === arm.id && row.fault === fault.id);
        const accepted = selected.filter((row) => row.accepted).length;
        summary.push({
          arm: arm.id, fault: fault.id, attempts: selected.length, accepted, rejected: selected.length - accepted,
          invalidAcceptanceRate: accepted / selected.length,
          invalidRejectionRate: (selected.length - accepted) / selected.length,
          meanGas: mean(selected.map((row) => Number(row.gasUsed)))
        });
      }
    }
    const overall = arms.map((arm) => {
      const invalid = invalidRows.filter((row) => row.arm === arm.id);
      const honest = honestRows.filter((row) => row.arm === arm.id);
      const acceptedInvalid = invalid.filter((row) => row.accepted).length;
      const acceptedHonest = honest.filter((row) => row.accepted).length;
      return {
        arm: arm.id, invalidAttempts: invalid.length,
        invalidAcceptances: acceptedInvalid, invalidRejections: invalid.length - acceptedInvalid,
        invalidAcceptanceRate: acceptedInvalid / invalid.length,
        invalidRejectionRate: (invalid.length - acceptedInvalid) / invalid.length,
        honestAttempts: honest.length, honestAcceptances: acceptedHonest,
        honestAcceptanceRate: acceptedHonest / honest.length
      };
    });
    const boundOverall = overall.find((row) => row.arm === "charon_bound");
    const unboundOverall = overall.find((row) => row.arm === "control_plane_unbound");
    const allReceiptsUnambiguous = rows.every((row) => row.transactionHash && row.gasUsed && row.outcome === row.expected);
    const pass = boundOverall.invalidAcceptanceRate === config.acceptance.charonBoundInvalidAcceptanceRate
      && boundOverall.invalidRejectionRate === config.acceptance.charonBoundInvalidRejectionRate
      && unboundOverall.invalidAcceptanceRate === config.acceptance.unboundInvalidAcceptanceRate
      && boundOverall.honestAcceptanceRate === config.acceptance.charonBoundHonestAcceptanceRate
      && unboundOverall.honestAcceptanceRate === config.acceptance.unboundHonestAcceptanceRate
      && allReceiptsUnambiguous;
    const mechanismMatrix = config.faults.map((fault) => {
      const boundRow = summary.find((row) => row.arm === "charon_bound" && row.fault === fault.id);
      const unboundRow = summary.find((row) => row.arm === "control_plane_unbound" && row.fault === fault.id);
      return {
        fault: fault.id,
        charonMechanismPresent: true,
        unboundMechanismPresent: false,
        charonInvalidAcceptanceRate: boundRow.invalidAcceptanceRate,
        charonInvalidRejectionRate: boundRow.invalidRejectionRate,
        unboundInvalidAcceptanceRate: unboundRow.invalidAcceptanceRate,
        evidenceSupportsNecessity: boundRow.invalidRejectionRate === 1 && unboundRow.invalidAcceptanceRate === 1
      };
    });
    const gate = {
      schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
      decision: pass ? "PHASE10_CHARON_BINDING_NECESSITY_ABLATION_PASS" : "PHASE10_CHARON_BINDING_NECESSITY_ABLATION_FAIL",
      pass, allReceiptsUnambiguous, overall, mechanismMatrix,
      sourceCommitmentGraphSha256: sha256(graphFile), claimScope: config.claimScope
    };
    const rowHeaders = ["arm", "category", "fault", "trial", "expected", "outcome", "accepted", "rejected", "revertName", "transactionHash", "gasUsed", "blockNumber"];
    const summaryHeaders = ["arm", "fault", "attempts", "accepted", "rejected", "invalidAcceptanceRate", "invalidRejectionRate", "meanGas"];
    fs.writeFileSync(path.join(outputDir, "transactions.csv"), csv(rows, rowHeaders));
    writeJson(path.join(outputDir, "transactions.json"), rows);
    fs.writeFileSync(path.join(outputDir, "fault-summary.csv"), csv(summary, summaryHeaders));
    writeJson(path.join(outputDir, "fault-summary.json"), summary);
    writeJson(path.join(outputDir, "mechanism-matrix.json"), mechanismMatrix);
    writeJson(path.join(outputDir, "gate.json"), gate);
    writeJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId, decision: gate.decision, completedAt: new Date().toISOString() });
    if (!pass) throw new Error(`Phase-10 gate failed: ${JSON.stringify(gate)}`);
    console.log(`Phase-10 necessity-ablation evidence written to ${outputDir}`);
    console.log(`  CHARON BOUND invalid: accepted=${boundOverall.invalidAcceptances}/${boundOverall.invalidAttempts}; rejected=${boundOverall.invalidRejections}/${boundOverall.invalidAttempts}`);
    console.log(`  UNBOUND invalid:      accepted=${unboundOverall.invalidAcceptances}/${unboundOverall.invalidAttempts}; rejected=${unboundOverall.invalidRejections}/${unboundOverall.invalidAttempts}`);
    console.log(`  Honest controls:      BOUND=${boundOverall.honestAcceptances}/${boundOverall.honestAttempts}; UNBOUND=${unboundOverall.honestAcceptances}/${unboundOverall.honestAttempts}`);
    console.log(`  Decision:             ${gate.decision}`);
  } finally {
    node.kill(); fs.closeSync(nodeLog);
  }
}

if (require.main === module) main().catch((error) => { console.error(error.stack || String(error)); process.exitCode = 1; });

module.exports = { computeBinding, canonicalStatement, mutateStatement };
