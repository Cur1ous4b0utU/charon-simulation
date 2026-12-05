/**
 * Scenario 4: Single-Loop Baseline Watchtower
 * ============================================
 * This is a BASELINE version of watchtower where routing is BLOCKED during
 * FedAvg synchronization. This demonstrates the disadvantage of a single-loop
 * architecture compared to Charon's dual-loop (telemetry + learning in parallel).
 *
 * KEY DIFFERENCE FROM CHARON:
 *   Charon (Dual-Loop):  Telemetry runs independently, never blocked by AI training
 *   This (Single-Loop):  Route → Train → Wait for FedAvg → ONLY THEN route again
 *                         → Transactions queue up during FedAvg wait
 *
 * USAGE: No full stack is required. Use script/run-multiseed.ps1; the
 * aggregation delay is an explicit synthetic sensitivity parameter.
 *
 * OUTPUT:
 *   metrics/scenario4_single_loop_routing_v2_seed<seed>.csv
 *   metrics/scenario4_single_loop_weights_v2_seed<seed>.csv
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '../.env') });
const { init: initRNG, getSeed } = require("./rng");
initRNG(); // Seed Math.random() for reproducibility (use --seed CLI arg)
const { ethers } = require("ethers");
const axios = require('axios');
const fs = require("fs");
const csv = require('csv-parser');
const { DQNAgent } = require("./DQNAgent");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");

// === PATHS ===
const PROJECT_ROOT = path.join(__dirname, '..');
const METRICS_DIR = path.resolve(argValue("output-dir", path.join(PROJECT_ROOT, 'metrics')));
if (!fs.existsSync(METRICS_DIR)) fs.mkdirSync(METRICS_DIR, { recursive: true });

const seedVal = getSeed();
const seedSuffix = seedVal ? `_seed${seedVal}` : "";
const ROUTING_LOG = path.join(METRICS_DIR, `scenario4_single_loop_routing_v2${seedSuffix}.csv`);
const WEIGHTS_LOG = path.join(METRICS_DIR, `scenario4_single_loop_weights_v2${seedSuffix}.csv`);
const COMBINED_ROUTING_LOG = path.join(METRICS_DIR, "scenario4_single_loop_routing_v2.csv");
const COMBINED_WEIGHTS_LOG = path.join(METRICS_DIR, "scenario4_single_loop_weights_v2.csv");

// Init CSV headers
const initLog = (file, header) => { if (!fs.existsSync(file)) fs.writeFileSync(file, header); };
initLog(ROUTING_LOG, "timestamp,seed,provenance,tx_id,selected_relay,queue_wait_ms,synthetic_relay_ms,aggregation_wait_ms,e2e_latency_ms,queue_depth,was_blocked\n");
initLog(COMBINED_ROUTING_LOG, "timestamp,seed,provenance,tx_id,selected_relay,queue_wait_ms,synthetic_relay_ms,aggregation_wait_ms,e2e_latency_ms,queue_depth,was_blocked\n");
initLog(WEIGHTS_LOG, "timestamp,seed,provenance,w_sec,w_lat,w_cost,w_load,w_rel,reward,epsilon,fedavg_wait_ms\n");
initLog(COMBINED_WEIGHTS_LOG, "timestamp,seed,provenance,w_sec,w_lat,w_cost,w_load,w_rel,reward,epsilon,fedavg_wait_ms\n");

// === CONFIG ===
const CFG = {
    WORKER_ID: "SingleLoop_Baseline",
    AGG_URL: "http://localhost:3000/submit_model",
    AGGREGATION_MODE: argValue("aggregation-mode", "synthetic").toLowerCase(),
    CYCLE_INTERVAL: numericArg("cycle-interval-ms", 8000),
    FEDAVG_TIMEOUT: numericArg("fedavg-timeout-ms", 60000),
    FEDAVG_DELAY_MIN: numericArg("delay-min-ms", 8000),
    FEDAVG_DELAY_MAX: numericArg("delay-max-ms", 15000),
};
if (CFG.FEDAVG_DELAY_MAX < CFG.FEDAVG_DELAY_MIN) throw new Error("delay-max-ms must be >= delay-min-ms");
if (!["synthetic", "live"].includes(CFG.AGGREGATION_MODE)) {
    throw new Error("aggregation-mode must be either synthetic or live");
}
writeRunManifest({
    projectRoot: PROJECT_ROOT, outputDir: METRICS_DIR, scenario: "scenario4_single_loop_v2", seed: seedVal,
    config: { ...CFG, provenance: "SYNTHETIC", latencyNote: "queue wait plus parameterized synthetic relay delay" },
    files: [path.basename(ROUTING_LOG), path.basename(WEIGHTS_LOG)]
});

// === RELAY SETUP ===
const PORTS = [8545,8546,8547,8553,8554,8566,8567,8568,8569,8570];
const RELAYS = PORTS.map((p,i) => ({
    name: `RC${i+1}`, id: ethers.id(`RC${i+1}`), rpc: `http://127.0.0.1:${p}`,
    provider: new ethers.JsonRpcProvider(`http://127.0.0.1:${p}`, undefined, {staticNetwork:true})
}));

// === REACTIVE IN-MEMORY ENVIRONMENT (same as watchtower.js) ===
let simLoads = new Array(10).fill(0);
let simGas   = new Array(10).fill(15);
const BASE_LATENCY = [50, 45, 55, 48, 52, 47, 53, 46, 51, 49];
let lastChosenRelay = -1;

const LOAD_DECAY = 0.80;
const TRAFFIC_PER_ROUTE = 800;
const AMBIENT_TRAFFIC_MIN = 300;
const AMBIENT_TRAFFIC_MAX = 1200;

// Initialize with varied loads (same as watchtower.js)
(function initLoads() {
    simLoads[0] = 4000; simLoads[1] = 3500; simLoads[2] = 5000;
    simLoads[3] = 1500; simLoads[4] = 1000; simLoads[5] = 2000;
    simLoads[6] = 6000; simLoads[7] = 7000;
    simLoads[8] = 500; simLoads[9] = 800;
})();

function tickEnvironment() {
    for (let i = 0; i < 10; i++) simLoads[i] = Math.floor(simLoads[i] * LOAD_DECAY);
    for (let i = 0; i < 10; i++) {
        const relayBusyness = [1.5, 1.3, 1.0, 0.8, 0.7, 0.9, 1.2, 1.4, 0.6, 0.5][i];
        const ambient = (AMBIENT_TRAFFIC_MIN + Math.random() * (AMBIENT_TRAFFIC_MAX - AMBIENT_TRAFFIC_MIN)) * relayBusyness;
        simLoads[i] = Math.min(10000, simLoads[i] + Math.floor(ambient));
    }
    if (step > 500 && step <= 1000) {
        simLoads[0] = Math.min(10000, simLoads[0] + 3500 + Math.floor(Math.random() * 2000));
        simLoads[1] = Math.min(10000, simLoads[1] + 3000 + Math.floor(Math.random() * 1500));
        simLoads[6] = Math.min(10000, simLoads[6] + 2000 + Math.floor(Math.random() * 1000));
        simGas[0] = 60 + Math.random() * 30;
        simGas[1] = 55 + Math.random() * 25;
        simGas[6] = 50 + Math.random() * 20;
    } else if (step > 1000) {
        simGas[0] = 15 + Math.random() * 5;
        simGas[1] = 15 + Math.random() * 5;
        simGas[6] = 15 + Math.random() * 5;
    }
    if (lastChosenRelay >= 0 && lastChosenRelay < 10) {
        simLoads[lastChosenRelay] = Math.min(10000, simLoads[lastChosenRelay] + TRAFFIC_PER_ROUTE);
    }
    for (let i = 0; i < 10; i++) {
        const loadFactor = simLoads[i] / 10000;
        simGas[i] = 10 + loadFactor * 60 + (Math.random() * 5);
    }
}

// === AGENT (Fresh start) ===
const agent = new DQNAgent();
agent.weights = [20,20,20,20,20];
let step = 0, txCounter = 0;
let loads = new Array(10).fill(0);
let lastS = null, lastA = null;
let pendingQueue = []; // Transactions waiting during FedAvg

// === METRICS COLLECTION ===
async function getMetrics(relay, curStep) {
    const rn = parseInt(relay.name.replace("RC", "")) || 1;
    const idx = rn - 1;
    const currentLoad = simLoads[idx];
    const currentGas = simGas[idx];
    const loadFactor = currentLoad / 10000;
    const lat = Math.floor(BASE_LATENCY[idx] + loadFactor * 450 + Math.random() * 10);
    const cost = ethers.parseUnits(currentGas.toFixed(6), "gwei");
    const suc = currentLoad > 8000 ? BigInt(9500) : BigInt(9999);
    return { latency: lat, cost, load: currentLoad, success: suc };
}

// === MAUT SCORING (same as Charon) ===
function mautScore(relay, metrics) {
    const w = agent.weights; // [Security, Latency, Cost, Load, Reliability]
    const norm = (v, min, max) => Math.max(0, Math.min(1, (v - min)/(max - min)));
    const lat = 1 - norm(metrics.latency, 0, 500);
    const load = 1 - norm(metrics.load, 0, 10000);
    const cost = 1 - norm(Number(ethers.formatUnits(metrics.cost,"gwei")), 0, 75);
    const rel = metrics.load > 8000 ? 0.95 : 1.0;
    
    // w[0]: Security (mapped to rel)
    // w[1]: Latency
    // w[2]: Cost
    // w[3]: Load
    // w[4]: Reliability
    return w[0]*rel + w[1]*lat + w[2]*cost + w[3]*load + w[4]*rel;
}

// === REWARD (ACTION-SENSITIVE — same as watchtower.js) ===
function calcReward(currentState, prevState, maxLoadInNetwork) {
    const chosenIdx = lastChosenRelay >= 0 ? lastChosenRelay : 0;
    
    // Performance of the CHOSEN relay
    const ld = simLoads[chosenIdx] / 10000; 
    const lt = Math.min((BASE_LATENCY[chosenIdx] + ld * 450) / 500, 1.0); 
    const gs = Math.min(simGas[chosenIdx] / 75, 1.0); 
    
    // Average performance of the NETWORK (for baseline comparison)
    let avgLd = 0, avgLt = 0, avgGs = 0;
    for(let i=0; i<10; i++) {
        const _ld = simLoads[i] / 10000;
        avgLd += _ld;
        avgLt += Math.min((BASE_LATENCY[i] + _ld * 450) / 500, 1.0);
        avgGs += Math.min(simGas[i] / 75, 1.0);
    }
    avgLd /= 10; avgLt /= 10; avgGs /= 10;
    
    // Advantage: positive if chosen is BETTER (lower) than average
    const loadAdvantage = avgLd - ld;
    const latAdvantage = avgLt - lt;
    const gasAdvantage = avgGs - gs;
    
    // Base reward is the sum of advantages (scaled up)
    let reward = (loadAdvantage + latAdvantage + gasAdvantage) * 2.5;
    
    // Penalize heavily if the chosen relay is overloaded (> 80%)
    if (ld > 0.8) {
        reward -= (ld - 0.8) * 5.0; 
    }
    
    // Encourage picking relays that are completely idle and cheap
    if (ld < 0.3 && lt < 0.3 && gs < 0.3) {
        reward += 0.4;
    }

    // Shift reward by +1.0 for better visual plotting
    reward += 1.0;

    return Math.max(-0.5, Math.min(2.5, reward));
}

// === SINGLE-LOOP: Everything sequential, routing BLOCKED during FedAvg ===
async function singleLoopCycle() {
    step++;
    const cycleStart = Date.now();

    // === EPSILON BUMP at phase transitions ===
    if (step === 501) {
        const bumpTo = Math.max(agent.epsilon, 0.4);
        console.log(`      \u26a1 Phase Transition \u2192 BURST: Epsilon bumped ${agent.epsilon.toFixed(3)} \u2192 ${bumpTo.toFixed(3)}`);
        agent.epsilon = bumpTo;
    }
    if (step === 1001) {
        const bumpTo = Math.max(agent.epsilon, 0.3);
        console.log(`      \u26a1 Phase Transition \u2192 RECOVERY: Epsilon bumped ${agent.epsilon.toFixed(3)} \u2192 ${bumpTo.toFixed(3)}`);
        agent.epsilon = bumpTo;
    }

    // === TICK THE REACTIVE ENVIRONMENT ===
    tickEnvironment();
    const phase = step <= 500 ? 'NORMAL' : step <= 1000 ? '\ud83d\udd25 BURST' : '\u2705 RECOVERY';
    console.log(`\n[${new Date().toLocaleTimeString()}] ======== Cycle #${step} [${phase}] ========`);

    // STEP 1: Collect telemetry from all relays
    console.log("  📡 Step 1: Collecting telemetry...");
    const results = await Promise.all(RELAYS.map(async r => ({relay:r, m:await getMetrics(r, step)})));
    results.forEach((r,i) => { loads[i]=r.m.load; });

    // STEP 2: Select best relay using MAUT
    let bestRelay = results[0], bestScore = -Infinity;
    for (const r of results) {
        const score = mautScore(r.relay, r.m);
        if (score > bestScore) { bestScore = score; bestRelay = r; }
    }

    // STEP 3: Route ONE transaction (simulated)
    txCounter++;
    let queueWaitTime = 0;
    if (pendingQueue.length > 0) {
        const oldestTx = pendingQueue.shift();
        queueWaitTime = Date.now() - oldestTx.timestamp;
    }
    const syntheticRelayMs = bestRelay.m.latency + Math.floor(Math.random() * 500);
    const routeLatency = queueWaitTime + syntheticRelayMs;
    
    // Track which relay was chosen for reactive environment
    const chosenIdx = parseInt(bestRelay.relay.name.replace("RC","")) - 1;
    lastChosenRelay = chosenIdx;
    console.log(`  🚀 Step 2: Routed tx_${txCounter} via ${bestRelay.relay.name} (Wait: ${queueWaitTime}ms + Net: ${routeLatency - queueWaitTime}ms)`);

    // STEP 4: Train DQN locally (BLOCKING)
    console.log("  🧠 Step 3: Training DQN...");
    let sL=0,sLd=0,sC=0,sR=0,sT=0;
    results.forEach(r => {
        sL+=r.m.latency; sLd+=r.m.load;
        sC+=Number(ethers.formatUnits(r.m.cost,"gwei"));
        sR+=Number(r.m.success); sT+=(r.m.load*500/10000);
    });
    const mxN = Math.max(...results.map(r=>r.m.load))/10000;
    const st = [
        Math.min(sL/10/200, 1), Math.min(sLd/10/10000, 1),
        Math.min(sC/10/1000, 1), (sR/10)/10000, Math.min(sT/10/500, 1)
    ];

    let reward = 0;
    if (lastS && lastA !== null) {
        reward = calcReward(st, lastS, mxN);
        await agent.train(lastS, lastA, reward, st);
    }
    const ai = agent.act(st);
    const nw = agent.getWeightsFromAction(ai);

    // STEP 5: FedAvg sync (BLOCKING — THIS IS THE BOTTLENECK)
    console.log("  ⏳ Step 4: Waiting for FedAvg...");
    const fedStart = Date.now();
    let fedWait = 0;
    let wasBlocked = false;

    // Simulate queue buildup while waiting
    const queueInterval = setInterval(() => {
        pendingQueue.push({ id: `queued_${Date.now()}`, timestamp: Date.now() });
    }, 2000); // New tx arrives every 2 seconds but CAN'T be routed

    try {
        // Explicit sensitivity delay. This is not measured ZK-ML/FedAvg latency.
        // In a single-loop architecture, routing is blocked during this interval.
        const simulatedDelay = CFG.FEDAVG_DELAY_MIN + Math.random() * (CFG.FEDAVG_DELAY_MAX - CFG.FEDAVG_DELAY_MIN);
        await new Promise(r => setTimeout(r, simulatedDelay));

        if (CFG.AGGREGATION_MODE === "live") {
            const res = await axios.post(CFG.AGG_URL, {
                workerId: CFG.WORKER_ID, weights: nw, neuralNetwork: agent.extractBrain()
            }, { timeout: CFG.FEDAVG_TIMEOUT });
            if (res.data?.globalWeights) agent.weights = res.data.globalWeights;
            if (res.data?.globalNeuralNetwork) agent.restoreBrain(res.data.globalNeuralNetwork);
        } else {
            // A one-client FedAvg mean is the client update itself. Scenario 4
            // measures the architectural effect of blocking, not a live service.
            agent.weights = nw;
        }

        fedWait = Date.now() - fedStart;
        wasBlocked = fedWait > 1000;
        const source = CFG.AGGREGATION_MODE === "live" ? "Live FedAvg response" : "Synthetic aggregation completed";
        console.log(`  ✅ ${source} in ${fedWait}ms (queue depth: ${pendingQueue.length})`);
    } catch (e) {
        const detail = e.code ? `${e.code}: ${e.message}` : e.message;
        throw new Error(`Live aggregation failed at ${CFG.AGG_URL}: ${detail}`);
    } finally {
        clearInterval(queueInterval);
    }

    // Log routing data
    const queueDepth = pendingQueue.length;
    const routingLine = `${Date.now()},${seedVal},SYNTHETIC,tx_${txCounter},${bestRelay.relay.name},${queueWaitTime},${syntheticRelayMs},${fedWait},${routeLatency},${queueDepth},${wasBlocked?1:0}\n`;
    fs.appendFileSync(ROUTING_LOG, routingLine);
    if (ROUTING_LOG !== COMBINED_ROUTING_LOG) fs.appendFileSync(COMBINED_ROUTING_LOG, routingLine);

    // Log weights
    const [a,b,c,d,e] = agent.weights;
    const weightsLine = `${Date.now()},${seedVal},SYNTHETIC,${a},${b},${c},${d},${e},${reward.toFixed(4)},${agent.epsilon.toFixed(4)},${fedWait}\n`;
    fs.appendFileSync(WEIGHTS_LOG, weightsLine);
    if (WEIGHTS_LOG !== COMBINED_WEIGHTS_LOG) fs.appendFileSync(COMBINED_WEIGHTS_LOG, weightsLine);

    lastS = [...st]; lastA = ai;
    const totalCycle = Date.now() - cycleStart;
    console.log(`  ⏱️  Total cycle: ${totalCycle}ms | ε:${agent.epsilon.toFixed(3)} | R:${reward.toFixed(3)}`);
}

// === MAIN ===
async function main() {
    console.log("=".repeat(60));
    console.log("  SCENARIO 4: SINGLE-LOOP BASELINE WATCHTOWER");
    console.log("  Route → Train → Wait FedAvg → Route again (SEQUENTIAL)");
    console.log("=".repeat(60));
    console.log(`  Metrics: ${METRICS_DIR}`);
    console.log("  Press Ctrl+C to stop.\n");

    // Parse CLI arguments for --cycles <N> (default: 20 synthetic sensitivity cycles per seeded run)
    const cyclesArgIdx = process.argv.indexOf("--cycles");
    const maxCycles = cyclesArgIdx !== -1 ? parseInt(process.argv[cyclesArgIdx + 1]) : (getSeed() ? 20 : Infinity);

    // Run cycles immediately (no dataset to wait for)
    const run = async () => {
        while (step < maxCycles) {
            await singleLoopCycle();
            if (step >= maxCycles) {
                console.log(`\n✅ Completed ${maxCycles} synthetic sensitivity cycles for seed [${getSeed() || "default"}]. Auto-stopping cleanly...`);
                process.emit('SIGINT');
                break;
            }
            await new Promise(r => setTimeout(r, CFG.CYCLE_INTERVAL));
        }
    };
    run().catch(err => {
        console.error(err);
        process.exitCode = 1;
    });
}

// Graceful shutdown
process.on('SIGINT', () => {
    console.log("\n\n🛑 Stopping Single-Loop baseline...");
    console.log(`   Total transactions routed: ${txCounter}`);
    console.log(`   Final queue depth: ${pendingQueue.length}`);
    console.log(`   ε: ${agent.epsilon.toFixed(4)}`);
    console.log(`   Weights: [${agent.weights.join(', ')}]`);
    console.log(`\n   Output: ${ROUTING_LOG}`);
    console.log(`           ${WEIGHTS_LOG}`);
    process.exit(0);
});

main().catch(console.error);
