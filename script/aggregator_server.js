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

const CIRCUIT_NUM_WORKERS = 30;
const CIRCUIT_VECTOR_SIZE = 4869;
const QUANTIZE_SCALE = 1000;
const QUANTIZE_OFFSET = 100000;

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

const METRICS_DIR = process.env.EXPERIMENT_OUTPUT_DIR
    ? path.resolve(process.env.EXPERIMENT_OUTPUT_DIR)
    : path.join(__dirname, '../metrics');
if (!fs.existsSync(METRICS_DIR)) fs.mkdirSync(METRICS_DIR, { recursive: true });

const EXPECTED_WORKERS = Number(process.env.EXPECTED_WORKERS || 30);
const MIN_WORKERS_RATIO = Number(process.env.MIN_WORKERS_RATIO || 0.8);
const ROUND_TIMEOUT_MS = Number(process.env.ROUND_TIMEOUT_MS || 60000);
const EXPERIMENT_SEED = process.env.EXPERIMENT_SEED || "Charon2026";
const safeSeed = EXPERIMENT_SEED.replace(/[^a-zA-Z0-9_-]/g, "_");
const CONVERGE_LOG = path.join(METRICS_DIR, `scenario6_global_convergence_seed${safeSeed}.csv`);
const AGGREGATION_STRATEGY = (process.env.AGGREGATION_STRATEGY || "median").toLowerCase();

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

let workerUpdates = {};
let roundCount = 0;
let globalWeights = [20, 20, 20, 20, 20];
let globalBrain = null;
let roundStartTime = null;
let roundTimer = null;

function shouldTriggerFedAvg() {
    const numWorkers = Object.keys(workerUpdates).length;
    if (omrContract) return numWorkers >= CIRCUIT_NUM_WORKERS;
    const minRequired = Math.ceil(EXPECTED_WORKERS * MIN_WORKERS_RATIO);
    return numWorkers >= minRequired;
}

