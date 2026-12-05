"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { JsonRpcProvider, Wallet, Contract, ContractFactory, keccak256, toUtf8Bytes, encodeBytes32String } = require("ethers");
require("dotenv").config({ path: path.join(__dirname, ".env.demo"), quiet: true });

const demoRoot = __dirname;
const projectRoot = path.resolve(__dirname, "..");
const artifactPath = path.join(projectRoot, "artifacts", "contracts", "CharonDemoLifecycle.sol", "CharonDemoLifecycle.json");
const port = Number(process.env.CHARON_DEMO_PORT || 4173);
const localRpcUrl = process.env.CHARON_DEMO_LOCAL_RPC || "http://127.0.0.1:8545";
const localRpcPort = new URL(localRpcUrl).port || "8545";
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" };

let localNode = null;
let localRuntime = null;
let localRuntimePromise = null;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

function readBody(request, limit = 32_768) {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.on("data", chunk => {
      raw += chunk;
      if (raw.length > limit) reject(new Error("Request body is too large"));
    });
    request.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error("Invalid JSON body")); }
    });
    request.on("error", reject);
  });
}

async function rpcReady(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 700);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      signal: controller.signal,
    });
    const payload = await response.json();
    return Boolean(payload.result);
  } catch { return false; } finally { clearTimeout(timeout); }
}

async function waitForRpc(url, attempts = 35) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await rpcReady(url)) return;
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  throw new Error(`Local Hardhat RPC did not become ready at ${url}`);
}

function startLocalNode() {
  const hardhatCli = require.resolve("hardhat/internal/cli/cli.js", { paths: [projectRoot] });
  const hardhatAppData = path.resolve(projectRoot, "..", "tmp", "hardhat-appdata");
  const hardhatLocalData = path.resolve(projectRoot, "..", "tmp", "hardhat-localappdata");
  fs.mkdirSync(hardhatAppData, { recursive: true });
  fs.mkdirSync(hardhatLocalData, { recursive: true });
  localNode = spawn(process.execPath, [hardhatCli, "node", "--hostname", "127.0.0.1", "--port", localRpcPort], {
    cwd: projectRoot,
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, APPDATA: hardhatAppData, LOCALAPPDATA: hardhatLocalData,
      BASE_SEPOLIA_RPC_URL: process.env.BASE_SEPOLIA_RPC_URL || localRpcUrl },
  });
  localNode.stderr.on("data", chunk => process.stderr.write(`[hardhat] ${chunk}`));
  localNode.on("exit", () => { localNode = null; localRuntime = null; localRuntimePromise = null; });
}

function readArtifact() {
  if (!fs.existsSync(artifactPath)) require("./compile-contract");
  if (!fs.existsSync(artifactPath)) throw new Error("Demo contract artifact could not be generated");
  return JSON.parse(fs.readFileSync(artifactPath, "utf8"));
}

async function ensureLocalRuntime() {
  if (localRuntime) return localRuntime;
  if (localRuntimePromise) return localRuntimePromise;
  localRuntimePromise = (async () => {
    if (!(await rpcReady(localRpcUrl))) { startLocalNode(); await waitForRpc(localRpcUrl); }
    const provider = new JsonRpcProvider(localRpcUrl, undefined, { staticNetwork: true });
    const signer = await provider.getSigner(0);
    const artifact = readArtifact();
    const factory = new ContractFactory(artifact.abi, artifact.bytecode, signer);
    const contract = await factory.deploy();
    const deployment = await contract.deploymentTransaction().wait();
    localRuntime = {
      mode: "local", provider, signer, contract,
      contractAddress: await contract.getAddress(),
      chainId: Number((await provider.getNetwork()).chainId),
      deploymentTx: deployment.hash, explorerUrl: null,
    };
    return localRuntime;
  })();
  try { return await localRuntimePromise; } catch (error) { localRuntimePromise = null; throw error; }
}

function testnetConfig() {
  return {
    rpcUrl: process.env.CHARON_TESTNET_RPC_URL || "",
    privateKey: process.env.CHARON_TESTNET_PRIVATE_KEY || "",
    contractAddress: process.env.CHARON_TESTNET_DEMO_CONTRACT || "",
    chainLabel: process.env.CHARON_TESTNET_CHAIN_LABEL || "Base Sepolia",
    explorerUrl: (process.env.CHARON_TESTNET_EXPLORER_URL || "https://sepolia.basescan.org").replace(/\/$/, ""),
  };
}

async function getTestnetRuntime() {
  const config = testnetConfig();
  if (!config.rpcUrl || !config.privateKey || !config.contractAddress) throw new Error("Public testnet is not configured on the server");
  const artifact = readArtifact();
  const provider = new JsonRpcProvider(config.rpcUrl);
  const signer = new Wallet(config.privateKey, provider);
  if (await provider.getCode(config.contractAddress) === "0x") throw new Error("No demo lifecycle contract exists at the configured testnet address");
  return {
    mode: "testnet", provider, signer,
    contract: new Contract(config.contractAddress, artifact.abi, signer),
    contractAddress: config.contractAddress,
    chainId: Number((await provider.getNetwork()).chainId),
    deploymentTx: null, chainLabel: config.chainLabel, explorerUrl: config.explorerUrl,
  };
}

