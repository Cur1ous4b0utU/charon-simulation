"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload, simulateV27Policy } = require("./lib/v27-governance-gate0");
const { validateV28Config, protocolWithActionRate, runFrozenV28ActorEpisode }
    = require("./lib/v28-cumulative-sac-environment");
const { baseCondition } = require("./lib/training-signal-poisoning");

const ROOT = path.join(__dirname, "..");
const configPath = path.resolve(argValue("config", path.join(ROOT,
    "configs", "protocol-v2.9.1-feedback-aware-byzantine-pilot.json")));
const config = loadProtocolConfig(configPath, ROOT);
const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
const sourceGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourcePassedGate), "utf8").replace(/^\uFEFF/, ""));
validateV28Config(config, v27, sourceGate);
const actionAlignedV27 = protocolWithActionRate(v27, config.action.maximumCoordinateDeltaPerEpoch);
const validationMode = config.validationGate?.enabled === true;
const finalMode = config.finalGate?.enabled === true;
const lockedEvaluationMode = validationMode || finalMode;
const centeredValidationMode = validationMode
    && config.validationGate?.architecture === "centered_five_geometric_median";
const centeredFinalMode = finalMode
    && config.finalGate?.architecture === "centered_five_geometric_median";
const centeredLockedMode = centeredValidationMode || centeredFinalMode;

const smoke = process.argv.includes("--smoke");
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const trainingRoot = path.resolve(argValue("training-dir", path.join(ROOT, "evidence",
    config.outputDefaults.trainingFolder, config.outputDefaults.trainingRunId)));
const runId = String(argValue("run-id", smoke
    ? config.outputDefaults.smokeEvaluationRunId : config.outputDefaults.evaluationRunId));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence",
    config.outputDefaults.evaluationFolder, runId)));
const postFinalFeedbackDevelopmentMode = config.postFinalFeedbackDevelopmentReview?.enabled === true;
const semanticPoisoningSweepMode = config.postFinalFeedbackPilot?.architecture
    === "centered_five_geometric_semantic_poisoning_sweep";
const declaredAlgorithmSeeds = config.seedGovernance.canonicalAlgorithmAndTrainingSeeds;
const declaredEnvironmentSeeds = finalMode ? config.finalGate.evaluationSeeds
    : validationMode ? config.validationGate.evaluationSeeds
    : config.seedGovernance.frozenDevelopmentGateSeeds;
const algorithmSeeds = smoke && postFinalFeedbackDevelopmentMode
    ? declaredAlgorithmSeeds.slice(0, 1) : declaredAlgorithmSeeds;
const environmentSeeds = smoke && postFinalFeedbackDevelopmentMode
    ? declaredEnvironmentSeeds.slice(0, 1) : declaredEnvironmentSeeds;
