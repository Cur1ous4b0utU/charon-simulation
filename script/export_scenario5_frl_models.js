"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { argValue, numericArg } = require("./lib/experiment");
const { parseSeedList, sha256Value } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const protocolV22 = process.argv.includes("--protocol-v2-2");
const protocolV21 = process.argv.includes("--protocol-v2-1");
const protocolV2 = process.argv.includes("--protocol-v2") || protocolV21 || protocolV22;
const curriculumProtocol = protocolV21 || protocolV22;
const trainingSeeds = parseSeedList(argValue("training-seeds", "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20"));
const runId = String(argValue("run-id", protocolV22 ? "scenario1-frl-frozen-ensemble-v22-training"
    : protocolV21 ? "scenario1-frl-frozen-ensemble-v21-training"
    : protocolV2 ? "scenario1-frl-frozen-ensemble-v2-development" : "scenario1-frl-frozen-ensemble-robust-v1"));
const metricsDir = path.resolve(argValue("metrics-dir", path.join(ROOT, "metrics")));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario1-training", runId)));
const expectedSteps = numericArg("expected-steps", 2700);
const expectedRounds = numericArg("expected-rounds", 200);
const shouldRun = process.argv.includes("--run");
if (![expectedSteps, expectedRounds].every(value => Number.isInteger(value) && value > 0)) {
    throw new RangeError("--expected-steps and --expected-rounds must be positive integers");
}

function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function scenario5ModelHash(flat) {
    return crypto.createHash("sha256").update(Buffer.from(Float64Array.from(flat).buffer)).digest("hex");
}
function reshape(flat, shape, offsetState) {
    if (shape.length === 1) {
        const values = flat.slice(offsetState.offset, offsetState.offset + shape[0]);
        offsetState.offset += shape[0];
        return values;
    }
    const block = shape.slice(1).reduce((product, value) => product * value, 1);
    return Array.from({ length: shape[0] }, () => {
        const values = flat.slice(offsetState.offset, offsetState.offset + block);
        offsetState.offset += block;
        const childState = { offset: 0 };
        const nested = reshape(values, shape.slice(1), childState);
        if (childState.offset !== values.length) throw new Error("Internal reshape mismatch");
        return nested;
    });
}
function parseLastCsvRow(file) {
    const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const columns = lines[0].split(","); const values = lines.at(-1).split(",");
    return Object.fromEntries(columns.map((column, index) => [column, values[index]]));
}

