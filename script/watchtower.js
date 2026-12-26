const path = require("path");
require("dotenv").config({ path: path.join(__dirname, '../.env') });
const { init: initRNG, getSeed } = require("./rng");
initRNG();
const { ethers } = require("ethers");
const axios = require('axios');
const fs = require("fs");
const csv = require('csv-parser');
const { DQNAgent } = require("./DQNAgent");
const { ReclaimClient } = require('@reclaimprotocol/zk-fetch');
const { modularExponentiation } = require('./lib/sequentialWork');

const PROJECT_ROOT = path.join(__dirname, '..');
const METRICS_DIR = process.env.EXPERIMENT_OUTPUT_DIR
    ? path.resolve(process.env.EXPERIMENT_OUTPUT_DIR)
    : path.join(PROJECT_ROOT, 'metrics');
if (!fs.existsSync(METRICS_DIR)) fs.mkdirSync(METRICS_DIR, { recursive: true });

const ACTIVE_SEED = getSeed().replace(/[^a-zA-Z0-9_-]/g, "_");
const WEIGHTS_LOG = path.join(METRICS_DIR, `scenario1_charon_weights_seed${ACTIVE_SEED}.csv`);
const BENCH_LOG   = path.join(METRICS_DIR, "node_benchmark_v2.csv");
const BRAIN_FILE  = path.join(METRICS_DIR, `brain_Main_Watchtower_seed${ACTIVE_SEED}.json`);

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

const DECAY_RATES  = [0.8, 0.8, 0.8, 0.8, 0.4, 0.4, 0.8, 0.8, 0.8, 0.8];
let simLoads = new Array(10).fill(0);
let simGas   = new Array(10).fill(15);
let step = 0; 
let lastChosenRelay = -1;

const BASE_LATENCY = [ 10,  10, 150, 150,  80,  80,  50,  50,  50,  50];
const BASE_GAS     = [ 40,  40,   5,   5,  30,  30,  15,  15,  15,  15];

const LOAD_DECAY = 0.80;
const TRAFFIC_PER_ROUTE = 800;
const AMBIENT_TRAFFIC_MIN = 300;
const AMBIENT_TRAFFIC_MAX = 1200;

(function initLoads() {
    simLoads[0] = 4000; simLoads[1] = 3500; simLoads[2] = 5000;
    simLoads[3] = 1500; simLoads[4] = 1000; simLoads[5] = 2000;
    simLoads[6] = 6000; simLoads[7] = 7000;
    simLoads[8] = 500; simLoads[9] = 800;
})();

function tickEnvironment() {
    for (let i = 0; i < 10; i++) {
        simLoads[i] = Math.floor(simLoads[i] * DECAY_RATES[i]);
    }

    for (let i = 0; i < 10; i++) {
        const relayBusyness = [1.5, 1.3, 1.0, 0.8, 0.7, 0.9, 1.2, 1.4, 0.6, 0.5][i];
        const ambient = (AMBIENT_TRAFFIC_MIN + Math.random() * (AMBIENT_TRAFFIC_MAX - AMBIENT_TRAFFIC_MIN)) * relayBusyness;
        simLoads[i] = Math.min(10000, simLoads[i] + Math.floor(ambient));
    }

    if (learnStep > 500 && learnStep <= 1000) {
        simLoads[0] = Math.min(10000, simLoads[0] + 3500 + Math.floor(Math.random() * 2000));
        simLoads[2] = Math.min(10000, simLoads[2] + 3000 + Math.floor(Math.random() * 1500));
        simLoads[6] = Math.min(10000, simLoads[6] + 2000 + Math.floor(Math.random() * 1000));
    }

    if (lastChosenRelay >= 0 && lastChosenRelay < 10) {
        simLoads[lastChosenRelay] = Math.min(10000, simLoads[lastChosenRelay] + TRAFFIC_PER_ROUTE);
    }

    for (let i = 0; i < 10; i++) {
        const loadFactor = simLoads[i] / 10000;
        let targetGas = BASE_GAS[i] + loadFactor * 40 + (Math.random() * 5);
        if (learnStep > 500 && learnStep <= 1000) {
            targetGas += 20;
        }
        simGas[i] = targetGas;
    }
}

function saveBrain(a) { try { fs.writeFileSync(BRAIN_FILE, JSON.stringify({ epsilon:a.epsilon, weights:a.weights, neuralNetwork:a.extractBrain(), lastSaved:new Date().toISOString() })); } catch(e){} }
function loadBrain(a) {
    if (fs.existsSync(BRAIN_FILE)) { try { const d=JSON.parse(fs.readFileSync(BRAIN_FILE,"utf8")); if(d.epsilon!==undefined)a.epsilon=d.epsilon; if(d.weights)a.weights=d.weights; if(d.neuralNetwork)a.restoreBrain(d.neuralNetwork); console.log(`🧠 Brain loaded ε=${a.epsilon.toFixed(3)}`); } catch(e){} }
    else console.log("🌱 Fresh start");
}

