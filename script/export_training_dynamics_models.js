"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { argValue, numericArg } = require("./lib/experiment");
const { parseSeedList, sha256Value } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const topology = String(argValue("topology", "centralized"));
const allowed = new Set(["centralized", "independent_local", "fedavg_federated", "median_federated"]);
if (!allowed.has(topology)) throw new RangeError("Unknown --topology");
const trainingSeeds = parseSeedList(argValue("training-seeds", "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20"));
if (trainingSeeds.some(seed => Number(seed) < 1 || Number(seed) > 20)) throw new Error("Only training seeds 1--20 are permitted");
const runId = String(argValue("run-id", "scenario5-v22-training-dynamics-ablation-01"));
const sourceRoot = path.resolve(argValue("source-root", path.join(ROOT, "evidence", "training-dynamics", runId)));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "training-dynamics-bundles", runId, topology)));
const localWorkerStride = numericArg("local-worker-stride", 1);
const expectedSteps = numericArg("expected-steps", 2700);
const expectedRounds = numericArg("expected-rounds", 200);
const shouldRun = process.argv.includes("--run");
if (!Number.isInteger(localWorkerStride) || localWorkerStride < 1) throw new RangeError("--local-worker-stride must be positive");

function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function modelHash(flat) { return crypto.createHash("sha256").update(Buffer.from(Float64Array.from(flat).buffer)).digest("hex"); }
function reshape(flat, shape, offset) {
    if (shape.length === 1) { const values = flat.slice(offset.value, offset.value + shape[0]); offset.value += shape[0]; return values; }
    const block = shape.slice(1).reduce((product, value) => product * value, 1);
    return Array.from({ length: shape[0] }, () => {
        const values = flat.slice(offset.value, offset.value + block); offset.value += block;
        const child = { value: 0 }; const nested = reshape(values, shape.slice(1), child);
        if (child.value !== values.length) throw new Error("Internal reshape mismatch");
        return nested;
    });
}
function brainFromFlat(flat, shapes) {
    const offset = { value: 0 }; const brain = shapes.map(shape => reshape(flat, shape, offset));
    if (offset.value !== flat.length) throw new Error("Flat model/tensor shape mismatch");
    return brain;
}
function lastCsvRow(file) {
    const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/); const columns = lines[0].split(","); const values = lines.at(-1).split(",");
    return Object.fromEntries(columns.map((column, index) => [column, values[index]]));
}

function inspectSeed(seed) {
    const dir = path.join(sourceRoot, topology);
    const checkpointFile = path.join(dir, `scenario5_frl_checkpoints_v22_seed${seed}.json`);
    const convergenceFile = path.join(dir, `scenario5_frl_convergence_v22_seed${seed}.csv`);
    const summaryFile = path.join(dir, `scenario5_summary_v22_seed${seed}.json`);
    for (const file of [checkpointFile, convergenceFile, summaryFile]) if (!fs.existsSync(file)) throw new Error(`Missing ${file}`);
    const checkpoint = JSON.parse(fs.readFileSync(checkpointFile, "utf8"));
    const summary = JSON.parse(fs.readFileSync(summaryFile, "utf8"));
    if (checkpoint.trainingTopology !== topology || summary.federatedDqn?.trainingTopology !== topology
        || checkpoint.parameters !== 5899 || checkpoint.stateDimension !== 15 || checkpoint.tensorShapes.at(-1)?.[0] !== 11) {
        throw new Error(`Topology/model metadata mismatch for ${topology} seed ${seed}`);
    }
    const finalCheckpoint = checkpoint.checkpoints.at(-1);
    if (!finalCheckpoint || finalCheckpoint.round !== expectedRounds || finalCheckpoint.step !== expectedSteps) {
        throw new Error(`Incomplete training trace for ${topology} seed ${seed}`);
    }
    const provenance = { checkpointFile: path.relative(ROOT, checkpointFile).replace(/\\/g, "/"),
        checkpointFileSha256: sha256File(checkpointFile), convergenceFile: path.relative(ROOT, convergenceFile).replace(/\\/g, "/"),
        convergenceFileSha256: sha256File(convergenceFile), summaryFile: path.relative(ROOT, summaryFile).replace(/\\/g, "/"),
        summaryFileSha256: sha256File(summaryFile), initialModelSha256: checkpoint.initialModelSha256,
        workloadSha256: checkpoint.workloadSha256, trainingDynamics: checkpoint.trainingDynamics };
    if (topology === "independent_local") {
        if (!Array.isArray(checkpoint.finalWorkerModels) || checkpoint.finalWorkerModels.length !== 30
            || checkpoint.finalWorkerMautWeights?.length !== 30) throw new Error(`Missing local models for seed ${seed}`);
        return checkpoint.finalWorkerModels.flatMap((flat, index) => index % localWorkerStride ? [] : [{
            trainingSeed: `${seed}:worker${index + 1}`, sourceTrainingSeed: String(seed), workerIndex: index,
            policy: "CHARON_V22_INDEPENDENT_LOCAL_DQN", source: provenance,
            initialMautWeights: checkpoint.finalWorkerMautWeights[index], brain: brainFromFlat(flat, checkpoint.tensorShapes),
            scenario5FlatModelSha256: modelHash(flat),
        }]);
    }
    const final = finalCheckpoint; if (!final || final.flatModel.length !== checkpoint.parameters
        || modelHash(final.flatModel) !== final.sha256) throw new Error(`Invalid final checkpoint for ${topology} seed ${seed}`);
    const row = lastCsvRow(convergenceFile);
    return [{ trainingSeed: String(seed), sourceTrainingSeed: String(seed), policy: `CHARON_V22_${topology.toUpperCase()}`,
        source: provenance, initialMautWeights: ["global_sec","global_lat","global_cost","global_load","global_rel"].map(key => Number(row[key])),
        brain: brainFromFlat(final.flatModel, checkpoint.tensorShapes), scenario5FlatModelSha256: final.sha256 }];
}

