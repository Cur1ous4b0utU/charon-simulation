/**
 * Charon Main Watchtower - Dual Loop: Telemetry + FRL Learning
 *
 * Fix v2:
 *   1. Use updateRelayMetrics (simple path) instead of challenge-response to avoid revert
 *   2. Improved reward function with proper convergence dynamics
 *   3. All metrics paths absolute to charon-simulation/metrics/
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
const { ReclaimClient } = require('@reclaimprotocol/zk-fetch');
const { modularExponentiation } = require('./lib/sequentialWork');

// === ABSOLUTE PATHS ===
const PROJECT_ROOT = path.join(__dirname, '..');
const METRICS_DIR = process.env.EXPERIMENT_OUTPUT_DIR
    ? path.resolve(process.env.EXPERIMENT_OUTPUT_DIR)
    : path.join(PROJECT_ROOT, 'metrics');
if (!fs.existsSync(METRICS_DIR)) fs.mkdirSync(METRICS_DIR, { recursive: true });

const ACTIVE_SEED = getSeed().replace(/[^a-zA-Z0-9_-]/g, "_");
const WEIGHTS_LOG = path.join(METRICS_DIR, `scenario1_charon_weights_seed${ACTIVE_SEED}.csv`);
const BENCH_LOG   = path.join(METRICS_DIR, "node_benchmark_v2.csv");
const BRAIN_FILE  = path.join(METRICS_DIR, `brain_Main_Watchtower_seed${ACTIVE_SEED}.json`);

// === LOGGING ===
function logWeights(agent, reward, loads) {
    const [a,b,c,d,e] = agent.weights;
    const line = `${Date.now()},${ACTIVE_SEED},SYNTHETIC,${a},${b},${c},${d},${e},${reward.toFixed(4)},${agent.epsilon.toFixed(4)},${loads.map(l=>l.toFixed(2)).join(",")}\n`;
    if (!fs.existsSync(WEIGHTS_LOG)) fs.writeFileSync(WEIGHTS_LOG, "timestamp,seed,provenance,w_sec,w_lat,w_cost,w_load,w_rel,reward,epsilon,load_rc1,load_rc2,load_rc3,load_rc4,load_rc5,load_rc6,load_rc7,load_rc8,load_rc9,load_rc10\n");
    fs.appendFileSync(WEIGHTS_LOG, line);
}
function logBench(rid, workMs, zktls, sz, gas, payloadStatus) {
    if (!fs.existsSync(BENCH_LOG)) fs.writeFileSync(BENCH_LOG, "timestamp,relay_id,modexp_work_time_ms,zktls_gen_time_ms,payload_status,provenance,proof_size_bytes,gas_used\n");
    fs.appendFileSync(BENCH_LOG, `${Date.now()},${rid},${workMs},${zktls},${payloadStatus},SYNTHETIC,${sz},${gas}\n`);
}

// === REACTIVE IN-MEMORY ENVIRONMENT ===
// Closed-loop: AI actions directly affect relay load → proper RL feedback
const DECAY_RATES  = [0.8, 0.8, 0.8, 0.8, 0.4, 0.4, 0.8, 0.8, 0.8, 0.8]; // RC5/RC6 are High-Capacity
let simLoads = new Array(10).fill(0);
let simGas   = new Array(10).fill(15);
let step = 0; 
let lastChosenRelay = -1;

// Profiles: 
// RC1-RC2: Premium (Fast latency, High base gas)
// RC3-RC4: Economy (Slow latency, Low base gas)
// RC5-RC6: High-Capacity (Sturdy but mediocre base stats, fast decay)
// RC7-RC10: Standard
const BASE_LATENCY = [ 10,  10, 150, 150,  80,  80,  50,  50,  50,  50];
const BASE_GAS     = [ 40,  40,   5,   5,  30,  30,  15,  15,  15,  15];

// Decay factor: each cycle, relays process ~20% of their queued load
const LOAD_DECAY = 0.80;
// Traffic injected per routing decision (moderate — AI can learn to distribute without self-overloading)
const TRAFFIC_PER_ROUTE = 800;
// Background noise: random ambient traffic each cycle
const AMBIENT_TRAFFIC_MIN = 300;
const AMBIENT_TRAFFIC_MAX = 1200;

// Initialize relays with VARIED loads (some start congested, some empty)
// This forces the AI to actually learn from the beginning
(function initLoads() {
    // RC1-RC3: Start moderately loaded (3000-5000)
    simLoads[0] = 4000; simLoads[1] = 3500; simLoads[2] = 5000;
    // RC4-RC6: Start with light load (1000-2000)
    simLoads[3] = 1500; simLoads[4] = 1000; simLoads[5] = 2000;
    // RC7-RC8: Start heavy (6000-7000)
    simLoads[6] = 6000; simLoads[7] = 7000;
    // RC9-RC10: Start very light (500-800)
    simLoads[8] = 500; simLoads[9] = 800;
})();

/**
 * Update environment state: decay loads, add ambient traffic, apply phase events.
 * Called once per telemetry cycle BEFORE metrics collection.
 */
