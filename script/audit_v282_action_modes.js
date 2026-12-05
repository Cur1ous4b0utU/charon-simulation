"use strict";

const fs = require("fs");
const path = require("path");
const tf = require("@tensorflow/tfjs");
const seedrandom = require("seedrandom");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList } = require("./lib/scenario1-frozen");
const { moveTowardWeights } = require("./lib/v24-constrained-headroom");
const {
    generateV27Workload, simulateV27Policy, relaySelectionDisagreement,
} = require("./lib/v27-governance-gate0");
const {
    validateV28Config, protocolWithActionRate, actionForWeights, V28CumulativeSacEnvironment,
} = require("./lib/v28-cumulative-sac-environment");
const {
    mean, softTargets, l1, topIndices, temperatureFromMargins,
    summarizeModes, nearestNeighborDisagreement,
} = require("./lib/v282-action-mode");

const ROOT = path.join(__dirname, "..");
const diagnosticPath = path.resolve(argValue("config",
    path.join(ROOT, "configs", "protocol-v2.8.2.1-action-mode-diagnostic.json")));
const diagnostic = readJson(diagnosticPath);
const representation = readJson(path.resolve(ROOT, diagnostic.sourceRepresentationalProtocol));
const controller = readJson(path.resolve(ROOT, diagnostic.sourceControllerProtocol));
const v27 = readJson(path.resolve(ROOT, diagnostic.sourceGateProtocol));
const sourceGatePath = path.resolve(ROOT, diagnostic.sourcePassedGate);
const gate = readJson(sourceGatePath);
validateV28Config(controller, v27, gate);

const shouldRun = process.argv.includes("--run");
const smoke = process.argv.includes("--smoke");
const trainingSeeds = parseSeedList(argValue("training-seeds",
    diagnostic.seedGovernance.consumedDiagnosticTrainingSeeds.join(","))).map(Number);
const evaluationSeeds = parseSeedList(argValue("evaluation-seeds",
    diagnostic.seedGovernance.consumedDiagnosticEvaluationSeeds.join(","))).map(Number);
const episodes = Math.trunc(numericArg("episodes", smoke ? 4
    : diagnostic.dataset.trainingEpisodesPerSeed));
const transactions = Math.trunc(numericArg("transactions", smoke ? 400 : diagnostic.dataset.transactions));
const gradientSteps = Math.trunc(numericArg("gradient-steps", smoke ? 40 : diagnostic.training.gradientSteps));
const overfitSteps = Math.trunc(numericArg("overfit-steps", smoke ? 80
    : diagnostic.training.overfitGradientSteps));
const runId = String(argValue("run-id", smoke
    ? "v282-action-mode-smoke-01" : "v282-action-mode-diagnostic-01"));