const CFG = {
    WORKER_ID: "Charon_Sentinel_Main", TELEMETRY_INTERVAL: 8000, VDF_ITER: 1048577,
    LEARN_INTERVAL: 8000, AGG_URL: "http://localhost:3000/submit_model", BATCH: 1,
    RECLAIM_ID: process.env.RECLAIM_ID||"", RECLAIM_SECRET: process.env.RECLAIM_SECRET||"",
    NGROK: process.env.NGROK_URL||"http://localhost:3001",
    TELEMETRY_MODE: (process.env.TELEMETRY_MODE || "simulation").toLowerCase()
};
const reclaim = new ReclaimClient(CFG.RECLAIM_ID, CFG.RECLAIM_SECRET);

const ABI = require("../artifacts/contracts/NewRelayRegistry.sol/NewRelayRegistry.json").abi;
const prov = new ethers.JsonRpcProvider(process.env.LOCAL_RPC_URL||"http://127.0.0.1:8545", undefined, {staticNetwork:true});
const wallet = new ethers.Wallet(process.env.WATCHTOWER_PRIVATE_KEY, prov);
const reg = new ethers.Contract(process.env.LOCAL_REGISTRY_ADDRESS, ABI, wallet);

const PORTS = [8545,8546,8547,8553,8554,8566,8567,8568,8569,8570];
const RELAYS = PORTS.map((p,i) => ({ name:`RC${i+1}`, id:ethers.id(`RC${i+1}`), rpc:`http://127.0.0.1:${p}`, provider: new ethers.JsonRpcProvider(`http://127.0.0.1:${p}`, undefined, {staticNetwork:true}) }));

const agent = new DQNAgent();
agent.weights = [20,20,20,20,20];
loadBrain(agent);
let buf=[], lastS=null, lastA=null, loads=new Array(10).fill(0);
let rewardHistory = [];

function computeSequentialWorkStatement(seed, iter) { return modularExponentiation(seed, iter); }

