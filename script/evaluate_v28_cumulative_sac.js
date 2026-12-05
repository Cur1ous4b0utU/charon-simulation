"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { parseSeedList } = require("./lib/scenario1-frozen");
const { generateV27Workload, simulateV27Policy } = require("./lib/v27-governance-gate0");
const { validateV28Config, protocolWithActionRate, runFrozenV28ActorEpisode }
    = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const configPath = path.resolve(argValue("config",
    path.join(ROOT, "configs", "protocol-v2.8-cumulative-sac-development.json")));
const config = loadProtocolConfig(configPath, ROOT);
const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
const sourceGatePath = path.resolve(ROOT, config.sourcePassedGate);
const sourceGate = JSON.parse(fs.readFileSync(sourceGatePath, "utf8").replace(/^\uFEFF/, ""));
const actionAlignedV27 = protocolWithActionRate(v27, config.action.maximumCoordinateDeltaPerEpoch);
validateV28Config(config, v27, sourceGate);
if (config.sourcePassedCenteredFivePilot) {
    const centeredFivePilot = JSON.parse(fs.readFileSync(path.resolve(ROOT,
        config.sourcePassedCenteredFivePilot), "utf8").replace(/^\uFEFF/, ""));
    if (centeredFivePilot.protocolVersion !== config.protocolVersion
        || centeredFivePilot.pilot !== true || centeredFivePilot.canonical !== false
        || centeredFivePilot.decision !== "PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE") {
        throw new Error("Centered-five ensemble evaluation requires the preserved passed pilot gate");
    }
}
const usesTrainingTeacher = config.trainingAssistance?.causalOptimizerDemonstrations === true;
const isFederated = config.federation?.enabled === true;
const protocolLabel = config.protocolVersion.startsWith("2.8.9") ? "V2.8.9"
    : config.protocolVersion.startsWith("2.8.7") ? "V2.8.7"
    : config.protocolVersion.startsWith("2.8.6") ? "V2.8.6"
    : config.protocolVersion.startsWith("2.8.5") ? "V2.8.5"
    : config.protocolVersion.startsWith("2.8.4") ? "V2.8.4"
    : config.protocolVersion.startsWith("2.8.3") ? "V2.8.3"
    : config.protocolVersion.startsWith("2.8.1") ? "V2.8.1" : "V2.8";

const smoke = process.argv.includes("--smoke"); const shouldRun = process.argv.includes("--run");
const pilot = process.argv.includes("--pilot");
const resume = process.argv.includes("--resume"); const skipWitness = process.argv.includes("--skip-witness");
const trainingDir = path.resolve(argValue("training-dir", path.join(ROOT, "evidence",
    config.outputDefaults?.trainingFolder ?? (usesTrainingTeacher ? "scenario5-v281" : "scenario5-v28"),
    (smoke ? config.outputDefaults?.smokeTrainingRunId : config.outputDefaults?.trainingRunId)
        ?? (usesTrainingTeacher
            ? (smoke ? "v281-demonstration-sac-training-smoke-01" : "v281-demonstration-sac-training-canonical-01")
            : (smoke ? "v28-cumulative-sac-training-smoke-01" : "v28-cumulative-sac-training-canonical-01")))));
const defaultRunId = (smoke ? config.outputDefaults?.smokeEvaluationRunId : config.outputDefaults?.evaluationRunId)
    ?? (usesTrainingTeacher
        ? (smoke ? "v281-demonstration-sac-gate-smoke-01" : "v281-demonstration-sac-gate-canonical-01")
        : (smoke ? "v28-cumulative-sac-gate-smoke-01" : "v28-cumulative-sac-gate-canonical-01"));
const runId = String(argValue("run-id", defaultRunId));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence",
    config.outputDefaults?.evaluationFolder ?? (usesTrainingTeacher ? "scenario1-v281" : "scenario1-v28"), runId)));
const transactions = numericArg("transactions", smoke ? 400 : config.environment.transactions);
const epochRequests = numericArg("epoch-requests", config.environment.epochRequests);
const defaultAlgorithmSeeds = smoke && Number.isInteger(config.seedGovernance.smokeOnlyAlgorithmSeed)
    ? [config.seedGovernance.smokeOnlyAlgorithmSeed]
    : smoke ? config.seedGovernance.canonicalAlgorithmAndTrainingSeeds.slice(0, 1)
    : config.seedGovernance.canonicalAlgorithmAndTrainingSeeds;
const algorithmSeeds = parseSeedList(argValue("algorithm-seeds", defaultAlgorithmSeeds.join(","))).map(Number);
const defaultEnvironmentSeeds = smoke && Number.isInteger(config.seedGovernance.smokeOnlyEvaluationSeed)
    ? [config.seedGovernance.smokeOnlyEvaluationSeed]
    : smoke ? config.seedGovernance.frozenDevelopmentGateSeeds.slice(0, 1)
    : config.seedGovernance.frozenDevelopmentGateSeeds;
