"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { SACAgentV26 } = require("./SACAgentV26");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList } = require("./lib/scenario1-frozen");
const { generateV25Workload } = require("./lib/v25-application-objectives");
const { validateV26Config, V26SacEnvironment, runFrozenActorEpisode } = require("./lib/v26-sac-environment");

const ROOT = path.join(__dirname, "..");
const configPath = path.resolve(argValue("config", path.join(ROOT, "configs", "protocol-v2.6-centralized-sac-characterization.json")));
const config = JSON.parse(fs.readFileSync(configPath, "utf8").replace(/^\uFEFF/, ""));
const v25Path = path.resolve(ROOT, config.sourceObjectiveProtocol);
const v25 = JSON.parse(fs.readFileSync(v25Path, "utf8").replace(/^\uFEFF/, ""));
validateV26Config(config, v25);

const algorithmSeeds = parseSeedList(argValue("algorithm-seeds", config.seedGovernance.canonicalAlgorithmSeeds.join(",")))
    .map(Number);
const smoke = process.argv.includes("--smoke");
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const canonicalEpisodes = config.training.episodesPerAlgorithmSeed;
const episodes = numericArg("episodes", smoke ? 8 : canonicalEpisodes);
const runId = String(argValue("run-id", smoke ? "v26-centralized-sac-smoke-01" : "v26-centralized-sac-training-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario5-v26", runId)));

