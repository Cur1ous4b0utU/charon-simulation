"use strict";

const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const path = require("path");

const CIRCUIT_DIR = __dirname;
const DEFAULT_BUILD_DIR = path.join(CIRCUIT_DIR, "..", "build", "zkp");
const DEFAULT_VERIFIER_DIR = path.join(CIRCUIT_DIR, "..", "contracts");
const centeredSources = require("./centered-five-geometric-median-sources");
const CENTERED_PROFILE = centeredSources.loadProfile();
const POT_FILE = path.join(DEFAULT_BUILD_DIR, "pot19_final.ptau");
const PTAU_URL = "https://storage.googleapis.com/zkevm/ptau/powersOfTau28_hez_final_19.ptau";

const CIRCUIT_SPECS = {
    proof: { verifierFile: "Verifier.sol", contractName: "Groth16Verifier" },
    robust_aggregation: {
        verifierFile: "RobustAggregationVerifier.sol",
        contractName: "RobustAggregationVerifier",
    },
    metrics_aggregate: {
        verifierFile: "MetricsAggregateVerifier.sol",
        contractName: "MetricsAggregateVerifier",
    },
    geometric_median_distance: {
        verifierFile: "GeometricMedianDistanceVerifier.sol",
        contractName: "GeometricMedianDistanceVerifier",
    },
    geometric_median_initial: {
        verifierFile: "GeometricMedianInitialVerifier.sol",
        contractName: "GeometricMedianInitialVerifier",
    },
    geometric_median_inverse: {
        verifierFile: "GeometricMedianInverseVerifier.sol",
        contractName: "GeometricMedianInverseVerifier",
    },
    geometric_median_coordinate: {
        verifierFile: "GeometricMedianCoordinateVerifier.sol",
        contractName: "GeometricMedianCoordinateVerifier",
    },
    centered_five_geometric_median_distance: {
        verifierFile: "CenteredFiveGeometricMedianDistanceVerifier.sol",
        contractName: "CenteredFiveGeometricMedianDistanceVerifier",
        profile: "centered-five",
    },
    centered_five_geometric_median_initial: {
        verifierFile: "CenteredFiveGeometricMedianInitialVerifier.sol",
        contractName: "CenteredFiveGeometricMedianInitialVerifier",
        profile: "centered-five",
    },
    centered_five_geometric_median_inverse: {
        verifierFile: "CenteredFiveGeometricMedianInverseVerifier.sol",
        contractName: "CenteredFiveGeometricMedianInverseVerifier",
        profile: "centered-five",
    },
    centered_five_geometric_median_coordinate: {
        verifierFile: "CenteredFiveGeometricMedianCoordinateVerifier.sol",
        contractName: "CenteredFiveGeometricMedianCoordinateVerifier",
        profile: "centered-five",
    },
    // Historical component circuit; not part of the canonical redesign.
    zkml_fedavg: { verifierFile: "ZKMLVerifier.sol", contractName: "ZKMLVerifier" },
};

function selectedCircuits(argv) {
    const index = argv.indexOf("--circuits");
    if (index < 0) return ["proof", "robust_aggregation", "metrics_aggregate"];
    if (!argv[index + 1]) throw new Error("--circuits requires a comma-separated list");
    const selected = argv[index + 1].split(",").map((value) => value.trim()).filter(Boolean);
    for (const name of selected) if (!CIRCUIT_SPECS[name]) throw new Error(`Unknown circuit: ${name}`);
    return selected;
}

function compilationOptions(argv) {
    const remaining = [];
    let buildDir = DEFAULT_BUILD_DIR;
    let verifierDir = DEFAULT_VERIFIER_DIR;
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === "--out-dir") {
            if (!argv[index + 1]) throw new Error("--out-dir requires a directory");
            buildDir = path.resolve(CIRCUIT_DIR, "..", argv[++index]);
        } else if (arg === "--verifier-dir") {
            if (!argv[index + 1]) throw new Error("--verifier-dir requires a directory");
            verifierDir = path.resolve(CIRCUIT_DIR, "..", argv[++index]);
        } else {
            remaining.push(arg);
        }
    }
    const root = path.resolve(CIRCUIT_DIR, "..");
    for (const [label, directory] of [["out", buildDir], ["verifier", verifierDir]]) {
        if (path.relative(root, directory).startsWith("..")) {
            throw new Error(`--${label}-dir must remain inside the repository`);
        }
    }
    return { buildDir, verifierDir, circuitArgs: remaining };
}