async function getMetrics(relay, curStep, wts) {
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

async function telemetryLoop() {
    console.log("🛡️  [Loop 1] Telemetry Started");
    let nonce = await wallet.getNonce("pending"), scanning=false;
    setInterval(async()=>{
        if(scanning)return; scanning=true; step++;

        const phase = learnStep <= 500 ? 'NORMAL' : learnStep <= 1000 ? '🔥 BURST' : '✅ RECOVERY';
        console.log(`\n[${new Date().toLocaleTimeString()}] 🔄 Telemetry #${step} [Phase: ${phase}]`);

        let sL=0,sLd=0,sC=0,sS=0,sT=0,mxL=0;
        const results = await Promise.all(RELAYS.map(async r=>({relay:r,m:await getMetrics(r,step,agent.weights)})));
        results.forEach((r,i)=>{loads[i]=r.m.load;});
        results.forEach(r=>{sL+=r.m.latency;sLd+=r.m.load;sC+=Number(ethers.formatUnits(r.m.cost,"gwei"));sS+=Number(r.m.success);sT+=(r.m.load*500/10000);if(r.m.load>mxL)mxL=r.m.load;});
        buf.push({lat:sL/10,load:sLd/10,cost:sC/10,rel:sS/10,thr:sT/10,maxNodeLoad:mxL});
        if(buf.length>50)buf.shift();

        for(const{relay,m}of results){
            try{
                const costGwei = BigInt(Math.round(Number(ethers.formatUnits(m.cost,"gwei"))));
                const disp=m.load>2000?`🔥${(m.load/100).toFixed(1)}%`:`${(m.load/100).toFixed(1)}%`;

                const tx1 = await reg.requestMetricUpdate(relay.id, {nonce:nonce++, gasLimit:500000});
                const rc1 = await tx1.wait();
                const topic = reg.interface.getEvent("ChallengeRequested").topicHash;
                const log = rc1.logs.find(l=>l.topics[0]===topic);
                if(!log) { console.error(`   ⚠️ ${relay.name}: No challenge event`); continue; }
                const cn = reg.interface.parseLog(log).args.nonce;

                const vs=Date.now(); const vo=computeSequentialWorkStatement(cn, CFG.VDF_ITER); const vt=Date.now()-vs;

                let zktlsTime=0, proofSize=0, serializedProof, payloadStatus="UNAVAILABLE";
                try {
                    const url=`${CFG.NGROK}/api/echo?relay=${relay.name}&load=${m.load}&cost=${costGwei}&success=${m.success}&latency=${m.latency}`;
                    const ps=Date.now(); const prf=await reclaim.zkFetch(url,{method:'GET'}); zktlsTime=Date.now()-ps;
                    serializedProof = ethers.hexlify(ethers.toUtf8Bytes(JSON.stringify(prf)));
                    proofSize = (serializedProof.length-2)/2;
                    payloadStatus = "RECLAIM_FETCHED_NOT_ONCHAIN_VERIFIED";
                } catch(zkErr) {
                    if (CFG.TELEMETRY_MODE !== "simulation") throw new Error(`Endpoint attestation unavailable in verified mode: ${zkErr.message}`);
                    serializedProof = ethers.hexlify(ethers.toUtf8Bytes(JSON.stringify({
                        simulationOnly:true, relay:relay.name, load:m.load, cost:costGwei.toString(), timestamp:Date.now()
                    })));
                    proofSize = (serializedProof.length-2)/2;
                    payloadStatus = "SIMULATION_ONLY";
                }

                console.log(`   📡 ${relay.name} | SyntheticLat:${m.latency}ms | Load:${disp} | Cost:${costGwei} | ModExp:${vt}ms | ${payloadStatus}`);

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

function calcReward(currentState, prevState, maxLoadInNetwork) {
    const chosenIdx = lastChosenRelay >= 0 ? lastChosenRelay : 0;
    
    const ld = simLoads[chosenIdx] / 10000; 
    const lt = Math.min((BASE_LATENCY[chosenIdx] + ld * 450) / 500, 1.0); 
    const gs = Math.min(simGas[chosenIdx] / 75, 1.0);
    const rl = simLoads[chosenIdx] > 8000 ? 0.95 : 1.0;
    
    let avgLd = 0, avgLt = 0, avgGs = 0, avgRl = 0;
    for(let i=0; i<10; i++) {
        const _ld = simLoads[i] / 10000;
        avgLd += _ld;
        avgLt += Math.min((BASE_LATENCY[i] + _ld * 450) / 500, 1.0);
        avgGs += Math.min(simGas[i] / 75, 1.0);
        avgRl += (simLoads[i] > 8000 ? 0.95 : 1.0);
    }
    avgLd /= 10; avgLt /= 10; avgGs /= 10; avgRl /= 10;
    
    const loadAdvantage = avgLd - ld;
    const latAdvantage  = avgLt - lt;
    const gasAdvantage  = avgGs - gs;
    const relAdvantage  = rl - avgRl;
    
    let reward = (loadAdvantage + latAdvantage + gasAdvantage + relAdvantage * 2.0) * 2.5;
    
    if (ld > 0.8) {
        reward -= (ld - 0.8) * 5.0; 
    }
    
    if (rl >= 1.0 && ld < 0.4) {
        reward += 0.5;
    }

    return Math.max(-1.5, Math.min(2.5, reward));
}

let learnStep = 0;

async function learningLoop(){
    console.log("🧠  [Loop 2] FRL Learning Started (Self-contained, closed-loop)");
    setInterval(async()=>{
        learnStep++;

        if (learnStep === 501) {
            const bumpTo = Math.max(agent.epsilon, 0.40);
            console.log(`      ⚡ Phase Transition → BURST: Epsilon bumped ${agent.epsilon.toFixed(3)} → ${bumpTo.toFixed(3)}`);
            agent.epsilon = bumpTo;
            agent.flushMemory(0.5);
            console.log(`      🗑️  Flushed replay buffer (kept 50% newest)`);
        }
        if (learnStep === 1001) {
            const bumpTo = Math.max(agent.epsilon, 0.15);
            console.log(`      ⚡ Phase Transition → RECOVERY: Epsilon bumped ${agent.epsilon.toFixed(3)} → ${bumpTo.toFixed(3)}`);
            agent.epsilon = bumpTo;
            agent.flushMemory(0.7);
            console.log(`      🗑️  Flushed replay buffer (kept 70% newest)`);
        }

        tickEnvironment();
        const phase = learnStep <= 500 ? 'NORMAL' : learnStep <= 1000 ? '🔥 BURST' : '✅ RECOVERY';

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

            loads[i] = ld;
        }

        const mxN = maxLoad / 10000;
        const st = [
            Math.min((totalLat / 10) / 500, 1),
            Math.min((totalLoad / 10) / 10000, 1),
            Math.min((totalGas / 10) / 75, 1),
            (totalRel / 10) / 10000,
            Math.min((totalLoad / 10) * 500 / 10000 / 500, 1)
        ];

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

        const ai = agent.act(st);
        const nw = agent.getWeightsFromAction(ai);
        agent.weights = nw;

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

        try {
            const res = await axios.post(CFG.AGG_URL, { workerId: CFG.WORKER_ID, weights: nw, neuralNetwork: agent.extractBrain() });
            if (res.data?.globalWeights) {
                const gw = res.data.globalWeights;
                agent.weights = agent.weights.map((w, i) => Math.round(w * 0.7 + gw[i] * 0.3));
            }
            if (res.data?.globalNeuralNetwork) { agent.softRestoreBrain(res.data.globalNeuralNetwork); console.log("      🌐 FedAvg synced"); }
        } catch {}

        lastS = [...st]; lastA = ai;
    }, CFG.LEARN_INTERVAL);
}

async function main(){
    console.log("==========================================");
    console.log("CHARON WATCHTOWER v2: ZK-TLS + INTELLIGENCE");
    console.log(`   Metrics: ${METRICS_DIR}`);
    console.log("==========================================");
    telemetryLoop(); learningLoop();
}
main().catch(console.error);