function main() {
    const models = trainingSeeds.flatMap(inspectSeed);
    for (const model of models) model.brainSha256 = sha256Value(model.brain);
    console.log("CHARON V2.2 training-dynamics frozen export preflight");
    console.log(`  Topology:     ${topology}`);
    console.log(`  Seeds:        ${trainingSeeds.join(",")}`);
    console.log(`  Models:       ${models.length}${topology === "independent_local" ? ` (worker stride ${localWorkerStride})` : ""}`);
    console.log(`  Output:       ${outputDir}`);
    console.log("  Governance:   diagnostic training artifacts; final and reserved validation seeds untouched");
    if (!shouldRun) { console.log("Preflight passed. No bundle was written (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const bundle = {
        schemaVersion: 4, runId: `${runId}-${topology}`, createdAtUtc: new Date().toISOString(),
        protocolVersion: "2.2.0-pre-final-lock", policy: `CHARON_V22_TRAINING_DYNAMICS_${topology.toUpperCase()}`,
        provenance: "DEVELOPMENT_TRAINING_DYNAMICS_ABLATION", trainingSeeds: trainingSeeds.map(String),
        trainingContract: { trainingTopology: topology, independentGlobalModels: trainingSeeds.length,
            clientsPerModel: topology === "centralized" ? 1 : 30, observationsPerClient: expectedSteps, federationRounds: expectedRounds,
            stateDimension: 15, tensorParameters: 5899, actionDimension: 11,
            aggregation: topology, localWorkerStride: topology === "independent_local" ? localWorkerStride : null,
            trainingDynamics: models[0].source.trainingDynamics },
        evaluationContract: { neuralWeightsFrozen: true, epsilon: 0, replayTraining: false,
            evaluationSeedsMustBeDisjointFromTrainingSeeds: true, summaryOnlyRecommended: true }, models,
    };
    bundle.bundleSha256 = sha256Value(models.map(model => ({ trainingSeed: model.trainingSeed, brainSha256: model.brainSha256 })));
    fs.writeFileSync(path.join(outputDir, "frozen-frl-models.json"), JSON.stringify(bundle, null, 2));
    fs.writeFileSync(path.join(outputDir, "export-manifest.json"), JSON.stringify({ schemaVersion: 1, topology,
        sourceRoot, localWorkerStride, models: models.length, bundleSha256: bundle.bundleSha256 }, null, 2));
    console.log(`Bundle written to ${path.join(outputDir, "frozen-frl-models.json")}`);
    console.log(`Bundle SHA-256: ${bundle.bundleSha256}`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