function run(program, args) {
    console.log(`> ${program} ${args.map((arg) => JSON.stringify(arg)).join(" ")}`);
    if (program === "snarkjs") {
        const cli = path.join(CIRCUIT_DIR, "..", "node_modules", "snarkjs", "build", "cli.cjs");
        execFileSync(process.execPath, [cli, ...args], { cwd: CIRCUIT_DIR, stdio: "inherit" });
        return;
    }
    execFileSync(program, args, { cwd: CIRCUIT_DIR, stdio: "inherit" });
}

function sha256File(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

async function readR1csMetadata(file) {
    const { readBinFile } = await import("@iden3/binfileutils");
    const { readR1csHeader } = await import("r1csfile");
    const { fd, sections } = await readBinFile(file, "r1cs", 1, 1 << 22, 1 << 24);
    try {
        const header = await readR1csHeader(fd, sections, true);
        const metadata = {
            curve: header.curve?.name ?? "bn128",
            constraints: header.nConstraints,
            wires: header.nVars,
            publicInputs: header.nPubInputs,
            privateInputs: header.nPrvInputs,
            publicOutputs: header.nOutputs,
        };
        if (header.curve?.terminate) await header.curve.terminate();
        return metadata;
    } finally {
        await fd.close();
    }
}

async function ensurePtau() {
    if (fs.existsSync(POT_FILE)) return;
    console.log("Downloading Powers of Tau 19 (~530 MB)...");
    await new Promise((resolve, reject) => {
        const file = fs.createWriteStream(POT_FILE);
        https.get(PTAU_URL, (response) => {
            if (response.statusCode !== 200) {
                reject(new Error(`Powers of Tau download returned HTTP ${response.statusCode}`));
                return;
            }
            response.pipe(file);
            file.on("finish", () => file.close(resolve));
        }).on("error", (error) => {
            fs.rm(POT_FILE, { force: true }, () => reject(error));
        });
    });
}

async function main() {
    const options = compilationOptions(process.argv.slice(2));
    const circuits = selectedCircuits(options.circuitArgs);
    const buildDir = options.buildDir;
    const verifierDir = options.verifierDir;
    const centeredGeneratedDir = path.join(buildDir, "generated-circuits");
    fs.mkdirSync(buildDir, { recursive: true });
    fs.mkdirSync(verifierDir, { recursive: true });
    if (circuits.some((circuit) => CIRCUIT_SPECS[circuit].profile === "centered-five")) {
        centeredSources.materializeSources(centeredGeneratedDir, CENTERED_PROFILE);
    }
    await ensurePtau();

    console.log(`Compiling canonical circuits: ${circuits.join(", ")}`);
    for (const circuit of circuits) {
        const spec = CIRCUIT_SPECS[circuit];
        const isCentered = spec.profile === "centered-five";
        const source = isCentered
            ? path.join(centeredGeneratedDir, `${circuit}.circom`)
            : path.join(CIRCUIT_DIR, `${circuit}.circom`);
        const r1cs = path.join(buildDir, `${circuit}.r1cs`);
        const initialZkey = path.join(buildDir, `${circuit}_0000.zkey`);
        const finalZkey = path.join(buildDir, `${circuit}_final.zkey`);
        const verifier = path.join(verifierDir, spec.verifierFile);

        run("circom", [
            source, "--r1cs", "--wasm", "--sym",
            "-o", buildDir, "-l", path.join(CIRCUIT_DIR, "..", "node_modules"),
            "-l", CIRCUIT_DIR,
        ]);
        run("snarkjs", ["groth16", "setup", r1cs, POT_FILE, initialZkey]);

        // Secret phase-2 entropy is intentionally not persisted.
        const entropy = crypto.randomBytes(32).toString("hex");
        run("snarkjs", [
            "zkey", "contribute", initialZkey, finalZkey,
            "--name=Charon canonical circuit contribution", `-e=${entropy}`,
        ]);
        run("snarkjs", [
            "zkey", "export", "verificationkey", finalZkey,
            path.join(buildDir, `${circuit}_vkey.json`),
        ]);
        run("snarkjs", ["zkey", "export", "solidityverifier", finalZkey, verifier]);

        let solidity = fs.readFileSync(verifier, "utf8");
        solidity = solidity.replace(/contract Groth16Verifier/g, `contract ${spec.contractName}`);
        fs.writeFileSync(verifier, solidity);
        fs.rmSync(initialZkey, { force: true });
        const geometricCommon = path.join(CIRCUIT_DIR, "geometric_median_common.circom");
        const wasm = path.join(buildDir, `${circuit}_js`, `${circuit}.wasm`);
        const vkey = path.join(buildDir, `${circuit}_vkey.json`);
        const artifactFiles = { r1cs, wasm, zkey: finalZkey, vkey, verifier };
        const r1csMetadata = await readR1csMetadata(r1cs);
        const manifest = {
            schemaVersion: 1,
            circuit,
            source: path.relative(path.join(CIRCUIT_DIR, ".."), source).replace(/\\/g, "/"),
            sourceSha256: sha256File(source),
            ...((circuit.startsWith("geometric_median_") || isCentered) ? {
                sourceDependencies: [{
                    path: path.relative(path.join(CIRCUIT_DIR, ".."), geometricCommon).replace(/\\/g, "/"),
                    sha256: sha256File(geometricCommon),
                }, ...(isCentered ? [{
                    path: path.relative(path.join(CIRCUIT_DIR, ".."), centeredSources.PROFILE_PATH).replace(/\\/g, "/"),
                    sha256: sha256File(centeredSources.PROFILE_PATH),
                }, {
                    path: `circuits/geometric_median_${circuit.replace("centered_five_geometric_median_", "")}.circom`,
                    sha256: sha256File(path.join(CIRCUIT_DIR, `geometric_median_${circuit.replace("centered_five_geometric_median_", "")}.circom`)),
                }] : [])],
            } : {}),
            provingSystem: "Groth16",
            r1cs: r1csMetadata,
            ...(circuit === "robust_aggregation" ? {
                protocolVersion: "2.0.0-pre-final-lock",
                modelSize: 5509,
                modelTreeDepth: 13,
            } : {}),
            ...((circuit.startsWith("geometric_median_") || isCentered) ? {
                profileId: isCentered ? CENTERED_PROFILE.profileId : "historical-geometric-median-fraud-proof-v1",
                protocolVersion: isCentered ? CENTERED_PROFILE.protocolVersion : "2.9.4-fixed-point-deployment-profile",
                aggregation: "optimistic_fixed_point_geometric_median",
                numWorkers: isCentered ? CENTERED_PROFILE.numWorkers : 30,
                modelSize: isCentered ? CENTERED_PROFILE.jointVector.modelSize : 62218,
                jointVector: isCentered ? CENTERED_PROFILE.jointVector : undefined,
                blockSize: isCentered ? CENTERED_PROFILE.blockSize : 16,
                numBlocks: isCentered ? CENTERED_PROFILE.numBlocks : 3889,
                modelTreeDepth: isCentered ? CENTERED_PROFILE.modelTreeDepth : 16,
                traceTreeDepth: isCentered ? CENTERED_PROFILE.traceTreeDepth : 12,
                iterations: isCentered ? CENTERED_PROFILE.iterations : 10,
                fixedPoint: {
                    encodedBits: 32,
                    signedOffset: "2147483648",
                    inverseDistanceScale: "18446744073709551616",
                },
                claimScope: "challengeable fixed-point trace under data availability; not a monolithic proof of the JavaScript float64 aggregation",
            } : {}),
            artifacts: Object.fromEntries(Object.entries(artifactFiles).map(([name, file]) => [name, {
                path: path.relative(path.join(CIRCUIT_DIR, ".."), file).replace(/\\/g, "/"),
                sha256: sha256File(file),
            }])),
        };
        fs.writeFileSync(path.join(buildDir, `${circuit}_artifact_manifest.json`), JSON.stringify(manifest, null, 2));
        console.log(`Completed ${circuit} -> ${spec.contractName}`);
    }
}

main().catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
});