const environmentSeeds = parseSeedList(argValue("environment-seeds", defaultEnvironmentSeeds.join(","))).map(Number);
const schedules = smoke ? config.environment.scheduleFamilies.slice(0, 2) : config.environment.scheduleFamilies;
const profiles = config.environment.relayProfiles;
if (!smoke && config.developmentPilotLock?.enabled === true
    && (!pilot || algorithmSeeds.length !== 1
        || algorithmSeeds[0] !== config.developmentPilotLock.trainingSeed
        || environmentSeeds.length !== 1
        || environmentSeeds[0] !== config.developmentPilotLock.evaluationSeed)) {
    throw new Error(`${protocolLabel} is locked to its paired single-model development pilot until review`);
}
const assistancePolicy = config.evaluation?.includeTrainingAssistanceOnlyBaseline === true
    ? "dagger_only" : config.evaluation?.includeBcOnlyBaseline === true ? "bc_only" : null;
const assistanceLabel = assistancePolicy === "dagger_only" ? "DAgger-only" : "BC-only";
const centralizedBaselineEnabled = config.evaluation?.includeCentralizedInitializationBaseline === true;
const centralizedDir = centralizedBaselineEnabled ? path.resolve(ROOT, config.sourceCentralizedTrainingDir) : null;

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function csv(file, rows) {
    if (!rows.length) return; const columns = Object.keys(rows[0]);
    const escape = value => { const text = Array.isArray(value) || (value && typeof value === "object")
        ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => escape(row[column])).join(","))]
        .join("\n") + "\n");
}
function readJsonLines(file) {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(9)).join("|"); }
function agentConfig(model, role = "selected") {
    const hidden = model.actorArchitecture.slice(1, -1); const t = config.training;
    return { seed: `CHARON_V28_FROZEN:${model.algorithmSeed}:${role}`, stateSize: config.environment.stateDimension,
        actionDimension: config.action.stochasticDimension,
        actorHiddenUnits: hidden, criticHiddenUnits: hidden, actorLearningRate: t.actorLearningRate,
        criticLearningRate: t.criticLearningRate, discountFactor: t.discountFactorPerEpoch,
        batchSize: smoke ? 8 : t.batchSize, replayCapacity: smoke ? 64 : t.replayCapacity,
        warmupTransitions: smoke ? 8 : t.replayWarmupTransitions,
        targetPolyakTau: t.targetPolyakTau, automaticEntropyTuning: t.automaticEntropyTuning,
        initialAlpha: t.initialTemperatureAlpha, targetEntropy: t.targetEntropy,
        alphaLearningRate: t.alphaLearningRate, logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] };
}
function modelSelectionContainsSacUpdates(model) {
    const selectedEpisode = Number(model.modelSelection?.selectedFederationRound
        ?? model.modelSelection?.selectedEpisode);
    return Number.isInteger(selectedEpisode) && selectedEpisode > 0
        && selectedEpisode * config.training.epochTransitionsPerEpisode
            >= config.training.replayWarmupTransitions;
}
function loadModels() {
    if (!fs.existsSync(trainingDir)) throw new Error(`Missing V2.8 training directory ${trainingDir}`);
    const allowedAlgorithmSeeds = smoke && Number.isInteger(config.seedGovernance.smokeOnlyAlgorithmSeed)
        ? [config.seedGovernance.smokeOnlyAlgorithmSeed]
        : config.seedGovernance.canonicalAlgorithmAndTrainingSeeds;
    if (!algorithmSeeds.length || algorithmSeeds.some(seed =>
        !allowedAlgorithmSeeds.includes(seed))) {
        throw new Error(`${protocolLabel} evaluation algorithm seeds must come from the declared training role`);
    }
    return algorithmSeeds.map(algorithmSeed => {
        const file = path.join(trainingDir, `algorithm-seed-${algorithmSeed}`, "frozen-actor.json");
        if (!fs.existsSync(file)) throw new Error(`Missing frozen V2.8 actor ${file}`);
        const model = JSON.parse(fs.readFileSync(file, "utf8"));
        if (model.protocolVersion !== config.protocolVersion || model.algorithmSeed !== algorithmSeed
            || model.actionSemantics.daoOrMpcRuntimeAction !== false
            || (usesTrainingTeacher && model.actionSemantics.teacherRuntimeAction !== false)) {
            throw new Error(`Invalid ${protocolLabel} model ${file}`);
        }
        const flatActor = Float64Array.from(model.flatActor);
        if (sha256(Buffer.from(flatActor.buffer)) !== model.actorSha256) {
            throw new Error(`Frozen actor checksum mismatch ${file}`);
        }
        if (config.empiricalSafeRlComparator?.enabled === true
            && (model.empiricalSafeRlComparator?.algorithm !== "SAC-Lagrangian"
                || model.empiricalSafeRlComparator?.independentlyTrained !== true
                || model.empiricalSafeRlComparator?.constraintCostCritics !== 2
                || model.empiricalSafeRlComparator?.formalSafetyGuarantee !== false)) {
            throw new Error(`Missing empirical constrained-SAC provenance ${file}`);
        }
        const agent = new SACResidualAgentV28(agentConfig(model));
        agent.restoreActorParameters(flatActor, model.actorShapes);
        let assistanceAgent = null; let assistanceModel = null;
        if (assistancePolicy) {
            if (!smoke && (!model.modelSelection || !modelSelectionContainsSacUpdates(model))) {
                throw new Error(`Missing post-assistance SAC checkpoint selection in ${file}`);
            }
            const assistanceFile = path.join(trainingDir, `algorithm-seed-${algorithmSeed}`,
                model.modelSelection.assistanceCheckpointFile
                    ?? model.modelSelection.bcCheckpointFile ?? "checkpoint-bc-actor.json");
            if (!fs.existsSync(assistanceFile)) throw new Error(`Missing same-seed assistance checkpoint ${assistanceFile}`);
            assistanceModel = JSON.parse(fs.readFileSync(assistanceFile, "utf8"));
            if (assistanceModel.protocolVersion !== config.protocolVersion
                || assistanceModel.algorithmSeed !== algorithmSeed || Number(assistanceModel.episode) !== 0) {
                throw new Error(`Invalid same-seed assistance checkpoint ${assistanceFile}`);
            }
            assistanceAgent = new SACResidualAgentV28(agentConfig(model, assistancePolicy));
            assistanceAgent.restoreActorParameters(Float64Array.from(assistanceModel.flatActor), assistanceModel.actorShapes);
        }
        let centralizedAgent = null; let centralizedModel = null;
        if (centralizedBaselineEnabled) {
            const initializationSeed = Number(model.initializationAlgorithmSeed);
            if (!config.seedGovernance.initializationAlgorithmSeeds.includes(initializationSeed)) {
                throw new Error(`Invalid V2.8.6 initialization mapping in ${file}`);
            }
            const centralizedFile = path.join(centralizedDir, `algorithm-seed-${initializationSeed}`, "frozen-actor.json");
            if (!fs.existsSync(centralizedFile)) throw new Error(`Missing paired centralized actor ${centralizedFile}`);
            centralizedModel = JSON.parse(fs.readFileSync(centralizedFile, "utf8"));
            const expectedCentralizedPrefix = config.sourceCentralizedActorProtocolPrefix ?? "2.8.5";
            if (!String(centralizedModel.protocolVersion).startsWith(expectedCentralizedPrefix)
                || centralizedModel.algorithmSeed !== initializationSeed) {
                throw new Error(`Invalid paired centralized actor ${centralizedFile}`);
            }
            centralizedAgent = new SACResidualAgentV28(agentConfig(centralizedModel, "centralized-initialization"));
            centralizedAgent.restoreActorParameters(Float64Array.from(centralizedModel.flatActor), centralizedModel.actorShapes);
        }
        return { algorithmSeed, model, agent, assistanceAgent, assistanceModel,
            centralizedAgent, centralizedModel };
    });
}
function loadCandidates() {
    const gateDir = path.dirname(sourceGatePath);
    const staticRows = readJsonLines(path.join(gateDir, "static-tuning-checkpoint.jsonl"))
        .sort((left, right) => right.meanConstrainedUtility - left.meanConstrainedUtility);
    const all = staticRows.map(row => row.weights);
    const shortlist = new Map();
    for (const row of staticRows.slice(0, v27.governance.candidateShortlist)) shortlist.set(weightKey(row.weights), row.weights);
    shortlist.set(weightKey(sourceGate.bestStatic.weights), sourceGate.bestStatic.weights);
    for (const row of sourceGate.regimeOptima) shortlist.set(weightKey(row.weights), row.weights);
    return { all, shortlist: [...shortlist.values()] };
}
function endpointRow(policy, algorithmSeed, environmentSeed, schedule, profile, result) {
    return { policy, algorithm_seed: algorithmSeed ?? "", environment_seed: environmentSeed,
        schedule_family: schedule, relay_profile: profile, constrained_utility: result.constrainedUtility,
        mean_base_utility: result.meanBaseUtility,
        aggregate_operational_violation: result.aggregateOperationalViolation,
        success_rate: result.successRate, mean_cost_gwei: result.meanCostGwei, p95_e2e_ms: result.p95E2eMs,
        final_weights: result.finalWeights };
}
function twoWayBootstrap(deltaRows, algorithmSeeds, cellKeys, replicates, label) {
    const lookup = new Map(deltaRows.map(row => [`${row.algorithm_seed}|${row.cell_key}`, row.delta]));
    const rng = seedrandom(`CHARON_V28_TWO_WAY_BOOTSTRAP:${label}:V1`); const estimates = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        const sampledAlgorithms = algorithmSeeds.map(() => algorithmSeeds[Math.floor(rng() * algorithmSeeds.length)]);
        const sampledCells = cellKeys.map(() => cellKeys[Math.floor(rng() * cellKeys.length)]); const values = [];
        for (const algorithmSeed of sampledAlgorithms) for (const cellKey of sampledCells) {
            const value = lookup.get(`${algorithmSeed}|${cellKey}`);
            if (!Number.isFinite(value)) throw new Error(`Missing crossed V2.8 value ${algorithmSeed}/${cellKey}`);
            values.push(value);
        }
        estimates.push(mean(values));
    }
    estimates.sort((a, b) => a - b);
    return { mean: mean(deltaRows.map(row => row.delta)), low: estimates[Math.floor(replicates * 0.025)],
        high: estimates[Math.floor(replicates * 0.975)], algorithms: algorithmSeeds.length, cells: cellKeys.length };
}

