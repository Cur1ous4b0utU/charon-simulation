"use strict";

const fs = require("fs");
const path = require("path");
const solc = require("solc");

const projectRoot = path.resolve(__dirname, "..");
const sourceName = "contracts/CharonDemoLifecycle.sol";
const sourcePath = path.join(projectRoot, sourceName);
const input = {
  language: "Solidity",
  sources: { [sourceName]: { content: fs.readFileSync(sourcePath, "utf8") } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode", "evm.deployedBytecode"] } },
  },
};
const output = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (output.errors || []).filter(item => item.severity === "error");
if (errors.length) throw new Error(errors.map(item => item.formattedMessage).join("\n"));
const compiled = output.contracts[sourceName].CharonDemoLifecycle;
const artifact = {
  _format: "hh-sol-artifact-1",
  contractName: "CharonDemoLifecycle",
  sourceName,
  abi: compiled.abi,
  bytecode: `0x${compiled.evm.bytecode.object}`,
  deployedBytecode: `0x${compiled.evm.deployedBytecode.object}`,
  linkReferences: {},
  deployedLinkReferences: {},
};
const outputDir = path.join(projectRoot, "artifacts", "contracts", "CharonDemoLifecycle.sol");
fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(path.join(outputDir, "CharonDemoLifecycle.json"), `${JSON.stringify(artifact, null, 2)}\n`);
process.stdout.write(`Compiled ${sourceName} with ${solc.version()}\n`);
