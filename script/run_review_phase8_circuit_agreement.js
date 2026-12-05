"use strict";

const { spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
    circuitSemanticsVector,
} = require("./lib/review-phase8-signed-arithmetic");

const ROOT = path.resolve(__dirname, "..");
const argv = process.argv.slice(2);
const valueOf = flag => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
const run = argv.includes("--run");
const protocolVersion = valueOf("--protocol-version") || "review-phase8-intrinsic-four-optimistic-verification-v1";
const outputDir = path.resolve(ROOT, valueOf("--output-dir") ||
    "evidence/review-phase8-optimistic-verification/intrinsic-four-optimistic-verification-audit-01");

function sha256(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function atomicJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temporary, file);
}

async function main() {
    const source = path.join(ROOT, "circuits", "review_phase8_signed_arithmetic.circom");
    console.log("CHARON Phase-8 signed arithmetic circuit agreement preflight");
    console.log(`  Circuit: ${source}`);
    console.log(`  Output:  ${outputDir}`);
    if (!run) { console.log("Preflight passed. No circuit was compiled (add --run)."); return; }
    const build = path.join(outputDir, "circuit-build");
    fs.mkdirSync(build, { recursive: true });
    const result = spawnSync("circom", [source, "--r1cs", "--wasm", "--sym", "-o", build,
        "-l", path.join(ROOT, "node_modules"), "-l", ROOT], { cwd: ROOT, encoding: "utf8" });
    if (result.status !== 0) throw new Error(`Circom compilation failed\n${result.stdout}\n${result.stderr}`);
    const stem = "review_phase8_signed_arithmetic";
    const wasmFile = path.join(build, `${stem}_js`, `${stem}.wasm`);
    const calculatorFile = path.join(build, `${stem}_js`, "witness_calculator.js");
    const calculatorBuilder = require(calculatorFile);
    const calculator = await calculatorBuilder(fs.readFileSync(wasmFile));
    const vectors = [[5n, 2n], [-5n, 2n], [7n, 4n], [-7n, 4n], [11n, 3n], [-11n, 3n],
        [0n, 19n], [(1n << 63n) - 1n, 1n], [-(1n << 63n), 1n]];
    const rows = [];
    for (const [numerator, divisor] of vectors) {
        const inputs = circuitSemanticsVector(numerator, divisor);
        await calculator.calculateWitness(Object.fromEntries(Object.entries(inputs)
            .filter(([key]) => !["quotient", "remainder", "rounded"].includes(key))
            .map(([key, value]) => [key, value.toString()])), true);
        rows.push({ numerator: numerator.toString(), divisor: divisor.toString(),
            quotient: inputs.quotient.toString(), remainder: inputs.remainder.toString(),
            rounded: inputs.rounded.toString(), roundedField: inputs.roundedField.toString() });
    }
    let invalidWitnessRejected = false;
    const invalid = circuitSemanticsVector(5n, 2n);
    invalid.roundIncrement = 0n;
    try {
        await calculator.calculateWitness(Object.fromEntries(Object.entries(invalid)
            .filter(([key]) => !["quotient", "remainder", "rounded"].includes(key))
            .map(([key, value]) => [key, value.toString()])), true);
    } catch { invalidWitnessRejected = true; }
    if (!invalidWitnessRejected) throw new Error("Circuit accepted an invalid round increment");
    const evidence = { schemaVersion: 1,
        protocolVersion,
        sourceSha256: sha256(source), r1csSha256: sha256(path.join(build, `${stem}.r1cs`)),
        wasmSha256: sha256(wasmFile), vectorCount: rows.length, invalidWitnessRejected, rows };
    atomicJson(path.join(outputDir, "circuit-agreement.json"), evidence);
    console.log(`Circuit agreement written: ${path.join(outputDir, "circuit-agreement.json")}`);
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
