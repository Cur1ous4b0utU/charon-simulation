"use strict";

// Builds the three architecture-specific deployment artifacts without asking
// Hardhat to download a compiler.  The generic Hyperlane/attested artifacts
// remain the already-built canonical contracts in artifacts/contracts/.
const fs = require("fs");
const path = require("path");
const solc = require("solc");

const ROOT = path.resolve(__dirname, "..");
const CONTRACTS = [
    ["IntrinsicFourTrustVerifierV1.sol", "IntrinsicFourTrustVerifierV1"],
    ["IntrinsicFourTrustRegistryV1.sol", "IntrinsicFourTrustRegistryV1"],
    ["IntrinsicFourCandidateRouterV1.sol", "IntrinsicFourCandidateRouterV1"],
];

function fail(message) {
    throw new Error(message);
}

function sourceName(file) {
    return `contracts/${file}`;
}

function importSource(importPath) {
    const normalized = path.normalize(importPath).replace(/^([.][.][\\/])+/, "");
    const candidate = path.resolve(ROOT, "contracts", normalized);
    if (!candidate.startsWith(path.resolve(ROOT, "contracts") + path.sep) || !fs.existsSync(candidate)) {
        return { error: `Unsupported import: ${importPath}` };
    }
    return { contents: fs.readFileSync(candidate, "utf8") };
}

function artifact(source, name, compiled) {
    return {
        _format: "hh-sol-artifact-1",
        contractName: name,
        sourceName: source,
        abi: compiled.abi,
        bytecode: `0x${compiled.evm.bytecode.object}`,
        deployedBytecode: `0x${compiled.evm.deployedBytecode.object}`,
        linkReferences: compiled.evm.bytecode.linkReferences,
        deployedLinkReferences: compiled.evm.deployedBytecode.linkReferences,
    };
}

function main() {
    const unexpected = process.argv.slice(2).filter(value => value !== "--run");
    if (unexpected.length) fail(`Unknown argument(s): ${unexpected.join(", ")}`);
    const sources = Object.fromEntries(CONTRACTS.map(([file]) => {
        const source = sourceName(file);
        return [source, { content: fs.readFileSync(path.join(ROOT, source), "utf8") }];
    }));
    const result = JSON.parse(solc.compile(JSON.stringify({
        language: "Solidity",
        sources,
        settings: {
            viaIR: true,
            optimizer: { enabled: true, runs: 200 },
            outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object", "evm.bytecode.linkReferences", "evm.deployedBytecode.linkReferences"] } },
        },
    }), { import: importSource }));
    const errors = (result.errors || []).filter(entry => entry.severity === "error");
    if (errors.length) fail(errors.map(entry => entry.formattedMessage).join("\n"));
    for (const [file, name] of CONTRACTS) {
        const source = sourceName(file);
        const compiled = result.contracts?.[source]?.[name];
        if (!compiled?.evm?.bytecode?.object) fail(`Missing deployable output for ${name}`);
        const target = path.join(ROOT, "artifacts", "contracts", file, `${name}.json`);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, JSON.stringify(artifact(source, name, compiled), null, 2) + "\n");
        console.log(`Wrote ${path.relative(ROOT, target).replace(/\\\\/g, "/")}`);
    }
    console.log(`Intrinsic-four public artifacts compiled with solc ${solc.version()}`);
}

main();