function normalizeTransactionRequest(input) {
  const source = String(input.source || "").trim();
  const destination = String(input.destination || "").trim();
  const provider = String(input.provider || "").trim();
  const payload = String(input.payload || "").trim();
  const weights = Array.isArray(input.weights) ? input.weights.map(Number) : [];
  if (!source || !destination || source === destination) throw new Error("Choose two different chains");
  if (!/^[A-Za-z0-9 _-]{1,31}$/.test(source) || !/^[A-Za-z0-9 _-]{1,31}$/.test(destination)) throw new Error("Invalid chain label");
  if (!/^[A-Za-z0-9 _-]{1,31}$/.test(provider)) throw new Error("Invalid provider label");
  if (!payload || payload.length > 280) throw new Error("Payload must contain 1–280 characters");
  if (weights.length !== 5 || !weights.every(Number.isFinite)) throw new Error("Five finite MAUT weights are required");
  const weightsBps = weights.map(value => Math.round(value * 100));
  weightsBps[4] += 10_000 - weightsBps.reduce((sum, value) => sum + value, 0);
  if (weightsBps.some(value => value < 1_200 || value > 3_800) || weightsBps.reduce((a, b) => a + b, 0) !== 10_000) {
    throw new Error("Accepted MAUT weights must sum to 100 and remain within [12,38]");
  }
  return { source, destination, provider, payload, weightsBps };
}

function receiptView(label, receipt, explorerUrl) {
  return {
    label, hash: receipt.hash, blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed.toString(), status: receipt.status === 1 ? "confirmed" : "failed",
    url: explorerUrl ? `${explorerUrl}/tx/${receipt.hash}` : null,
  };
}

async function executeLifecycle(runtime, input) {
  const normalized = normalizeTransactionRequest(input);
  const nonce = `${Date.now()}:${Math.random()}:${await runtime.signer.getAddress()}`;
  const routeId = keccak256(toUtf8Bytes(`${normalized.source}|${normalized.destination}|${normalized.payload}|${nonce}`));
  const payloadHash = keccak256(toUtf8Bytes(normalized.payload));
  const receiptHash = keccak256(toUtf8Bytes(`ack:${routeId}:${normalized.provider}`));
  const sourceChain = encodeBytes32String(normalized.source);
  const destinationChain = encodeBytes32String(normalized.destination);
  const providerId = encodeBytes32String(normalized.provider);

  const submitted = await (await runtime.contract.submitRoute(routeId, sourceChain, destinationChain, providerId, payloadHash, normalized.weightsBps)).wait();
  const finalized = await (await runtime.contract.finalizeRoute(routeId)).wait();
  const acknowledged = await (await runtime.contract.acknowledgeRoute(routeId, receiptHash)).wait();
  const stored = await runtime.contract.getRoute(routeId);
  return {
    mode: runtime.mode, chainId: runtime.chainId, chainLabel: runtime.chainLabel || "Hardhat local",
    contractAddress: runtime.contractAddress, routeId, payloadHash, receiptHash,
    finalStatus: Number(stored.status) === 3 ? "ACKNOWLEDGED" : `STATUS_${stored.status}`,
    weightsBps: normalized.weightsBps,
    transactions: [
      receiptView("PROPOSED", submitted, runtime.explorerUrl),
      receiptView("FINALIZED", finalized, runtime.explorerUrl),
      receiptView("ACKNOWLEDGED", acknowledged, runtime.explorerUrl),
    ],
  };
}

async function handleApi(request, response, pathname) {
  if (request.method === "GET" && pathname === "/api/status") {
    const config = testnetConfig();
    try {
      const local = await ensureLocalRuntime();
      json(response, 200, {
        local: { ready: true, chainId: local.chainId, contractAddress: local.contractAddress, deploymentTx: local.deploymentTx },
        testnet: { configured: Boolean(config.rpcUrl && config.privateKey && config.contractAddress), chainLabel: config.chainLabel, contractAddress: config.contractAddress || null },
      });
    } catch (error) {
      json(response, 503, { local: { ready: false, error: error.message }, testnet: { configured: false } });
    }
    return;
  }
  if (request.method === "POST" && pathname === "/api/transaction") {
    try {
      const input = await readBody(request);
      const runtime = input.mode === "testnet" ? await getTestnetRuntime() : await ensureLocalRuntime();
      json(response, 200, await executeLifecycle(runtime, input));
    } catch (error) { json(response, 400, { error: error.message }); }
    return;
  }
  json(response, 404, { error: "Unknown API route" });
}

const server = http.createServer(async (request, response) => {
  const pathname = new URL(request.url, `http://${request.headers.host || "localhost"}`).pathname;
  if (pathname.startsWith("/api/")) { await handleApi(request, response, pathname); return; }
  const requestPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.resolve(demoRoot, `.${requestPath}`);
  if (!filePath.startsWith(demoRoot)) { response.writeHead(403).end("Forbidden"); return; }
  fs.readFile(filePath, (error, body) => {
    if (error) { response.writeHead(404).end("Not found"); return; }
    response.writeHead(200, { "Content-Type": types[path.extname(filePath)] || "application/octet-stream", "Cache-Control": "no-store" });
    response.end(body);
  });
});

server.listen(port, "127.0.0.1", () => {
  process.stdout.write(`CHARON demo: http://127.0.0.1:${port}\n`);
  ensureLocalRuntime().then(runtime => process.stdout.write(`Local lifecycle contract: ${runtime.contractAddress}\n`))
    .catch(error => process.stderr.write(`Local transaction mode unavailable: ${error.message}\n`));
});

function shutdown() {
  if (localNode && !localNode.killed) localNode.kill();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