const outputDir = path.resolve(argValue("output-dir",
    path.join(ROOT, "evidence", "v282-action-mode-audit", runId)));

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}
function readJsonLines(file) {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function weightKey(weights) {
    return weights.map(value => Number(value).toFixed(9)).join("|");
}
function loadCandidates() {
    const rows = readJsonLines(path.join(path.dirname(sourceGatePath), "static-tuning-checkpoint.jsonl"))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    const selected = new Map();
    for (const row of rows.slice(0, v27.governance.candidateShortlist)) {
        selected.set(weightKey(row.weights), row.weights);
    }
    selected.set(weightKey(gate.bestStatic.weights), gate.bestStatic.weights);
    for (const row of gate.regimeOptima) selected.set(weightKey(row.weights), row.weights);
    return [...selected.values()];
}
const candidates = loadCandidates();
const classCount = candidates.length + 1;
const alignedV27 = protocolWithActionRate(v27,
    diagnostic.actionEnvelope.controllerMaximumCoordinateDeltaPerEpoch);

function cellForEpisode(index) {
    const schedules = diagnostic.dataset.scheduleFamilies;
    const profiles = diagnostic.dataset.relayProfiles;
    const cycle = index % (schedules.length * profiles.length);
    return {
        schedule: schedules[cycle % schedules.length],
        profile: profiles[Math.floor(cycle / schedules.length)],
    };
}

function recordAtDecision(environment, metadata) {
    const profile = environment.causalActionModeProfile(candidates);
    const top = profile.modes;
    const scoresByClass = Array(classCount).fill(-Infinity);
    for (const mode of top) for (const classId of mode.classIds) scoresByClass[classId] = mode.score;
    if (!scoresByClass.every(Number.isFinite)) throw new Error("Incomplete action-mode score vector");
    return {
        ...metadata,
        state: environment.stateForRepresentation(diagnostic.dataset.representation, representation),
        hardClassId: top[0].canonicalClassId,
        scoresByClass,
        margin: top.length > 1 ? top[0].score - top[1].score : 0,
        topTwoL1: top.length > 1 ? l1(top[0].nextWeights, top[1].nextWeights) : 0,
        effectiveModeCount: top.length,
        bestExpectedScore: top[0].score,
        bestNextWeights: top[0].nextWeights,
        bestAction: top[0].action,
        profile,
    };
}

function collectDataset(seeds, episodeCount, prefix) {
    const records = [];
    for (const seed of seeds) {
        for (let episode = 0; episode < episodeCount; episode++) {
            const cell = cellForEpisode(episode);
            const workload = generateV27Workload(v27, `${prefix}-${seed}-EP-${episode + 1}`,
                cell.schedule, cell.profile, transactions, diagnostic.dataset.epochRequests);
            const environment = new V28CumulativeSacEnvironment({
                config: controller, v27Protocol: v27, sourceGate: gate, workload,
            });
            environment.reset();
            while (true) {
                const record = recordAtDecision(environment, {
                    seed, episode: episode + 1, schedule: cell.schedule, profile: cell.profile,
                    epoch: environment.completedEpoch,
                });
                records.push(record);
                const transition = environment.step(record.bestAction);
                if (transition.done) break;
            }
        }
        console.log(`  dataset seed ${seed}: complete`);
    }
    return records;
}

function attachSoftTargets(records, temperature) {
    for (const record of records) {
        const effectiveProbabilities = softTargets(record.profile.modes.map(mode => mode.score), temperature);
        const target = Array(classCount).fill(0);
        record.profile.modes.forEach((mode, index) => {
            target[mode.canonicalClassId] += effectiveProbabilities[index];
        });
        record.softTarget = target;
    }
}

function numericSeed(value) {
    const text = String(value); let hash = 2166136261;
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index); hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

class ModeClassifier {
    constructor(seed) {
        this.seed = String(seed);
        this.rng = seedrandom(this.seed);
        const inputSize = representation.representations.find(item =>
            item.name === diagnostic.dataset.representation).dimension;
        this.model = tf.sequential();
        diagnostic.training.hiddenUnits.forEach((units, index) => this.model.add(tf.layers.dense({
            inputShape: index === 0 ? [inputSize] : undefined,
            units, activation: "relu",
            kernelInitializer: tf.initializers.glorotUniform({
                seed: numericSeed(`${this.seed}:hidden:${index}`),
            }),
            biasInitializer: "zeros",
        })));
        this.model.add(tf.layers.dense({
            units: classCount, activation: "linear",
            kernelInitializer: tf.initializers.glorotUniform({ seed: numericSeed(`${this.seed}:output`) }),
            biasInitializer: "zeros",
        }));
        this.optimizer = tf.train.adam(diagnostic.training.learningRate);
    }
    train(records, targetType, steps) {
        const batchSize = Math.min(smoke ? 16 : diagnostic.training.batchSize, records.length);
        let finalLoss = null;
        for (let step = 0; step < steps; step++) {
            const batch = Array.from({ length: batchSize }, () =>
                records[Math.floor(this.rng() * records.length)]);
            const states = tf.tensor2d(batch.map(item => item.state));
            const labels = tf.tensor2d(batch.map(item => targetType === "hard"
                ? Array.from({ length: classCount }, (_, index) => index === item.hardClassId ? 1 : 0)
                : item.softTarget));
            const loss = this.optimizer.minimize(() => {
                const logits = this.model.apply(states);
                return tf.losses.softmaxCrossEntropy(labels, logits).mean();
            }, true, this.model.trainableWeights.map(weight => weight.val));
            finalLoss = loss.dataSync()[0];
            states.dispose(); labels.dispose(); loss.dispose();
        }
        return finalLoss;
    }
    probabilities(state) {
        return tf.tidy(() => {
            const logits = this.model.predict(tf.tensor2d([state]));
            return Array.from(tf.softmax(logits).dataSync());
        });
    }
    dispose() {
        this.model.dispose();
        if (typeof this.optimizer.dispose === "function") this.optimizer.dispose();
    }
}

function offlineMetrics(classifier, records) {
    let correct = 0; let topK = 0; const regrets = []; const crossEntropies = [];
    for (const record of records) {
        const probabilities = classifier.probabilities(record.state);
        const predicted = topIndices(probabilities, 1)[0];
        const ranked = topIndices(probabilities, diagnostic.training.topK);
        if (predicted === record.hardClassId) correct++;
        if (ranked.includes(record.hardClassId)) topK++;
        regrets.push(record.bestExpectedScore - record.scoresByClass[predicted]);
        crossEntropies.push(-Math.log(Math.max(1e-12, probabilities[record.hardClassId])));
    }
    return {
        observations: records.length,
        top1Accuracy: correct / Math.max(1, records.length),
        topKAccuracy: topK / Math.max(1, records.length),
        meanTeacherScoreRegret: mean(regrets),
        meanHardLabelCrossEntropy: mean(crossEntropies),
    };
}

function runClassifier(workload, classifier) {
    const environment = new V28CumulativeSacEnvironment({
        config: controller, v27Protocol: v27, sourceGate: gate, workload,
    });
    environment.reset();
    while (true) {
        const state = environment.stateForRepresentation(diagnostic.dataset.representation, representation);
        const predicted = topIndices(classifier.probabilities(state), 1)[0];
        const target = predicted === 0 ? [...environment.weights] : candidates[predicted - 1];
        const nextWeights = moveTowardWeights(environment.weights, target,
            controller.action.maximumCoordinateDeltaPerEpoch, controller.action.bounds);
        const transition = environment.step(actionForWeights(environment.weights, nextWeights, controller));
        if (transition.done) break;
    }
    return { ...environment.result(), relaySequence: [...environment.accounting.relaySequence] };
}

function endpointRow(policy, seed, schedule, profile, result) {
    return {
        policy, seed, schedule, profile,
        constrainedUtility: result.constrainedUtility,
        aggregateOperationalViolation: result.aggregateOperationalViolation,
        finalWeights: result.finalWeights,
        relaySequence: result.relaySequence,
    };
}

function evaluateEndpoints(classifiers) {
    const rows = [];
    for (const seed of evaluationSeeds) {
        for (const schedule of diagnostic.dataset.scheduleFamilies) {
            for (const profile of diagnostic.dataset.relayProfiles) {
                const workload = generateV27Workload(v27, seed, schedule, profile,
                    transactions, diagnostic.dataset.epochRequests);
                rows.push(endpointRow("static", seed, schedule, profile,
                    simulateV27Policy({ protocol: v27, workload, policyName: "static",
                        initialWeights: gate.bestStatic.weights })));
                rows.push(endpointRow("mpc_rate4", seed, schedule, profile,
                    simulateV27Policy({ protocol: alignedV27, workload, policyName: "mpc_rate4",
                        initialWeights: gate.bestStatic.weights, controllerType: "causal_mpc", candidates })));
                rows.push(endpointRow("mpc_rate8_legacy", seed, schedule, profile,
                    simulateV27Policy({ protocol: v27, workload, policyName: "mpc_rate8_legacy",
                        initialWeights: gate.bestStatic.weights, controllerType: "causal_mpc", candidates })));
                for (const [name, classifier] of Object.entries(classifiers)) {
                    rows.push(endpointRow(name, seed, schedule, profile, runClassifier(workload, classifier)));
                }
                console.log(`  endpoint seed=${seed} ${schedule}/${profile}: complete`);
            }
        }
    }
    return rows;
}

function summarizeEndpoints(rows) {
    const policies = [...new Set(rows.map(row => row.policy))];
    const meanByPolicy = Object.fromEntries(policies.map(policy => [policy,
        mean(rows.filter(row => row.policy === policy).map(row => row.constrainedUtility))]));
    const cells = [...new Set(rows.map(row => `${row.seed}|${row.schedule}|${row.profile}`))];
    const paired = policy => cells.map(cell => {
        const [seed, schedule, profile] = cell.split("|");
        const selected = name => rows.find(row => row.policy === name && String(row.seed) === seed
            && row.schedule === schedule && row.profile === profile);
        return {
            seed: Number(seed), schedule, profile,
            deltaStatic: selected(policy).constrainedUtility - selected("static").constrainedUtility,
            deltaMpcRate4: selected(policy).constrainedUtility - selected("mpc_rate4").constrainedUtility,
            relayDisagreementMpcRate4: relaySelectionDisagreement([
                selected(policy).relaySequence, selected("mpc_rate4").relaySequence,
            ]),
        };
    });
    const summaries = Object.fromEntries(["hard_classifier","soft_classifier"].map(policy => {
        const values = paired(policy);
        return [policy, {
            meanConstrainedUtility: meanByPolicy[policy],
            meanDeltaStatic: mean(values.map(item => item.deltaStatic)),
            meanDeltaMpcRate4: mean(values.map(item => item.deltaMpcRate4)),
            meanDynamicRegretToMpcRate4: -mean(values.map(item => item.deltaMpcRate4)),
            meanRelayDisagreementMpcRate4: mean(values.map(item => item.relayDisagreementMpcRate4)),
            paretoStressDeltaStatic: mean(values.filter(item => item.profile === "pareto_stress")
                .map(item => item.deltaStatic)),
            cells: values,
        }];
    }));
    return {
        means: meanByPolicy,
        legacyRateAdvantage: meanByPolicy.mpc_rate8_legacy - meanByPolicy.mpc_rate4,
        classifiers: summaries,
    };
}

function compactRecord(record) {
    return {
        seed: record.seed, episode: record.episode, schedule: record.schedule, profile: record.profile,
        epoch: record.epoch, hardClassId: record.hardClassId, margin: record.margin,
        topTwoL1: record.topTwoL1, effectiveModeCount: record.effectiveModeCount,
        bestExpectedScore: record.bestExpectedScore,
    };
}

async function main() {
    if (diagnostic.protocolVersion !== "2.8.2.1-rate-aligned-action-mode-diagnostic") {
        throw new Error("Unexpected action-mode protocol");
    }
    const locked = new Set([...diagnostic.seedGovernance.lockedValidationSeeds,
        ...diagnostic.seedGovernance.lockedFinalSeeds]);
    if ([...trainingSeeds, ...evaluationSeeds].some(seed => locked.has(seed))) {
        throw new Error("Validation/final seeds are locked");
    }
    console.log("CHARON V2.8.2.1 rate-aligned action-mode diagnostic preflight");
    console.log(`  Training seeds:   ${trainingSeeds.join(",")}`);
    console.log(`  Evaluation seeds: ${evaluationSeeds.join(",")}`);
    console.log(`  Action classes:   ${classCount} raw targets; effective modes canonicalized per state`);
    console.log(`  Action envelope:  controller/MPC +/-${controller.action.maximumCoordinateDeltaPerEpoch}`);
    console.log(`  Workload:         ${episodes} training episodes/seed; ${transactions} requests/episode`);
    console.log(`  Output:           ${outputDir}`);
    console.log("  Governance:       consumed diagnostic seeds only; no SAC, validation, final, or proof rebuild");
    if (!shouldRun) {
        console.log("Preflight passed. No diagnostic was run (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}; choose a fresh --run-id`);
    fs.mkdirSync(outputDir, { recursive: true });

    const training = collectDataset(trainingSeeds, episodes, "V2821-ACTION-TRAIN");
    const evaluationEpisodes = smoke ? 2 : Math.max(1, Math.ceil(episodes / 6));
    const evaluation = collectDataset(evaluationSeeds, evaluationEpisodes, "V2821-ACTION-EVAL");
    const temperature = temperatureFromMargins(training);
    attachSoftTargets(training, temperature); attachSoftTargets(evaluation, temperature);

    const overfit = training.slice(0, Math.min(diagnostic.training.overfitExamples, training.length));
    const overfitResults = {};
    for (const objective of ["hard","soft"]) {
        const classifier = new ModeClassifier(`${runId}:overfit:${objective}`);
        classifier.train(overfit, objective, overfitSteps);
        overfitResults[objective] = offlineMetrics(classifier, overfit);
        classifier.dispose();
    }

    const classifiers = {};
    const offline = {};
    try {
        for (const objective of ["hard","soft"]) {
            const classifier = new ModeClassifier(`${runId}:full:${objective}`);
            classifier.train(training, objective, gradientSteps);
            classifiers[`${objective}_classifier`] = classifier;
            offline[objective] = {
                training: offlineMetrics(classifier, training),
                evaluation: offlineMetrics(classifier, evaluation),
            };
        }
        const endpointRows = evaluateEndpoints(classifiers);
        const endpoints = summarizeEndpoints(endpointRows);
        const bestClassifierGap = Math.max(endpoints.classifiers.hard_classifier.meanDeltaMpcRate4,
            endpoints.classifiers.soft_classifier.meanDeltaMpcRate4);
        const finding = bestClassifierGap >= -0.002
            ? "CLASSIFICATION_NEAR_RATE_ALIGNED_MPC_CONSIDER_HYBRID_CONTROLLER"
            : "ACTION_MODE_OBJECTIVE_INSUFFICIENT_AUDIT_HISTORY_OR_FORECAST";
        const report = {
            schemaVersion: 1,
            protocolVersion: diagnostic.protocolVersion,
            status: "consumed-seed-development-diagnostic-not-publication-evidence",
            smoke,
            trainingSeeds,
            evaluationSeeds,
            actionEnvelope: {
                controllerAndAlignedMpc: controller.action.maximumCoordinateDeltaPerEpoch,
                legacyMpc: v27.weightSpace.maxCoordinateDeltaPerEpoch,
            },
            temperature,
            trainingModes: summarizeModes(training, classCount),
            evaluationModes: summarizeModes(evaluation, classCount),
            nearestNeighborHardLabelDisagreement: nearestNeighborDisagreement(training, evaluation),
            overfitSanity: overfitResults,
            offline,
            endpoints,
            finding,
            governance: {
                validationSeedsTouched: false,
                finalSeedsTouched: false,
                sacTrainingPerformed: false,
                cryptographicRebuildPerformed: false,
            },
        };
        fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(report, null, 2));
        fs.writeFileSync(path.join(outputDir, "training-mode-records.jsonl"),
            training.map(record => JSON.stringify(compactRecord(record))).join("\n") + "\n");
        fs.writeFileSync(path.join(outputDir, "evaluation-mode-records.jsonl"),
            evaluation.map(record => JSON.stringify(compactRecord(record))).join("\n") + "\n");
        fs.writeFileSync(path.join(outputDir, "endpoint-records.json"),
            JSON.stringify(endpointRows.map(row => ({ ...row, relaySequence: undefined })), null, 2));
        writeRunManifest({
            projectRoot: ROOT,
            outputDir,
            scenario: "v2821_rate_aligned_action_mode_diagnostic",
            seed: `${trainingSeeds.join("-")}_${evaluationSeeds.join("-")}`,
            config: {
                runId, smoke, episodes, transactions, gradientSteps, overfitSteps,
                validationSeedsTouched: false, finalSeedsTouched: false, sacTrainingPerformed: false,
            },
            files: ["audit.json","training-mode-records.jsonl","evaluation-mode-records.jsonl",
                "endpoint-records.json"],
        });
        console.log(`Action-mode evidence written to ${outputDir}`);
        console.log(`  Effective modes: ${report.trainingModes.activeClasses}/${classCount}; entropy=${report.trainingModes.normalizedEntropy.toFixed(3)}`);
        console.log(`  NN label disagreement: ${report.nearestNeighborHardLabelDisagreement.toFixed(3)}`);
        console.log(`  Hard classifier - rate-aligned MPC: ${endpoints.classifiers.hard_classifier.meanDeltaMpcRate4.toFixed(6)}`);
        console.log(`  Soft classifier - rate-aligned MPC: ${endpoints.classifiers.soft_classifier.meanDeltaMpcRate4.toFixed(6)}`);
        console.log(`  Legacy MPC rate advantage: ${endpoints.legacyRateAdvantage.toFixed(6)}`);
        console.log(`  Finding: ${finding}`);
    } finally {
        Object.values(classifiers).forEach(classifier => classifier.dispose());
    }
}

main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
});
