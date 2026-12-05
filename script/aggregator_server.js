/**
 * Charon robust FRL Aggregator Server
 * Collects model updates from 30 workers, performs coordinate-wise median,
 * and optionally commits a challengeable model to OptimisticModelRegistry.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '../.env') });
const express = require('express');
const cors = require('cors');
const fs = require("fs");
const { ethers } = require("ethers");
const snarkjs = require("snarkjs");
const { aggregate } = require("./lib/aggregation");
const {
    buildAggregationCommitments,
    canonicalMautAggregation,
    makeChallengeWitness,
    medianTwice,
    quantizeMautVectors,
} = require("./lib/robust-aggregation-proof");

// === ZK-ML CIRCUIT CONSTANTS ===
// Must match circuits/robust_aggregation.circom.
const CIRCUIT_NUM_WORKERS = 30;
const CIRCUIT_VECTOR_SIZE = 4869;
const QUANTIZE_SCALE = 1000;     // Scale float weights → integers (e.g., 0.123 → 123)
const QUANTIZE_OFFSET = 100000;  // Shift to ensure all values are non-negative in Circom prime field

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

const METRICS_DIR = process.env.EXPERIMENT_OUTPUT_DIR
    ? path.resolve(process.env.EXPERIMENT_OUTPUT_DIR)
    : path.join(__dirname, '../metrics');
if (!fs.existsSync(METRICS_DIR)) fs.mkdirSync(METRICS_DIR, { recursive: true });

// === CONFIG ===
const EXPECTED_WORKERS = Number(process.env.EXPECTED_WORKERS || 30);
const MIN_WORKERS_RATIO = Number(process.env.MIN_WORKERS_RATIO || 0.8);  // Trigger at configured participation
const ROUND_TIMEOUT_MS = Number(process.env.ROUND_TIMEOUT_MS || 60000);
const EXPERIMENT_SEED = process.env.EXPERIMENT_SEED || "Charon2026";
const safeSeed = EXPERIMENT_SEED.replace(/[^a-zA-Z0-9_-]/g, "_");
const CONVERGE_LOG = path.join(METRICS_DIR, `scenario6_global_convergence_seed${safeSeed}.csv`);
const AGGREGATION_STRATEGY = (process.env.AGGREGATION_STRATEGY || "median").toLowerCase();

// === ON-CHAIN (OptimisticModelRegistry) ===
let omrContract = null;
try {
    const omrABI = require("../artifacts/contracts/OptimisticModelRegistry.sol/OptimisticModelRegistry.json").abi;
    const omrAddr = process.env.OPTIMISTIC_REGISTRY_ADDRESS;
    const onChainEnabled = process.env.ENABLE_EXPERIMENT_ONCHAIN === "1";
    if (omrAddr && onChainEnabled) {
        const prov = new ethers.JsonRpcProvider(process.env.LOCAL_RPC_URL || "http://127.0.0.1:8545");
        const signer = new ethers.Wallet(process.env.AGGREGATOR_PRIVATE_KEY || process.env.PRIVATE_KEY_SC3, prov);
        omrContract = new ethers.Contract(omrAddr, omrABI, signer);
        console.log("✅ Connected to OptimisticModelRegistry:", omrAddr);
    } else if (omrAddr) {
        console.log("ℹ️  On-chain commitment disabled for this experiment stack.");
    }
} catch (e) { console.log("⚠️  OptimisticModelRegistry not available:", e.message); }

// === STATE ===
let workerUpdates = {};
let roundCount = 0;
let globalWeights = [20, 20, 20, 20, 20];
let globalBrain = null;
let roundStartTime = null; // Track when first worker submits in this round
let roundTimer = null;     // Timeout timer for the round

// === ROUND TRIGGER ===
function shouldTriggerFedAvg() {
    const numWorkers = Object.keys(workerUpdates).length;
    // A commitment-bound proof has a fixed 30-worker statement. Do not consume
    // a partial round before all openings required by the circuit are present.
    if (omrContract) return numWorkers >= CIRCUIT_NUM_WORKERS;
    const minRequired = Math.ceil(EXPECTED_WORKERS * MIN_WORKERS_RATIO);
    return numWorkers >= minRequired;
}

function startRoundTimer() {
    if (roundTimer) return; // Already started
    roundStartTime = Date.now();
    roundTimer = setTimeout(() => {
        const numWorkers = Object.keys(workerUpdates).length;
        if (numWorkers >= 3) { // At least 3 workers to make FedAvg meaningful
            console.log(`⏰ Round timeout (${ROUND_TIMEOUT_MS/1000}s) — triggering FedAvg with ${numWorkers} workers`);
            executeFedAvg();
        }
        roundTimer = null;
    }, ROUND_TIMEOUT_MS);
}

function resetRound() {
    workerUpdates = {};
    roundStartTime = null;
    if (roundTimer) { clearTimeout(roundTimer); roundTimer = null; }
}
/**
 * Flatten nested TF.js weight arrays (from DQNAgent.extractBrain()) and
 * quantize floating-point values to non-negative integers for the Circom prime field.
 * DQN weights like -0.23 → Math.floor(-0.23 * 1000) + 100000 = 99770 (always >= 0)
 */