function tickEnvironment() {
    // 1. Decay all relay loads (simulate transaction processing)
    for (let i = 0; i < 10; i++) {
        simLoads[i] = Math.floor(simLoads[i] * DECAY_RATES[i]);
    }

    // 2. Add VARIED ambient traffic (not uniform — different relays get different traffic)
    for (let i = 0; i < 10; i++) {
        // Some relays are naturally busier than others
        const relayBusyness = [1.5, 1.3, 1.0, 0.8, 0.7, 0.9, 1.2, 1.4, 0.6, 0.5][i];
        const ambient = (AMBIENT_TRAFFIC_MIN + Math.random() * (AMBIENT_TRAFFIC_MAX - AMBIENT_TRAFFIC_MIN)) * relayBusyness;
        simLoads[i] = Math.min(10000, simLoads[i] + Math.floor(ambient));
    }

    // 3. Phase-based disturbance events (controlled chaos)
    if (learnStep > 500 && learnStep <= 1000) {
        // Phase 2: BURST TRAFFIC — Premium and Economy get slammed
        simLoads[0] = Math.min(10000, simLoads[0] + 3500 + Math.floor(Math.random() * 2000));
        simLoads[2] = Math.min(10000, simLoads[2] + 3000 + Math.floor(Math.random() * 1500));
        simLoads[6] = Math.min(10000, simLoads[6] + 2000 + Math.floor(Math.random() * 1000));
    }

    // 4. Apply AI routing impact: the relay that was CHOSEN gets more load
    if (lastChosenRelay >= 0 && lastChosenRelay < 10) {
        simLoads[lastChosenRelay] = Math.min(10000, simLoads[lastChosenRelay] + TRAFFIC_PER_ROUTE);
    }

    // 5. Gas reacts to load (higher load = higher gas)
    for (let i = 0; i < 10; i++) {
        const loadFactor = simLoads[i] / 10000; // 0 to 1
        let targetGas = BASE_GAS[i] + loadFactor * 40 + (Math.random() * 5); // Base + Dynamic
        if (learnStep > 500 && learnStep <= 1000) {
            targetGas += 20; // Network-wide Gas Spike during Phase 2
        }
        simGas[i] = targetGas;
    }
}

// === BRAIN ===
function saveBrain(a) { try { fs.writeFileSync(BRAIN_FILE, JSON.stringify({ epsilon:a.epsilon, weights:a.weights, neuralNetwork:a.extractBrain(), lastSaved:new Date().toISOString() })); } catch(e){} }
function loadBrain(a) {
    if (fs.existsSync(BRAIN_FILE)) { try { const d=JSON.parse(fs.readFileSync(BRAIN_FILE,"utf8")); if(d.epsilon!==undefined)a.epsilon=d.epsilon; if(d.weights)a.weights=d.weights; if(d.neuralNetwork)a.restoreBrain(d.neuralNetwork); console.log(`🧠 Brain loaded ε=${a.epsilon.toFixed(3)}`); } catch(e){} }
    else console.log("🌱 Fresh start");
}

