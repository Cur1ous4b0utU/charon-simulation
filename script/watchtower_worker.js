/**
 * Charon Edge Worker Node (29 instances)
 * Fix v2: Improved reward + absolute metrics paths
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '../.env') });
const WID = process.argv[2] || process.env.WORKER_ID || "1";
const { init: initRNG, getSeed } = require("./rng");
const EXPERIMENT_SEED = process.env.EXPERIMENT_SEED || "Charon2026";
initRNG(`${EXPERIMENT_SEED}_worker_${WID}`); // Reproducible but distinct Non-IID stream per worker
const { ethers } = require("ethers");
const axios = require('axios');
const fs = require("fs");
const { DQNAgent } = require("./DQNAgent");

// === ABSOLUTE PATHS ===
const PROJECT_ROOT = path.join(__dirname, '..');
const METRICS_DIR = process.env.EXPERIMENT_OUTPUT_DIR
    ? path.resolve(process.env.EXPERIMENT_OUTPUT_DIR)
    : path.join(PROJECT_ROOT, 'metrics');
if (!fs.existsSync(METRICS_DIR)) fs.mkdirSync(METRICS_DIR, { recursive: true });

const NAME = `worker_${WID}`;
const safeExperimentSeed = EXPERIMENT_SEED.replace(/[^a-zA-Z0-9_-]/g, "_");
const BRAIN = path.join(METRICS_DIR, `brain_${NAME}_seed${safeExperimentSeed}.json`);
const RESUME_BRAIN = process.env.RESUME_BRAIN === "1";
const RECOVERY_STABILIZATION_ALPHA = Number(process.env.RECOVERY_STABILIZATION_ALPHA || 0);

function saveBrain(a){try{fs.writeFileSync(BRAIN,JSON.stringify({epsilon:a.epsilon,weights:a.weights,neuralNetwork:a.extractBrain(),lastSaved:new Date().toISOString()}));}catch(e){}}
function loadBrain(a){if(fs.existsSync(BRAIN)){try{const d=JSON.parse(fs.readFileSync(BRAIN,"utf8"));if(d.epsilon!==undefined)a.epsilon=d.epsilon;if(d.weights)a.weights=d.weights;if(d.neuralNetwork)a.restoreBrain(d.neuralNetwork);console.log(`🧠 [${NAME}] Brain loaded ε=${a.epsilon.toFixed(3)}`);}catch(e){}}else console.log(`🌱 [${NAME}] Fresh start`);}

const CFG = {
    WORKER_ID: `Charon_Worker_${WID}`, NOISE: true, LOAD_AMP: 5, HIST: 5,
    TELE_INT: 15000, LEARN_INT: 20000, AGG_URL: "http://localhost:3000/submit_model", BATCH: 1
};
const OFFSET = Math.random() * 10;
const PORTS = [8545,8546,8547,8553,8554,8566,8567,8568,8569,8570];
const RELAYS = PORTS.map((p,i) => ({
    name: `RC${i+1}`, rpc: `http://127.0.0.1:${p}`,
    provider: new ethers.JsonRpcProvider(`http://127.0.0.1:${p}`, undefined, {staticNetwork:true})
}));

const agent = new DQNAgent();
agent.weights = [20,20,20,20,20];
if (RESUME_BRAIN) loadBrain(agent);
else console.log(`Fresh experiment start for ${NAME} (RESUME_BRAIN=0)`);
console.log(`Recovery stabilization alpha for ${NAME}: ${RECOVERY_STABILIZATION_ALPHA}`);
let buf=[], lastS=null, lastA=null, loads=new Array(10).fill(0);
let rewardHistory = [];
let lastChosenRelay = -1;


async function getMetrics(relay, wts) {
    let lat=50, cost=BigInt(1e9), load=BigInt(0), suc=BigInt(10000);
    try {
        const start = Date.now();
        const bn = await relay.provider.getBlockNumber();
        const realLat = Date.now() - start;
        const rn = parseInt(relay.name.replace("RC",""))||1;
        const idx = rn - 1; // 0-based
        
        // Profiles matching watchtower.js
        const BASE_LAT = [10, 10, 150, 150, 80, 80, 50, 50, 50, 50][idx];
        const BASE_GAS = [40, 40, 5, 5, 30, 30, 15, 15, 15, 15][idx];
        
        // Uncorrelated sine waves for dynamic latency
        lat = realLat + BASE_LAT + Math.floor(10+20*Math.sin(Date.now()/5000+rn+OFFSET));
        
        let totalGU=0n, totalGL=0n;
        for(let i=0;i<CFG.HIST;i++){const b=await relay.provider.getBlock(bn-i);if(b&&b.gasLimit>0){totalGU+=b.gasUsed;totalGL+=b.gasLimit;}}
        if(totalGL>0){let avg=(totalGU*10000n)/totalGL; load=avg*BigInt(CFG.LOAD_AMP);}
        
        if(CFG.NOISE&&load<100n){const w=(Math.sin(Date.now()/15000+rn+OFFSET)+1)/2;load=BigInt(Math.floor(500+w*8000));}
        
        const fd=await relay.provider.getFeeData();
        const networkBaseGas = fd.gasPrice||BigInt(1e9);
        
        // Cost is BaseGas + load-driven dynamic gas
        const gasCostGwei = BigInt(BASE_GAS) + (load / 200n);
        cost = gasCostGwei * BigInt(1e9); // Convert to wei
        
        suc=load>8000n?BigInt(9500):BigInt(9999);
    } catch { lat=10000; suc=0n; }
    return { latency:lat, cost, load:Number(load), success:suc };
}

async function telemetry() {
    console.log(`🛡️  [${NAME}] Observing network...`);
    let scanning=false;
    setInterval(async()=>{
        if(scanning)return; scanning=true;
        const results = await Promise.all(RELAYS.map(r=>getMetrics(r,agent.weights)));
        let sL=0,sLd=0,sC=0,sR=0,sT=0,mxL=0;
        results.forEach((m,i)=>{
            loads[i]=m.load;
            sL+=m.latency;sLd+=m.load;sC+=Number(ethers.formatUnits(m.cost,"gwei"));
            sR+=Number(m.success);sT+=(m.load*500/10000);if(m.load>mxL)mxL=m.load;
        });
        buf.push({lat:sL/10,load:sLd/10,cost:sC/10,rel:sR/10,thr:sT/10,maxNodeLoad:mxL});
        if(buf.length>20)buf.shift();
        scanning=false;
    }, CFG.TELE_INT);
}

/**
 * Reward function — SYNCHRONIZED with watchtower.js (4D Advantage + Reliability)
 * Critical: All FRL participants MUST use the same reward function
 * to avoid Gradient Conflict during FedAvg aggregation.
 */
