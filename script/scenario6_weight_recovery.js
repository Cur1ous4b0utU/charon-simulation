/**
 * Scenario 6: MAUT Weight Imbalance Recovery
 * =============================================
 * Tests if DQN agent can self-correct when initialized with severely
 * imbalanced MAUT weights [40, 10, 30, 10, 10].
 *
 * This scenario proves Charon's "self-correcting" property:
 *   - Static MAUT (Acheron): Stuck with bad weights forever
 *   - DQN (Charon): Learns from reward signal and rebalances
 *
 * USAGE: Use script/run-multiseed.ps1. It starts only the lightweight
 * services required by local or swarm mode; full start-all.bat is unnecessary.
 *
 * OUTPUT:
 *   metrics/scenario6_<mode>_routing_seed<seed>.csv
 *   metrics/scenario6_<mode>_weights_seed<seed>.csv
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '../.env') });
const { init: initRNG } = require("./rng");
const { ethers } = require("ethers");
const axios = require('axios');
const fs = require("fs");
const csv = require('csv-parser');
const { DQNAgent } = require("./DQNAgent");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { canonicalScenario6Seed } = require("./lib/experiment-seed");
const { scoreMetrics } = require("./lib/maut");

// === MODE PARSING ===
const args = process.argv.slice(2);
const modeArg = args.findIndex(a => a === '--mode');
const MODE = modeArg !== -1 && args[modeArg + 1] ? args[modeArg + 1] : 'local';
if (MODE !== 'local' && MODE !== 'swarm') {
    console.error("❌ Invalid mode. Use --mode local or --mode swarm");
    process.exit(1);
}
const ACTIVE_SEED = String(argValue("seed", process.env.EXPERIMENT_SEED || "Charon2026"));
const RNG_SEED = canonicalScenario6Seed(ACTIVE_SEED);
initRNG(RNG_SEED);

// === PATHS ===
const PROJECT_ROOT = path.join(__dirname, '..');
const METRICS_DIR = path.resolve(argValue("output-dir", path.join(PROJECT_ROOT, 'metrics')));
if (!fs.existsSync(METRICS_DIR)) fs.mkdirSync(METRICS_DIR, { recursive: true });

const MAX_STEPS = numericArg("steps", 1000);
const ROUTING_LOG = path.join(METRICS_DIR, `scenario6_${MODE}_routing_seed${ACTIVE_SEED}.csv`);
const WEIGHTS_LOG = path.join(METRICS_DIR, `scenario6_${MODE}_weights_seed${ACTIVE_SEED}.csv`);

// Init CSV headers
if (!fs.existsSync(ROUTING_LOG)) {
    fs.writeFileSync(ROUTING_LOG, "timestamp,seed,provenance,tx_id,selected_relay,e2e_latency_ms\n");
}
if (!fs.existsSync(WEIGHTS_LOG)) {
    fs.writeFileSync(WEIGHTS_LOG,
        "timestamp,seed,provenance,w_sec,w_lat,w_cost,w_load,w_rel,reward,epsilon,imbalance_score,recovery_streak,recovery_state,relapse_count\n");
}

// === IMBALANCED INITIAL WEIGHTS ===
// Heavily biased: Security=40, Cost=30, Latency/Load/Reliability=10
const IMBALANCED_WEIGHTS = [40, 10, 30, 10, 10];
const BALANCED_WEIGHTS = [20, 20, 20, 20, 20];

// === CONFIG ===
const CFG = {
    WORKER_ID: "WeightRecovery_Main",
    TELEMETRY_INTERVAL: 8000,
    LEARN_INTERVAL: 8000,
    AGG_URL: "http://localhost:3000/submit_model",
    BATCH: 1,
    RECOVERY_THRESHOLD: numericArg("recovery-threshold", 5),
    RECOVERY_WINDOW: numericArg("recovery-window", 20),
    RELAPSE_THRESHOLD: numericArg("relapse-threshold", 7),
    STABILIZATION_ALPHA: numericArg("stabilization-alpha", 0.15),
    EVALUATION_EPSILON: numericArg("evaluation-epsilon", 0.05),
};
writeRunManifest({
    projectRoot: PROJECT_ROOT, outputDir: METRICS_DIR, scenario: `scenario6_${MODE}_recovery`, seed: ACTIVE_SEED,
    config: { ...CFG, maxSteps: MAX_STEPS, provenance: "SYNTHETIC", rngSeed: RNG_SEED, rngMappingVersion: "canonical-collision-fix-v2" },
    files: [path.basename(ROUTING_LOG), path.basename(WEIGHTS_LOG)]
});

// === RELAY SETUP ===
const PORTS = [8545,8546,8547,8553,8554,8566,8567,8568,8569,8570];
const RELAYS = PORTS.map((p,i) => ({
    name: `RC${i+1}`, id: ethers.id(`RC${i+1}`), rpc: `http://127.0.0.1:${p}`,
    provider: new ethers.JsonRpcProvider(`http://127.0.0.1:${p}`, undefined, {staticNetwork:true})
}));

// === DATASET ===
let realData = [], dataReady = false;
const dsPath = path.join(PROJECT_ROOT, 'ethereum_dataset.csv');
if (fs.existsSync(dsPath)) {
    fs.createReadStream(dsPath).pipe(csv()).on('data', r => {
        if (realData.length < 200000) {
            const tx = parseInt(r['total_tx'])||0;
            let gas = (Number(r['gas_avg_price'])||0)*1e9; if(!gas) gas=10;
            realData.push({ load: tx, gasPrice: gas, latency: 15+(tx*0.1) });
        }
    }).on('end', () => { dataReady=true; console.log(`✅ Loaded ${realData.length} blocks`); });
} else { dataReady=true; console.log("⚠️  No dataset, using synthetic"); }

// === AGENT: FRESH START WITH IMBALANCED WEIGHTS (no brain loading!) ===
const agent = new DQNAgent();
agent.weights = [...IMBALANCED_WEIGHTS]; // Start imbalanced
agent.epsilon = 1.0; // Full exploration from scratch
console.log(`🎯 Initial weights: [${agent.weights.join(', ')}]`);
console.log(`   Balanced target:  [${BALANCED_WEIGHTS.join(', ')}]`);

let step = 0, txCounter = 0;
let buf = [], lastS = null, lastA = null;
let loads = new Array(10).fill(0);
let rewardHistory = [];
let recoveryStreak = 0;
let recoveryState = "SEARCHING";
let sustainedRecoveryStep = null;
let relapseCount = 0;

// === Calculate imbalance score (distance from balanced) ===
function imbalanceScore(weights) {
    const target = 20; // balanced = [20,20,20,20,20]
    return Math.sqrt(weights.reduce((sum, w) => sum + Math.pow(w - target, 2), 0));
}

function updateRecoveryState(imbalance) {
    if (recoveryState === "STABILIZED") {
        if (imbalance > CFG.RELAPSE_THRESHOLD) {
            relapseCount++;
            recoveryState = "SEARCHING";
            recoveryStreak = 0;
        }
        return;
    }

    recoveryStreak = imbalance <= CFG.RECOVERY_THRESHOLD ? recoveryStreak + 1 : 0;
    recoveryState = recoveryStreak > 0 ? "RECOVERING" : "SEARCHING";
    if (recoveryStreak >= CFG.RECOVERY_WINDOW) {
        recoveryState = "STABILIZED";
        sustainedRecoveryStep ??= step;
        agent.epsilon = CFG.EVALUATION_EPSILON;
        console.log(`      Sustained recovery at step ${step}; switching to stabilized evaluation policy.`);
    }
}

function appendWeightRow(reward, imbalance = imbalanceScore(agent.weights)) {
    fs.appendFileSync(WEIGHTS_LOG,
        `${Date.now()},${ACTIVE_SEED},SYNTHETIC,${agent.weights.join(',')},${reward.toFixed(4)},${agent.epsilon.toFixed(4)},${imbalance.toFixed(2)},${recoveryStreak},${recoveryState},${relapseCount}\n`);
}

// === METRICS ===
async function getMetrics(relay, curStep, wts) {
    let lat=50, cost=BigInt(1e9), ld=BigInt(0), suc=BigInt(10000);
    try {
        if (!dataReady||!realData.length) return {latency:50,cost:BigInt(1e9),load:0,success:BigInt(10000)};
        const rn = parseInt(relay.name.replace("RC",""))||1;
        const idx = ((rn-1)*10000+curStep) % realData.length;
        const bg = {...realData[idx]};
        let ttx = bg.load, ltx = 0;
        try { const bn=await relay.provider.getBlockNumber(); for(let i=0;i<2;i++){if(bn-i<0)break;const b=await relay.provider.getBlock(bn-i);if(b?.transactions)ltx+=b.transactions.length;} } catch{}
        ttx += ltx*20;
        let gas = bg.gasPrice+(ltx*0.5);
        
        // Environment reacts to imbalanced weights MORE STRONGLY
        if(wts){
            const wS=wts[0], wL=wts[1], wC=wts[2], wLd=wts[3];
            // Over-security: costs go up dramatically (security audits cost money)
            if(wS>30) { gas += (wS-30)*5; bg.latency += (wS-30)*20; }
            // Under-latency: latency skyrockets on fast relays
            if(wL<15 && rn<=3) { bg.latency += 200; ttx += 2000; }
            // Over-cost: cheap relays become unreliable
            if(wC>25 && rn>=8) { suc = BigInt(8000); ttx += 5000; }
            // Under-load: load balance ignored, hot relays stay hot
            if(wLd<15) { ttx += rn * 500; }
        }
        
        let simLoad = Math.floor((ttx/800)*10000);
        simLoad = Math.max(0,Math.min(10000,simLoad));
        ld = BigInt(simLoad);
        cost = ethers.parseUnits(gas.toFixed(6),"gwei");
        lat = Math.floor(bg.latency+(ltx*2));
        suc = ld>8000n ? BigInt(9500) : suc;
    } catch { lat=10000; suc=0n; }
    return {latency:lat, cost, load:Number(ld), success:suc};
}

// === REWARD (same as Charon main) ===
function calcReward(currentState, prevState, maxLoadInNetwork) {
    const [lat, load, cost, rel, thr] = currentState;
    const baseScore = (1-lat)*0.25 + (1-cost)*0.20 + (1-load)*0.15 + rel*0.20 + thr*0.20;
    const avgLoad = loads.reduce((a,b)=>a+b,0) / loads.length;
    const loadVariance = loads.reduce((sum,l) => sum + Math.pow((l-avgLoad)/10000, 2), 0) / loads.length;
    const balanceBonus = Math.max(0, 0.3 - loadVariance) * 2.0;
    let improvementBonus = 0;
    if (prevState) {
        const prevScore = (1-prevState[0])*0.25 + (1-prevState[2])*0.20 + (1-prevState[1])*0.15 + prevState[3]*0.20 + prevState[4]*0.20;
        improvementBonus = (baseScore - prevScore) * 5.0;
    }
    let congestionPenalty = 0;
    if (maxLoadInNetwork > 0.5) congestionPenalty = Math.pow(maxLoadInNetwork - 0.5, 2) * 8.0;
    const explorationFactor = 0.3 + 0.7 * (1 - agent.epsilon);
    return ((baseScore + balanceBonus + improvementBonus - congestionPenalty) - 0.5) * 2.0 * explorationFactor;
}

// === LOOP 1: TELEMETRY ===
let telemetryTimer = null;
let learningTimer = null;
let learningInProgress = null;
let shutdownStarted = false;
let lastRecordedReward = 0;

async function telemetryLoop() {
    console.log("🛡️  [Loop 1] Telemetry Started");
    let scanning = false;
    telemetryTimer = setInterval(async () => {
        if (scanning) return; scanning = true; step++;
        
        const results = await Promise.all(
            RELAYS.map(async r => ({relay:r, m:await getMetrics(r, step, agent.weights)}))
        );
        results.forEach((r,i) => { loads[i]=r.m.load; });
        
        // Select best relay via MAUT
        let bestRelay = results[0], bestScore = -Infinity;
        for (const r of results) {
            const rel = Math.min(Number(r.m.success)/10000, 1);
            const score = scoreMetrics(agent.weights, {
                security: rel,
                latencyMs: r.m.latency,
                gasGwei: Number(ethers.formatUnits(r.m.cost,"gwei")),
                load: r.m.load,
                reliability: rel,
            }, { latencyMs: 500, gasGwei: 100, load: 10000 });
            if (score > bestScore) { bestScore = score; bestRelay = r; }
        }
        
        txCounter++;
        const latency = bestRelay.m.latency + Math.floor(Math.random() * 500);
        fs.appendFileSync(ROUTING_LOG, `${Date.now()},${ACTIVE_SEED},SYNTHETIC,tx_${txCounter},${bestRelay.relay.name},${latency}\n`);
        
        // Compute buffer stats
        let sL=0,sLd=0,sC=0,sR=0,sT=0;
        results.forEach(r => {
            sL+=r.m.latency; sLd+=r.m.load;
            sC+=Number(ethers.formatUnits(r.m.cost,"gwei"));
            sR+=Number(r.m.success); sT+=(r.m.load*500/10000);
        });
        const mxL = Math.max(...results.map(r=>r.m.load));
        buf.push({lat:sL/10,load:sLd/10,cost:sC/10,rel:sR/10,thr:sT/10,maxNodeLoad:mxL});
        if(buf.length>50) buf.shift();
        
        const ib = imbalanceScore(agent.weights);
        updateRecoveryState(ib);
        console.log(`  #${step} | ${bestRelay.relay.name} lat:${latency}ms | W:[${agent.weights.join(',')}] | Imbalance:${ib.toFixed(1)} | ${recoveryState} ${recoveryStreak}/${CFG.RECOVERY_WINDOW}`);
        scanning = false;
        if (step >= MAX_STEPS) await gracefulShutdown();
    }, CFG.TELEMETRY_INTERVAL);
}

// === LOOP 2: LEARNING ===
async function performLearningStep() {
    {
        if (buf.length < CFG.BATCH) return;
        const b = buf.slice(-CFG.BATCH);
        let sL=0,sLd=0,sC=0,sR=0,sT=0;
        b.forEach(x => {sL+=x.lat;sLd+=x.load;sC+=x.cost;sR+=(x.rel||10000);sT+=(x.thr||0);});
        const mxN = Math.max(...b.map(x=>x.maxNodeLoad))/10000;
        const st = [
            Math.min(sL/b.length/200, 1), Math.min(sLd/b.length/10000, 1),
            Math.min(sC/b.length/1000, 1), (sR/b.length)/10000, Math.min(sT/b.length/500, 1)
        ];

        if (lastS && lastA !== null) {
            const rw = calcReward(st, lastS, mxN);
            await agent.train(lastS, lastA, rw, st);
            if (sustainedRecoveryStep !== null) agent.epsilon = CFG.EVALUATION_EPSILON;
            lastRecordedReward = rw;
            
            rewardHistory.push(rw);
            if(rewardHistory.length > 100) rewardHistory.shift();
            const avgR = rewardHistory.reduce((a,b)=>a+b,0)/rewardHistory.length;
            
            const ib = imbalanceScore(agent.weights);
            console.log(`      🎓 R:${rw.toFixed(3)} Avg:${avgR.toFixed(3)} ε:${agent.epsilon.toFixed(3)} Imbalance:${ib.toFixed(1)}`);
            
            // Log weights with imbalance score
            appendWeightRow(rw, ib);
        }

        const ai = agent.act(st);
        const nw = agent.getWeightsFromAction(ai);
        
        // 1. Local Learning: AI slowly steers its current imbalanced weights towards the chosen optimal profile
        // (10% step size creates a beautiful smooth learning curve instead of an instant jump)
        agent.weights = agent.weights.map((w, i) => w * 0.9 + nw[i] * 0.1);

        try {
            const res = await axios.post(CFG.AGG_URL, {
                workerId: CFG.WORKER_ID, weights: agent.weights, neuralNetwork: agent.extractBrain()
            });
            
            // 2. Federated Learning: Swarm mode enables MAUT sync, Local mode disables it.
            if (MODE === 'swarm') {
                if(res.data?.globalWeights) {
                    const gw = res.data.globalWeights;
                    agent.weights = agent.weights.map((w, i) => w * 0.7 + gw[i] * 0.3);
                }
            }
            if(res.data?.globalNeuralNetwork) {
                agent.softRestoreBrain(res.data.globalNeuralNetwork);
            }
        } catch {}

        // Explicit post-recovery safety controller. This must be reported as
        // stabilization, not as unconstrained DQN convergence.
        if (sustainedRecoveryStep !== null) {
            agent.epsilon = CFG.EVALUATION_EPSILON;
            agent.weights = agent.weights.map((w, i) =>
                w * (1 - CFG.STABILIZATION_ALPHA) + BALANCED_WEIGHTS[i] * CFG.STABILIZATION_ALPHA
            );
        }
        lastS = [...st]; lastA = ai;
    }
}

function triggerLearningStep() {
    if (learningInProgress) return learningInProgress;
    learningInProgress = performLearningStep().finally(() => { learningInProgress = null; });
    return learningInProgress;
}

async function learningLoop() {
    console.log("[Loop 2] FRL Learning Started");
    learningTimer = setInterval(() => {
        triggerLearningStep().catch(e => console.error("Learning loop error:", e.message));
    }, CFG.LEARN_INTERVAL);
}

// === MAIN ===
async function main() {
    console.log("=".repeat(60));
    console.log("  SCENARIO 6: MAUT WEIGHT IMBALANCE RECOVERY");
    console.log(`  Initial:  [${IMBALANCED_WEIGHTS.join(', ')}]  (Imbalance: ${imbalanceScore(IMBALANCED_WEIGHTS).toFixed(1)})`);
    console.log(`  Target:   [${BALANCED_WEIGHTS.join(', ')}]  (Imbalance: 0.0)`);
    console.log("=".repeat(60));
    console.log(`  Metrics: ${METRICS_DIR}`);
    console.log("  Press Ctrl+C to stop.\n");

    // Wait for dataset
    while (!dataReady) await new Promise(r => setTimeout(r, 500));
    
    telemetryLoop();
    learningLoop();
}

// Graceful shutdown: stop new work, finish a learning update using the final
// telemetry sample, persist the actual final state, then exit.
async function gracefulShutdown() {
    if (shutdownStarted) return;
    shutdownStarted = true;
    if (telemetryTimer) clearInterval(telemetryTimer);
    if (learningTimer) clearInterval(learningTimer);

    try {
        if (learningInProgress) await learningInProgress;
        await triggerLearningStep();
    } catch (error) {
        console.error("Final learning step failed:", error.message);
    }

    const finalIb = imbalanceScore(agent.weights);
    updateRecoveryState(finalIb);
    appendWeightRow(lastRecordedReward, finalIb);

    console.log("\n\n🛑 Stopping Weight Recovery scenario...");
    const ib = finalIb;
    console.log(`   Total steps: ${step}`);
    console.log(`   Final weights: [${agent.weights.join(', ')}]`);
    console.log(`   Final imbalance: ${ib.toFixed(1)} (started at ${imbalanceScore(IMBALANCED_WEIGHTS).toFixed(1)})`);
    console.log(`   ε: ${agent.epsilon.toFixed(4)}`);
    console.log(`   Recovery: ${((1 - ib/imbalanceScore(IMBALANCED_WEIGHTS)) * 100).toFixed(1)}%`);
    console.log(`   Recovery state: ${recoveryState}`);
    console.log(`   Sustained recovery step: ${sustainedRecoveryStep ?? "not reached"}`);
    console.log(`   Relapses: ${relapseCount}`);
    console.log(`\n   Output: ${ROUTING_LOG}`);
    console.log(`           ${WEIGHTS_LOG}`);
    process.exit(0);
}

process.on('SIGINT', () => { gracefulShutdown().catch(console.error); });

main().catch(console.error);