// === CONFIG ===
const CFG = {
    WORKER_ID: "Charon_Sentinel_Main", TELEMETRY_INTERVAL: 8000, VDF_ITER: 1048577,
    LEARN_INTERVAL: 8000, AGG_URL: "http://localhost:3000/submit_model", BATCH: 1,
    RECLAIM_ID: process.env.RECLAIM_ID||"", RECLAIM_SECRET: process.env.RECLAIM_SECRET||"",
    NGROK: process.env.NGROK_URL||"http://localhost:3001",
    TELEMETRY_MODE: (process.env.TELEMETRY_MODE || "simulation").toLowerCase()
};
const reclaim = new ReclaimClient(CFG.RECLAIM_ID, CFG.RECLAIM_SECRET);

// === BLOCKCHAIN ===
const ABI = require("../artifacts/contracts/NewRelayRegistry.sol/NewRelayRegistry.json").abi;
const prov = new ethers.JsonRpcProvider(process.env.LOCAL_RPC_URL||"http://127.0.0.1:8545", undefined, {staticNetwork:true});
const wallet = new ethers.Wallet(process.env.WATCHTOWER_PRIVATE_KEY, prov);
const reg = new ethers.Contract(process.env.LOCAL_REGISTRY_ADDRESS, ABI, wallet);

const PORTS = [8545,8546,8547,8553,8554,8566,8567,8568,8569,8570];
const RELAYS = PORTS.map((p,i) => ({ name:`RC${i+1}`, id:ethers.id(`RC${i+1}`), rpc:`http://127.0.0.1:${p}`, provider: new ethers.JsonRpcProvider(`http://127.0.0.1:${p}`, undefined, {staticNetwork:true}) }));

// === AGENT ===
const agent = new DQNAgent();
agent.weights = [20,20,20,20,20];
loadBrain(agent);
let buf=[], lastS=null, lastA=null, loads=new Array(10).fill(0);
let rewardHistory = [];  // Track reward history for convergence

// === LEGACY-NAMED SEQUENTIAL-WORK STATEMENT ===
// Matches the prototype verifier relation. This is not a complete Wesolowski proof
// and is not evidence of wall-clock or physical network latency.
function computeSequentialWorkStatement(seed, iter) { return modularExponentiation(seed, iter); }

// === METRICS (REACTIVE — derived from in-memory simulation state) ===
async function getMetrics(relay, curStep, wts) {
    const rn = parseInt(relay.name.replace("RC", "")) || 1;
    const idx = rn - 1; // 0-based index

    // Read current simulated load for this relay
    const currentLoad = simLoads[idx];
    const currentGas = simGas[idx];

    // Latency is a function of load: base latency + load-driven congestion
    // Light load: ~50ms, Heavy load (10000): ~500ms
    const loadFactor = currentLoad / 10000; // 0 to 1
    const lat = Math.floor(BASE_LATENCY[idx] + loadFactor * 450 + Math.random() * 10);

    // Gas cost from simulated gas
    const cost = ethers.parseUnits(currentGas.toFixed(6), "gwei");

    // Success rate degrades under heavy load
    const suc = currentLoad > 8000 ? BigInt(9500) : BigInt(9999);

    return { latency: lat, cost, load: currentLoad, success: suc };
}

