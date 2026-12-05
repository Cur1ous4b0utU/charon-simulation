"use strict";

const fs = require("fs");
const path = require("path");
const solc = require("solc");

const ROOT = path.resolve(__dirname, "..");
const GENERATED = path.join(ROOT, "contracts", "generated", "geometric_median_distance_anchor_v2");
const OUTPUT = path.join(ROOT, "build", "zkp", "geometric_median_distance_anchor_v2", "contract-artifacts");
const CONTRACTS = [
    [path.join(GENERATED, "GeometricMedianInitialVerifier.sol"), "GeometricMedianInitialVerifier"],
    [path.join(GENERATED, "GeometricMedianDistanceVerifier.sol"), "GeometricMedianDistanceVerifier"],
    [path.join(GENERATED, "GeometricMedianInverseVerifier.sol"), "GeometricMedianInverseVerifier"],
    [path.join(GENERATED, "GeometricMedianCoordinateVerifier.sol"), "GeometricMedianCoordinateVerifier"],
    [path.join(ROOT, "contracts", "GeometricMedianFraudProofRegistry.sol"), "GeometricMedianFraudProofRegistry"],
];

function artifact(sourceName, contractName, compiled) {
    return {
        _format: "hh-sol-artifact-1",
        contractName,
        sourceName,
        abi: compiled.abi,
        bytecode: `0x${compiled.evm.bytecode.object}`,
        deployedBytecode: `0x${compiled.evm.deployedBytecode.object}`,
        linkReferences: compiled.evm.bytecode.linkReferences,
        deployedLinkReferences: compiled.evm.deployedBytecode.linkReferences,
    };
}

function main() {
    const unexpected = process.argv.slice(2).filter(value => value !== "--run");
    if (unexpected.length) throw new Error(`Unknown argument(s): ${unexpected.join(", ")}`);
    const sources = {};
    for (const [file] of CONTRACTS) {
        const sourceName = path.relative(ROOT, file).replace(/\\/g, "/");
        sources[sourceName] = { content: fs.readFileSync(file, "utf8") };
    }
    const output = JSON.parse(solc.compile(JSON.stringify({
        language: "Solidity",
        sources,
        settings: {
            viaIR: true,
            optimizer: { enabled: true, runs: 200 },
            outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object", "evm.bytecode.linkReferences", "evm.deployedBytecode.linkReferences"] } },
        },
    })));
    const errors = (output.errors || []).filter(entry => entry.severity === "error");
    if (errors.length) throw new Error(errors.map(entry => entry.formattedMessage).join("\n"));
    fs.mkdirSync(OUTPUT, { recursive: true });
    for (const [file, contractName] of CONTRACTS) {
        const sourceName = path.relative(ROOT, file).replace(/\\/g, "/");
        const compiled = output.contracts?.[sourceName]?.[contractName];
        if (!compiled?.evm?.bytecode?.object) throw new Error(`Missing deployable output for ${contractName}`);
        const target = path.join(OUTPUT, `${contractName}.json`);
        fs.writeFileSync(target, JSON.stringify(artifact(sourceName, contractName, compiled), null, 2) + "\n");
        console.log(`Wrote ${path.relative(ROOT, target).replace(/\\/g, "/")}`);
    }
    console.log(`Anchor-v2 contracts compiled with solc ${solc.version()}`);
}

main();
