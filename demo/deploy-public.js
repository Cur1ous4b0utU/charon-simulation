"use strict";

const fs = require("fs");
const path = require("path");
const { JsonRpcProvider, Wallet, ContractFactory } = require("ethers");
require("dotenv").config({ path: path.join(__dirname, ".env.demo"), quiet: true });

async function main() {
  const rpcUrl = process.env.CHARON_TESTNET_RPC_URL;
  const privateKey = process.env.CHARON_TESTNET_PRIVATE_KEY;
  if (!rpcUrl || !privateKey) throw new Error("Set CHARON_TESTNET_RPC_URL and CHARON_TESTNET_PRIVATE_KEY first");
  const artifactPath = path.resolve(__dirname, "..", "artifacts", "contracts", "CharonDemoLifecycle.sol", "CharonDemoLifecycle.json");
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  const provider = new JsonRpcProvider(rpcUrl);
  const wallet = new Wallet(privateKey, provider);
  const contract = await new ContractFactory(artifact.abi, artifact.bytecode, wallet).deploy();
  const receipt = await contract.deploymentTransaction().wait();
  process.stdout.write(`CHARON_TESTNET_DEMO_CONTRACT=${await contract.getAddress()}\n`);
  process.stdout.write(`deployment_tx=${receipt.hash}\n`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