// === LOOP 1: TELEMETRY (Fixed: use updateRelayMetrics instead of challenge-response) ===
async function telemetryLoop() {
    console.log("🛡️  [Loop 1] Telemetry Started");
    let nonce = await wallet.getNonce("pending"), scanning=false;
    setInterval(async()=>{
        if(scanning)return; scanning=true; step++;

        // === TICK THE REACTIVE ENVIRONMENT ===
        // (Removed tickEnvironment() here to prevent double-ticking and desync; it is now exclusively ticked in learningLoop)
        const phase = learnStep <= 500 ? 'NORMAL' : learnStep <= 1000 ? '🔥 BURST' : '✅ RECOVERY';
        console.log(`\n[${new Date().toLocaleTimeString()}] 🔄 Telemetry #${step} [Phase: ${phase}]`);

        let sL=0,sLd=0,sC=0,sS=0,sT=0,mxL=0;
        const results = await Promise.all(RELAYS.map(async r=>({relay:r,m:await getMetrics(r,step,agent.weights)})));
        results.forEach((r,i)=>{loads[i]=r.m.load;});
        results.forEach(r=>{sL+=r.m.latency;sLd+=r.m.load;sC+=Number(ethers.formatUnits(r.m.cost,"gwei"));sS+=Number(r.m.success);sT+=(r.m.load*500/10000);if(r.m.load>mxL)mxL=r.m.load;});
        buf.push({lat:sL/10,load:sLd/10,cost:sC/10,rel:sS/10,thr:sT/10,maxNodeLoad:mxL});
        if(buf.length>50)buf.shift();

        // Submit metrics using challenge-response flow (matches mrc-simulation gas benchmarks)
        for(const{relay,m}of results){
            try{
                const costGwei = BigInt(Math.round(Number(ethers.formatUnits(m.cost,"gwei"))));
                const disp=m.load>2000?`🔥${(m.load/100).toFixed(1)}%`:`${(m.load/100).toFixed(1)}%`;

                // Step 1: Request challenge (creates pendingChallenge on-chain)
                const tx1 = await reg.requestMetricUpdate(relay.id, {nonce:nonce++, gasLimit:500000});
                const rc1 = await tx1.wait();
                const topic = reg.interface.getEvent("ChallengeRequested").topicHash;
                const log = rc1.logs.find(l=>l.topics[0]===topic);
                if(!log) { console.error(`   ⚠️ ${relay.name}: No challenge event`); continue; }
                const cn = reg.interface.parseLog(log).args.nonce;

                // Step 2: modular-exponentiation statement (not physical-latency proof)
                const vs=Date.now(); const vo=computeSequentialWorkStatement(cn, CFG.VDF_ITER); const vt=Date.now()-vs;

                // Step 3: ZK-TLS attestation (Reclaim Protocol)
                let zktlsTime=0, proofSize=0, serializedProof, payloadStatus="UNAVAILABLE";
                try {
                    const url=`${CFG.NGROK}/api/echo?relay=${relay.name}&load=${m.load}&cost=${costGwei}&success=${m.success}&latency=${m.latency}`;
                    const ps=Date.now(); const prf=await reclaim.zkFetch(url,{method:'GET'}); zktlsTime=Date.now()-ps;
                    serializedProof = ethers.hexlify(ethers.toUtf8Bytes(JSON.stringify(prf)));
                    proofSize = (serializedProof.length-2)/2;
                    payloadStatus = "RECLAIM_FETCHED_NOT_ONCHAIN_VERIFIED";
                } catch(zkErr) {
                    if (CFG.TELEMETRY_MODE !== "simulation") throw new Error(`Endpoint attestation unavailable in verified mode: ${zkErr.message}`);
                    // Explicit simulation payload. It is never labeled as verified provenance.
                    serializedProof = ethers.hexlify(ethers.toUtf8Bytes(JSON.stringify({
                        simulationOnly:true, relay:relay.name, load:m.load, cost:costGwei.toString(), timestamp:Date.now()
                    })));
                    proofSize = (serializedProof.length-2)/2;
                    payloadStatus = "SIMULATION_ONLY";
                }

                console.log(`   📡 ${relay.name} | SyntheticLat:${m.latency}ms | Load:${disp} | Cost:${costGwei} | ModExp:${vt}ms | ${payloadStatus}`);

                // Step 4: submit opaque endpoint payload; contract records its hash but does not verify Reclaim.
                const tx2 = await reg.submitMetricsWithZKTLS(
                    m.load, costGwei, m.latency, m.success,
                    cn, vo, serializedProof,
                    { nonce: nonce++, gasLimit: 3000000 }
                );
                const rc2 = await tx2.wait(1);
                logBench(relay.name, vt, zktlsTime, proofSize, rc2.gasUsed.toString(), payloadStatus);

            }catch(e){
                console.error(`   ❌ ${relay.name}:`,e.shortMessage||e.message);
                nonce=await wallet.getNonce("pending");
            }
        }
        console.log("   ✅ Done"); scanning=false;
    }, CFG.TELEMETRY_INTERVAL);
}