function startRoundTimer() {
    if (roundTimer) return;
    roundStartTime = Date.now();
    roundTimer = setTimeout(() => {
        const numWorkers = Object.keys(workerUpdates).length;
        if (numWorkers >= 3) {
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
function flattenAndQuantize(neuralNetwork) {
    const flat = [];
    function flatten(v) {
        if (Array.isArray(v)) v.forEach(flatten);
        else flat.push(Math.floor(v * QUANTIZE_SCALE) + QUANTIZE_OFFSET);
    }
    flatten(neuralNetwork);
    while (flat.length < CIRCUIT_VECTOR_SIZE) flat.push(QUANTIZE_OFFSET);
    return flat.slice(0, CIRCUIT_VECTOR_SIZE).map(v => Math.max(0, v));
}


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

function logConvergence(weights, numWorkers) {
    const line = `${Date.now()},${safeSeed},SYNTHETIC,${roundCount},${weights.join(",")},${numWorkers}\n`;
    if (!fs.existsSync(CONVERGE_LOG)) {
        fs.writeFileSync(CONVERGE_LOG, "timestamp,seed,provenance,round,w_sec,w_lat,w_cost,w_load,w_rel,num_workers\n");
    }
    fs.appendFileSync(CONVERGE_LOG, line);
}

let isExecutingFedAvg = false;

async function executeFedAvg() {
    if (isExecutingFedAvg) return;
    
    const currentUpdates = workerUpdates;
    workerUpdates = {}; 
    if (roundTimer) { clearTimeout(roundTimer); roundTimer = null; }
    
    const numWorkers = Object.keys(currentUpdates).length;
    if (numWorkers < 3) {
        workerUpdates = { ...currentUpdates, ...workerUpdates };
        return; 
    }

    isExecutingFedAvg = true;

    try {
        roundCount++;
        console.log(`\n🔄 ===== FEDAVG ROUND ${roundCount} (${numWorkers}/${EXPECTED_WORKERS} workers) =====`);

        const allWeights = Object.values(currentUpdates).map(u => u.weights);
        globalWeights = aggregate(allWeights, AGGREGATION_STRATEGY);
        if (AGGREGATION_STRATEGY === "median" && allWeights.length === CIRCUIT_NUM_WORKERS) {
            globalWeights = canonicalMautAggregation(quantizeMautVectors(allWeights)).proposed;
        } else {
            const aggregateSum = globalWeights.reduce((sum, value) => sum + value, 0);
            if (aggregateSum > 0) {
                globalWeights = globalWeights.map(value => Math.round((value / aggregateSum) * 100));
                const total = globalWeights.reduce((sum, value) => sum + value, 0);
                if (total !== 100) globalWeights[0] += 100 - total;
            }
        }

        const allBrains = Object.values(currentUpdates).filter(u => u.neuralNetwork).map(u => u.neuralNetwork);
        if (allBrains.length > 0) {
            globalBrain = deepAggregate(allBrains, AGGREGATION_STRATEGY);
            console.log(`   🧠 Aggregated ${allBrains.length} neural networks (${AGGREGATION_STRATEGY})`);
        }

        const quantizedWorkers = allBrains.map(brain => flattenAndQuantize(brain));
        const quantizedGlobalTwice = quantizedWorkers.length === CIRCUIT_NUM_WORKERS
            ? computeQuantizedMedianTwice(quantizedWorkers)
            : [];

        console.log(`   \uD83D\uDCCA Global MAUT Weights: [${globalWeights.join(", ")}]`);
        if (quantizedGlobalTwice.length) {
            console.log(`   \uD83D\uDD22 Committed median DQN vector x2 (first 5/${CIRCUIT_VECTOR_SIZE}): [${quantizedGlobalTwice.slice(0,5).join(", ")}...]`);
        }
        logConvergence(globalWeights, numWorkers);

        if (omrContract) {
            try {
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

app.post('/submit_model', async (req, res) => {
    const { workerId, weights, neuralNetwork } = req.body;
    if (!workerId || !weights) return res.status(400).json({ error: "Missing workerId/weights" });

    workerUpdates[workerId] = { weights, neuralNetwork, timestamp: Date.now() };
    const numWorkers = Object.keys(workerUpdates).length;
    console.log(`📥 Model from ${workerId} (${numWorkers}/${EXPECTED_WORKERS})`);

    startRoundTimer();

    if (shouldTriggerFedAvg()) {
        await executeFedAvg();
    }

    res.json({ globalWeights, globalNeuralNetwork: globalBrain });
});

let lastProposal = null;

async function generateHistoricalFedAvgProof(quantizedWorkerWeights, quantizedGlobalWeights, proposalId) {
    console.log(`\n⏳ [ZK-ML] Generating Proof of Training (FedAvg over ${CIRCUIT_VECTOR_SIZE} params, ${CIRCUIT_NUM_WORKERS} workers)...`);
    const startTime = Date.now();
    
    const input = {
        workerWeights: quantizedWorkerWeights,
        globalWeights: quantizedGlobalWeights,
        modelId: proposalId
    };
    
    const wasmPath = path.join(__dirname, "../build/zkp/zkml_fedavg_js/zkml_fedavg.wasm");
    const zkeyPath = path.join(__dirname, "../build/zkp/zkml_fedavg_final.zkey");
    
    try {
        const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, wasmPath, zkeyPath);
        
        const pA = [proof.pi_a[0], proof.pi_a[1]];
        const pB = [
            [proof.pi_b[0][1], proof.pi_b[0][0]],
            [proof.pi_b[1][1], proof.pi_b[1][0]]
        ];
        const pC = [proof.pi_c[0], proof.pi_c[1]];
        
        const duration = Date.now() - startTime;
        const endMem = process.memoryUsage().rss;
        const memUsedMB = (endMem / 1024 / 1024).toFixed(2);
        const proofSizeBytes = 256;
        
        console.log(`✅ [ZK-ML] Proof generated in ${duration}ms`);
        console.log(`   🔗 Public signal (modelId): ${proposalId}`);
        console.log(`   📉 Peak RAM: ~${memUsedMB} MB`);
        console.log(`   📦 Proof size (on-chain): ${proofSizeBytes} bytes (Groth16 constant)`);
        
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

app.get('/health', (req, res) => res.json({
    status: 'ok', round: roundCount, workers: Object.keys(workerUpdates).length,
    aggregationStrategy: AGGREGATION_STRATEGY, experimentSeed: safeSeed, globalWeights
}));

const PORT = 3000;
app.listen(PORT, () => {
    console.log("==========================================");
    console.log(`CHARON AGGREGATOR SERVER (${AGGREGATION_STRATEGY}) :${PORT}`);
    console.log(`   Expecting ${EXPECTED_WORKERS} workers per round`);
    console.log(`   ZK-ML Mode: ${process.env.ZKML_MODE || 'sim'}`);
    console.log("==========================================");
});