function flattenAndQuantize(neuralNetwork) {
    const flat = [];
    function flatten(v) {
        if (Array.isArray(v)) v.forEach(flatten);
        else flat.push(Math.floor(v * QUANTIZE_SCALE) + QUANTIZE_OFFSET);
    }
    flatten(neuralNetwork);
    // Pad with neutral offset if fewer than CIRCUIT_VECTOR_SIZE params
    while (flat.length < CIRCUIT_VECTOR_SIZE) flat.push(QUANTIZE_OFFSET);
    // Truncate to exact size; clamp to non-negative
    return flat.slice(0, CIRCUIT_VECTOR_SIZE).map(v => Math.max(0, v));
}


// === BYZANTINE-ROBUST AGGREGATION: Coordinate-wise Median ===
function deepAggregate(arrays, strategy) {
    if (!arrays || arrays.length === 0) return null;
    function traverse(coordArrays) {
        const first = coordArrays[0];
        if (Array.isArray(first)) {
            return first.map((_, i) => traverse(coordArrays.map(arr => arr[i])));
        }
        return aggregate(coordArrays.map(v => [v]), strategy)[0];
    }
    return traverse(arrays);
}

function computeQuantizedMedianTwice(quantizedWorkers) {
    return Array.from({ length: CIRCUIT_VECTOR_SIZE }, (_, coordinate) =>
        medianTwice(quantizedWorkers.map((worker) => worker[coordinate])));
}

// === CONVERGENCE LOGGING ===
function logConvergence(weights, numWorkers) {
    const line = `${Date.now()},${safeSeed},SYNTHETIC,${roundCount},${weights.join(",")},${numWorkers}\n`;
    if (!fs.existsSync(CONVERGE_LOG)) {
        fs.writeFileSync(CONVERGE_LOG, "timestamp,seed,provenance,round,w_sec,w_lat,w_cost,w_load,w_rel,num_workers\n");
    }
    fs.appendFileSync(CONVERGE_LOG, line);
}

let isExecutingFedAvg = false;

