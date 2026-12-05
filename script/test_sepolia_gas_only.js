/**
 * ================================================================
 *  Isolated Sepolia Testnet Gas Cost Measurement
 * ================================================================
 *
 * PURPOSE (Reviewer Response — Environment Tách Biệt):
 *   This script measures REAL on-chain gas costs by calling verifier
 *   contracts deployed on Ethereum/Base Sepolia testnet.
 *
 *   It is COMPLETELY SEPARATE from the Hardhat local simulation.
 *   The gas numbers from this script are used in the paper's
 *   "Smart Contract Verification Cost" table.
 *
 * CONTRACTS TESTED:
 *   1. Groth16Verifier    — Batch message proof verification (~200K gas)
 *   2. WesolowskiVDF      — Proof of Data verification (~50K gas)
 *   3. MetricsVerifier    — ZK-TLS metrics proof verification (~200K gas)
 *   4. ZKMLVerifier       — Proof of Training verification (if deployed)
 *
 * METHODOLOGY:
 *   Each contract's verify function is called with valid/dummy inputs.
 *   The transaction receipt's gasUsed field is recorded.
 *   All measurements are taken on Sepolia testnet (not Hardhat local).
 *
 * USAGE:
 *   npx hardhat run script/test_sepolia_gas_only.js --network baseSepolia
 *
 * OUTPUT:
 *   metrics/sepolia_gas_report.csv
 *   Console table with gas costs per component
 *
 * NOTE FOR PAPER:
 *   "Smart contract verification costs were measured on Ethereum Sepolia
 *    testnet (chain ID 11155111) and Base Sepolia testnet (chain ID 84532)
 *    using deployed contracts. All gas figures represent actual EVM execution
 *    costs, not Hardhat simulation estimates."
 */
const hre = require("hardhat");
const fs = require("fs");
const path = require("path");
const snarkjs = require("snarkjs");
const { buildPoseidon } = require("circomlibjs");

const METRICS_DIR = path.join(__dirname, "../metrics");
const REPORT_PATH = path.join(METRICS_DIR, "sepolia_gas_report.csv");

// ==================== LOAD DEPLOYED ADDRESSES ====================
function loadAddress(name) {
    const network = hre.network.name;
    const p = path.join(__dirname, `../deployments/${network}/${name}.json`);
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf8")).address;
    return null;
}