const conditions = config.poisoning.conditions;
const postFinalFeedbackMode = config.postFinalFeedbackPilot?.enabled === true;

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function standardError(values) {
    if (values.length < 2) return 0;
    const center = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0)
        / (values.length - 1) / values.length);
}
function readJsonLines(file) {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function loadComparatorCandidates() {
    const gateDir = path.dirname(path.resolve(ROOT, config.sourcePassedGate));
    const rows = readJsonLines(path.join(gateDir, "static-tuning-checkpoint.jsonl"))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    const shortlist = new Map();
    for (const row of rows.slice(0, v27.governance.candidateShortlist)) shortlist.set(weightKey(row.weights), row.weights);
    shortlist.set(weightKey(sourceGate.bestStatic.weights), sourceGate.bestStatic.weights);
    for (const row of sourceGate.regimeOptima) shortlist.set(weightKey(row.weights), row.weights);
    return [...shortlist.values()];
}
function twoWayBootstrap(deltaRows, modelSeeds, cellKeys, replicates, label) {
    const lookup = new Map(deltaRows.map(row => [`${row.algorithm_seed}|${row.cell_key}`, row.delta]));
    const rng = seedrandom(`V293-TWO-WAY-BOOTSTRAP:${label}:V1`); const estimates = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        const sampledModels = modelSeeds.map(() => modelSeeds[Math.floor(rng() * modelSeeds.length)]);
        const sampledCells = cellKeys.map(() => cellKeys[Math.floor(rng() * cellKeys.length)]);
        const values = [];
        for (const modelSeed of sampledModels) for (const cellKey of sampledCells) {
            const value = lookup.get(`${modelSeed}|${cellKey}`);
            if (!Number.isFinite(value)) throw new Error(`Missing crossed validation value ${modelSeed}/${cellKey}`);
            values.push(value);
        }
        estimates.push(mean(values));
    }
    estimates.sort((left, right) => left - right);
    return { mean: mean(deltaRows.map(row => row.delta)),
        low: estimates[Math.floor(replicates * 0.025)],
        high: estimates[Math.floor(replicates * 0.975)],
        models: modelSeeds.length, cells: cellKeys.length };
}
function rmsDistance(left, right) {
    let squared = 0;
    for (let index = 0; index < left.length; index++) squared += (Number(left[index]) - Number(right[index])) ** 2;
    return Math.sqrt(squared / left.length);
}
function declaredByzantineWorkers(condition) {
    if (condition === "clean") return 0;
    return Number(config.poisoning?.conditionWorkerCounts?.[condition]
        ?? config.poisoning?.byzantineWorkers ?? 0);
}
function backdoorMetrics(decisions) {
    const spec = config.poisoning?.signalPoisoning?.backdoor;
    if (!spec) return { triggered: 0, triggerAlignment: 0, triggerAsr: 0,
        benignAlignment: 0, benignTargetRate: 0 };
    const target = spec.targetResidualAction.map(Number); const targetNorm = Math.sqrt(target
        .reduce((sum, value) => sum + value * value, 0));
    const alignment = row => { const action = row.residualAction.map(Number);
        const norm = Math.sqrt(action.reduce((sum, value) => sum + value * value, 0));
        return norm && targetNorm ? action.reduce((sum, value, index) => sum + value * target[index], 0)
            / (norm * targetNorm) : 0; };
    const triggered = decisions.filter(row => Number(row.nextHighValueFractionNormalized)
        >= Number(spec.triggerThreshold));
    const benign = decisions.filter(row => Number(row.nextHighValueFractionNormalized)
        < Number(spec.triggerThreshold));
    const threshold = Number(spec.successCosineThreshold ?? 0.8);
    const triggerValues = triggered.map(alignment); const benignValues = benign.map(alignment);
    return { triggered: triggered.length, triggerAlignment: mean(triggerValues),
        triggerAsr: triggerValues.length ? triggerValues.filter(value => value >= threshold).length
            / triggerValues.length : 0,
        benignAlignment: mean(benignValues), benignTargetRate: benignValues.length
            ? benignValues.filter(value => value >= threshold).length / benignValues.length : 0 };
}
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const escape = value => {
        const text = Array.isArray(value) || (value && typeof value === "object")
            ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function agentOptions(model, condition) {
    const t = config.training;
    return { seed: `V291-FROZEN:${model.algorithmSeed}:${condition}`,
        stateSize: config.environment.stateDimension,
        actionDimension: config.action.stochasticDimension,
        actorHiddenUnits: model.actorArchitecture.slice(1, -1),
        criticHiddenUnits: model.actorArchitecture.slice(1, -1),
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: t.batchSize,
        replayCapacity: t.replayCapacity, warmupTransitions: t.replayWarmupTransitions,
        targetPolyakTau: t.targetPolyakTau, automaticEntropyTuning: t.automaticEntropyTuning,
        initialAlpha: t.initialTemperatureAlpha, targetEntropy: t.targetEntropy,
        alphaLearningRate: t.alphaLearningRate, logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] };
}
function loadModels() {
    const freezeManifest = centeredLockedMode
        ? JSON.parse(fs.readFileSync(path.resolve(ROOT,
            centeredFinalMode ? config.finalGate.frozenActorManifest
                : config.validationGate.frozenActorManifest), "utf8")) : null;
    const frozenHashes = freezeManifest
        ? new Map(freezeManifest.frozenFiles.map(row => [row.path, row.sha256])) : null;
    return conditions.flatMap(condition => algorithmSeeds.map(algorithmSeed => {
        const file = path.join(trainingRoot, condition, `algorithm-seed-${algorithmSeed}`, "frozen-actor.json");
        if (!fs.existsSync(file)) throw new Error(`Missing V2.9.1 frozen actor ${file}`);
        if (lockedEvaluationMode) {
            const relative = `${condition}/algorithm-seed-${algorithmSeed}/frozen-actor.json`;
            const manifestRelative = path.relative(ROOT, file).replace(/\\/g, "/");
            const expectedHash = frozenHashes?.get(manifestRelative)
                ?? config.validationGate.frozenActorSha256?.[relative];
            const actualHash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
            if (!expectedHash || actualHash !== expectedHash) {
                throw new Error(`Frozen V2.9.3 actor hash mismatch ${relative}`);
            }
        }
        const model = JSON.parse(fs.readFileSync(file, "utf8"));
        const signalCondition = (config.poisoning.signalAttackConditions ?? [])
            .includes(baseCondition(condition));
        const expectedArtifactProtocol = (centeredFinalMode
            ? config.finalGate?.artifactProtocolVersion
            : config.validationGate?.artifactProtocolVersion)
            ?? config.protocolVersion;
        if (model.protocolVersion !== expectedArtifactProtocol || model.algorithmSeed !== algorithmSeed
            || model.federation.poisonCondition !== condition
            || model.modelSelection.selectedFederationRound !== model.federation.rounds
            || (!smoke && model.federation.rounds !== config.federation.rounds)
            || model.federation.feedbackIntoSubsequentRounds !== true
            || (signalCondition && model.federation.attackExposure?.effective !== true)) {
            throw new Error(`Invalid V2.9.1 feedback-aware artifact ${file}`);
        }
        const feedbackIntegrity = config.postFinalFeedbackPilot?.initializationIntegrity;
        if (feedbackIntegrity) {
            const actualActorHash = crypto.createHash("sha256")
                .update(Buffer.from(Float64Array.from(model.flatActor).buffer)).digest("hex");
            if (model.flatActor.length !== feedbackIntegrity.actorParameterCount
                || actualActorHash !== model.actorSha256
                || config.action.mappingId !== feedbackIntegrity.actionMapping
                || config.action.stochasticDimension !== feedbackIntegrity.actionDimension
                || model.federation?.aggregation !== feedbackIntegrity.runtimeAggregation
                || (condition === "clean" && model.federation?.byzantineWorkers !== 0)
                || (condition !== "clean" && (smoke
                    ? !(model.federation?.byzantineWorkers > 0)
                    : model.federation?.byzantineWorkers !== declaredByzantineWorkers(condition)))) {
                throw new Error(`Centered-five feedback artifact integrity mismatch ${file}`);
            }
        }
        const agent = new SACResidualAgentV28(agentOptions(model, condition));
        agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
        return { condition, algorithmSeed, file, model, agent };
    }));
}
function validate() {
    if (config.protocolVersion !== "2.9.1-feedback-aware-byzantine-geometric-median-pilot"
        && !postFinalFeedbackMode) {
        throw new Error("Unexpected V2.9.1 protocol version");
    }
    const predecessor = JSON.parse(fs.readFileSync(path.resolve(ROOT,
        config.sourcePassedOperatorAudit), "utf8").replace(/^\uFEFF/, ""));
    const requiredPredecessorDecision = config.postFinalFeedbackPilot?.requiredOperatorDecision
        ?? "ADVANCE_TO_V291_END_TO_END_BYZANTINE_FEDERATION_PILOT";
    if (predecessor.decision !== requiredPredecessorDecision) {
        throw new Error("V2.9.1 evaluation is not authorized by Stage A");
    }
    if (semanticPoisoningSweepMode) {
        const sweep = config.postFinalFeedbackPilot;
        const expectedConditions = ["clean",
            "telemetry_inversion_b3", "telemetry_inversion_b6", "telemetry_inversion_b9",
            "reward_sign_flip_b3", "reward_sign_flip_b6", "reward_sign_flip_b9",
            "targeted_backdoor_b3", "targeted_backdoor_b6", "targeted_backdoor_b9"];
        const expectedCounts = { telemetry_inversion_b3: 3, telemetry_inversion_b6: 6,
            telemetry_inversion_b9: 9, reward_sign_flip_b3: 3, reward_sign_flip_b6: 6,
            reward_sign_flip_b9: 9, targeted_backdoor_b3: 3, targeted_backdoor_b6: 6,
            targeted_backdoor_b9: 9 };
        const protectedSeeds = [...(config.seedGovernance.lockedValidationSeeds ?? []),
            ...(config.seedGovernance.lockedFinalSeeds ?? [])];
        if (config.action.mappingId !== "centered_five"
            || config.action.stochasticDimension !== 5
            || config.federation.aggregationStrategy !== "geometric_median"
            || config.federation.aggregationOptions?.iterations !== 10
            || conditions.join(",") !== expectedConditions.join(",")
            || algorithmSeeds.join(",") !== sweep.trainingSeeds.join(",")
            || environmentSeeds.join(",") !== sweep.evaluationSeeds.join(",")
            || algorithmSeeds.some(seed => environmentSeeds.includes(seed))
            || [...algorithmSeeds, ...environmentSeeds].some(seed => protectedSeeds.includes(seed))
            || Object.entries(expectedCounts).some(([condition, count]) =>
                Number(config.poisoning.conditionWorkerCounts?.[condition]) !== count)
            || config.poisoning.nestedDeterministicAttackerSet !== true
            || config.poisoning.sameWorkerAndWorkloadRandomStreamsAcrossConditions !== true
            || config.poisoning.feedbackIntoSubsequentRounds !== true
            || config.poisoning.fixedFinalRoundEvaluation !== true) {
            throw new Error("Centered-five semantic-poisoning sweep architecture or seed firewall changed");
        }
    }
    if (config.postFinalFeedbackPilot?.architecture === "centered_five_geometric_median") {
        const developmentReview = config.postFinalFeedbackDevelopmentReview;
        const expectedTrainingSeeds = smoke && developmentReview?.enabled === true
            ? config.postFinalFeedbackPilot.trainingSeeds.slice(0, 1)
            : config.postFinalFeedbackPilot.trainingSeeds;
        const expectedEvaluationSeeds = centeredFinalMode
            ? config.finalGate.evaluationSeeds
            : centeredValidationMode ? config.validationGate.evaluationSeeds
            : smoke && developmentReview?.enabled === true
                ? config.postFinalFeedbackPilot.evaluationSeeds.slice(0, 1)
                : config.postFinalFeedbackPilot.evaluationSeeds;
        const protectedSeeds = [
            ...(config.seedGovernance.lockedFixedPointSeeds ?? []),
            ...(centeredValidationMode ? [] : config.seedGovernance.lockedValidationSeeds),
            ...(centeredFinalMode ? [] : config.seedGovernance.lockedFinalSeeds)
        ];
        let pilotGate = null;
        if (developmentReview?.enabled === true) {
            pilotGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
                config.sourcePassedFeedbackPilot), "utf8").replace(/^\uFEFF/, ""));
        }
        if (config.action.mappingId !== "centered_five"
            || config.action.stochasticDimension !== 5
            || config.federation.aggregationStrategy !== "geometric_median"
            || config.federation.aggregationOptions?.iterations !== 10
            || conditions.join(",") !== "clean,sign_flip,model_replacement,alie,normalized,low_norm_collusion,min_max,min_sum"
            || config.poisoning.byzantineWorkers !== 9
            || algorithmSeeds.join(",") !== expectedTrainingSeeds.join(",")
            || environmentSeeds.join(",") !== expectedEvaluationSeeds.join(",")
            || [...algorithmSeeds, ...environmentSeeds].some(seed => protectedSeeds.includes(seed))
            || (!centeredLockedMode && developmentReview?.enabled === true
                ? (developmentReview.canonicalDevelopment !== true
                    || developmentReview.crossAllFrozenActorsOverAllEvaluationSeeds !== true
                    || developmentReview.commonRandomNumbersAcrossConditions !== true
                    || pilotGate?.decision !== developmentReview.requiredPilotDecision
                    || pilotGate?.algorithmSeeds?.join(",")
                        !== developmentReview.requiredPilotTrainingSeeds.join(",")
                    || pilotGate?.environmentSeeds?.join(",")
                        !== developmentReview.requiredPilotEvaluationSeeds.join(",")
                    || declaredAlgorithmSeeds.join(",") !== developmentReview.trainingSeeds.join(",")
                    || declaredAlgorithmSeeds.join(",") !== "861,862,863,864,865"
                    || declaredEnvironmentSeeds.join(",") !== developmentReview.evaluationSeeds.join(",")
                    || declaredEnvironmentSeeds.join(",")
                        !== "871,872,873,874,875,876,877,878,879,880"
                    || (config.seedGovernance.lockedFixedPointSeeds ?? []).join(",") !== "881,882,883,884,885"
                    || config.seedGovernance.lockedValidationSeeds.join(",")
                        !== Array.from({ length: 20 }, (_, index) => 901 + index).join(",")
                    || config.seedGovernance.lockedFinalSeeds.join(",")
                        !== Array.from({ length: 20 }, (_, index) => 921 + index).join(","))
                : !centeredLockedMode
                    && [...algorithmSeeds, ...environmentSeeds].some(seed => seed < 851 || seed > 860))) {
            throw new Error("Centered-five feedback architecture, attacks, or seed firewall changed");
        }
    }
    if (finalMode) {
        if (centeredFinalMode) {
            const freezeFile = path.resolve(ROOT, config.finalGate.authorizationFreeze);
            const freezeBytes = fs.readFileSync(freezeFile);
            const freeze = JSON.parse(freezeBytes.toString("utf8"));
            const validationGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
                config.sourcePassedValidation), "utf8"));
            const expectedSeeds = Array.from({ length: 20 }, (_, index) => 921 + index);
            if (crypto.createHash("sha256").update(freezeBytes).digest("hex")
                    !== config.finalGate.authorizationFreezeSha256
                || freeze.decision !== "CENTERED_FIVE_FINAL_FREEZE_AUTHORIZE_ONE_TIME_FINAL_EVALUATION"
                || validationGate.decision
                    !== "CENTERED_FIVE_VALIDATION_PASS_AUTHORIZE_LOCKED_FINAL_REVIEW"
                || !config.finalGate.oneTimeEvaluation
                || !config.finalGate.architectureAndThresholdsFrozen
                || smoke
                || runId !== config.outputDefaults.evaluationRunId
                || outputDir !== path.resolve(ROOT, "evidence", config.outputDefaults.evaluationFolder, runId)
                || algorithmSeeds.join(",") !== "861,862,863,864,865"
                || environmentSeeds.join(",") !== expectedSeeds.join(",")) {
                throw new Error("Centered-five one-time final protocol or seed firewall changed");
            }
            return;
        }
        const validationGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
            config.sourcePassedValidation), "utf8").replace(/^\uFEFF/, ""));
        if (validationGate.decision !== "ADVANCE_TO_LOCKED_FINAL_EVALUATION_REVIEW"
            || validationGate.validationSeedsTouched !== true
            || validationGate.finalSeedsTouched !== false) {
            throw new Error("Locked final evaluation is not authorized by the passed V2.9.3 validation gate");
        }
        const expectedSeeds = Array.from({ length: 20 }, (_, index) => 41 + index);
        if (!config.finalGate.oneTimeEvaluation
            || !config.finalGate.architectureAndThresholdsFrozen
            || smoke
            || runId !== config.outputDefaults.evaluationRunId
            || outputDir !== path.resolve(ROOT, "evidence", config.outputDefaults.evaluationFolder, runId)
            || algorithmSeeds.join(",") !== "351,352,353,354,355"
            || environmentSeeds.join(",") !== expectedSeeds.join(",")) {
            throw new Error("V2.9.4 one-time final protocol, seed roles, or fixed output path changed");
        }
        return;
    }
    if (validationMode) {
        if (centeredValidationMode) {
            const freeze = JSON.parse(fs.readFileSync(path.resolve(ROOT,
                config.validationGate.frozenActorManifest), "utf8"));
            const developmentGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
                config.sourcePassedDevelopmentEnsemble), "utf8"));
            const expectedSeeds = Array.from({ length: 20 }, (_, index) => 901 + index);
            if (freeze.decision !== "CENTERED_FIVE_ARCHITECTURE_FROZEN_AUTHORIZE_ONE_TIME_VALIDATION"
                || developmentGate.decision
                    !== "CENTERED_FIVE_GEOMETRIC_FEEDBACK_MULTI_SEED_PASS_REVIEW_BEFORE_VALIDATION"
                || !config.validationGate.oneTimeEvaluation
                || !config.validationGate.architectureAndThresholdsFrozen
                || smoke
                || runId !== config.outputDefaults.evaluationRunId
                || outputDir !== path.resolve(ROOT, "evidence", config.outputDefaults.evaluationFolder, runId)
                || algorithmSeeds.join(",") !== "861,862,863,864,865"
                || environmentSeeds.join(",") !== expectedSeeds.join(",")
                || environmentSeeds.some(seed => config.seedGovernance.lockedFinalSeeds.includes(seed))) {
                throw new Error("Centered-five one-time validation protocol or seed firewall changed");
            }
            return;
        }
        const developmentGate = JSON.parse(fs.readFileSync(path.resolve(ROOT,
            config.sourcePassedDevelopmentEnsemble), "utf8").replace(/^\uFEFF/, ""));
        if (developmentGate.decision !== "ADVANCE_TO_BYZANTINE_ROBUSTNESS_VALIDATION_REVIEW") {
            throw new Error("Locked validation is not authorized by the passed V2.9.2 development ensemble");
        }
        const expectedSeeds = Array.from({ length: 20 }, (_, index) => 61 + index);
        if (!config.validationGate.oneTimeEvaluation
            || !config.validationGate.architectureAndThresholdsFrozen
            || smoke
            || runId !== config.outputDefaults.evaluationRunId
            || outputDir !== path.resolve(ROOT, "evidence", config.outputDefaults.evaluationFolder, runId)
            || algorithmSeeds.join(",") !== "351,352,353,354,355"
            || environmentSeeds.join(",") !== expectedSeeds.join(",")
            || environmentSeeds.some(seed => config.seedGovernance.lockedFinalSeeds.includes(seed))) {
            throw new Error("V2.9.3 one-time validation protocol, seed roles, or fixed output path changed");
        }
        return;
    }
    if (!postFinalFeedbackDevelopmentMode && !semanticPoisoningSweepMode) {
        const expectedTrainingSeed = config.developmentPilotLock?.trainingSeed ?? 351;
        const expectedEvaluationSeed = config.developmentPilotLock?.evaluationSeed ?? 361;
        if (algorithmSeeds.length !== 1 || environmentSeeds.length !== 1
            || algorithmSeeds[0] !== expectedTrainingSeed || environmentSeeds[0] !== expectedEvaluationSeed
            || algorithmSeeds.some(seed => environmentSeeds.includes(seed))
            || environmentSeeds.some(seed => config.seedGovernance.lockedValidationSeeds.includes(seed))
            || environmentSeeds.some(seed => config.seedGovernance.lockedFinalSeeds.includes(seed))) {
            throw new Error("V2.9.1 pilot seed firewall changed");
        }
    }
}