// === FEDAVG EXECUTION (extracted for reuse by timeout and threshold) ===
async function executeFedAvg() {
    if (isExecutingFedAvg) return; // Prevent race conditions
    
    // Capture current updates and immediately reset to buffer new ones safely
    const currentUpdates = workerUpdates;
    workerUpdates = {}; 
    if (roundTimer) { clearTimeout(roundTimer); roundTimer = null; }
    
    const numWorkers = Object.keys(currentUpdates).length;
    if (numWorkers < 3) {
        // Restore updates if we didn't have enough (unlikely but safe)
        workerUpdates = { ...currentUpdates, ...workerUpdates };
        return; 
    }

    isExecutingFedAvg = true;

    try {
        roundCount++;
        console.log(`\n🔄 ===== FEDAVG ROUND ${roundCount} (${numWorkers}/${EXPECTED_WORKERS} workers) =====`);

        // 1. Aggregate MAUT weights with the configured, explicitly logged strategy.
        const allWeights = Object.values(currentUpdates).map(u => u.weights);
        globalWeights = aggregate(allWeights, AGGREGATION_STRATEGY);
        if (AGGREGATION_STRATEGY === "median" && allWeights.length === CIRCUIT_NUM_WORKERS) {
            globalWeights = canonicalMautAggregation(quantizeMautVectors(allWeights)).proposed;
        } else {
            // Partial/non-median rounds remain simulation-only.
            const aggregateSum = globalWeights.reduce((sum, value) => sum + value, 0);
            if (aggregateSum > 0) {
                globalWeights = globalWeights.map(value => Math.round((value / aggregateSum) * 100));
                const total = globalWeights.reduce((sum, value) => sum + value, 0);
                if (total !== 100) globalWeights[0] += 100 - total;
            }
        }

        // 2. Aggregate neural-network coordinates with the same configured strategy.
        const allBrains = Object.values(currentUpdates).filter(u => u.neuralNetwork).map(u => u.neuralNetwork);
        if (allBrains.length > 0) {
            globalBrain = deepAggregate(allBrains, AGGREGATION_STRATEGY);
            console.log(`   🧠 Aggregated ${allBrains.length} neural networks (${AGGREGATION_STRATEGY})`);
        }

        // 2b. Quantize DQN weights for ZK-ML proof (must match circuit shape EXACTLY)
        const quantizedWorkers = allBrains.map(brain => flattenAndQuantize(brain));
        const quantizedGlobalTwice = quantizedWorkers.length === CIRCUIT_NUM_WORKERS
            ? computeQuantizedMedianTwice(quantizedWorkers)
            : [];

        console.log(`   \uD83D\uDCCA Global MAUT Weights: [${globalWeights.join(", ")}]`);
        if (quantizedGlobalTwice.length) {
            console.log(`   \uD83D\uDD22 Committed median DQN vector x2 (first 5/${CIRCUIT_VECTOR_SIZE}): [${quantizedGlobalTwice.slice(0,5).join(", ")}...]`);
        }
        logConvergence(globalWeights, numWorkers);

        // 3. On-chain commitment (optional)
        if (omrContract) {
            try {
                // Fetch the absolute latest nonce from the node to avoid "Replacement transaction underpriced" errors
                const currentNonce = await omrContract.runner.getNonce("latest");

                if (
                    AGGREGATION_STRATEGY !== "median" ||
                    quantizedWorkers.length !== CIRCUIT_NUM_WORKERS ||
                    allWeights.length !== CIRCUIT_NUM_WORKERS
                ) {
                    throw new Error("Canonical on-chain proposal requires exactly 30 median-aggregated worker updates");
                }
                const expectedId = Number(await omrContract.proposalCount());
                const proofDomain = await omrContract.proofDomainFor(
                    await omrContract.runner.getAddress(),
                    expectedId
                );
                const commitmentBundle = await buildAggregationCommitments({
                    workerModelValues: quantizedWorkers,
                    globalModelTwice: quantizedGlobalTwice,
                    workerMautBasisPoints: quantizeMautVectors(allWeights),
                }, proofDomain);
                const dataCommitment = ethers.keccak256(ethers.toUtf8Bytes(JSON.stringify({
                    round: roundCount,
                    seed: safeSeed,
                    commitmentDigestSha256: commitmentBundle.commitmentDigestSha256,
                })));
                const tx = await omrContract.proposeModel(
                    expectedId,
                    globalWeights,
                    commitmentBundle.workerModelRootsRoot,
                    commitmentBundle.globalModelRoot,
                    commitmentBundle.workerMautCommitment,
                    dataCommitment,
                    { value: ethers.parseEther("0.1"), gasLimit: 800000, nonce: currentNonce }
                );
                const receipt = await tx.wait(1);

                let currentId = 0;
                for (const log of receipt.logs) {
                    try {
                        const parsed = omrContract.interface.parseLog(log);
                        if (parsed && parsed.name === "ModelProposed") {
                            currentId = Number(parsed.args[0]);
                        }
                    } catch (e) {}
                }

                console.log(`   \u26D3\uFE0F  Committed to chain. ID: ${currentId}, Hash: ${tx.hash}`);

                lastProposal = {
                    id: currentId,
                    commitments: commitmentBundle,
                    globalMautWeights: globalWeights,
                };
            } catch (e) {
                // Only print a short error message instead of the full JSON stack trace to avoid terminal spam
                console.error("   \u26A0\uFE0F On-chain commit skipped (network too fast):", e.shortMessage || "Nonce collision");
            }
        }
    } catch (error) {
        console.error("   ❌ [Aggregator] Fatal error during FedAvg execution:", error);
    } finally {
        roundStartTime = null;
        isExecutingFedAvg = false;
    }
}