function calcReward(currentState, prevState, maxLoadInNetwork) {
    const chosenIdx = lastChosenRelay >= 0 ? lastChosenRelay : 0;
    
    // Performance of the CHOSEN relay
    const ld = loads[chosenIdx] / 10000; 
    const lt = Math.min(([10, 10, 150, 150, 80, 80, 50, 50, 50, 50][chosenIdx] + ld * 450) / 500, 1.0); 
    const gs = Math.min(([40, 40, 5, 5, 30, 30, 15, 15, 15, 15][chosenIdx] + (loads[chosenIdx]/200)) / 75, 1.0);
    const rl = loads[chosenIdx] > 8000 ? 0.95 : 1.0; 
    
    // Average performance of the NETWORK
    let avgLd = 0, avgLt = 0, avgGs = 0, avgRl = 0;
    for(let i=0; i<10; i++) {
        const _ld = loads[i] / 10000;
        avgLd += _ld;
        avgLt += Math.min(([10, 10, 150, 150, 80, 80, 50, 50, 50, 50][i] + _ld * 450) / 500, 1.0);
        avgGs += Math.min(([40, 40, 5, 5, 30, 30, 15, 15, 15, 15][i] + (loads[i]/200)) / 75, 1.0);
        avgRl += (loads[i] > 8000 ? 0.95 : 1.0);
    }
    avgLd /= 10; avgLt /= 10; avgGs /= 10; avgRl /= 10;
    
    const loadAdvantage = avgLd - ld;       
    const latAdvantage  = avgLt - lt;       
    const gasAdvantage  = avgGs - gs;       
    const relAdvantage  = rl - avgRl;       
    
    let reward = (loadAdvantage + latAdvantage + gasAdvantage + relAdvantage * 2.0) * 2.5;
    
    if (ld > 0.8) reward -= (ld - 0.8) * 5.0; 
    if (rl >= 1.0 && ld < 0.4) reward += 0.5;

    return Math.max(-1.5, Math.min(2.5, reward));
}