function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const escape = value => {
        const text = Array.isArray(value) || (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}

function agentConfig(algorithmSeed) {
    const training = config.training; const action = config.action;
    return {
        seed: `CHARON_V26_ALGORITHM_SEED:${algorithmSeed}`,
        stateSize: config.environment.stateDimension,
        currentWeightOffset: config.environment.stateDimension - 5,
        bounds: action.bounds, smoothingBeta: action.smoothingBeta,
        maxCoordinateDelta: action.maxCoordinateDeltaPerEpoch,
        actorHiddenUnits: training.actorHiddenUnits, criticHiddenUnits: training.criticHiddenUnits,
        actorLearningRate: training.actorLearningRate, criticLearningRate: training.criticLearningRate,
        discountFactor: training.discountFactorPerEpoch, batchSize: smoke ? 8 : training.batchSize,
        replayCapacity: smoke ? 256 : training.replayCapacity,
        warmupTransitions: smoke ? 8 : training.replayWarmupTransitions,
        gradientStepsPerTransition: training.updateToDataRatio,
        targetPolyakTau: training.targetPolyakTau,
        automaticEntropyTuning: training.automaticEntropyTuning,
        initialAlpha: training.initialTemperatureAlpha, targetEntropy: training.targetEntropy,
        alphaLearningRate: training.alphaLearningRate,
        logStdMin: training.logStdBounds[0], logStdMax: training.logStdBounds[1],
    };
}

function schedule(episodeIndex) {
    const families = config.training.families;
    const environmentSeeds = config.seedGovernance.environmentDevelopmentSeeds;
    return {
        family: families[episodeIndex % families.length],
        environmentSeed: environmentSeeds[Math.floor(episodeIndex / families.length) % environmentSeeds.length],
    };
}

function validateArguments() {
    if (!Number.isInteger(episodes) || episodes <= 0) throw new RangeError("episodes must be a positive integer");
    if (!algorithmSeeds.length || algorithmSeeds.some(seed => !Number.isInteger(seed)
        || !config.seedGovernance.canonicalAlgorithmSeeds.includes(seed))) {
        throw new Error("algorithm seeds must be selected from the predeclared 1--20 list");
    }
    if (!smoke && episodes !== canonicalEpisodes) {
        throw new Error(`Canonical V2.6 training requires exactly ${canonicalEpisodes} episodes per algorithm seed`);
    }
}

function loadWorkloads() {
    const cache = new Map();
    for (const environmentSeed of config.seedGovernance.environmentDevelopmentSeeds) {
        for (const family of config.training.families) {
            cache.set(`${environmentSeed}|${family}`, generateV25Workload(v25, environmentSeed, family));
        }
    }
    return cache;
}

async function trainOne(algorithmSeed, workloadCache) {
    const seedDir = path.join(outputDir, `algorithm-seed-${algorithmSeed}`);
    const completeFile = path.join(seedDir, "complete.json");
    if (fs.existsSync(completeFile)) {
        if (!resume) throw new Error(`Refusing to overwrite completed algorithm seed ${algorithmSeed}; use --resume or a fresh run ID`);
        console.log(`Algorithm seed ${algorithmSeed}: already complete`); return;
    }
    if (fs.existsSync(seedDir) && !resume) throw new Error(`Refusing to overwrite incomplete ${seedDir}; use --resume or a fresh run ID`);
    if (fs.existsSync(seedDir) && resume) {
        throw new Error(`Algorithm seed ${algorithmSeed} is incomplete. Use a fresh run ID; exact neural optimizer resume is intentionally not approximated.`);
    }
    fs.mkdirSync(seedDir, { recursive: true });
    const agent = new SACAgentV26(agentConfig(algorithmSeed));
    const episodeRows = []; const decisionRows = []; const learningRows = []; const evaluationRows = [];
    const start = process.hrtime.bigint(); let nonFinite = false;
    try {
        for (let episode = 0; episode < episodes; episode++) {
            const cell = schedule(episode); const workload = workloadCache.get(`${cell.environmentSeed}|${cell.family}`);
            const environment = new V26SacEnvironment({ config, v25Protocol: v25, workload });
            let state = environment.reset().state; let lastMetrics = null;
            while (true) {
                const action = agent.act(state, { deterministic: false });
                const transition = environment.step(action);
                lastMetrics = agent.trainTransition({ state, rawLatent: action.rawLatent,
                    targetWeights: action.targetWeights, effectiveWeights: action.effectiveWeights,
                    reward: transition.reward, nextState: transition.nextState, done: transition.done });
                const d = transition.diagnostics;
                decisionRows.push({ algorithm_seed: algorithmSeed, episode: episode + 1,
                    environment_seed: cell.environmentSeed, family: cell.family, epoch: d.epoch,
                    raw_action: d.rawLatent, target_weights: d.targetWeights,
                    effective_applied_weights: d.effectiveWeights,
                    max_coordinate_change: d.maxCoordinateChange, reward_unscaled: d.unscaledReward,
                    reward_scaled: d.scaledReward, actor_log_probability: d.actorLogProbability,
                    q1_loss: lastMetrics?.q1Loss ?? "", q2_loss: lastMetrics?.q2Loss ?? "",
                    actor_loss: lastMetrics?.actorLoss ?? "", alpha: lastMetrics?.alpha ?? agent.alphaValue() });
                if (lastMetrics) learningRows.push({ algorithm_seed: algorithmSeed, train_step: agent.trainSteps,
                    replay_size: agent.replay.length, ...lastMetrics });
                state = transition.nextState;
                if (transition.done) break;
            }
            const result = environment.result();
            const movements = result.decisions.map(row => row.effectiveWeights.reduce((sum, value, index) =>
                sum + Math.abs(value - row.previousWeights[index]), 0));
            const boundHits = result.decisions.flatMap(row => row.effectiveWeights).filter(value =>
                Math.abs(value - config.action.bounds.min) < 1e-5 || Math.abs(value - config.action.bounds.max) < 1e-5).length;
            episodeRows.push({ algorithm_seed: algorithmSeed, episode: episode + 1,
                environment_seed: cell.environmentSeed, family: cell.family,
                constrained_utility: result.constrainedUtility, mean_base_utility: result.meanBaseUtility,
                aggregate_operational_violation: result.aggregateOperationalViolation,
                success_rate: result.successRate, mean_cost_gwei: result.meanCostGwei, p95_e2e_ms: result.p95E2eMs,
                mean_action_l1_movement: mean(movements), bound_saturation_rate: boundHits / (result.decisions.length * 5),
                alpha: agent.alphaValue(), replay_size: agent.replay.length, train_steps: agent.trainSteps });

            const cadence = smoke ? episodes : config.training.evaluationCadenceEpisodes;
            if ((episode + 1) % cadence === 0 || episode + 1 === episodes) {
                const scores = [];
                for (const family of config.training.families) {
                    const devWorkload = workloadCache.get(`${config.seedGovernance.environmentDevelopmentSeeds[0]}|${family}`);
                    scores.push(runFrozenActorEpisode({ config, v25Protocol: v25, workload: devWorkload, agent }).constrainedUtility);
                }
                evaluationRows.push({ algorithm_seed: algorithmSeed, episode: episode + 1,
                    mean_deterministic_training_environment_utility: mean(scores), alpha: agent.alphaValue() });
            }
            if ((episode + 1) === 1 || (episode + 1) % Math.max(1, Math.floor(episodes / 10)) === 0) {
                console.log(`  algorithm=${algorithmSeed} episode=${episode + 1}/${episodes} utility=${result.constrainedUtility.toFixed(6)} alpha=${agent.alphaValue().toFixed(5)}`);
            }
        }
        nonFinite = [...episodeRows, ...learningRows].some(row => Object.values(row)
            .some(value => typeof value === "number" && !Number.isFinite(value)));
        if (nonFinite) throw new Error("Non-finite V2.6 training output");
        const actor = agent.extractActorParameters(); const actorBuffer = Buffer.from(actor.buffer);
        const model = { schemaVersion: 1, protocolVersion: config.protocolVersion, algorithmSeed,
            actorArchitecture: [config.environment.stateDimension, ...config.training.actorHiddenUnits, 8],
            actorShapes: agent.actorShapes(), actorParameterCount: agent.actorParameterCount(),
            criticParameterCountEach: agent.criticParameterCount(),
            actionSemantics: { rawLatentDimension: 4, targetWeights: true,
                criticAndReplayAction: "effective_applied_weights", smoothingBeta: config.action.smoothingBeta,
                maxCoordinateDeltaPerEpoch: config.action.maxCoordinateDeltaPerEpoch },
            trainingBudget: { episodes, transitions: episodes * config.training.epochTransitionsPerEpisode,
                fixedBudgetNoEarlyStopping: true }, finalAlpha: agent.alphaValue(),
            actorSha256: sha256(actorBuffer), flatActor: Array.from(actor) };
        fs.writeFileSync(path.join(seedDir, "frozen-actor.json"), JSON.stringify(model));
        csv(path.join(seedDir, "episode-summary.csv"), episodeRows);
        csv(path.join(seedDir, "decision-trace.csv"), decisionRows);
        csv(path.join(seedDir, "learning-trace.csv"), learningRows);
        csv(path.join(seedDir, "deterministic-training-evaluation.csv"), evaluationRows);
        const elapsedSeconds = Number(process.hrtime.bigint() - start) / 1e9;
        const completion = { schemaVersion: 1, protocolVersion: config.protocolVersion, algorithmSeed,
            canonical: !smoke && episodes === canonicalEpisodes, episodes,
            transitions: episodes * config.training.epochTransitionsPerEpisode,
            finalAlpha: agent.alphaValue(), actorSha256: model.actorSha256, nonFinite,
            elapsedSeconds, validationSeedsTouched: false, finalSeedsTouched: false };
        fs.writeFileSync(completeFile, JSON.stringify(completion, null, 2));
        console.log(`Algorithm seed ${algorithmSeed} complete in ${elapsedSeconds.toFixed(1)}s: ${seedDir}`);
    } finally { agent.dispose(); }
}

async function main() {
    validateArguments();
    const canonical = !smoke && episodes === canonicalEpisodes
        && algorithmSeeds.length === config.seedGovernance.canonicalAlgorithmSeeds.length
        && algorithmSeeds.every((seed, index) => seed === config.seedGovernance.canonicalAlgorithmSeeds[index]);
    console.log(`CHARON V2.6 centralized SAC ${smoke ? "smoke" : "training"} preflight`);
    console.log(`  Algorithm seeds: ${algorithmSeeds.join(",")}`);
    console.log(`  Environment:     seeds 101--110 x ${config.training.families.length} families`);
    console.log(`  Budget:          ${episodes} episodes = ${episodes * config.training.epochTransitionsPerEpisode} epoch transitions/model`);
    console.log(`  Action:          raw -> bounded target -> effective (beta=${config.action.smoothingBeta}); critics use effective`);
    console.log(`  Output:          ${outputDir}`); console.log(`  Canonical set:   ${canonical}`);
    console.log("  Full stack:      not required; seeds 41--80 and proof/testnet stack are blocked");
    if (!shouldRun) { console.log("Preflight passed. No training was run (add --run)."); return; }
    fs.mkdirSync(outputDir, { recursive: true }); const workloadCache = loadWorkloads();
    for (const seed of algorithmSeeds) await trainOne(seed, workloadCache);
    const completionFiles = algorithmSeeds.map(seed => path.join(outputDir, `algorithm-seed-${seed}`, "complete.json"));
    if (!completionFiles.every(fs.existsSync)) throw new Error("Not all requested V2.6 algorithm seeds completed");
    const summary = completionFiles.map(file => JSON.parse(fs.readFileSync(file, "utf8")));
    fs.writeFileSync(path.join(outputDir, "training-index.json"), JSON.stringify({ schemaVersion: 1,
        protocolVersion: config.protocolVersion, canonical, smoke, algorithmSeeds, episodes,
        environmentSeeds: config.seedGovernance.environmentDevelopmentSeeds,
        families: config.training.families, completedModels: summary.length,
        actorHashes: summary.map(item => ({ algorithmSeed: item.algorithmSeed, sha256: item.actorSha256 })),
        validationSeedsTouched: false, finalSeedsTouched: false }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v26_centralized_sac_training",
        seed: algorithmSeeds.join("-"), config: { runId, protocolVersion: config.protocolVersion,
            canonical, smoke, algorithmSeeds, episodes, validationSeedsTouched: false,
            finalSeedsTouched: false, proofStackTouched: false }, files: ["training-index.json"] });
    console.log(`V2.6 centralized SAC training set complete: ${outputDir}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