function inspectSeed(seed) {
    const versionTag = protocolV22 ? "_v22" : protocolV21 ? "_v21" : protocolV2 ? "_v2" : "";
    const checkpointFile = path.join(metricsDir, `scenario5_frl_checkpoints${versionTag}_seed${seed}.json`);
    const convergenceFile = path.join(metricsDir, `scenario5_frl_convergence${versionTag}_seed${seed}.csv`);
    const summaryFile = path.join(metricsDir, `scenario5_summary${versionTag}_seed${seed}.json`);
    const curriculumTag = protocolV22 ? "v22" : "v21";
    const curriculumFile = curriculumProtocol ? path.join(metricsDir, `scenario5_curriculum_${curriculumTag}_seed${seed}.json`) : null;
    const actionResponseFile = curriculumProtocol ? path.join(metricsDir, `scenario5_action_response_${curriculumTag}_seed${seed}.csv`) : null;
    const regimeJsdFile = curriculumProtocol ? path.join(metricsDir, `scenario5_regime_jsd_${curriculumTag}_seed${seed}.csv`) : null;
    for (const file of [checkpointFile, convergenceFile, summaryFile, ...(curriculumProtocol ? [curriculumFile, actionResponseFile, regimeJsdFile] : [])]) {
        if (!fs.existsSync(file)) throw new Error(`Missing Scenario 5 source artifact: ${file}`);
    }
    const checkpoints = JSON.parse(fs.readFileSync(checkpointFile, "utf8").replace(/^\uFEFF/, ""));
    const summary = JSON.parse(fs.readFileSync(summaryFile, "utf8").replace(/^\uFEFF/, ""));
    const final = checkpoints.checkpoints.at(-1);
    const expectedParameters = protocolV22 ? 5899 : protocolV2 ? 5509 : 4869;
    const expectedStateDimension = protocolV2 ? 15 : 5;
    const observedStateDimension = checkpoints.stateDimension ?? 5;
    if (checkpoints.parameters !== expectedParameters || observedStateDimension !== expectedStateDimension
        || final.round !== expectedRounds || final.step !== expectedSteps || final.flatModel.length !== checkpoints.parameters) {
        throw new Error(`Scenario 5 seed ${seed} is not the expected ${expectedParameters}-parameter, ${expectedStateDimension}D, round-${expectedRounds}, step-${expectedSteps} checkpoint`);
    }
    if (scenario5ModelHash(final.flatModel) !== final.sha256) throw new Error(`Scenario 5 checkpoint hash mismatch for seed ${seed}`);
    const frl = summary.federatedDqn;
    if (
        frl.workers !== 30 ||
        frl.rounds !== expectedRounds ||
        frl.aggregation !== "coordinate_median_full_dqn_tensor" ||
        frl.mautAggregation !== "commitment_bound_quantized_coordinate_median_v1"
    ) {
        throw new Error(`Scenario 5 FRL configuration mismatch for seed ${seed}`);
    }
    const expectedSchema = protocolV22 ? 4 : protocolV21 ? 3 : 2;
    const expectedProtocol = protocolV22 ? "2.2.0-pre-final-lock" : protocolV21 ? "2.1.0-pre-final-lock" : "2.0.0-pre-final-lock";
    if (protocolV2 && (summary.schemaVersion !== expectedSchema || summary.protocolVersion !== expectedProtocol
        || summary.stateSchema?.dimension !== 15
        || summary.stateSchema?.parameterCount !== expectedParameters || checkpoints.tensorShapes[0]?.[0] !== 15
        || checkpoints.tensorShapes.at(-1)?.[0] !== (protocolV22 ? 11 : 5)
        || checkpoints.trainingDynamics?.controller?.decisionRewardAggregation !== (protocolV22 ? "mean_after_activation" : "mean_over_cadence"))) {
        throw new Error(`Scenario 5 V2 state/model metadata mismatch for seed ${seed}`);
    }
    const offsetState = { offset: 0 };
    const brain = checkpoints.tensorShapes.map(shape => reshape(final.flatModel, shape, offsetState));
    if (offsetState.offset !== final.flatModel.length) throw new Error(`Tensor shape mismatch for seed ${seed}`);
    const finalConvergence = parseLastCsvRow(convergenceFile);
    const initialMautWeights = ["global_sec", "global_lat", "global_cost", "global_load", "global_rel"].map(column => Number(finalConvergence[column]));
    if (initialMautWeights.some(value => !Number.isFinite(value))) throw new Error(`Invalid final global MAUT weights for seed ${seed}`);
    return {
        trainingSeed: String(seed),
        policy: "CHARON_FRL_FROZEN_GLOBAL_DQN",
        source: {
            checkpointFile: path.relative(ROOT, checkpointFile).replace(/\\/g, "/"),
            checkpointFileSha256: sha256File(checkpointFile),
            convergenceFile: path.relative(ROOT, convergenceFile).replace(/\\/g, "/"),
            convergenceFileSha256: sha256File(convergenceFile),
            summaryFile: path.relative(ROOT, summaryFile).replace(/\\/g, "/"),
            summaryFileSha256: sha256File(summaryFile),
            finalRound: final.round, finalStep: final.step, scenario5FlatModelSha256: final.sha256,
            ...(protocolV2 ? { trainingDynamics: checkpoints.trainingDynamics } : {}),
            ...(curriculumProtocol ? {
                curriculumFile: path.relative(ROOT, curriculumFile).replace(/\\/g, "/"), curriculumFileSha256: sha256File(curriculumFile),
                actionResponseFile: path.relative(ROOT, actionResponseFile).replace(/\\/g, "/"), actionResponseFileSha256: sha256File(actionResponseFile),
                regimeJsdFile: path.relative(ROOT, regimeJsdFile).replace(/\\/g, "/"), regimeJsdFileSha256: sha256File(regimeJsdFile),
            } : {}),
        },
        initialMautWeights,
        brain,
        brainSha256: sha256Value(brain),
    };
}

