"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, sha256Value } = require("./lib/scenario1-frozen");
const { FEDERATED_MODEL_PARAMETER_COUNT } = require("./lib/controller-v23");

const ROOT = path.join(__dirname, "..");
const trainingSeeds = parseSeedList(argValue("training-seeds", "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20"));
const metricsDir = path.resolve(argValue("metrics-dir", path.join(ROOT, "evidence", "scenario5-v23-sac", "scenario5-v231-sac-neutral-pilot-01")));
const runId = String(argValue("run-id", "scenario1-sac-frozen-ensemble-v231-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario1-training", runId)));
const expectedSteps = numericArg("expected-steps", 2700);
const expectedRounds = numericArg("expected-rounds", 20);
const expectedWorkers = numericArg("expected-workers", 30);
const shouldRun = process.argv.includes("--run");
const EXPECTED_PROTOCOL = "2.3.1-sac-neutral-centred-development-candidate";

function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function flatHash(flat) { return crypto.createHash("sha256").update(Buffer.from(Float64Array.from(flat).buffer)).digest("hex"); }
function lineCount(file) { return fs.readFileSync(file, "utf8").trim().split(/\r?\n/).length - 1; }

function inspectSeed(seed) {
    const dir = path.join(metricsDir, `seed-${seed}`);
    const files = {
        model: path.join(dir, `scenario5_sac_model_v23_seed${seed}.json`),
        summary: path.join(dir, `scenario5_sac_summary_v23_seed${seed}.json`),
        convergence: path.join(dir, `scenario5_sac_convergence_v23_seed${seed}.csv`),
        decisions: path.join(dir, `scenario5_sac_decision_trace_v23_seed${seed}.csv`),
        workers: path.join(dir, `scenario5_sac_worker_trace_v23_seed${seed}.csv`),
        manifest: path.join(dir, `${path.basename(metricsDir)}_manifest.json`),
    };
    for (const [kind, file] of Object.entries(files)) if (!fs.existsSync(file)) throw new Error(`Missing seed ${seed} ${kind}: ${file}`);
    const model = JSON.parse(fs.readFileSync(files.model, "utf8").replace(/^\uFEFF/, ""));
    const summary = JSON.parse(fs.readFileSync(files.summary, "utf8").replace(/^\uFEFF/, ""));
    if (summary.protocolVersion !== EXPECTED_PROTOCOL || model.protocolVersion !== EXPECTED_PROTOCOL) throw new Error(`Seed ${seed} protocol mismatch`);
    if (summary.steps !== expectedSteps || summary.rounds !== expectedRounds || summary.workers !== expectedWorkers
        || summary.stateDimension !== 15 || summary.modelParameters !== FEDERATED_MODEL_PARAMETER_COUNT
        || summary.actionParameterization !== "neutral_centered_bounded_stick_breaking_r4_to_maut5"
        || !summary.deterministicEvaluation || summary.validationSeedsTouched || summary.finalSeedsTouched || summary.proofStackTouched) {
        throw new Error(`Seed ${seed} training contract mismatch`);
    }
    if (model.federatedParameters !== FEDERATED_MODEL_PARAMETER_COUNT || model.flatModel?.length !== FEDERATED_MODEL_PARAMETER_COUNT
        || flatHash(model.flatModel) !== model.finalGlobalSha256 || model.targetCriticsAggregated
        || model.optimizerStateAggregated || model.replayBuffersAggregated) throw new Error(`Seed ${seed} frozen model mismatch`);
    if (lineCount(files.convergence) !== expectedRounds || lineCount(files.decisions) !== expectedWorkers * (expectedSteps / 10)
        || lineCount(files.workers) !== expectedWorkers * expectedRounds) throw new Error(`Seed ${seed} trace cardinality mismatch`);
    return {
        trainingSeed: String(seed), policy: "CHARON_FEDERATED_SAC_FROZEN_GLOBAL",
        initialMautWeights: [20,20,20,20,20], flatModel: model.flatModel, modelSha256: model.finalGlobalSha256,
        source: Object.fromEntries(Object.entries(files).flatMap(([kind, file]) => [[`${kind}File`, path.relative(ROOT, file).replace(/\\/g, "/")], [`${kind}FileSha256`, sha256File(file)]])),
        workloadSha256: model.workloadSha256,
    };
}

function main() {
    if (![expectedSteps, expectedRounds, expectedWorkers].every(value => Number.isInteger(value) && value > 0)) throw new RangeError("Expected cardinalities must be positive integers");
    console.log(`Scenario 5 V2.3.1 SAC frozen-model export preflight for ${runId}`);
    const models = trainingSeeds.map(inspectSeed);
    console.log(`  Validated:    ${models.length}/${trainingSeeds.length} independent global SAC models`);
    console.log(`  Each model:   ${expectedWorkers} workers, ${expectedSteps} requests/worker, ${expectedRounds} federation rounds`);
    console.log(`  Parameters:   ${FEDERATED_MODEL_PARAMETER_COUNT} (actor + twin online critics)`);
    console.log(`  Output:       ${outputDir}`);
    if (!shouldRun) { console.log("Preflight passed. No bundle was written (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const identity = models.map(model => ({ trainingSeed: model.trainingSeed, modelSha256: model.modelSha256 }));
    const bundle = {
        schemaVersion: 1, protocolVersion: EXPECTED_PROTOCOL, runId, createdAtUtc: new Date().toISOString(),
        policy: "CHARON_FEDERATED_SAC_FROZEN_ENSEMBLE", provenance: "EXPORTED_FROM_COMPLETED_SYNTHETIC_NON_IID_SCENARIO5_V2_3_1_RUNS",
        trainingSeeds, trainingContract: { independentGlobalModels: models.length, workersPerModel: expectedWorkers,
            requestsPerWorker: expectedSteps, federationRounds: expectedRounds, stateDimension: 15,
            latentActionDimension: 4, mautActionDimension: 5, federatedParameters: FEDERATED_MODEL_PARAMETER_COUNT,
            aggregation: "coordinate_median_actor_q1_q2_online_parameters", actionParameterization: "neutral_centered_bounded_stick_breaking_r4_to_maut5" },
        evaluationContract: { actorAction: "deterministic_mean", neuralParametersFrozen: true, replayTraining: false,
            crossedDesign: "training-model seed x development-workload seed", validationSeedsLocked: true, finalSeedsLocked: true },
        models,
    };
    bundle.bundleSha256 = sha256Value(identity);
    const bundleFile = path.join(outputDir, "frozen-sac-models.json");
    fs.writeFileSync(bundleFile, JSON.stringify(bundle, null, 2));
    fs.writeFileSync(path.join(outputDir, "export-manifest.json"), JSON.stringify({ schemaVersion:1, runId,
        bundleSha256:bundle.bundleSha256, sourceModels:identity, output:"frozen-sac-models.json" }, null, 2));
    writeRunManifest({ projectRoot:ROOT, outputDir, scenario:"scenario5_v231_sac_frozen_export", seed:trainingSeeds.join("-"),
        config:{ runId, trainingSeeds, metricsDir, expectedSteps, expectedRounds, expectedWorkers,
            validationSeedsTouched:false, finalSeedsTouched:false, proofStackTouched:false },
        files:["frozen-sac-models.json","export-manifest.json"] });
    console.log(`Frozen SAC bundle written to ${bundleFile}`);
    console.log(`Bundle SHA-256: ${bundle.bundleSha256}`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