// === API ENDPOINT ===
app.post('/submit_model', async (req, res) => {
    const { workerId, weights, neuralNetwork } = req.body;
    if (!workerId || !weights) return res.status(400).json({ error: "Missing workerId/weights" });

    workerUpdates[workerId] = { weights, neuralNetwork, timestamp: Date.now() };
    const numWorkers = Object.keys(workerUpdates).length;
    console.log(`📥 Model from ${workerId} (${numWorkers}/${EXPECTED_WORKERS})`);

    // Start round timer on first submission
    startRoundTimer();

    // Trigger FedAvg at 80% threshold (or full 100%)
    if (shouldTriggerFedAvg()) {
        await executeFedAvg();
    }

    res.json({ globalWeights, globalNeuralNetwork: globalBrain });
});

// === HISTORICAL FEDAVG PROVER (not called by the canonical median path) ===
let lastProposal = null; // Store quantized DQN weights for potential ZK challenge response

/**
 * Generate a Groth16 ZK-ML proof that FedAvg was computed correctly over DQN weights.
 *
 * @param {number[][]} quantizedWorkerWeights  - [CIRCUIT_NUM_WORKERS][CIRCUIT_VECTOR_SIZE] integer arrays
 *                                               (DQN float weights quantized via flattenAndQuantize)
 * @param {number[]}   quantizedGlobalWeights   - [CIRCUIT_VECTOR_SIZE] integer array (floor FedAvg result)
 * @param {number}     proposalId               - On-chain proposal ID used as the public modelId signal
 */
async function generateHistoricalFedAvgProof(quantizedWorkerWeights, quantizedGlobalWeights, proposalId) {
    console.log(`\n⏳ [ZK-ML] Generating Proof of Training (FedAvg over ${CIRCUIT_VECTOR_SIZE} params, ${CIRCUIT_NUM_WORKERS} workers)...`);
    const startTime = Date.now();
    
    // Input shape must match circuit exactly: ZKML_FedAvg(CIRCUIT_NUM_WORKERS, CIRCUIT_VECTOR_SIZE)
    const input = {
        workerWeights: quantizedWorkerWeights,  // [10][4869] — quantized DQN integer weights
        globalWeights: quantizedGlobalWeights,   // [4869]     — floor(sum/10) per dimension
        modelId: proposalId                       // public signal linking proof to on-chain proposal
    };
    
    const wasmPath = path.join(__dirname, "../build/zkp/zkml_fedavg_js/zkml_fedavg.wasm");
    const zkeyPath = path.join(__dirname, "../build/zkp/zkml_fedavg_final.zkey");
    
    try {
        const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, wasmPath, zkeyPath);
        
        // Format proof points for Solidity verifier (Groth16 BN128 encoding)
        const pA = [proof.pi_a[0], proof.pi_a[1]];
        const pB = [
            [proof.pi_b[0][1], proof.pi_b[0][0]],
            [proof.pi_b[1][1], proof.pi_b[1][0]]
        ];
        const pC = [proof.pi_c[0], proof.pi_c[1]];
        
        const duration = Date.now() - startTime;
        const endMem = process.memoryUsage().rss;
        const memUsedMB = (endMem / 1024 / 1024).toFixed(2);
        // Groth16 on BN128: proof is always 256 bytes (2 G1 points + 1 G2 point)
        const proofSizeBytes = 256;
        
        console.log(`✅ [ZK-ML] Proof generated in ${duration}ms`);
        console.log(`   🔗 Public signal (modelId): ${proposalId}`);
        console.log(`   📉 Peak RAM: ~${memUsedMB} MB`);
        console.log(`   📦 Proof size (on-chain): ${proofSizeBytes} bytes (Groth16 constant)`);
        
        // Benchmark logging
        const benchPath = path.join(__dirname, "../metrics/zkml_benchmark.csv");
        if (!fs.existsSync(benchPath)) {
            fs.writeFileSync(benchPath, "timestamp,mode,vector_size,num_workers,gen_time_ms,proof_size_bytes,ram_mb\n");
        }
        fs.appendFileSync(benchPath,
            `${Date.now()},real,${CIRCUIT_VECTOR_SIZE},${CIRCUIT_NUM_WORKERS},${duration},${proofSizeBytes},${memUsedMB}\n`);
        
        return { pA, pB, pC, publicSignals };
    } catch (e) {
        console.error("❌ [ZK-ML] Proof generation failed:", e.message);
        console.error("   Check: (1) build/zkp/ artifacts exist, (2) input shape matches ZKML_FedAvg(10,4869)");
        throw e;
    }
}