/**
 * ACTION-SENSITIVE reward function with 4-dimensional advantage signal.
 * Includes Load, Latency, Gas AND Reliability — ensuring AI receives
 * a clear gradient for ALL 5 MAUT weight dimensions.
 *
 * Core idea: Compare the CHOSEN relay's quality against the NETWORK AVERAGE.
 * A smart AI picks the best relay → reward ≈ +2
 * A random AI picks a bad relay → reward ≈ -1
 */
function calcReward(currentState, prevState, maxLoadInNetwork) {
    const chosenIdx = lastChosenRelay >= 0 ? lastChosenRelay : 0;
    
    // Performance of the CHOSEN relay
    const ld = simLoads[chosenIdx] / 10000; 
    const lt = Math.min((BASE_LATENCY[chosenIdx] + ld * 450) / 500, 1.0); 
    const gs = Math.min(simGas[chosenIdx] / 75, 1.0);
    const rl = simLoads[chosenIdx] > 8000 ? 0.95 : 1.0; // Reliability degrades under heavy load
    
    // Average performance of the NETWORK (for baseline comparison)
    let avgLd = 0, avgLt = 0, avgGs = 0, avgRl = 0;
    for(let i=0; i<10; i++) {
        const _ld = simLoads[i] / 10000;
        avgLd += _ld;
        avgLt += Math.min((BASE_LATENCY[i] + _ld * 450) / 500, 1.0);
        avgGs += Math.min(simGas[i] / 75, 1.0);
        avgRl += (simLoads[i] > 8000 ? 0.95 : 1.0);
    }
    avgLd /= 10; avgLt /= 10; avgGs /= 10; avgRl /= 10;
    
    // Advantage: positive if chosen is BETTER than average
    const loadAdvantage = avgLd - ld;       // Lower load = positive
    const latAdvantage  = avgLt - lt;       // Lower latency = positive
    const gasAdvantage  = avgGs - gs;       // Lower gas = positive
    const relAdvantage  = rl - avgRl;       // Higher reliability = positive
    
    // Base reward: 4-dimensional advantage (weighted to give Reliability a strong voice)
    let reward = (loadAdvantage + latAdvantage + gasAdvantage + relAdvantage * 2.0) * 2.5;
    
    // Penalize heavily if the chosen relay is overloaded (> 80%)
    if (ld > 0.8) {
        reward -= (ld - 0.8) * 5.0; 
    }
    
    // Bonus for choosing a relay with perfect reliability AND low load
    if (rl >= 1.0 && ld < 0.4) {
        reward += 0.5;
    }

    return Math.max(-1.5, Math.min(2.5, reward));
}

let learnStep = 0;  // Independent counter for learning steps

