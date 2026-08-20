#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { V28CumulativeSacEnvironment } = require("./lib/v28-cumulative-sac-environment");
const { addVectors, attackUpdates, l2Norm, rfaAggregateUpdates, subtractVectors }
    = require("./lib/byzpg-inspired-rfa");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "centered-five-byzpg-inspired-rfa-sac-v1.json");

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function sha256Vector(vector) { return crypto.createHash("sha256")
    .update(Buffer.from(Float64Array.from(vector).buffer)).digest("hex"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const escape = value => { const text = String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function atomicJson(file, value) {
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n"); fs.renameSync(temporary, file);
}
function parseSeeds(value) { return String(value).split(",").map(Number)
    .filter(Number.isFinite).map(Math.trunc); }
function shuffleIndices(count, label) {
    const rng = seedrandom(label); const values = Array.from({ length: count }, (_, index) => index);
    for (let index = values.length - 1; index > 0; index--) {
        const target = Math.floor(rng() * (index + 1)); [values[index], values[target]] = [values[target], values[index]];
    }
    return values;
}
function archiveIncomplete(directory) {
    const archived = `${directory}.incomplete-${Date.now()}`;
    fs.renameSync(directory, archived); return archived;
}
function agentOptions(runtime, seed, networkSeed, smoke, rounds) {
    const t = runtime.training;
    return { seed, networkSeed, rng: seedrandom(`${seed}:RNG`),
        stateSize: runtime.environment.stateDimension, actionDimension: runtime.action.stochasticDimension,
        actorHiddenUnits: t.actorHiddenUnits, criticHiddenUnits: t.criticHiddenUnits,
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: smoke ? 2 : t.batchSize,
        replayCapacity: smoke ? 64 : t.replayCapacity,
        warmupTransitions: smoke ? 2 : t.replayWarmupTransitions,
        gradientStepsPerTransition: t.updateToDataRatio, targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning, initialAlpha: t.initialTemperatureAlpha,
        targetEntropy: t.targetEntropy, alphaLearningRate: t.alphaLearningRate,
        logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1],
        behaviorCloningCoefficientStart: 0, behaviorCloningCoefficientEnd: 0,
        behaviorCloningDecaySteps: rounds };
}
function cellFromIndex(runtime, cell) {
    const schedules = runtime.environment.scheduleFamilies; const profiles = runtime.environment.relayProfiles;
    return { schedule: schedules[cell % schedules.length],
        profile: profiles[Math.floor(cell / schedules.length)] };
}
function workerCell(runtime, workerIndex, round) {
    const sharedIndex = runtime.federation.sharedCoverageRounds.indexOf(round);
    if (sharedIndex >= 0) return { ...cellFromIndex(runtime,
        runtime.federation.sharedCoverageCellIndices[sharedIndex]), partitionMode: "shared_coverage" };
    const cells = runtime.environment.scheduleFamilies.length * runtime.environment.relayProfiles.length;
    return { ...cellFromIndex(runtime, workerIndex % cells), partitionMode: "private_noniid" };
}

function validate(config, runtime, smoke, trainingSeeds) {
    const binding = config.runtimeBinding ?? { mappingId: "centered_five", stochasticDimension: 5,
        actorParameterCount: 21258, actorOutputDimension: 10 };
    if (!String(config.protocolVersion).includes("byzpg-inspired")
        || config.scope.exactByzPG !== false || config.scope.exactDecByzPG !== false
        || config.scope.authorValidated !== false
        || config.scope.implementationEquivalenceEstablished !== false
        || runtime.action.mappingId !== binding.mappingId
        || runtime.action.stochasticDimension !== binding.stochasticDimension
        || runtime.action.maximumCoordinateDeltaPerEpoch !== 4) throw new Error("Comparator scope/runtime mismatch");
    if (sha256File(path.resolve(ROOT, config.sourceRuntimeConfig)) !== config.sourceRuntimeConfigSha256) {
        throw new Error("Comparator source provenance checksum mismatch");
    }
    const ensembleShard = process.argv.includes("--ensemble-shard");
    const expected = smoke ? [config.smokeTrainingSeed] : config.trainingSeeds;
    if (ensembleShard ? (trainingSeeds.length !== 1 || !expected.includes(trainingSeeds[0]))
        : trainingSeeds.join(",") !== expected.join(",")) throw new Error("Comparator training seed role changed");
    const forbidden = new Set([...config.governance.lockedValidationSeeds, ...config.governance.lockedFinalSeeds,
        ...config.evaluationSeeds]);
    if (trainingSeeds.some(seed => forbidden.has(seed))) throw new Error("Training attempted to consume evaluation/locked seeds");
    if (config.federation.aggregation !== "rfa_on_actor_updates" || config.federation.rfaIterations !== 8
        || config.federation.rfaNu !== 0.1 || config.federation.actorOnlyFederation !== true
        || config.initialization.independentFreshSeededNetworks !== true
        || config.initialization.charonCheckpointUsed !== false
        || config.initialization.teacherOrDaggerUsed !== false) {
        throw new Error("ByzPG-inspired aggregation invariant changed");
    }
}

async function trainOne({ config, runtime, v27, sourceGate, trainingSeed, smoke, resume, outputDir }) {
    const seedDir = path.join(outputDir, `algorithm-seed-${trainingSeed}`); const completeFile = path.join(seedDir, "complete.json");
    if (fs.existsSync(completeFile)) {
        if (!resume) throw new Error(`Refusing to overwrite completed comparator seed ${trainingSeed}; use --resume`);
        console.log(`  Comparator seed ${trainingSeed}: already complete`); return;
    }
    if (fs.existsSync(seedDir)) {
        if (!resume) throw new Error(`Refusing to overwrite incomplete ${seedDir}; use --resume`);
        console.log(`  Archived incomplete seed at ${archiveIncomplete(seedDir)}`);
    }
    fs.mkdirSync(seedDir, { recursive: true });
    const workersCount = smoke ? 6 : config.federation.workers;
    const rounds = smoke ? 2 : config.federation.rounds;
    const transactions = smoke ? 400 : config.environment.transactions;
    const epochRequests = config.environment.epochRequests;
    const faultBudget = smoke ? 1 : config.federation.byzantineWorkers;
    const commonNetworkSeed = `AAMAS24-BYZPG-INSPIRED-RFA-SAC:${trainingSeed}:FRESH-COMMON-NETWORK`;
    const workers = Array.from({ length: workersCount }, (_, worker) => new SACResidualAgentV28(
        agentOptions(runtime, `BYZPG-INSPIRED:${trainingSeed}:WORKER:${worker}`, commonNetworkSeed, smoke, rounds)));
    const roundRows = []; const started = process.hrtime.bigint();
    try {
        const commonFederated = workers[0].extractFederatedParameters();
        for (let worker = 1; worker < workers.length; worker++) workers[worker].restoreFederatedParameters(commonFederated);
        let acceptedActor = workers[0].extractActorParameters();
        const actorShapes = workers[0].actorShapes();
        const binding = config.runtimeBinding ?? { actorParameterCount: 21258, actorOutputDimension: 10 };
        if (acceptedActor.length !== binding.actorParameterCount
            || actorShapes.at(-1)?.join(",") !== String(binding.actorOutputDimension)) {
            throw new Error("Fresh independent comparator actor architecture mismatch");
        }
        const attackerIndices = shuffleIndices(workersCount, `BYZPG-INSPIRED:${trainingSeed}:ATTACKERS`).slice(0, faultBudget);
        for (let round = 1; round <= rounds; round++) {
            const utilities = []; let localUpdates = 0;
            for (let workerIndex = 0; workerIndex < workers.length; workerIndex++) {
                const worker = workers[workerIndex]; const cell = workerCell(runtime, workerIndex, round);
                const workload = generateV27Workload(v27,
                    `BYZPG-INSPIRED-TRAIN-${trainingSeed}-W${workerIndex}-R${round}`,
                    cell.schedule, cell.profile, transactions, epochRequests);
                const environment = new V28CumulativeSacEnvironment({ config: runtime, v27Protocol: v27, sourceGate, workload });
                let state = environment.reset().state;
                while (true) {
                    const action = worker.act(state, { deterministic: false }); const transition = environment.step(action);
                    const metrics = worker.trainTransition({ state, residualAction: action.residualAction,
                        reward: transition.reward, nextState: transition.nextState, done: transition.done });
                    if (metrics) localUpdates++; state = transition.nextState; if (transition.done) break;
                }
                utilities.push(environment.result().constrainedUtility);
            }
            const actorUpdates = workers.map(worker => subtractVectors(worker.extractActorParameters(), acceptedActor));
            const condition = config.federation.attackCurriculum[(round - 1) % config.federation.attackCurriculum.length];
            const submitted = attackUpdates(actorUpdates, attackerIndices, condition,
                { largeNoiseMultiplier: config.federation.largeNoiseMultiplier });
            const aggregate = rfaAggregateUpdates(submitted,
                { iterations: config.federation.rfaIterations, nu: config.federation.rfaNu });
            acceptedActor = addVectors(acceptedActor, aggregate.vector);
            for (const worker of workers) {
                worker.restoreActorParameters(acceptedActor, actorShapes);
                if (config.federation.resetActorOptimizerAfterBroadcast) worker.resetOptimizers();
            }
            const row = { training_seed: trainingSeed, initialization: "fresh_seeded_independent", round,
                attack_condition: condition, workers: workersCount, fault_budget: faultBudget,
                mean_local_utility: mean(utilities), local_sac_updates: localUpdates,
                mean_honest_update_l2: mean(actorUpdates.filter((_, index) => !attackerIndices.includes(index)).map(l2Norm)),
                aggregate_update_l2: l2Norm(aggregate.vector), rfa_iterations: aggregate.iterations,
                rfa_nu: aggregate.nu, final_rfa_movement: aggregate.trace.at(-1).movement,
                actor_sha256: sha256Vector(acceptedActor) };
            roundRows.push(row);
            atomicJson(path.join(seedDir, `checkpoint-round-${round}.json`), {
                schemaVersion: 1, protocolVersion: config.protocolVersion, comparatorLabel: config.scope.comparatorLabel,
                trainingSeed, ...row, actorShapes, flatActor: Array.from(acceptedActor) });
            console.log(`  seed=${trainingSeed} round=${round}/${rounds} condition=${condition} update=${row.aggregate_update_l2.toExponential(3)}`);
        }
        const actorSha256 = sha256Vector(acceptedActor);
        atomicJson(path.join(seedDir, "frozen-actor.json"), { schemaVersion: 1,
            protocolVersion: config.protocolVersion, comparatorLabel: config.scope.comparatorLabel,
            baselineId: config.baselineMetadata.baselineId,
            exactByzPG: false, exactDecByzPG: false, authorValidated: false,
            implementationEquivalenceEstablished: false, algorithmSeed: trainingSeed,
            initialization: config.initialization,
            actorArchitecture: [runtime.environment.stateDimension, ...runtime.training.actorHiddenUnits,
                binding.actorOutputDimension], actorParameterCount: binding.actorParameterCount,
            actionSemantics: { mappingId: runtime.action.mappingId,
                residualActionDimension: runtime.action.stochasticDimension },
            baselineMetadata: config.baselineMetadata,
            actorShapes, actorSha256, flatActor: Array.from(acceptedActor),
            aggregation: { name: "rfa_on_actor_updates", iterations: config.federation.rfaIterations,
                nu: config.federation.rfaNu, officialCodeCommit: config.paperProvenance.officialCodeCommit },
            scope: config.scope });
        csv(path.join(seedDir, "round-summary.csv"), roundRows);
        atomicJson(completeFile, { schemaVersion: 1, protocolVersion: config.protocolVersion,
            comparatorLabel: config.scope.comparatorLabel, baselineId: config.baselineMetadata.baselineId,
            trainingSeed, algorithmSeed: trainingSeed, initialization: config.initialization,
            baselineMetadata: config.baselineMetadata, actorSha256, rounds, workers: workersCount, faultBudget,
            elapsedSeconds: Number(process.hrtime.bigint() - started) / 1e9, nonFinite: false });
    } finally { workers.forEach(worker => worker.dispose()); }
}

async function main() {
    const configPath = path.resolve(argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const runtime = loadProtocolConfig(path.resolve(ROOT, config.sourceRuntimeConfig), ROOT);
    const v27 = readJson(path.resolve(ROOT, runtime.sourceGateProtocol)); const sourceGate = readJson(path.resolve(ROOT, runtime.sourcePassedGate));
    const smoke = process.argv.includes("--smoke"); const run = process.argv.includes("--run"); const resume = process.argv.includes("--resume");
    const ensembleShard = process.argv.includes("--ensemble-shard");
    const defaults = smoke ? [config.smokeTrainingSeed] : config.trainingSeeds;
    const trainingSeeds = parseSeeds(argValue("training-seeds", defaults.join(",")));
    const runId = String(argValue("run-id", smoke ? config.outputDefaults.smokeTrainingRunId : config.outputDefaults.trainingRunId));
    const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", config.outputDefaults.trainingFolder, runId)));
    validate(config, runtime, smoke, trainingSeeds);
    console.log("CHARON ByzPG-inspired RFA-SAC training preflight");
    console.log(`  Label:      ${config.scope.comparatorLabel}`);
    console.log(`  Seeds:      ${trainingSeeds.join(",")}`);
    console.log(`  Runtime:    same 26D state, ${runtime.action.mappingId} action (${runtime.action.stochasticDimension}D), one-epoch activation, +/-4 rate envelope`);
    console.log(`  Federation: ${smoke ? 6 : config.federation.workers} workers; ${smoke ? 2 : config.federation.rounds} rounds; actor updates only`);
    console.log(`  Robustness: RFA T=${config.federation.rfaIterations}, nu=${config.federation.rfaNu}; fault budget=${smoke ? 1 : config.federation.byzantineWorkers}`);
    console.log(`  Output:     ${outputDir}`);
    console.log("  Scope:      inspired comparator only; not exact ByzPG/DecByzPG and inherits none of their convergence guarantees");
    console.log("  Governance: validation 901--920/final 921--940 and shared evaluation 951--960 are untouched by training");
    if (!run) { console.log("Preflight passed. No training was run (add --run; use --smoke first)."); return; }
    // Parallel ensemble shards intentionally share one output root while
    // writing disjoint algorithm-seed directories. trainOne still refuses to
    // overwrite an existing seed directory unless --resume is present.
    if (fs.existsSync(outputDir) && !resume && !ensembleShard) {
        throw new Error(`Refusing to overwrite ${outputDir}; use --resume`);
    }
    fs.mkdirSync(outputDir, { recursive: true });
    for (const trainingSeed of trainingSeeds) await trainOne({ config, runtime, v27, sourceGate,
        trainingSeed, smoke, resume, outputDir });
    if (ensembleShard) {
        console.log(`ByzPG-inspired comparator shard complete: seed ${trainingSeeds[0]}`);
        return;
    }
    const actors = trainingSeeds.map(trainingSeed => {
        const file = path.join(outputDir, `algorithm-seed-${trainingSeed}`, "frozen-actor.json");
        if (!fs.existsSync(file)) throw new Error(`Missing completed actor ${file}`);
        const model = readJson(file); return { trainingSeed, actorSha256: model.actorSha256,
            actorFileSha256: sha256File(file), file: path.relative(ROOT, file).replace(/\\/g, "/") };
    });
    atomicJson(path.join(outputDir, "training-index.json"), { schemaVersion: 1,
        protocolVersion: config.protocolVersion, comparatorLabel: config.scope.comparatorLabel,
        baselineId: config.baselineMetadata.baselineId, baselineMetadata: config.baselineMetadata,
        canonical: !smoke, trainingSeeds, actors, sourceRuntimeConfigSha256: config.sourceRuntimeConfigSha256,
        configSha256: sha256File(configPath), scope: config.scope });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "centered_five_byzpg_inspired_rfa_sac_training",
        seed: trainingSeeds.join("-"), config: { runId, smoke, trainingSeeds,
            validationSeedsTouched: false, finalSeedsTouched: false, evaluationSeedsTouched: false },
        files: ["training-index.json"] });
    console.log(`ByzPG-inspired comparator training complete: ${outputDir}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
module.exports = { agentOptions, cellFromIndex, shuffleIndices, validate, workerCell };