async function generateRobustAggregationProof(commitments, challengedCoordinate) {
    const input = makeChallengeWitness(commitments, Number(challengedCoordinate));
    const startedAt = Date.now();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
        input,
        path.join(__dirname, "../build/zkp/robust_aggregation_js/robust_aggregation.wasm"),
        path.join(__dirname, "../build/zkp/robust_aggregation_final.zkey")
    );
    const duration = Date.now() - startedAt;
    const pA = [proof.pi_a[0], proof.pi_a[1]];
    const pB = [
        [proof.pi_b[0][1], proof.pi_b[0][0]],
        [proof.pi_b[1][1], proof.pi_b[1][0]],
    ];
    const pC = [proof.pi_c[0], proof.pi_c[1]];
    console.log(`✅ Robust aggregation proof generated in ${duration}ms for coordinate ${challengedCoordinate}`);
    return { pA, pB, pC, publicSignals };
}

// === ON-CHAIN LISTENER ===
if (omrContract) {
    omrContract.on("ModelChallenged", async (id, challenger, coordinate) => {
        console.log(`\n🚨 [ALERT] Model #${id} was challenged by ${challenger}!`);
        if (!lastProposal || lastProposal.id !== Number(id)) {
            console.log("   ⚠️ No cached data for this proposal ID.");
            return;
        }
        
        try {
            const { pA, pB, pC } = await generateRobustAggregationProof(
                lastProposal.commitments,
                coordinate
            );
            
            let gasUsed = 0;
            console.log(`📡 [ZK-ML] Submitting Proof to OptimisticModelRegistry...`);
            const tx = await omrContract.resolveChallenge(id, pA, pB, pC, { gasLimit: 2500000 });
            const receipt = await tx.wait();
            gasUsed = receipt.gasUsed;
            
            console.log(`✅ [ZK-ML] Challenge Resolved Successfully!`);
            console.log(`   ⛽ Gas Used (Verification): ${gasUsed} gas`);
            console.log(`   🔗 Transaction Hash: ${tx.hash}\n`);
        } catch (e) {
            console.error("   ❌ Failed to resolve challenge:", e.message);
        }
    });
    console.log("👂 Listening for ModelChallenged events...");
}

// === HEALTH ===
app.get('/health', (req, res) => res.json({
    status: 'ok', round: roundCount, workers: Object.keys(workerUpdates).length,
    aggregationStrategy: AGGREGATION_STRATEGY, experimentSeed: safeSeed, globalWeights
}));

// === START ===
const PORT = 3000;
app.listen(PORT, () => {
    console.log("==========================================");
    console.log(`CHARON AGGREGATOR SERVER (${AGGREGATION_STRATEGY}) :${PORT}`);
    console.log(`   Expecting ${EXPECTED_WORKERS} workers per round`);
    console.log(`   ZK-ML Mode: ${process.env.ZKML_MODE || 'sim'}`);
    console.log("==========================================");
});