function main() {
    console.log(`Scenario 5${protocolV22 ? " V2.2" : protocolV21 ? " V2.1" : protocolV2 ? " V2" : ""} FRL frozen-model export preflight for ${runId}`);
    const models = trainingSeeds.map(inspectSeed);
    if (protocolV2) {
        const comparable = dynamics => {
            const value = JSON.parse(JSON.stringify(dynamics));
            if (value.curriculum) delete value.curriculum.curriculumSha256;
            return JSON.stringify(value);
        };
        const expectedDynamics = comparable(models[0].source.trainingDynamics);
        if (models.some(model => comparable(model.source.trainingDynamics) !== expectedDynamics)) {
            throw new Error("Scenario 5 V2 training dynamics differ across seeds");
        }
    }
    console.log(`  Validated models: ${models.length}/${trainingSeeds.length}`);
    console.log(`  Each model:       30 DQN clients, ${expectedSteps.toLocaleString("en-US")} local observations/client, ${expectedRounds} rounds`);
    console.log(`  Aggregation:      coordinate median over all ${protocolV22 ? "5,899" : protocolV2 ? "5,509" : "4,869"} DQN parameters`);
    console.log(`  Output:           ${outputDir}`);
    if (!shouldRun) {
        console.log("Preflight passed. No artifact was written (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite existing output directory: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const bundle = {
        schemaVersion: protocolV22 ? 4 : protocolV21 ? 3 : protocolV2 ? 2 : 1, runId, createdAtUtc: new Date().toISOString(),
        protocolVersion: protocolV22 ? "2.2.0-pre-final-lock" : protocolV21 ? "2.1.0-pre-final-lock" : protocolV2 ? "2.0.0-pre-final-lock" : "1",
        policy: "CHARON_FRL_FROZEN_GLOBAL_DQN_ENSEMBLE",
        provenance: "EXPORTED_FROM_COMPLETED_SYNTHETIC_NON_IID_SCENARIO5_FRL_RUNS",
        trainingSeeds,
        trainingContract: {
            independentGlobalModels: models.length, clientsPerModel: 30,
            observationsPerClient: expectedSteps, federationRounds: expectedRounds,
            stateDimension: protocolV2 ? 15 : 5,
            tensorParameters: protocolV22 ? 5899 : protocolV2 ? 5509 : 4869,
            actionDimension: protocolV22 ? 11 : 5, aggregation: "coordinate_median_full_dqn_tensor",
            mautAggregation: "commitment_bound_quantized_coordinate_median_v1",
            localPersonalization: "Polyak blend tau=0.3 after each federation round",
            attacksInjectedIntoTraining: false,
            ...(protocolV2 ? { trainingDynamics: models[0].source.trainingDynamics } : {}),
            ...(curriculumProtocol ? { curriculum: {
                independentBlockBalancedRegimes: true, regimeLabelInObservation: false,
                rngDomain: models[0].source.trainingDynamics.curriculum.rngDomain,
                diagnosticsBoundToEachModel: true,
            } } : {}),
        },
        evaluationContract: {
            neuralWeightsFrozen: true, epsilon: 0, replayTraining: false,
            evaluationSeedsMustBeDisjointFromTrainingSeeds: true,
            crossedDesign: "training-model seed x held-out workload seed",
        },
        models,
    };
    bundle.bundleSha256 = sha256Value(models.map(model => ({ trainingSeed: model.trainingSeed, brainSha256: model.brainSha256 })));
    fs.writeFileSync(path.join(outputDir, "frozen-frl-models.json"), JSON.stringify(bundle, null, 2));
    fs.writeFileSync(path.join(outputDir, "export-manifest.json"), JSON.stringify({
        schemaVersion: protocolV22 ? 4 : protocolV2 ? 2 : 1, runId, output: "frozen-frl-models.json", bundleSha256: bundle.bundleSha256,
        sourceModels: models.map(model => ({ trainingSeed: model.trainingSeed, ...model.source, brainSha256: model.brainSha256 })),
    }, null, 2));
    console.log(`Frozen FRL bundle written to ${path.join(outputDir, "frozen-frl-models.json")}`);
    console.log(`Bundle SHA-256: ${bundle.bundleSha256}`);
}

try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