async function learning() {
    console.log(`🧠  [${NAME}] Learning loop started`);
    setInterval(async()=>{
        if(buf.length<CFG.BATCH)return;
        const b=buf.slice(-CFG.BATCH);
        let sL=0,sLd=0,sC=0,sR=0,sT=0;
        b.forEach(x=>{sL+=x.lat;sLd+=x.load;sC+=x.cost;sR+=(x.rel||10000);sT+=(x.thr||0);});
        const mx=Math.max(...b.map(x=>x.maxNodeLoad))/10000;
        // State normalization — MUST MATCH watchtower.js exactly
        const st=[
            Math.min(sL/b.length/500, 1),     // Avg latency / 500 (same as Main)
            Math.min(sLd/b.length/10000, 1),   // Avg load / 10000
            Math.min(sC/b.length/75, 1),       // Avg gas / 75 (same as Main)
            (sR/b.length)/10000,                // Avg reliability
            Math.min(sT/b.length/500, 1)        // Throughput proxy
        ];

        if(lastS&&lastA!==null){
            const rw=calcReward(st, lastS, mx);
            await agent.train(lastS,lastA,rw,st);

            rewardHistory.push(rw);
            if(rewardHistory.length > 100) rewardHistory.shift();
            const avgR = rewardHistory.reduce((a,b)=>a+b,0)/rewardHistory.length;

            console.log(`   -> 🎓 [${NAME}] R:${rw.toFixed(3)} Avg:${avgR.toFixed(3)} ε:${agent.epsilon.toFixed(3)}`);
            if(agent.epsilon<=0.5 || rewardHistory.length % 10 === 0) saveBrain(agent);
        }
        const ai=agent.act(st), nw=agent.getWeightsFromAction(ai);
        agent.weights = nw; // Sync local weights with action output

        // === THÊM ĐOẠN NÀY ĐỂ MÔ PHỎNG HÀNH ĐỘNG CHỌN RELAY ===
        try {
            const scores = RELAYS.map((r, i) => {
                const ld = loads[i] / 10000;
                const lt = Math.min(([10, 10, 150, 150, 80, 80, 50, 50, 50, 50][i] + ld * 450) / 500, 1.0);
                const gs = Math.min(([40, 40, 5, 5, 30, 30, 15, 15, 15, 15][i] + (loads[i]/200)) / 75, 1.0);
                const rel = loads[i] > 8000 ? 0.95 : 1.0;
                return {
                    idx: i,
                    score: nw[0]*rel + nw[1]*(1-lt) + nw[2]*(1-gs) + nw[3]*(1-ld) + nw[4]*rel
                };
            });
            scores.sort((a, b) => b.score - a.score);
            lastChosenRelay = scores[0].idx;
        } catch { lastChosenRelay = Math.floor(Math.random() * 10); }
        // ======================================================

        try{
            const res=await axios.post(CFG.AGG_URL,{workerId:CFG.WORKER_ID,weights:nw,neuralNetwork:agent.extractBrain()});
            // Blend: 70% local + 30% global (same as Main, preserves local adaptation)
            if(res.data?.globalWeights) {
                const gw = res.data.globalWeights;
                agent.weights = agent.weights.map((w, i) => Math.round(w * 0.7 + gw[i] * 0.3));
            }
            if(res.data?.globalNeuralNetwork){agent.softRestoreBrain(res.data.globalNeuralNetwork);console.log(`      🌐 [${NAME}] FedAvg synced`);}
        }catch{}
        if (RECOVERY_STABILIZATION_ALPHA > 0) {
            agent.weights = agent.weights.map((w) =>
                w * (1 - RECOVERY_STABILIZATION_ALPHA) + 20 * RECOVERY_STABILIZATION_ALPHA
            );
        }
        lastS=[...st]; lastA=ai;
    }, CFG.LEARN_INT);
}

console.log(`==========================================`);
console.log(`🔥 CHARON WORKER: ${CFG.WORKER_ID}`);
console.log(`   Metrics: ${METRICS_DIR}`);
console.log(`==========================================`);
telemetry(); learning();