async function main() {
    if (!Number.isInteger(transactions) || transactions < epochRequests * 2 || transactions % epochRequests !== 0) {
        throw new RangeError("V2.8 evaluation workload must be epoch aligned");
    }
    const allowedEnvironmentSeeds = smoke && Number.isInteger(config.seedGovernance.smokeOnlyEvaluationSeed)
        ? [config.seedGovernance.smokeOnlyEvaluationSeed]
        : config.seedGovernance.frozenDevelopmentGateSeeds;
    if (!environmentSeeds.length || environmentSeeds.some(seed =>
        !allowedEnvironmentSeeds.includes(seed))) {
        throw new Error(`${protocolLabel} environment seeds must come from the declared development-gate role`);
    }
    const models = loadModels(); const candidates = loadCandidates();
    const canonical = !pilot && !smoke && !skipWitness && transactions === config.environment.transactions
        && algorithmSeeds.length === config.seedGovernance.canonicalAlgorithmAndTrainingSeeds.length
        && algorithmSeeds.every((seed, index) =>
            seed === config.seedGovernance.canonicalAlgorithmAndTrainingSeeds[index])
        && environmentSeeds.length === config.seedGovernance.frozenDevelopmentGateSeeds.length
        && environmentSeeds.every((seed, index) =>
            seed === config.seedGovernance.frozenDevelopmentGateSeeds[index])
        && schedules.length === config.environment.scheduleFamilies.length;
    console.log(`CHARON ${protocolLabel} frozen cumulative SAC gate ${smoke ? "smoke" : "preflight"}`);
    console.log(`  Frozen actors: ${models.length}; seeds ${models.map(model => model.algorithmSeed).join(",")}`);
    console.log(`  Frozen cells: ${environmentSeeds.length} seeds x ${schedules.length} schedules x ${profiles.length} profiles`);
    console.log(`  Runtime: autonomous cumulative SAC${isFederated ? " frozen federated global actor" : ""}; no DAO/MPC action input`);
    if (usesTrainingTeacher) console.log("  Training-only teacher: absent from frozen evaluation/runtime");
    console.log(`  Comparators: best static, causal MPC, ${skipWitness ? "witness skipped" : "expected witness"}${assistancePolicy ? `, same-seed ${assistanceLabel}` : ""}${centralizedBaselineEnabled ? ", paired V2.8.5 centralized initialization" : ""}`);
    console.log(`  Output: ${outputDir}`); console.log(`  Canonical: ${canonical}`);
    console.log(`  Governance: validation ${config.seedGovernance.lockedValidationSeeds[0]}--${config.seedGovernance.lockedValidationSeeds.at(-1)} and final ${config.seedGovernance.lockedFinalSeeds[0]}--${config.seedGovernance.lockedFinalSeeds.at(-1)} remain untouched; actors frozen`);
    if (config.empiricalSafeRlComparator?.enabled === true) {
        console.log("  Safety scope: empirical constrained-RL comparator; no formal safe-RL guarantee");
    }
    if (!shouldRun) { console.log("Preflight passed. No evaluation was run (add --run).");
        models.forEach(model => { model.agent.dispose(); model.assistanceAgent?.dispose(); model.centralizedAgent?.dispose(); }); return; }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume`);
    fs.mkdirSync(outputDir, { recursive: true }); const rows = []; const decisions = []; const checkpointFiles = [];
    try {
        for (const environmentSeed of environmentSeeds) {
            const checkpoint = path.join(outputDir, `environment-seed-${environmentSeed}.json`);
            if (fs.existsSync(checkpoint)) {
                if (!resume) throw new Error(`Checkpoint exists for seed ${environmentSeed}`);
                const saved = JSON.parse(fs.readFileSync(checkpoint, "utf8")); rows.push(...saved.rows);
                decisions.push(...saved.decisions); checkpointFiles.push(path.basename(checkpoint));
                console.log(`  Environment seed ${environmentSeed}: already checkpointed`); continue;
            }
            const seedRows = []; const seedDecisions = [];
            for (const schedule of schedules) for (const profile of profiles) {
                const workload = generateV27Workload(v27, environmentSeed, schedule, profile, transactions, epochRequests);
                const staticResult = simulateV27Policy({ protocol: v27, workload, policyName: "retuned_best_static",
                    initialWeights: sourceGate.bestStatic.weights });
                const mpcResult = simulateV27Policy({ protocol: actionAlignedV27, workload, policyName: "causal_mpc",
                    initialWeights: sourceGate.bestStatic.weights, controllerType: "causal_mpc",
                    candidates: candidates.shortlist });
                seedRows.push(endpointRow("retuned_best_static", null, environmentSeed, schedule, profile, staticResult),
                    endpointRow("causal_mpc", null, environmentSeed, schedule, profile, mpcResult));
                if (!skipWitness) {
                    const witnessResult = simulateV27Policy({ protocol: actionAlignedV27, workload,
                        policyName: "expected_dynamic_witness", initialWeights: sourceGate.bestStatic.weights,
                        controllerType: "expected_witness", candidates: smoke ? candidates.all.slice(0, 8) : candidates.all });
                    seedRows.push(endpointRow("expected_dynamic_witness", null, environmentSeed, schedule, profile, witnessResult));
                }
                for (const model of models) {
                    const result = runFrozenV28ActorEpisode({ config, v27Protocol: v27, sourceGate, workload, agent: model.agent });
                    seedRows.push(endpointRow("cumulative_sac", model.algorithmSeed, environmentSeed, schedule, profile, result));
                    for (const decision of result.decisions) seedDecisions.push({ algorithm_seed: model.algorithmSeed,
                        environment_seed: environmentSeed, schedule_family: schedule, relay_profile: profile,
                        epoch: decision.epoch, residual_action: decision.residualAction,
                        delta_weights: decision.deltaWeights, proposed_weights: decision.proposedWeights,
                        accepted_weights: decision.acceptedWeights, accepted: decision.accepted, vetoed: decision.vetoed,
                        proposed_delta_l1: decision.deltaL1, accepted_delta_l1: decision.acceptedDeltaL1,
                        hold_expected_score: decision.holdExpectedScore,
                        proposed_expected_score: decision.proposedExpectedScore });
                    if (model.assistanceAgent) {
                        const assistanceResult = runFrozenV28ActorEpisode({ config, v27Protocol: v27, sourceGate,
                            workload, agent: model.assistanceAgent });
                        seedRows.push(endpointRow(assistancePolicy, model.algorithmSeed, environmentSeed,
                            schedule, profile, assistanceResult));
                    }
                    if (model.centralizedAgent) {
                        const centralizedResult = runFrozenV28ActorEpisode({ config, v27Protocol: v27,
                            sourceGate, workload, agent: model.centralizedAgent });
                        seedRows.push(endpointRow("centralized_initialization", model.algorithmSeed,
                            environmentSeed, schedule, profile, centralizedResult));
                    }
                }
                console.log(`  seed=${environmentSeed} schedule=${schedule} profile=${profile}: complete`);
            }
            fs.writeFileSync(checkpoint, JSON.stringify({ schemaVersion: 1, environmentSeed,
                rows: seedRows, decisions: seedDecisions }));
            rows.push(...seedRows); decisions.push(...seedDecisions); checkpointFiles.push(path.basename(checkpoint));
        }
        const algorithms = models.map(model => model.algorithmSeed);
        const cellKeys = environmentSeeds.flatMap(seed => schedules.flatMap(schedule => profiles
            .map(profile => `${seed}|${schedule}|${profile}`)));
        const baselines = new Map(rows.filter(row => row.policy !== "cumulative_sac"
            && row.policy !== assistancePolicy && row.policy !== "centralized_initialization")
            .map(row => [`${row.policy}|${row.environment_seed}|${row.schedule_family}|${row.relay_profile}`, row]));
        const sacRows = rows.filter(row => row.policy === "cumulative_sac");
        const deltas = comparator => sacRows.map(row => { const cellKey = `${row.environment_seed}|${row.schedule_family}|${row.relay_profile}`;
            const baseline = baselines.get(`${comparator}|${cellKey}`);
            if (!baseline) throw new Error(`Missing V2.8 baseline ${comparator}/${cellKey}`);
            return { algorithm_seed: Number(row.algorithm_seed), cell_key: cellKey,
                relay_profile: row.relay_profile, schedule_family: row.schedule_family,
                delta: Number(row.constrained_utility) - Number(baseline.constrained_utility) }; });
        const staticDeltas = deltas("retuned_best_static"); const mpcDeltas = deltas("causal_mpc");
        const assistanceRows = assistancePolicy ? rows.filter(row => row.policy === assistancePolicy) : [];
        const assistanceLookup = new Map(assistanceRows.map(row => [`${row.algorithm_seed}|${row.environment_seed}|${row.schedule_family}|${row.relay_profile}`, row]));
        const assistanceDeltas = assistanceRows.length ? sacRows.map(row => {
            const cellKey = `${row.environment_seed}|${row.schedule_family}|${row.relay_profile}`;
            const baseline = assistanceLookup.get(`${row.algorithm_seed}|${cellKey}`);
            if (!baseline) throw new Error(`Missing same-seed ${assistanceLabel} baseline ${row.algorithm_seed}/${cellKey}`);
            return { algorithm_seed: Number(row.algorithm_seed), cell_key: cellKey,
                relay_profile: row.relay_profile, schedule_family: row.schedule_family,
                delta: Number(row.constrained_utility) - Number(baseline.constrained_utility) };
        }) : [];
        const centralizedRows = centralizedBaselineEnabled
            ? rows.filter(row => row.policy === "centralized_initialization") : [];
        const centralizedLookup = new Map(centralizedRows.map(row =>
            [`${row.algorithm_seed}|${row.environment_seed}|${row.schedule_family}|${row.relay_profile}`, row]));
        const centralizedDeltas = centralizedRows.length ? sacRows.map(row => {
            const cellKey = `${row.environment_seed}|${row.schedule_family}|${row.relay_profile}`;
            const baseline = centralizedLookup.get(`${row.algorithm_seed}|${cellKey}`);
            if (!baseline) throw new Error(`Missing paired centralized baseline ${row.algorithm_seed}/${cellKey}`);
            return { algorithm_seed: Number(row.algorithm_seed), cell_key: cellKey,
                relay_profile: row.relay_profile, schedule_family: row.schedule_family,
                delta: Number(row.constrained_utility) - Number(baseline.constrained_utility) };
        }) : [];
        const replicates = smoke ? 500 : config.decisionRules.bootstrapReplicates;
        const staticBootstrap = twoWayBootstrap(staticDeltas, algorithms, cellKeys, replicates, `${runId}:static`);
        const mpcBootstrap = twoWayBootstrap(mpcDeltas, algorithms, cellKeys, replicates, `${runId}:mpc`);
        const assistanceBootstrap = assistanceDeltas.length
            ? twoWayBootstrap(assistanceDeltas, algorithms, cellKeys, replicates, `${runId}:${assistancePolicy}`) : null;
        const centralizedBootstrap = centralizedDeltas.length
            ? twoWayBootstrap(centralizedDeltas, algorithms, cellKeys, replicates, `${runId}:centralized`) : null;
        const aggregate = [...new Set(rows.map(row => row.policy))].map(policy => ({ policy,
            observations: rows.filter(row => row.policy === policy).length,
            mean_constrained_utility: mean(rows.filter(row => row.policy === policy)
                .map(row => Number(row.constrained_utility))) }));
        const score = policy => aggregate.find(row => row.policy === policy).mean_constrained_utility;
        const headroom = !skipWitness ? { numerator: score("cumulative_sac") - score("retuned_best_static"),
            denominator: score("expected_dynamic_witness") - score("retuned_best_static") } : null;
        if (headroom) headroom.ratio = headroom.denominator > 1e-12 ? headroom.numerator / headroom.denominator : null;
        const profileScheduleSummary = [];
        for (const profile of profiles) for (const schedule of schedules) {
            const filter = item => item.relay_profile === profile && item.schedule_family === schedule;
            profileScheduleSummary.push({ relay_profile: profile, schedule_family: schedule,
                sac_minus_static: mean(staticDeltas.filter(filter).map(item => item.delta)),
                sac_minus_causal_mpc: mean(mpcDeltas.filter(filter).map(item => item.delta)),
                ...(assistancePolicy === "bc_only" ? { sac_minus_bc_only: assistanceBootstrap
                    ? mean(assistanceDeltas.filter(filter).map(item => item.delta)) : "" } : {}),
                ...(assistancePolicy === "dagger_only" ? { sac_minus_dagger_only: assistanceBootstrap
                    ? mean(assistanceDeltas.filter(filter).map(item => item.delta)) : "" } : {}),
                ...(centralizedBootstrap ? { sac_minus_centralized_initialization:
                    mean(centralizedDeltas.filter(filter).map(item => item.delta)) } : {}) });
        }
        const vetoRate = mean(decisions.map(row => Number(row.vetoed)));
        const acceptedDeltaL1 = mean(decisions.map(row => Number(row.accepted_delta_l1)));
        const finite = rows.every(row => Object.values(row).every(value => typeof value !== "number" || Number.isFinite(value)))
            && decisions.every(row => row.accepted_weights.every(Number.isFinite));
        const rules = config.decisionRules;
        const criteria = { sacSuperiorToStatic: staticBootstrap.low >= rules.minimumSacGainOverStaticLcb95,
            sacNonInferiorToCausalMpc: mpcBootstrap.low >= -rules.sacNonInferiorityToCausalMpcMargin,
            ...(assistanceBootstrap && assistancePolicy === "bc_only" ? { sacNonInferiorToBcOnly: assistanceBootstrap.low
                >= -rules.sacNonInferiorityToBcOnlyMargin } : {}),
            ...(assistanceBootstrap && assistancePolicy === "dagger_only" ? { sacNonInferiorToDaggerOnly: assistanceBootstrap.low
                >= -rules.sacNonInferiorityToTrainingAssistanceOnlyMargin } : {}),
            ...(centralizedBootstrap ? { sacNonInferiorToCentralizedInitialization: centralizedBootstrap.low
                >= -rules.sacNonInferiorityToCentralizedInitializationMargin } : {}),
            capturesWitnessHeadroom: !headroom || headroom.ratio >= rules.minimumMeanWitnessHeadroomCaptured,
            noProfileScheduleLossVsStatic: profileScheduleSummary.every(row => row.sac_minus_static
                >= -rules.maximumMeanProfileScheduleDegradationVsStatic),
            boundedProfileScheduleLossVsMpc: profileScheduleSummary.every(row => row.sac_minus_causal_mpc
                >= -rules.maximumMeanProfileScheduleDegradationVsMpc),
            ...(centralizedBootstrap ? { boundedProfileScheduleLossVsCentralized: profileScheduleSummary.every(row =>
                row.sac_minus_centralized_initialization
                    >= -rules.maximumMeanProfileScheduleDegradationVsCentralized) } : {}),
            safetyVetoRateAcceptable: vetoRate <= rules.maximumSafetyVetoRate,
            actorDoesNotCollapseToHold: acceptedDeltaL1 >= rules.minimumMeanAcceptedDeltaL1,
            finiteTrainingAndEvaluation: finite };
        const stable = criteria.safetyVetoRateAcceptable && criteria.actorDoesNotCollapseToHold
            && criteria.finiteTrainingAndEvaluation;
        const passed = Object.values(criteria).every(Boolean);
        const unstableDecision = rules.failDecisions?.find(value => value.includes("UNSTABLE"))
            ?? "CENTRALIZED_CUMULATIVE_SAC_UNSTABLE_STOP";
        const inferiorDecision = rules.failDecisions?.find(value => value.includes("INFERIOR"))
            ?? "CENTRALIZED_CUMULATIVE_SAC_INFERIOR_STOP";
        const fullGateDecision = passed ? rules.passDecision : !stable ? unstableDecision : inferiorDecision;
        const pilotCriteria = pilot ? {
            meanGainOverStatic: staticBootstrap.mean >= rules.pilotMinimumMeanGainOverStatic,
            meanNonInferiorToCausalMpc: mpcBootstrap.mean
                >= -rules.pilotMaximumMeanDegradationVersusCausalMpc,
            ...(assistanceBootstrap ? { [`meanNonInferiorTo${assistancePolicy === "dagger_only" ? "DaggerOnly" : "BcOnly"}`]: assistanceBootstrap.mean
                >= -(assistancePolicy === "dagger_only"
                    ? rules.pilotMaximumMeanDegradationVersusTrainingAssistanceOnly
                    : rules.pilotMaximumMeanDegradationVersusBcOnly),
            selectedCheckpointContainsSacUpdates: models.every(model =>
                modelSelectionContainsSacUpdates(model.model)) } : {}),
            ...(centralizedBootstrap ? { meanNonInferiorToCentralizedInitialization: centralizedBootstrap.mean
                >= -rules.pilotMaximumMeanDegradationVersusCentralizedInitialization,
            selectedCheckpointContainsSacUpdates: models.every(model =>
                modelSelectionContainsSacUpdates(model.model)) } : {}),
            stable,
        } : null;
        const pilotDecision = pilot
            ? (Object.values(pilotCriteria).every(Boolean)
                ? "PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE"
                : "PILOT_FAIL_REVIEW_BEFORE_FULL_ENSEMBLE")
            : null;
        const decision = pilot ? pilotDecision : fullGateDecision;
        const report = { schemaVersion: 1, protocolVersion: config.protocolVersion,
            status: pilot ? "single-model-pilot-not-canonical-gate"
                : "frozen-development-gate-not-validation-or-final-evidence", canonical, smoke, pilot,
            runtimeArchitecture: { cumulativeFromCurrentAcceptedWeights: true, daoRuntimeActions: false,
                mpcRuntimeActions: false, teacherRuntimeActions: false, rejectedUpdateHoldsCurrent: true,
                federatedGlobalActor: isFederated,
                ...(isFederated ? { federationWorkers: config.federation.workers,
                    aggregation: config.federation.aggregation } : {}) },
            seedGovernance: { algorithmAndTrainingSeeds: algorithms, frozenEnvironmentSeeds: environmentSeeds,
                validationSeedsUntouched: true, finalSeedsUntouched: true },
            primaryBootstrapSacMinusStatic: staticBootstrap, secondaryBootstrapSacMinusCausalMpc: mpcBootstrap,
            ...(centralizedBootstrap ? { pairedBootstrapSacMinusCentralizedInitialization: centralizedBootstrap } : {}),
            ...(assistancePolicy === "bc_only" ? { sameSeedBootstrapSacMinusBcOnly: assistanceBootstrap } : {}),
            ...(assistancePolicy === "dagger_only" ? { sameSeedBootstrapSacMinusDaggerOnly: assistanceBootstrap } : {}),
            aggregate, headroomCaptured: headroom, profileScheduleSummary,
            behavior: { safetyVetoRate: vetoRate, meanAcceptedDeltaL1: acceptedDeltaL1 },
            criteria, fullGateDecision, decision, pilotCriteria, pilotDecision,
            interpretation: pilot ? (pilotDecision === "PILOT_PASS_RUN_FULL_TRAINING_ENSEMBLE"
                ? "The single-model development pilot passed its predeclared mean-based advancement gate. Full-ensemble training and a separate frozen development gate are now authorized; validation, final evaluation, proofs, and publication claims remain blocked."
                : "The single-model development pilot failed its predeclared advancement gate; full-ensemble training and downstream stages remain blocked.")
                : passed ? (isFederated
                ? "The frozen federated global SAC actor preserved the autonomous gain and passed the predeclared federation gate."
                : "Autonomous cumulative SAC passed the frozen centralized gate; federation still requires a separate implementation and review.")
                : "Autonomous cumulative SAC failed at least one predeclared criterion; federation, proofs, validation, final evaluation, and publication claims remain blocked." };
        csv(path.join(outputDir, "cell-summary.csv"), rows);
        csv(path.join(outputDir, "sac-decision-trace.csv"), decisions);
        csv(path.join(outputDir, "aggregate-summary.csv"), aggregate);
        csv(path.join(outputDir, "profile-schedule-summary.csv"), profileScheduleSummary);
        fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(report, null, 2));
        writeRunManifest({ projectRoot: ROOT, outputDir, scenario: config.outputDefaults?.evaluationScenario
            ?? (usesTrainingTeacher
                ? "v281_demonstration_warmstarted_cumulative_sac_frozen_gate"
                : "v28_cumulative_sac_frozen_gate"),
            seed: `${algorithms.join("-")}_${environmentSeeds.join("-")}`, config: { runId,
                protocolVersion: config.protocolVersion, canonical, smoke, pilot, algorithmSeeds: algorithms,
                environmentSeeds, schedules, profiles, actorDeterministic: true, onlineUpdates: false,
                daoRuntimeActions: false, mpcRuntimeActions: false, commonRandomNumbers: true,
                teacherRuntimeActions: false, trainingOnlyTeacher: usesTrainingTeacher,
                validationSeedsTouched: false, finalSeedsTouched: false, proofStackTouched: false },
            files: [...checkpointFiles, "cell-summary.csv", "sac-decision-trace.csv", "aggregate-summary.csv",
                "profile-schedule-summary.csv", "gate.json"] });
        console.log(`${protocolLabel} cumulative SAC gate evidence written to ${outputDir}`);
        console.log(`  SAC - static: ${staticBootstrap.mean.toFixed(6)} (LCB95=${staticBootstrap.low.toFixed(6)})`);
        console.log(`  SAC - causal MPC: ${mpcBootstrap.mean.toFixed(6)} (LCB95=${mpcBootstrap.low.toFixed(6)})`);
        if (centralizedBootstrap) console.log(`  SAC - paired centralized initialization: ${centralizedBootstrap.mean.toFixed(6)} (LCB95=${centralizedBootstrap.low.toFixed(6)})`);
        if (assistanceBootstrap) console.log(`  SAC - same-seed ${assistanceLabel}: ${assistanceBootstrap.mean.toFixed(6)} (LCB95=${assistanceBootstrap.low.toFixed(6)})`);
        if (headroom) console.log(`  Witness headroom captured: ${headroom.ratio === null
            ? "undefined (non-positive witness denominator)" : headroom.ratio.toFixed(3)}`);
        console.log(`  Safety veto rate: ${vetoRate.toFixed(3)}; accepted delta L1=${acceptedDeltaL1.toFixed(3)}`);
        if (pilotDecision) console.log(`  Pilot decision: ${pilotDecision}`);
        console.log(`  Decision: ${decision}`);
    } finally { models.forEach(model => { model.agent.dispose(); model.assistanceAgent?.dispose(); model.centralizedAgent?.dispose(); }); }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
