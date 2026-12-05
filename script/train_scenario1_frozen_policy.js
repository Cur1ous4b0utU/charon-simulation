"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");
const { argValue, numericArg } = require("./lib/experiment");
const { init: initRng } = require("./rng");
const { DQNAgent } = require("./DQNAgent");
const { generateCommonWorkload, stateFromRequest, chooseRelay, executeRoute, rewardForOutcome } = require("./lib/scenario1-common");
const { parseSeedList, sha256Value } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const trainSeeds = parseSeedList(argValue("train-seeds", "101,102,103,104,105,106,107,108,109,110"));
const stepsPerSeed = numericArg("steps-per-seed", 3000);
const masterSeed = String(argValue("seed", "Charon2026-scenario1-frozen-v1"));
const runId = String(argValue("run-id", "scenario1-centralized-ablation-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario1-ablation", runId)));
const shouldRun = process.argv.includes("--run");
if (!Number.isInteger(stepsPerSeed) || stepsPerSeed < 100) throw new RangeError("--steps-per-seed must be an integer >= 100");

const policyPath = path.join(outputDir, "frozen-policy.json");
const episodesPath = path.join(outputDir, "training-episodes.csv");
const manifestPath = path.join(outputDir, "run-manifest.json");

function gitState() {
    try {
        return {
            commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(),
            dirty: execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" }).trim().length > 0,
        };
    } catch { return { commit: null, dirty: null }; }
}

async function main() {
    console.log(`Scenario 1 CENTRALIZED DQN ABLATION preflight for ${runId}`);
    console.log(`  Train seeds:     ${trainSeeds.join(",")}`);
    console.log(`  Steps per seed:  ${stepsPerSeed}`);
    console.log(`  Total steps:     ${trainSeeds.length * stepsPerSeed}`);
    console.log(`  Output:          ${outputDir}`);
    console.log("  FRL semantics:    NONE; this command trains one centralized DQN ablation");
    console.log("  Evaluation:      excluded; this command only trains and freezes a centralized policy");
    if (!shouldRun) {
        console.log("Preflight passed. No training was performed (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite existing run directory: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    initRng(masterSeed);
    const agentConfig = {
        learningRate: 0.0005, discountFactor: 0.95, epsilon: 1,
        epsilonMin: 0.01, epsilonDecay: 0.998, batchSize: 32,
        memorySize: 10000, targetUpdateFreq: 50,
    };
    const agent = new DQNAgent(agentConfig);
    const episodeRows = ["train_seed,steps,total_reward,mean_reward,final_epsilon,train_updates,final_w_sec,final_w_lat,final_w_cost,final_w_load,final_w_rel\n"];
    try {
        for (let episode = 0; episode < trainSeeds.length; episode++) {
            const trainSeed = trainSeeds[episode];
            const workload = generateCommonWorkload(`train-${trainSeed}`, stepsPerSeed);
            const availability = {};
            agent.weights = [20, 20, 20, 20, 20];
            let previous = null; let totalReward = 0;
            for (const request of workload.requests) {
                const state = stateFromRequest(request);
                if (previous) await agent.train(previous.state, previous.action, previous.reward, state);
                const action = agent.act(state);
                agent.weights = agent.getWeightsFromAction(action);
                const choice = chooseRelay(request, agent.weights, availability);
                const outcome = executeRoute(request, choice, availability);
                const reward = rewardForOutcome(request, choice, outcome);
                totalReward += reward;
                previous = { state, action, reward };
            }
            episodeRows.push([trainSeed, stepsPerSeed, totalReward, totalReward / stepsPerSeed,
                agent.epsilon, agent.trainCount, ...agent.weights].join(",") + "\n");
            console.log(`Episode ${episode + 1}/${trainSeeds.length} seed=${trainSeed}: mean reward=${(totalReward / stepsPerSeed).toFixed(6)}, epsilon=${agent.epsilon.toFixed(6)}`);
        }

        const brain = agent.extractBrain();
        const frozenPolicy = {
            schemaVersion: 1,
            policy: "CHARON_CENTRALIZED_DQN_FROZEN_ABLATION",
            createdAtUtc: new Date().toISOString(),
            masterSeed,
            trainSeeds,
            workload: { generator: "scenario1-workload:v1", seedNamespace: "train-{seed}", stepsPerSeed },
            architecture: { stateSize: 5, hiddenLayers: [64, 64], actionSize: 5 },
            hyperparameters: agentConfig,
            training: { totalSteps: trainSeeds.length * stepsPerSeed, trainUpdates: agent.trainCount, finalEpsilon: agent.epsilon },
            evaluationContract: {
                neuralWeightsFrozen: true,
                epsilon: 0,
                replayTraining: false,
                resetMautWeightsPerSeed: [20, 20, 20, 20, 20],
                heldOutSeedsMustBeDisjoint: true,
            },
            brain,
            brainSha256: sha256Value(brain),
        };
        fs.writeFileSync(policyPath, JSON.stringify(frozenPolicy, null, 2));
        fs.writeFileSync(episodesPath, episodeRows.join(""));
        fs.writeFileSync(manifestPath, JSON.stringify({
            schemaVersion: 1, runId, scenario: "scenario1_centralized_dqn_ablation", provenance: "SYNTHETIC_CENTRALIZED_TRAIN_ONLY",
            createdAtUtc: new Date().toISOString(), config: { masterSeed, trainSeeds, stepsPerSeed, agentConfig },
            evaluationDataUsed: false, files: [path.basename(policyPath), path.basename(episodesPath)],
            policySha256: frozenPolicy.brainSha256, git: gitState(), environment: { node: process.version, platform: os.platform(), cpu: os.cpus()[0]?.model },
        }, null, 2));
        console.log(`Frozen policy written to ${policyPath}`);
        console.log(`Policy SHA-256: ${frozenPolicy.brainSha256}`);
    } finally {
        agent.dispose();
    }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