async function learningLoop(){
    console.log("🧠  [Loop 2] FRL Learning Started (Self-contained, closed-loop)");
    setInterval(async()=>{
        learnStep++;

        // === EPSILON BUMP: Re-enable exploration at phase transitions ===
        // When environment shifts drastically, AI needs to re-explore
        if (learnStep === 501) {
            // Entering BURST: strong bump + flush stale Normal-phase experiences
            const bumpTo = Math.max(agent.epsilon, 0.40);
            console.log(`      ⚡ Phase Transition → BURST: Epsilon bumped ${agent.epsilon.toFixed(3)} → ${bumpTo.toFixed(3)}`);
            agent.epsilon = bumpTo;
            agent.flushMemory(0.5); // Keep 50% newest experiences
            console.log(`      🗑️  Flushed replay buffer (kept 50% newest)`);
        }
        if (learnStep === 1001) {
            // Entering RECOVERY: moderate bump + flush Burst-phase experiences
            const bumpTo = Math.max(agent.epsilon, 0.15);
            console.log(`      ⚡ Phase Transition → RECOVERY: Epsilon bumped ${agent.epsilon.toFixed(3)} → ${bumpTo.toFixed(3)}`);
            agent.epsilon = bumpTo;
            agent.flushMemory(0.7); // Keep 70% newest experiences
            console.log(`      🗑️  Flushed replay buffer (kept 70% newest)`);
        }

        // === 1. TICK ENVIRONMENT: Advance the simulation independently ===
        tickEnvironment();
        const phase = learnStep <= 500 ? 'NORMAL' : learnStep <= 1000 ? '🔥 BURST' : '✅ RECOVERY';

        // === 2. COMPUTE STATE directly from in-memory simulation (NOT from buf) ===
        let totalLat = 0, totalLoad = 0, totalGas = 0, totalRel = 0, maxLoad = 0;
        for (let i = 0; i < 10; i++) {
            const ld = simLoads[i];
            const loadFactor = ld / 10000;
            const lat = BASE_LATENCY[i] + loadFactor * 450;
            const gas = simGas[i];
            const rel = ld > 8000 ? 9500 : 9999;

            totalLat += lat;
            totalLoad += ld;
            totalGas += gas;
            totalRel += rel;
            if (ld > maxLoad) maxLoad = ld;

            // Update the loads array for reward function
            loads[i] = ld;
        }

        const mxN = maxLoad / 10000;
        const st = [
            Math.min((totalLat / 10) / 500, 1),    // Avg latency normalized to 500ms
            Math.min((totalLoad / 10) / 10000, 1),  // Avg load
            Math.min((totalGas / 10) / 75, 1),      // Avg gas normalized to 75 gwei
            (totalRel / 10) / 10000,                 // Avg reliability
            Math.min((totalLoad / 10) * 500 / 10000 / 500, 1)  // Throughput proxy
        ];

        // === 3. TRAIN: Compute reward and update neural network ===
        if (lastS && lastA !== null) {
            const rw = calcReward(st, lastS, mxN);
            await agent.train(lastS, lastA, rw, st);

            rewardHistory.push(rw);
            if (rewardHistory.length > 100) rewardHistory.shift();
            const avgReward = rewardHistory.reduce((a, b) => a + b, 0) / rewardHistory.length;

            console.log(`      🎓 Step:${learnStep} [${phase}] | R:${rw.toFixed(3)} | Avg:${avgReward.toFixed(3)} | ε:${agent.epsilon.toFixed(3)} | W:[${agent.weights}]`);
            logWeights(agent, rw, loads);

            if (learnStep % 10 === 0) saveBrain(agent);
        }

        // === 4. ACT: Choose action and update weights ===
        const ai = agent.act(st);
        const nw = agent.getWeightsFromAction(ai);
        agent.weights = nw; // Sync local weights with action output

        // === 5. REACTIVE FEEDBACK: Track which relay the AI would pick ===
        try {
            const scores = RELAYS.map((r, i) => {
                const ld = simLoads[i] / 10000;
                const lt = Math.min((BASE_LATENCY[i] + ld * 450) / 500, 1.0);
                const gs = Math.min(simGas[i] / 75, 1.0);
                const rel = ld > 0.8 ? 0.95 : 1.0;
                return {
                    idx: i,
                    score: nw[0]*rel + nw[1]*(1-lt) + nw[2]*(1-gs) + nw[3]*(1-ld) + nw[4]*rel
                };
            });
            scores.sort((a, b) => b.score - a.score);
            lastChosenRelay = scores[0].idx;
        } catch { lastChosenRelay = Math.floor(Math.random() * 10); }

        // === 6. FEDAVG SYNC: Blend global weights (don't fully overwrite) ===
        try {
            const res = await axios.post(CFG.AGG_URL, { workerId: CFG.WORKER_ID, weights: nw, neuralNetwork: agent.extractBrain() });
            if (res.data?.globalWeights) {
                // Blend: 70% local decision + 30% global average (prevents FedAvg from freezing weights)
                const gw = res.data.globalWeights;
                agent.weights = agent.weights.map((w, i) => Math.round(w * 0.7 + gw[i] * 0.3));
            }
            if (res.data?.globalNeuralNetwork) { agent.softRestoreBrain(res.data.globalNeuralNetwork); console.log("      🌐 FedAvg synced"); }
        } catch {}

        lastS = [...st]; lastA = ai;
    }, CFG.LEARN_INTERVAL);
}

// === MAIN ===
async function main(){
    console.log("==========================================");
    console.log("CHARON WATCHTOWER v2: ZK-TLS + INTELLIGENCE");
    console.log(`   Metrics: ${METRICS_DIR}`);
    console.log("==========================================");
    telemetryLoop(); learningLoop();
}
main().catch(console.error);