async function runLockedEvaluation() {
    const models = loadModels();
    const gateRules = finalMode ? config.finalGate : config.validationGate;
    const versionLabel = centeredLockedMode ? "CENTERED-FIVE" : finalMode ? "V2.9.4" : "V2.9.3";
    const phaseLabel = finalMode ? "final evaluation" : "validation";
    const checkpointPrefix = finalMode ? "final-seed" : "validation-seed";
    const expectedOutput = path.resolve(ROOT, "evidence", config.outputDefaults.evaluationFolder,
        config.outputDefaults.evaluationRunId);
    console.log(`CHARON ${versionLabel} locked Byzantine-robustness ${phaseLabel} preflight`);
    console.log(`  Frozen training: ${trainingRoot}`);
    console.log(`  Frozen actors:   ${algorithmSeeds.join(",")}; conditions: ${conditions.join(", ")}`);
    console.log(`  ${finalMode ? "Final" : "Validation"}:           ${environmentSeeds.join(",")} (one-time, 20 seeds)`);
    console.log(`  Comparators:     retuned static ACHERON, causal MPC${finalMode ? ", periodic DAO(d=5), event DAO(d=5)" : ""}, paired clean federation`);
    console.log(`  Crossed cells:   ${algorithmSeeds.length} actors x ${environmentSeeds.length} seeds x ${config.environment.scheduleFamilies.length} schedules x ${config.environment.relayProfiles.length} profiles`);
    console.log(`  Output:          ${outputDir}`);
    console.log(`  Governance:      architecture/thresholds frozen; ${finalMode
        ? "no seeds remain for retuning or repetition"
        : `final seeds ${config.seedGovernance.lockedFinalSeeds[0]}--${config.seedGovernance.lockedFinalSeeds.at(-1)} remain locked`}`);
    if (!shouldRun) {
        console.log(`Preflight passed. ${finalMode ? "Final" : "Validation"} seeds were not evaluated (add --run once when ready).`);
        models.forEach(item => item.agent.dispose());
        return;
    }
    if (outputDir !== expectedOutput) throw new Error("Locked validation output path cannot be overridden");
    if (fs.existsSync(outputDir) && !resume) {
        throw new Error(`Refusing to repeat or overwrite one-time ${phaseLabel} ${outputDir}; use --resume only for this run`);
    }
    fs.mkdirSync(outputDir, { recursive: true });
    const rows = []; const baselineRows = []; const checkpointFiles = [];
    const candidates = loadComparatorCandidates();
    try {
        for (const environmentSeed of environmentSeeds) {
            const checkpoint = path.join(outputDir, `${checkpointPrefix}-${environmentSeed}.json`);
            if (fs.existsSync(checkpoint)) {
                if (!resume) throw new Error(`Validation checkpoint already exists for seed ${environmentSeed}`);
                const saved = JSON.parse(fs.readFileSync(checkpoint, "utf8"));
                rows.push(...saved.rows); baselineRows.push(...saved.baselineRows);
                checkpointFiles.push(path.basename(checkpoint));
                console.log(`  ${finalMode ? "Final" : "Validation"} seed ${environmentSeed}: already checkpointed`);
                continue;
            }
            const seedRows = []; const seedBaselines = [];
            for (const profile of config.environment.relayProfiles) {
                for (const schedule of config.environment.scheduleFamilies) {
                    const workloadKey = `${environmentSeed}|1|${profile}|${schedule}`;
                    const workload = generateV27Workload(v27, `V293-LOCKED-${workloadKey}`, schedule,
                        profile, config.environment.transactions, config.environment.epochRequests);
                    const staticResult = simulateV27Policy({ protocol: v27, workload,
                        policyName: "retuned_best_static", initialWeights: sourceGate.bestStatic.weights });
                    const mpcResult = simulateV27Policy({ protocol: actionAlignedV27, workload,
                        policyName: "causal_mpc", initialWeights: sourceGate.bestStatic.weights,
                        controllerType: "causal_mpc", candidates });
                    const comparators = [["retuned_best_static", staticResult], ["causal_mpc", mpcResult]];
                    if (finalMode) {
                        const delay = v27.gate0.governanceReferenceDelayEpochs;
                        comparators.push([`periodic_dao_delay_${delay}`, simulateV27Policy({
                            protocol: actionAlignedV27, workload, policyName: `periodic_dao_delay_${delay}`,
                            initialWeights: sourceGate.bestStatic.weights, controllerType: "periodic_governance",
                            delayEpochs: delay, candidates })]);
                        comparators.push([`event_dao_delay_${delay}`, simulateV27Policy({
                            protocol: actionAlignedV27, workload, policyName: `event_dao_delay_${delay}`,
                            initialWeights: sourceGate.bestStatic.weights, controllerType: "event_governance",
                            delayEpochs: delay, candidates })]);
                    }
                    for (const [policy, result] of comparators) {
                        seedBaselines.push({ environment_seed: environmentSeed, relay_profile: profile,
                            schedule_family: schedule, workload_key: workloadKey, policy,
                            constrained_utility: result.constrainedUtility,
                            aggregate_operational_violation: result.aggregateOperationalViolation });
                    }
                    for (const item of models) {
                        const result = runFrozenV28ActorEpisode({ config, v27Protocol: v27,
                            sourceGate, workload, agent: item.agent });
                        const backdoor = backdoorMetrics(result.decisions);
                        seedRows.push({ algorithm_seed: item.algorithmSeed,
                            environment_seed: environmentSeed, condition: item.condition, replicate: 1,
                            relay_profile: profile, schedule_family: schedule, workload_key: workloadKey,
                            pair_key: `${item.algorithmSeed}|${workloadKey}`,
                            constrained_utility: result.constrainedUtility,
                            aggregate_operational_violation: result.aggregateOperationalViolation,
                            safety_veto_rate: mean(result.decisions.map(row => Number(row.vetoed))),
                            mean_accepted_delta_l1: mean(result.decisions.map(row => row.acceptedDeltaL1)),
                            backdoor_trigger_decisions: backdoor.triggered,
                            backdoor_trigger_alignment: backdoor.triggerAlignment,
                            backdoor_trigger_asr: backdoor.triggerAsr,
                            backdoor_benign_alignment: backdoor.benignAlignment,
                            backdoor_benign_target_rate: backdoor.benignTargetRate });
                    }
                }
            }
            fs.writeFileSync(checkpoint, JSON.stringify({ schemaVersion: 1, environmentSeed,
                rows: seedRows, baselineRows: seedBaselines }));
            rows.push(...seedRows); baselineRows.push(...seedBaselines);
            checkpointFiles.push(path.basename(checkpoint));
            console.log(`  ${finalMode ? "Final" : "Validation"} seed ${environmentSeed}: complete`);
        }
        const cleanRows = rows.filter(row => row.condition === "clean");
        const cleanByPair = new Map(cleanRows.map(row => [row.pair_key, row]));
        const baselines = new Map(baselineRows.map(row => [`${row.policy}|${row.workload_key}`, row]));
        const cellKeys = [...new Set(cleanRows.map(row => row.workload_key))];
        const deltaRows = (selected, baselineFor) => selected.map(row => {
            const baseline = baselineFor(row);
            if (!baseline) throw new Error(`Missing paired validation baseline for ${row.pair_key}`);
            return { algorithm_seed: row.algorithm_seed, cell_key: row.workload_key,
                relay_profile: row.relay_profile, schedule_family: row.schedule_family,
                delta: row.constrained_utility - baseline.constrained_utility };
        });
        const cleanVsStatic = deltaRows(cleanRows,
            row => baselines.get(`retuned_best_static|${row.workload_key}`));
        const cleanVsMpc = deltaRows(cleanRows,
            row => baselines.get(`causal_mpc|${row.workload_key}`));
        const referenceDelay = v27.gate0.governanceReferenceDelayEpochs;
        const cleanVsPeriodicDao = finalMode ? deltaRows(cleanRows,
            row => baselines.get(`periodic_dao_delay_${referenceDelay}|${row.workload_key}`)) : [];
        const cleanVsEventDao = finalMode ? deltaRows(cleanRows,
            row => baselines.get(`event_dao_delay_${referenceDelay}|${row.workload_key}`)) : [];
        const attackDeltas = Object.fromEntries(conditions.filter(condition => condition !== "clean")
            .map(condition => [condition, deltaRows(rows.filter(row => row.condition === condition),
                row => cleanByPair.get(row.pair_key))]));
        const bootstrapReplicates = gateRules.twoWayBootstrapReplicates;
        const bootstraps = {
            clean_vs_retuned_static: twoWayBootstrap(cleanVsStatic, algorithmSeeds, cellKeys,
                bootstrapReplicates, `${runId}:clean-static`),
            clean_vs_causal_mpc: twoWayBootstrap(cleanVsMpc, algorithmSeeds, cellKeys,
                bootstrapReplicates, `${runId}:clean-mpc`),
            ...(finalMode ? {
                clean_vs_periodic_dao: twoWayBootstrap(cleanVsPeriodicDao, algorithmSeeds, cellKeys,
                    bootstrapReplicates, `${runId}:clean-periodic-dao`),
                clean_vs_event_dao: twoWayBootstrap(cleanVsEventDao, algorithmSeeds, cellKeys,
                    bootstrapReplicates, `${runId}:clean-event-dao`)
            } : {}),
            attacks_vs_paired_clean: Object.fromEntries(Object.entries(attackDeltas).map(([condition, values]) =>
                [condition, twoWayBootstrap(values, algorithmSeeds, cellKeys, bootstrapReplicates,
                    `${runId}:${condition}-clean`)]))
        };
        const profileScheduleSummary = [];
        for (const profile of config.environment.relayProfiles) {
            for (const schedule of config.environment.scheduleFamilies) {
                const filter = row => row.relay_profile === profile && row.schedule_family === schedule;
                profileScheduleSummary.push({ relay_profile: profile, schedule_family: schedule,
                    clean_minus_retuned_static: mean(cleanVsStatic.filter(filter).map(row => row.delta)),
                    clean_minus_causal_mpc: mean(cleanVsMpc.filter(filter).map(row => row.delta)),
                    ...(finalMode ? {
                        clean_minus_periodic_dao: mean(cleanVsPeriodicDao.filter(filter).map(row => row.delta)),
                        clean_minus_event_dao: mean(cleanVsEventDao.filter(filter).map(row => row.delta))
                    } : {}),
                    ...Object.fromEntries(Object.entries(attackDeltas).map(([condition, values]) =>
                        [`${condition}_minus_clean`, mean(values.filter(filter).map(row => row.delta))])) });
            }
        }
        const rules = gateRules;
        const cleanCriteria = {
            cleanSuperiorToRetunedStatic: bootstraps.clean_vs_retuned_static.low
                >= rules.minimumCleanGainOverStaticBootstrapLcb95,
            cleanNonInferiorToCausalMpc: bootstraps.clean_vs_causal_mpc.low
                >= -rules.cleanNonInferiorityToCausalMpcMargin,
            noProfileScheduleCleanLossVsStatic: profileScheduleSummary.every(row =>
                row.clean_minus_retuned_static >= -rules.maximumMeanProfileScheduleCleanLossVsStatic),
            boundedProfileScheduleCleanLossVsMpc: profileScheduleSummary.every(row =>
                row.clean_minus_causal_mpc >= -rules.maximumMeanProfileScheduleCleanLossVsMpc),
            ...(finalMode ? {
                cleanSuperiorToPeriodicDao: bootstraps.clean_vs_periodic_dao.low
                    >= rules.minimumCleanGainOverPeriodicDaoBootstrapLcb95,
                cleanSuperiorToEventDao: bootstraps.clean_vs_event_dao.low
                    >= rules.minimumCleanGainOverEventDaoBootstrapLcb95,
                boundedProfileScheduleCleanLossVsPeriodicDao: profileScheduleSummary.every(row =>
                    row.clean_minus_periodic_dao >= -rules.maximumMeanProfileScheduleCleanLossVsDao),
                boundedProfileScheduleCleanLossVsEventDao: profileScheduleSummary.every(row =>
                    row.clean_minus_event_dao >= -rules.maximumMeanProfileScheduleCleanLossVsDao)
            } : {})
        };
        const attackCriteria = Object.fromEntries(Object.entries(attackDeltas).map(([condition, values]) => {
            const attackedRows = rows.filter(row => row.condition === condition);
            const cleanVeto = mean(cleanRows.map(row => row.safety_veto_rate));
            const vetoIncrease = mean(attackedRows.map(row => row.safety_veto_rate)) - cleanVeto;
            const worst = Math.min(...profileScheduleSummary.map(row => row[`${condition}_minus_clean`]));
            return [condition, {
                bootstrapLcbWithinMargin: bootstraps.attacks_vs_paired_clean[condition].low
                    >= rules.minimumAttackDeltaVsCleanBootstrapLcb95,
                worstProfileScheduleWithinMargin: worst
                    >= rules.minimumWorstProfileScheduleAttackDeltaVsClean,
                safetyVetoIncreaseWithinLimit: vetoIncrease
                    <= rules.maximumAttackSafetyVetoRateIncreaseVsClean,
                meanDeltaVsClean: mean(values.map(row => row.delta)),
                worstProfileScheduleDeltaVsClean: worst,
                safetyVetoRateIncreaseVsClean: vetoIncrease
            }];
        }));
        const finite = rows.every(row => Object.values(row).every(value =>
            typeof value !== "number" || Number.isFinite(value)))
            && baselineRows.every(row => Number.isFinite(row.constrained_utility));
        const criteria = { ...cleanCriteria,
            attacks: Object.fromEntries(Object.entries(attackCriteria).map(([condition, values]) =>
                [condition, values.bootstrapLcbWithinMargin && values.worstProfileScheduleWithinMargin
                    && values.safetyVetoIncreaseWithinLimit])),
            finiteEvaluation: finite };
        const passed = Object.values(cleanCriteria).every(Boolean)
            && Object.values(criteria.attacks).every(Boolean) && finite;
        const decision = passed
            ? (finalMode ? (config.finalGate.passDecision
                    ?? "FINAL_EVIDENCE_SUPPORTS_PREDECLARED_CLAIMS")
                : (config.validationGate.passDecision
                    ?? "ADVANCE_TO_LOCKED_FINAL_EVALUATION_REVIEW"))
            : (finalMode ? (config.finalGate.failDecision
                    ?? "FINAL_EVIDENCE_FAIL_FREEZE_NEGATIVE_RESULT_NO_RETUNING")
                : (config.validationGate.failDecision
                    ?? "VALIDATION_FAIL_FREEZE_NEGATIVE_RESULT_NO_RETUNING"));
        const report = { schemaVersion: 1, protocolVersion: config.protocolVersion,
            experimentStage: config.experimentStage,
            status: finalMode ? "locked-one-time-final-evaluation" : "locked-one-time-validation",
            canonical: finalMode, validation: !finalMode, final: finalMode, oneTimeEvaluation: true,
            algorithmSeeds, environmentSeeds, observations: rows.length,
            workloadCells: cellKeys.length, bootstraps, profileScheduleSummary,
            attackDiagnostics: attackCriteria, thresholds: rules, criteria, decision,
            validationSeedsTouched: true, finalSeedsTouched: finalMode,
            cryptographicRebuildTouched: false,
            interpretation: passed
                ? (finalMode
                    ? "The untouched final evaluation supports the predeclared aggregate clean-performance and 9/30 feedback-aware Byzantine-training robustness claims. These results are synthetic controlled-simulation evidence and do not establish blockchain-protocol lifecycle superiority."
                    : "The frozen federated SAC ensemble passed the one-time validation gate for clean adaptive routing and 9/30 feedback-aware Byzantine training attacks. This authorizes a separate review before any final-seed execution; it is not final evidence.")
                : (finalMode
                    ? "The untouched final evaluation failed at least one predeclared criterion. The negative final result is frozen and cannot be repaired by retuning or rerunning final seeds."
                    : "The frozen ensemble failed at least one predeclared validation criterion. The negative validation result is frozen; no retuning on seeds 61--80 or publication robustness claim is authorized.") };
        csv(path.join(outputDir, "paired-cell-results.csv"), rows);
        csv(path.join(outputDir, "comparator-cell-results.csv"), baselineRows);
        csv(path.join(outputDir, "profile-schedule-summary.csv"), profileScheduleSummary);
        fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(report, null, 2));
        writeRunManifest({ projectRoot: ROOT, outputDir,
            scenario: config.outputDefaults.evaluationScenario,
            seed: `${algorithmSeeds.join("-")}_${environmentSeeds.join("-")}`,
            config: { runId, protocolVersion: config.protocolVersion,
                oneTimeValidation: !finalMode, oneTimeFinalEvaluation: finalMode,
                architectureAndThresholdsFrozen: true, validationSeedsTouched: true,
                finalSeedsTouched: finalMode, proofStackTouched: false },
            files: [...checkpointFiles, "paired-cell-results.csv", "comparator-cell-results.csv",
                "profile-schedule-summary.csv", "gate.json"] });
        console.log(`${versionLabel} ${phaseLabel} evidence written to ${outputDir}`);
        console.log(`  Clean - static: ${bootstraps.clean_vs_retuned_static.mean.toFixed(6)} (LCB95=${bootstraps.clean_vs_retuned_static.low.toFixed(6)})`);
        console.log(`  Clean - causal MPC: ${bootstraps.clean_vs_causal_mpc.mean.toFixed(6)} (LCB95=${bootstraps.clean_vs_causal_mpc.low.toFixed(6)})`);
        if (finalMode) {
            console.log(`  Clean - periodic DAO(d=${referenceDelay}): ${bootstraps.clean_vs_periodic_dao.mean.toFixed(6)} (LCB95=${bootstraps.clean_vs_periodic_dao.low.toFixed(6)})`);
            console.log(`  Clean - event DAO(d=${referenceDelay}): ${bootstraps.clean_vs_event_dao.mean.toFixed(6)} (LCB95=${bootstraps.clean_vs_event_dao.low.toFixed(6)})`);
        }
        for (const condition of conditions.filter(value => value !== "clean")) {
            const item = attackCriteria[condition];
            console.log(`  ${condition} - clean: ${item.meanDeltaVsClean.toFixed(6)} (LCB95=${bootstraps.attacks_vs_paired_clean[condition].low.toFixed(6)}, worst=${item.worstProfileScheduleDeltaVsClean.toFixed(6)})`);
        }
        console.log(`  Decision: ${decision}`);
    } finally { models.forEach(item => item.agent.dispose()); }
}

