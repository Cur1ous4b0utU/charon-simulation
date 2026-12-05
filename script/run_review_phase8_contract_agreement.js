"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const runtime = path.join(ROOT, ".run", "hardhat-vdf-development", "AppData");
process.env.APPDATA = path.join(runtime, "Roaming");
process.env.LOCALAPPDATA = path.join(runtime, "Local");
fs.mkdirSync(process.env.APPDATA, { recursive: true });
fs.mkdirSync(process.env.LOCALAPPDATA, { recursive: true });

const argv = process.argv.slice(2);
const valueOf = flag => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
const run = argv.includes("--run");
const protocolVersion = valueOf("--protocol-version") || "review-phase8-intrinsic-four-optimistic-verification-v1";
const outputDir = path.resolve(ROOT, valueOf("--output-dir") ||
    "evidence/review-phase8-optimistic-verification/intrinsic-four-optimistic-verification-audit-01");
function atomicJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temporary, file);
}

async function main() {
    console.log("CHARON Phase-8 Solidity int256 agreement preflight");
    console.log(`  Output: ${outputDir}`);
    if (!run) { console.log("Preflight passed. No local contract was deployed (add --run)."); return; }
    const hre = require("hardhat");
    await hre.run("compile");
    const Factory = await hre.ethers.getContractFactory("ReviewPhase8SignedInt64Harness");
    const harness = await Factory.deploy(); await harness.waitForDeployment();
    const vectors = [[5n, 2n], [-5n, 2n], [7n, 4n], [-7n, 4n], [11n, 3n], [-11n, 3n],
        [0n, 19n], [(1n << 63n) - 1n, 1n], [-(1n << 63n), 1n]];
    const rows = [];
    for (const [numerator, divisor] of vectors) {
        const result = await harness.divideAndRound(numerator, divisor);
        rows.push({ numerator: numerator.toString(), divisor: divisor.toString(),
            quotient: result.quotient.toString(), remainder: result.remainder.toString(),
            rounded: result.rounded.toString(), roundedField: result.roundedField.toString() });
    }
    let overflowRejected = false; let nonCanonicalRejected = false;
    try { await harness.encode(1n << 63n); } catch { overflowRejected = true; }
    try { await harness.decode(1n << 63n); } catch { nonCanonicalRejected = true; }
    if (!overflowRejected || !nonCanonicalRejected) throw new Error("Solidity harness did not reject invalid input");
    const artifact = await hre.artifacts.readArtifact("ReviewPhase8SignedInt64Harness");
    atomicJson(path.join(outputDir, "contract-agreement.json"), {
        schemaVersion: 1, protocolVersion,
        chainId: Number((await hre.ethers.provider.getNetwork()).chainId),
        runtimeBytecodeSha256: crypto.createHash("sha256").update(Buffer.from(artifact.deployedBytecode.slice(2), "hex")).digest("hex"),
        vectorCount: rows.length, overflowRejected, nonCanonicalRejected, rows,
    });
    console.log(`Contract agreement written: ${path.join(outputDir, "contract-agreement.json")}`);
}

main().then(() => process.exit(0)).catch(error => { console.error(error.stack || error); process.exit(1); });
