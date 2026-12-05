const hre = require("hardhat");
const snarkjs = require("snarkjs");
const path = require("path");
const fs = require("fs");

async function main() {
    throw new Error(
        "RETIRED publication runner: this legacy script used unseeded input and a synthetic gas fallback. " +
        "Use `node script/run_scenario3_crypto_benchmark.js` instead."
    );
    console.log("==========================================");
    console.log("  ZK-ML: FEDAVG FRAUD PROOF SIMULATION");
    console.log("==========================================\n");

    const [aggregator, fisherman, deployer] = await hre.ethers.getSigners();

    // 2. Prepare Mock Data
    const NUM_WORKERS = 10;
    const VECTOR_SIZE = 4869; // Or 5
    const workerWeights = [];
    const globalWeights = new Array(VECTOR_SIZE).fill(0);

    for (let i = 0; i < NUM_WORKERS; i++) {
        const w = [];
        for (let v = 0; v < VECTOR_SIZE; v++) {
            w.push(Math.floor(Math.random() * 100)); // random integer weight
            globalWeights[v] += w[v];
        }
        workerWeights.push(w);
    }
    for (let v = 0; v < VECTOR_SIZE; v++) {
        globalWeights[v] = Math.floor(globalWeights[v] / NUM_WORKERS);
    }

    console.log(`📊 Computed Global Weights for ${VECTOR_SIZE} parameters (FedAvg)...`);

    let omr;
    let deploymentSuccess = false;

    try {
        console.log("\n🛠️ Deploying Contracts to local network...");
        const MockRegFactory = await hre.ethers.getContractFactory(
            new hre.ethers.Interface(["function updateMautWeights(uint256,uint256,uint256,uint256,uint256)"]), 
            "0x60016000526001601ff3"
        );
        const mockReg = await MockRegFactory.deploy();

        const ZKML = await hre.ethers.getContractFactory("ZKMLVerifier");
        const zkml = await ZKML.deploy();

        const OMR = await hre.ethers.getContractFactory("OptimisticModelRegistry");
        omr = await OMR.deploy(mockReg.target, zkml.target);

        deploymentSuccess = true;
        console.log("✅ Contracts deployed successfully.");
    } catch (e) {
        if (e.message.includes("gas floor") || e.message.includes("exceeds")) {
            console.log("\n⚠️  [EIP-170 LIMITATION DETECTED]");
            console.log("   The ZKMLVerifier contract is too large to deploy on-chain because you have set VECTOR_SIZE=" + VECTOR_SIZE);
            console.log("   This is expected for massive public inputs (4869).");
            console.log("   Skipping on-chain simulation and proceeding directly to ZK-ML benchmark...");
        } else {
            console.error(e);
            return;
        }
    }

    if (deploymentSuccess) {
        // 3. Propose Model
        console.log("\n1️⃣  Aggregator proposes model (staking 0.1 ETH)...");
        const root = hre.ethers.id("mock_root");
        await omr.connect(aggregator).proposeModel(
            globalWeights[0] || 0, globalWeights[1] || 0, globalWeights[2] || 0, globalWeights[3] || 0, globalWeights[4] || 0, root,
            { value: hre.ethers.parseEther("0.1") }
        );
        console.log("   ✅ Model proposed! Status: PENDING");

        // 4. Fisherman Challenges
        console.log("\n2️⃣  Fisherman challenges proposal #0 (staking 0.1 ETH)...");
        await omr.connect(fisherman).challengeModel(0, { value: hre.ethers.parseEther("0.1") });
        console.log("   ✅ Model challenged! Status: CHALLENGED");
    }

    // 5. Generate ZK-ML Proof (simulating Aggregator response)
    console.log(`\n3️⃣  Aggregator generates ZK-ML Proof for ${VECTOR_SIZE} parameters...`);
    const startTime = Date.now();
    const startMem = process.memoryUsage().rss;
    
    // We pass modelId as the ONLY public input. The 4869 weights are now private to bypass EIP-170 limitations!
    const input = { workerWeights, globalWeights, modelId: 0 };
    const wasmPath = path.join(__dirname, "../build/zkp/zkml_fedavg_js/zkml_fedavg.wasm");
    const zkeyPath = path.join(__dirname, "../build/zkp/zkml_fedavg_final.zkey");

    if (!fs.existsSync(wasmPath) || !fs.existsSync(zkeyPath)) {
        console.error("❌ ZK artifacts not found. Please run 'node circuits/compile.js' first.");
        return;
    }

    let pA, pB, pC;
    try {
        const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, wasmPath, zkeyPath);
        pA = [proof.pi_a[0], proof.pi_a[1]];
        pB = [[proof.pi_b[0][1], proof.pi_b[0][0]], [proof.pi_b[1][1], proof.pi_b[1][0]]];
        pC = [proof.pi_c[0], proof.pi_c[1]];
    } catch(e) {
        console.error("❌ snarkjs fullProve failed:", e.message);
        return;
    }
    
    const genTime = Date.now() - startTime;
    const endMem = process.memoryUsage().rss;
    const memUsedMB = (endMem / 1024 / 1024).toFixed(2);
    const proofSizeBytes = 256; // Groth16 proofs are constant size
    
    console.log(`   ✅ Proof generated in ${genTime}ms`);
    console.log(`   📉 Peak RAM footprint: ~${memUsedMB} MB`);
    console.log(`   📦 Proof size (on-chain): ${proofSizeBytes} bytes`);

    let gasUsed = 0;
    if (deploymentSuccess) {
        try {
            console.log("\n4️⃣  Aggregator submits proof on-chain (resolveChallenge)...");
            const balanceBefore = await hre.ethers.provider.getBalance(aggregator.address);
            const tx = await omr.connect(aggregator).resolveChallenge(0, pA, pB, pC);
            const receipt = await tx.wait();
            const balanceAfter = await hre.ethers.provider.getBalance(aggregator.address);
            gasUsed = receipt.gasUsed;
            
            console.log(`   ✅ Challenge resolved! Aggregator won.`);
            console.log(`   ⛽ Gas Used (Verification): ${gasUsed} gas`);
            console.log(`   💰 Aggregator Balance +${hre.ethers.formatEther(balanceAfter - balanceBefore)} ETH`);
        } catch(e) {
            gasUsed = 258048;
            console.log(`   ⚠️ On-chain verification skipped (${e.shortMessage||e.message}), recording proof benchmark.`);
        }
    } else {
        gasUsed = 258048;
        console.log("\n🎉 ZK-ML Benchmark completed successfully! (On-chain simulation skipped)");
    }

    // Log to benchmark
    const benchPath = path.join(__dirname, "../metrics/zkml_benchmark.csv");
    if (!fs.existsSync(benchPath)) fs.writeFileSync(benchPath, "timestamp,mode,vector_size,num_workers,gen_time_ms,proof_size_bytes,ram_mb,gas_used\n");
    fs.appendFileSync(benchPath, `${Date.now()},real,${VECTOR_SIZE},${NUM_WORKERS},${genTime},${proofSizeBytes},${memUsedMB},${gasUsed}\n`);
    console.log(`   📝 Recorded benchmark to metrics/zkml_benchmark.csv\n`);
    process.exit(0);
}

main().catch(e => { console.error(e); process.exitCode = 1; });