async function main() {
    throw new Error(
        "RETIRED publication runner: this legacy script mixes estimateGas with receipt language and uses a dummy MetricsVerifier proof. " +
        "It must not be used as testnet evidence. Use `node script/collect_scenario3_testnet_gas.js` instead."
    );
    const [signer] = await hre.ethers.getSigners();
    const network = hre.network.name;
    const chainId = (await hre.ethers.provider.getNetwork()).chainId;

    console.log("=".repeat(65));
    console.log("  SEPOLIA TESTNET GAS COST MEASUREMENT (Isolated)");
    console.log("=".repeat(65));
    console.log(`  Network:  ${network} (Chain ID: ${chainId})`);
    console.log(`  Signer:   ${signer.address}`);
    const bal = await hre.ethers.provider.getBalance(signer.address);
    console.log(`  Balance:  ${hre.ethers.formatEther(bal)} ETH`);
    console.log(`  Output:   ${REPORT_PATH}`);
    console.log("=".repeat(65));

    if (!fs.existsSync(METRICS_DIR)) fs.mkdirSync(METRICS_DIR, { recursive: true });

    const results = [];
    const feeData = await hre.ethers.provider.getFeeData();
    const gasPrice = feeData.gasPrice || 0n;
    console.log(`\n  Gas Price: ${hre.ethers.formatUnits(gasPrice, "gwei")} Gwei\n`);

    // ==================== 1. Groth16Verifier (Batch ZKP) ====================
    const verifierAddr = loadAddress("Verifier");
    if (verifierAddr) {
        console.log("━".repeat(65));
        console.log("  1. Groth16Verifier (Poseidon Merkle Batch Proof)");
        console.log("━".repeat(65));
        console.log(`     Address: ${verifierAddr}`);

        try {
            const wasmPath = path.join(__dirname, "../build/zkp/proof_js/proof.wasm");
            const zkeyPath = path.join(__dirname, "../build/zkp/proof_final.zkey");

            if (!fs.existsSync(wasmPath) || !fs.existsSync(zkeyPath)) {
                console.log("     ⚠️  ZK artifacts not found. Skipping real proof generation.");
                console.log("        Run 'node circuits/compile.js' first to build artifacts.\n");
            } else {
                // Generate a real Groth16 proof
                const poseidon = await buildPoseidon();
                const F = poseidon.F;
                const D = 20, BATCH = 10;

                // Create dummy leaves
                const leaves = [];
                for (let i = 0; i < BATCH; i++) {
                    leaves.push(poseidon([BigInt(i + 1), BigInt(i + 100), BigInt(i + 200), BigInt(i)]));
                }
                const pad = [...leaves];
                while (pad.length < 16) pad.push(poseidon([0, 0, 0, 0]));
                const zeros = [poseidon([0, 0, 0, 0])];
                for (let i = 1; i < D; i++) zeros.push(poseidon([zeros[i - 1], zeros[i - 1]]));
                const layers = [pad];
                while (layers[layers.length - 1].length > 1) {
                    const prev = layers[layers.length - 1], next = [];
                    for (let i = 0; i < prev.length; i += 2) next.push(poseidon([prev[i], prev[i + 1]]));
                    layers.push(next);
                }
                let root = layers[layers.length - 1][0];
                for (let i = layers.length - 1; i < D; i++) root = poseidon([root, zeros[i]]);
                const pE = [], pI = [];
                for (let i = 0; i < BATCH; i++) {
                    const pe = [], pi = []; let ci = i;
                    for (let l = 0; l < layers.length - 1; l++) {
                        const lr = layers[l], isR = ci % 2 === 1, si = isR ? ci - 1 : ci + 1;
                        pe.push(F.toString(lr[si] || zeros[l])); pi.push(isR ? 1 : 0);
                        ci = Math.floor(ci / 2);
                    }
                    for (let l = layers.length - 1; l < D; l++) { pe.push(F.toString(zeros[l])); pi.push(0); }
                    pE.push(pe); pI.push(pi);
                }
                const input = {
                    merkleRoot: F.toString(root),
                    leaves: pad.slice(0, BATCH).map(l => F.toString(l)),
                    pathElements: pE, pathIndices: pI
                };

                // Measure proof generation time and RAM
                const memBefore = process.memoryUsage();
                const proofStart = Date.now();
                const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, wasmPath, zkeyPath);
                const proofTime = Date.now() - proofStart;
                const memAfter = process.memoryUsage();
                const ramUsedMB = ((memAfter.heapUsed - memBefore.heapUsed) / 1024 / 1024).toFixed(2);
                const peakRSSMB = (memAfter.rss / 1024 / 1024).toFixed(2);

                console.log(`     Proof generated in ${proofTime}ms`);
                console.log(`     RAM delta: ${ramUsedMB} MB (Peak RSS: ${peakRSSMB} MB)`);

                // Format for Solidity
                const cd = await snarkjs.groth16.exportSolidityCallData(proof, publicSignals);
                const ca = JSON.parse("[" + cd + "]");
                const pA = [BigInt(ca[0][0]), BigInt(ca[0][1])];
                const pB = [[BigInt(ca[1][0][0]), BigInt(ca[1][0][1])], [BigInt(ca[1][1][0]), BigInt(ca[1][1][1])]];
                const pC = [BigInt(ca[2][0]), BigInt(ca[2][1])];
                const pubSigs = ca[3].map(s => BigInt(s));

                // Call verifyProof estimateGas on Sepolia (view function)
                const Verifier = await hre.ethers.getContractAt("Groth16Verifier", verifierAddr);
                const gasEstimate = await Verifier.verifyProof.estimateGas(pA, pB, pC, pubSigs);
                const gasUsed = Number(gasEstimate);
                const costETH = hre.ethers.formatEther(gasEstimate * gasPrice);

                console.log(`     ✅ Gas Used: ${gasUsed}`);
                console.log(`     💰 Cost: ${costETH} ETH`);
                console.log(`     🕐 Proving Time: ${proofTime}ms`);
                console.log(`     🧠 Peak RAM: ${peakRSSMB} MB\n`);

                results.push({
                    component: "Groth16Verifier",
                    contract: verifierAddr,
                    gasUsed,
                    costETH,
                    provingTimeMs: proofTime,
                    peakRAMMB: peakRSSMB,
                    network,
                    chainId: Number(chainId)
                });
            }
        } catch (e) {
            console.log(`     ❌ Error: ${e.message}\n`);
        }
    } else {
        console.log("  1. Groth16Verifier: NOT DEPLOYED on", network);
    }

    // ==================== 2. WesolowskiVDF (Proof of Data) ====================
    const vdfAddr = loadAddress("WesolowskiVDF");
    if (vdfAddr) {
        console.log("━".repeat(65));
        console.log("  2. WesolowskiVDF (Proof of Data)");
        console.log("━".repeat(65));
        console.log(`     Address: ${vdfAddr}`);

        try {
            const VDF = await hre.ethers.getContractAt("WesolowskiVDF", vdfAddr);

            // Compute VDF output locally: seed^iterations mod N
            const seed = 12345n;
            const iterations = 1000n; // Small for testnet gas measurement
            const N_MOD = 0xC466184039382218770265147726563336718872288111663044026601n;
            let result = seed % N_MOD;
            for (let i = 0n; i < iterations; i++) result = (result * result) % N_MOD;

            // Call verify on Sepolia (view function — estimateGas for cost)
            const gasEstimate = await VDF.verify.estimateGas(seed, iterations, result, "0x");
            console.log(`     ✅ Gas Used (estimateGas): ${gasEstimate}`);

            // Also do a real tx to get accurate receipt
            // VDF.verify is a view function, so we use staticCall for gas, 
            // but to get a receipt we wrap in a helper or just log estimateGas
            const costETH = hre.ethers.formatEther(gasEstimate * gasPrice);
            console.log(`     💰 Cost: ${costETH} ETH\n`);

            results.push({
                component: "WesolowskiVDF",
                contract: vdfAddr,
                gasUsed: Number(gasEstimate),
                costETH,
                provingTimeMs: "N/A (view function)",
                peakRAMMB: "N/A",
                network,
                chainId: Number(chainId)
            });
        } catch (e) {
            console.log(`     ❌ Error: ${e.message}\n`);
        }
    } else {
        console.log("  2. WesolowskiVDF: NOT DEPLOYED on", network);
    }

    // ==================== 3. MetricsVerifier (ZK-TLS) ====================
    const mvAddr = loadAddress("MetricsVerifier");
    if (mvAddr) {
        console.log("━".repeat(65));
        console.log("  3. MetricsVerifier (ZK-TLS Proof)");
        console.log("━".repeat(65));
        console.log(`     Address: ${mvAddr}`);

        try {
            const MV = await hre.ethers.getContractAt("MetricsVerifier", mvAddr);

            // Use dummy proof inputs (will return false but still costs gas)
            const dummyA = [1n, 2n];
            const dummyB = [[1n, 2n], [3n, 4n]];
            const dummyC = [1n, 2n];
            const dummyPub = [0n];

            const gasEstimate = await MV.verifyProof.estimateGas(dummyA, dummyB, dummyC, dummyPub);
            const costETH = hre.ethers.formatEther(gasEstimate * gasPrice);

            console.log(`     ✅ Gas Used (estimateGas): ${gasEstimate}`);
            console.log(`     💰 Cost: ${costETH} ETH\n`);

            results.push({
                component: "MetricsVerifier",
                contract: mvAddr,
                gasUsed: Number(gasEstimate),
                costETH,
                provingTimeMs: "N/A",
                peakRAMMB: "N/A",
                network,
                chainId: Number(chainId)
            });
        } catch (e) {
            console.log(`     ❌ Error: ${e.message}\n`);
        }
    } else {
        console.log("  3. MetricsVerifier: NOT DEPLOYED on", network);
    }

    // ==================== SUMMARY TABLE ====================
    console.log("\n" + "═".repeat(65));
    console.log("  SUMMARY — Sepolia Testnet Gas Costs");
    console.log("═".repeat(65));
    console.log("  ┌───────────────────────┬──────────────┬────────────────────┐");
    console.log("  │ Component             │ Gas Used     │ Cost (ETH)         │");
    console.log("  ├───────────────────────┼──────────────┼────────────────────┤");
    for (const r of results) {
        const name = r.component.padEnd(21);
        const gas = String(r.gasUsed).padStart(12);
        const cost = r.costETH.padStart(18);
        console.log(`  │ ${name} │ ${gas} │ ${cost} │`);
    }
    console.log("  └───────────────────────┴──────────────┴────────────────────┘");

    // ==================== SAVE CSV ====================
    const header = "timestamp,network,chain_id,component,contract_address,gas_used,cost_eth,proving_time_ms,peak_ram_mb\n";
    if (!fs.existsSync(REPORT_PATH)) fs.writeFileSync(REPORT_PATH, header);

    for (const r of results) {
        fs.appendFileSync(REPORT_PATH, [
            Date.now(), r.network, r.chainId, r.component, r.contract,
            r.gasUsed, r.costETH, r.provingTimeMs, r.peakRAMMB
        ].join(",") + "\n");
    }

    console.log(`\n  📊 Results appended to: ${REPORT_PATH}`);
    console.log("\n  📝 Paper citation:");
    console.log(`  "Verification costs were measured on ${network} (chain ID ${chainId})`);
    console.log(`   using contracts deployed at the addresses listed in Table X.`);
    console.log(`   Gas figures represent actual EVM execution, not local estimates."`);
    console.log("═".repeat(65));
}

main().catch(e => { console.error(e); process.exitCode = 1; });