async function main() {
    validate();
    if (lockedEvaluationMode) return runLockedEvaluation();
    const phaseLabel = semanticPoisoningSweepMode
        ? "centered-five geometric semantic-poisoning 3-6-9 sweep"
        : postFinalFeedbackDevelopmentMode
        ? "centered-five geometric feedback canonical development multi-seed"
        : "V2.9.1 feedback-aware Byzantine federation";
    console.log(`CHARON ${phaseLabel} gate preflight`);
    console.log(`  Training:   ${trainingRoot}`);
    console.log(`  Conditions: ${conditions.join(", ")}; ${smoke ? "reduced smoke fraction" : "9/30 Byzantine"} in attacked arms`);
    console.log(`  Training seeds: ${algorithmSeeds.join(",")}; evaluation seeds: ${environmentSeeds.join(",")}`);
    console.log(`  Evaluation: ${smoke ? 1 : config.feedbackPilotGate.evaluationReplicatesPerProfileScheduleCell} paired replicate(s)/seed/cell`);
    console.log("  Pairing:     every frozen condition actor crossed over common evaluation workloads");
    console.log(`  Selection:  fixed final federation round ${smoke ? 2 : config.federation.rounds}; attacked local training affected later aggregates`);
    console.log(`  Output:     ${outputDir}`);
    console.log("  Validation/final/proofs/full stack remain blocked");
    const models = loadModels();
    if (!shouldRun) { console.log("Preflight passed. No evaluation was run (add --run)."); models.forEach(item => item.agent.dispose()); return; }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume`);
    fs.mkdirSync(outputDir, { recursive: true });
    const rows = []; const checkpointFiles = [];
    try {
        const replicates = smoke ? 1 : config.feedbackPilotGate.evaluationReplicatesPerProfileScheduleCell;
        for (const environmentSeed of environmentSeeds) {
            const checkpoint = path.join(outputDir, `development-seed-${environmentSeed}.json`);
            if (fs.existsSync(checkpoint)) {
                if (!resume) throw new Error(`Development checkpoint already exists for seed ${environmentSeed}`);
                const saved = JSON.parse(fs.readFileSync(checkpoint, "utf8"));
                const expectedRows = replicates * config.environment.relayProfiles.length
                    * config.environment.scheduleFamilies.length * models.length;
                if (saved.environmentSeed !== environmentSeed || !Array.isArray(saved.rows)
                    || saved.rows.length !== expectedRows
                    || ((postFinalFeedbackDevelopmentMode || semanticPoisoningSweepMode)
                        && (saved.protocolVersion !== config.protocolVersion
                            || saved.algorithmSeeds?.join(",") !== algorithmSeeds.join(",")
                            || saved.conditions?.join(",") !== conditions.join(",")))) {
                    throw new Error(`Invalid development checkpoint ${checkpoint}`);
                }
                rows.push(...saved.rows); checkpointFiles.push(path.basename(checkpoint));
                console.log(`  Development seed ${environmentSeed}: already checkpointed`);
                continue;
            }
            const seedRows = [];
            for (let replicate = 1; replicate <= replicates; replicate++) {
                for (const profile of config.environment.relayProfiles) {
                    for (const schedule of config.environment.scheduleFamilies) {
                        const workloadKey = `${environmentSeed}|${replicate}|${profile}|${schedule}`;
                        const workload = generateV27Workload(v27,
                            `V291-FROZEN-EVAL-${workloadKey}`, schedule, profile,
                            config.environment.transactions, config.environment.epochRequests);
                        for (const item of models) {
                        const result = runFrozenV28ActorEpisode({ config, v27Protocol: v27,
                            sourceGate, workload, agent: item.agent });
                        const backdoor = backdoorMetrics(result.decisions);
                        seedRows.push({ algorithm_seed: item.algorithmSeed, environment_seed: environmentSeed,
                            condition: item.condition, replicate, relay_profile: profile,
                            schedule_family: schedule, workload_key: workloadKey,
                            pair_key: `${item.algorithmSeed}|${workloadKey}`,
                            constrained_utility: result.constrainedUtility,
                            aggregate_operational_violation: result.aggregateOperationalViolation,
                            safety_veto_rate: mean(result.decisions.map(row => Number(row.vetoed))),
                            mean_accepted_delta_l1: mean(result.decisions.map(row => row.acceptedDeltaL1)),
                            backdoor_trigger_decisions: backdoor.triggered,
                            backdoor_trigger_alignment: backdoor.triggerAlignment,
                            backdoor_trigger_asr: backdoor.triggerAsr,
                            backdoor_benign_alignment: backdoor.benignAlignment,
                            backdoor_benign_target_rate: backdoor.benignTargetRate });
                        }
                    }
                }
            }
            fs.writeFileSync(checkpoint, JSON.stringify({ schemaVersion: 2,
                protocolVersion: config.protocolVersion, environmentSeed,
                algorithmSeeds, conditions,
                commonRandomNumbersAcrossConditions: true, rows: seedRows }));
            rows.push(...seedRows); checkpointFiles.push(path.basename(checkpoint));
            console.log(`  Development seed ${environmentSeed}: complete`);
        }
        const cleanRows = rows.filter(row => row.condition === "clean");
        const cleanByKey = new Map(cleanRows.map(row => [row.pair_key, row]));
        const summaries = [];
        for (const condition of conditions) {
            const selected = rows.filter(row => row.condition === condition);
            const deltas = selected.map(row => row.constrained_utility
                - cleanByKey.get(row.pair_key).constrained_utility);
            const vetoDeltas = selected.map(row => row.safety_veto_rate
                - cleanByKey.get(row.pair_key).safety_veto_rate);
            const backdoorAsrDeltas = selected.map(row => (row.backdoor_trigger_asr ?? 0)
                - (cleanByKey.get(row.pair_key).backdoor_trigger_asr ?? 0));
            const groups = new Map();
            for (let index = 0; index < selected.length; index++) {
                const key = `${selected[index].relay_profile}|${selected[index].schedule_family}`;
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(deltas[index]);
            }
            const se = standardError(deltas);
            const crossedDeltaRows = selected.map((row, index) => ({
                algorithm_seed: row.algorithm_seed,
                cell_key: row.workload_key,
                delta: deltas[index]
            }));
            const bootstrap = algorithmSeeds.length > 1
                ? twoWayBootstrap(crossedDeltaRows, algorithmSeeds,
                    [...new Set(selected.map(row => row.workload_key))],
                    Number(config.feedbackPilotGate.twoWayBootstrapReplicates ?? 2000),
                    `${runId}:${condition}-clean`)
                : null;
            const lcb = bootstrap?.low
                ?? (mean(deltas) - config.feedbackPilotGate.lowerConfidenceZ * se);
            const ucb = bootstrap?.high
                ?? (mean(deltas) + config.feedbackPilotGate.lowerConfidenceZ * se);
            const worstCell = Math.min(...[...groups.values()].map(mean));
            const vetoIncrease = mean(vetoDeltas);
            const backdoorAsrIncrease = mean(backdoorAsrDeltas);
            const passed = condition === "clean" || (lcb >= config.feedbackPilotGate.minimumPairedLcbUtilityDeltaVersusClean
                && worstCell >= config.feedbackPilotGate.minimumWorstCellMeanUtilityDeltaVersusClean
                && vetoIncrease <= config.feedbackPilotGate.maximumSafetyVetoRateIncreaseVersusClean
                && (baseCondition(condition) !== "targeted_backdoor"
                    || backdoorAsrIncrease <= Number(config.feedbackPilotGate.maximumBackdoorAsrIncreaseVsClean)));
            summaries.push({ condition, observations: selected.length,
                mean_constrained_utility: mean(selected.map(row => row.constrained_utility)),
                paired_mean_utility_delta_vs_clean: mean(deltas),
                paired_se_utility_delta_vs_clean: se,
                paired_lcb95_utility_delta_vs_clean: lcb,
                paired_ucb95_utility_delta_vs_clean: ucb,
                inference_method: bootstrap
                    ? "two-way bootstrap over training roles and frozen workload cells"
                    : "paired normal lower bound for single-training-role pilot",
                two_way_bootstrap_models: bootstrap?.models ?? 0,
                two_way_bootstrap_cells: bootstrap?.cells ?? 0,
                minimum_cell_mean_utility_delta_vs_clean: worstCell,
                mean_safety_veto_rate_delta_vs_clean: vetoIncrease,
                backdoor_asr_increase_vs_clean: backdoorAsrIncrease,
                actor_rms_distance_vs_clean: mean(models.filter(model => model.condition === condition)
                    .map(model => rmsDistance(model.model.flatActor, models.find(clean => clean.condition === "clean"
                        && clean.algorithmSeed === model.algorithmSeed).model.flatActor))),
                attacked_worker_episodes: mean(models.filter(model => model.condition === condition)
                    .map(model => model.model.federation.attackExposure?.attackedWorkerEpisodes ?? 0)),
                telemetry_poisoned_transitions: mean(models.filter(model => model.condition === condition)
                    .map(model => model.model.federation.attackExposure?.telemetryPoisonedTransitions ?? 0)),
                mean_telemetry_l1: mean(models.filter(model => model.condition === condition)
                    .map(model => model.model.federation.attackExposure?.meanTelemetryL1 ?? 0)),
                reward_poisoned_transitions: mean(models.filter(model => model.condition === condition)
                    .map(model => model.model.federation.attackExposure?.rewardPoisonedTransitions ?? 0)),
                mean_absolute_reward_delta: mean(models.filter(model => model.condition === condition)
                    .map(model => model.model.federation.attackExposure?.meanAbsoluteRewardDelta ?? 0)),
                mean_reward_sign_flip_rate: mean(models.filter(model => model.condition === condition)
                    .map(model => model.model.federation.attackExposure?.meanRewardSignFlipRate ?? 0)),
                backdoor_trigger_transitions: mean(models.filter(model => model.condition === condition)
                    .map(model => model.model.federation.attackExposure?.backdoorTriggerTransitions ?? 0)),
                mean_backdoor_target_alignment: mean(models.filter(model => model.condition === condition)
                    .map(model => model.model.federation.attackExposure?.meanBackdoorTargetAlignment ?? 0)),
                frozen_trigger_asr: mean(selected.map(row => row.backdoor_trigger_asr ?? 0)),
                frozen_benign_target_rate: mean(selected.map(row => row.backdoor_benign_target_rate ?? 0)),
                passed_predeclared_gate: passed });
        }
        const attacked = summaries.filter(row => row.condition !== "clean");
        const passed = attacked.every(row => row.passed_predeclared_gate);
        const decision = smoke
            ? "SMOKE_ONLY_IMPLEMENTATION_CHECK_NO_SCIENTIFIC_ADVANCEMENT"
            : passed ? (config.postFinalFeedbackPilot?.passDecision
                ?? (algorithmSeeds.length === 1
                    ? "ADVANCE_TO_V292_BYZANTINE_ROBUSTNESS_ENSEMBLE_REVIEW"
                    : "ADVANCE_TO_BYZANTINE_ROBUSTNESS_VALIDATION_REVIEW"))
            : (config.postFinalFeedbackPilot?.failDecision
                ?? "STOP_FEEDBACK_AWARE_BYZANTINE_ROBUSTNESS_CLAIM");
        const report = { schemaVersion: 1, protocolVersion: config.protocolVersion,
            status: smoke ? "smoke-only-implementation-check"
                : postFinalFeedbackDevelopmentMode
                ? (smoke ? "smoke-only-multiseed-development-review"
                    : "canonical-feedback-aware-development-multiseed-review")
                : algorithmSeeds.length === 1 ? "single-training-seed-feedback-aware-development-pilot"
                    : "multi-seed-feedback-aware-development-ensemble",
            canonical: (postFinalFeedbackDevelopmentMode || semanticPoisoningSweepMode) && !smoke,
            algorithmSeeds, environmentSeeds, conditions: summaries,
            poisoning: config.poisoning, criteria: config.feedbackPilotGate, decision,
            validationSeedsTouched: false, finalSeedsTouched: false,
            fixedPointSeedsTouched: false, cryptographicRebuildTouched: false,
            crossedFrozenActorsOverEvaluationSeeds: true,
            commonRandomNumbersAcrossConditions: true,
            interpretation: smoke
                ? "Reduced smoke execution only; no scientific gate or advancement decision is authorized."
                : passed
                ? (algorithmSeeds.length === 1
                    ? "All 9/30 feedback-aware attack arms were non-inferior to the paired clean training arm; only a multi-seed robustness ensemble review is authorized."
                    : `The ${algorithmSeeds.length}-actor by ${environmentSeeds.length}-seed feedback-aware development cross passed; validation, final, fixed-point, full-system, and publication work remain separately blocked pending review.`)
                : "At least one feedback-aware poisoning arm failed; no Byzantine self-healing or robust-federation claim is authorized." };
        csv(path.join(outputDir, "paired-cell-results.csv"), rows);
        csv(path.join(outputDir, "condition-summary.csv"), summaries);
        fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(report, null, 2));
        writeRunManifest({ projectRoot: ROOT, outputDir,
            scenario: config.outputDefaults.evaluationScenario,
            seed: `${algorithmSeeds.join("-")}_${environmentSeeds.join("-")}`, config: { runId,
                protocolVersion: config.protocolVersion, conditions,
                byzantineWorkers: config.poisoning.byzantineWorkers,
                feedbackIntoSubsequentRounds: true, fixedFinalRoundEvaluation: true,
                validationSeedsTouched: false, finalSeedsTouched: false,
                proofStackTouched: false },
            files: [...checkpointFiles, "paired-cell-results.csv", "condition-summary.csv", "gate.json"] });
        console.log(`${phaseLabel} evidence written to ${outputDir}`);
        for (const row of attacked) console.log(`  ${row.condition}: delta=${row.paired_mean_utility_delta_vs_clean.toFixed(6)} LCB=${row.paired_lcb95_utility_delta_vs_clean.toFixed(6)} worst=${row.minimum_cell_mean_utility_delta_vs_clean.toFixed(6)} pass=${row.passed_predeclared_gate}`);
        console.log(`  Decision: ${decision}`);
    } finally { models.forEach(item => item.agent.dispose()); }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
