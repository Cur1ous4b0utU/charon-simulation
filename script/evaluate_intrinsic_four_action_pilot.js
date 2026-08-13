"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { validateV28Config, runFrozenV28ActorEpisode } = require("./lib/v28-cumulative-sac-environment");
const { BASIS_ID, basisDiagnostics } = require("./lib/intrinsic-four-action");

const ROOT = path.join(__dirname, "..");
const shouldRun = process.argv.includes("--run");
const smoke = process.argv.includes("--smoke");
const resume = process.argv.includes("--resume");
const configPath = path.resolve(argValue("config",
    path.join(ROOT, "configs", "review-intrinsic-four-sac-pilot-v1.json")));
const config = loadProtocolConfig(configPath, ROOT);
const centeredConfig = loadProtocolConfig(path.join(ROOT,
    "configs", "post-final-centered-five-dagger-sac-development-v1.json"), ROOT);
const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourceGateProtocol), "utf8"));
const sourceGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourcePassedGate), "utf8"));
validateV28Config(config, v27, sourceGate); validateV28Config(centeredConfig, v27, sourceGate);

const seedManifest = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.seedManifest), "utf8"));
const intrinsicSeeds = smoke ? [seedManifest.smokeOnlySeeds.training] : seedManifest.trainingSeeds;
const centeredSeeds = smoke ? [seedManifest.pairedFrozenCenteredFiveComparatorSeeds[0]]
    : seedManifest.pairedFrozenCenteredFiveComparatorSeeds;
const environmentSeeds = smoke ? [seedManifest.smokeOnlySeeds.evaluation]
    : seedManifest.frozenDevelopmentEvaluationSeeds;
const schedules = smoke ? config.environment.scheduleFamilies.slice(0, 2) : config.environment.scheduleFamilies;
const profiles = config.environment.relayProfiles;
const transactions = smoke ? 400 : config.environment.transactions;
const epochRequests = config.environment.epochRequests;
const runId = String(argValue("run-id", smoke ? "intrinsic-four-action-comparison-smoke-01"
    : "intrinsic-four-action-comparison-pilot-01"));
const intrinsicTrainingDir = path.resolve(argValue("training-dir", path.join(ROOT, "evidence",
    config.outputDefaults.trainingFolder, smoke ? config.outputDefaults.smokeTrainingRunId
        : config.outputDefaults.trainingRunId)));
const centeredTrainingDir = path.resolve(ROOT, config.reviewPilot.pairedFrozenCenteredFiveTrainingDir);
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence",
    config.outputDefaults.evaluationFolder, runId)));

function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function csv(file, rows) {
    if (!rows.length) return; const columns = Object.keys(rows[0]);
    const escape = value => { const text = Array.isArray(value) || (value && typeof value === "object")
        ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function agentFor(model, actionDimension, seed) {
    const hidden = model.actorArchitecture.slice(1, -1);
    const agent = new SACResidualAgentV28({ seed, stateSize: config.environment.stateDimension,
        actionDimension, actorHiddenUnits: hidden, criticHiddenUnits: hidden,
        batchSize: 8, replayCapacity: 64, warmupTransitions: 8,
        targetEntropy: -actionDimension, logStdMin: config.training.logStdBounds[0],
        logStdMax: config.training.logStdBounds[1] });
    agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
    return agent;
}
function loadActor(directory, algorithmSeed, expectedProtocol, actionDimension, label) {
    const file = path.join(directory, `algorithm-seed-${algorithmSeed}`, "frozen-actor.json");
    if (!fs.existsSync(file)) return { missing: file };
    const model = JSON.parse(fs.readFileSync(file, "utf8"));
    const flat = Float64Array.from(model.flatActor);
    if (model.protocolVersion !== expectedProtocol || model.algorithmSeed !== algorithmSeed
        || sha256(Buffer.from(flat.buffer)) !== model.actorSha256
        || model.actionSemantics.residualActionDimension !== actionDimension) {
        throw new Error(`Invalid ${label} frozen actor ${file}`);
    }
    return { algorithmSeed, model, file,
        agent: agentFor(model, actionDimension, `${label}:${algorithmSeed}`) };
}
function twoWayBootstrap(rows, actorPairs, cellKeys, replicates, label) {
    const lookup = new Map(rows.map(row => [`${row.actor_pair}|${row.cell_key}`, row.delta]));
    const rng = seedrandom(`REVIEW_INTRINSIC4_BOOTSTRAP:${label}:V1`); const estimates = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        const sampledActors = actorPairs.map(() => actorPairs[Math.floor(rng() * actorPairs.length)]);
        const sampledCells = cellKeys.map(() => cellKeys[Math.floor(rng() * cellKeys.length)]);
        const values = [];
        for (const actor of sampledActors) for (const cell of sampledCells) {
            const value = lookup.get(`${actor}|${cell}`);
            if (!Number.isFinite(value)) throw new Error(`Missing crossed intrinsic-four value ${actor}/${cell}`);
            values.push(value);
        }
        estimates.push(mean(values));
    }
    estimates.sort((a,b) => a-b);
    return { mean: mean(rows.map(row => row.delta)),
        low: estimates[Math.floor(replicates * 0.025)],
        high: estimates[Math.floor(replicates * 0.975)],
        actorPairs: actorPairs.length, workloadCells: cellKeys.length };
}

async function main() {
    if (intrinsicSeeds.length !== centeredSeeds.length) throw new Error("Pilot actor pairing changed");
    const protectedSeeds = new Set([...seedManifest.protectedValidationSeeds,
        ...seedManifest.protectedLockedFinalSeeds]);
    if ([...intrinsicSeeds, ...environmentSeeds].some(seed => protectedSeeds.has(seed))) {
        throw new Error("Pilot attempted to consume protected validation/final seeds");
    }
    const intrinsic = intrinsicSeeds.map(seed => loadActor(intrinsicTrainingDir, seed,
        config.protocolVersion, 4, "intrinsic-four"));
    const centered = centeredSeeds.map(seed => loadActor(centeredTrainingDir, seed,
        centeredConfig.protocolVersion, 5, "centered-five"));
    const missing = [...intrinsic, ...centered].filter(item => item.missing).map(item => item.missing);
    console.log(`CHARON intrinsic-four action pilot preflight for ${runId}`);
    console.log(`  Intrinsic actors: ${intrinsicSeeds.join(",")}; centered-five comparator: ${centeredSeeds.join(",")}`);
    console.log(`  Workloads: ${environmentSeeds.join(",")} x ${schedules.length} schedules x ${profiles.length} profiles`);
    console.log(`  Mapping: z in R^4 -> ${BASIS_ID} -> zero-sum R^5 -> existing feasible projection/gate`);
    console.log(`  Pairing: actor index and common-random-number workload cell`);
    console.log(`  Artifacts: ${intrinsic.length + centered.length - missing.length} ready; ${missing.length} missing`);
    console.log(`  Output: ${outputDir}`);
    console.log(`  Governance: validation 901--920 and locked final 921--940 untouched`);
    if (missing.length) {
        console.log("Preflight blocked until these actors exist:"); missing.forEach(file => console.log(`    ${file}`));
        return;
    }
    if (!shouldRun) { console.log("Preflight passed. No evaluation was run (add --run).");
        [...intrinsic, ...centered].forEach(item => item.agent.dispose()); return; }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume`);
    fs.mkdirSync(outputDir, { recursive: true }); const rows = []; const decisions = [];
    try {
        for (const environmentSeed of environmentSeeds) {
            const checkpoint = path.join(outputDir, `environment-seed-${environmentSeed}.json`);
            if (fs.existsSync(checkpoint)) {
                if (!resume) throw new Error(`Checkpoint exists ${checkpoint}`);
                const saved = JSON.parse(fs.readFileSync(checkpoint, "utf8"));
                rows.push(...saved.rows); decisions.push(...saved.decisions);
                console.log(`  Evaluation seed ${environmentSeed}: already checkpointed`); continue;
            }
            const seedRows = []; const seedDecisions = [];
            for (const schedule of schedules) for (const profile of profiles) {
                const workload = generateV27Workload(v27,
                    `REVIEW-INTRINSIC4-EVAL-${environmentSeed}-${schedule}-${profile}`,
                    schedule, profile, transactions, epochRequests);
                const cellKey = `${environmentSeed}|${schedule}|${profile}`;
                for (let actorPair = 0; actorPair < intrinsic.length; actorPair++) {
                    const intrinsicResult = runFrozenV28ActorEpisode({ config, v27Protocol: v27,
                        sourceGate, workload, agent: intrinsic[actorPair].agent });
                    const centeredResult = runFrozenV28ActorEpisode({ config: centeredConfig, v27Protocol: v27,
                        sourceGate, workload, agent: centered[actorPair].agent });
                    const endpoint = (policy, actorSeed, result) => ({ policy, actor_pair: actorPair,
                        actor_seed: actorSeed, environment_seed: environmentSeed, schedule_family: schedule,
                        relay_profile: profile, cell_key: cellKey,
                        constrained_utility: result.constrainedUtility,
                        mean_base_utility: result.meanBaseUtility,
                        aggregate_operational_violation: result.aggregateOperationalViolation,
                        success_rate: result.successRate, mean_cost_gwei: result.meanCostGwei,
                        p95_e2e_ms: result.p95E2eMs,
                        gate_rate: mean(result.decisions.map(row => Number(row.vetoed))),
                        mean_accepted_delta_l1: mean(result.decisions.map(row => row.acceptedDeltaL1)) });
                    seedRows.push(endpoint("intrinsic_four", intrinsic[actorPair].algorithmSeed, intrinsicResult));
                    seedRows.push(endpoint("centered_five", centered[actorPair].algorithmSeed, centeredResult));
                    for (const [policy, result] of [["intrinsic_four", intrinsicResult], ["centered_five", centeredResult]]) {
                        for (const decision of result.decisions) seedDecisions.push({ policy, actor_pair: actorPair,
                            environment_seed: environmentSeed, schedule_family: schedule, relay_profile: profile,
                            epoch: decision.epoch, log_probability: decision.actorLogProbability,
                            residual_action: decision.residualAction,
                            intrinsic_action: decision.intrinsicAction ?? "",
                            centered_common_mode: policy === "centered_five"
                                ? mean(decision.residualAction) : decision.commonMode,
                            projection_activated: decision.projectionActivated ?? "",
                            gate_rejected: decision.vetoed, accepted_delta_l1: decision.acceptedDeltaL1 });
                    }
                }
            }
            rows.push(...seedRows); decisions.push(...seedDecisions);
            fs.writeFileSync(checkpoint, JSON.stringify({ rows: seedRows, decisions: seedDecisions }));
            console.log(`  Evaluation seed ${environmentSeed}: complete`);
        }
        const actorPairs = intrinsic.map((_, index) => index);
        const cellKeys = [...new Set(rows.map(row => row.cell_key))]; const deltas = [];
        for (const actorPair of actorPairs) for (const cellKey of cellKeys) {
            const find = policy => rows.find(row => row.policy === policy
                && row.actor_pair === actorPair && row.cell_key === cellKey);
            const left = find("intrinsic_four"); const right = find("centered_five");
            deltas.push({ actor_pair: actorPair, cell_key: cellKey,
                environment_seed: left.environment_seed, schedule_family: left.schedule_family,
                relay_profile: left.relay_profile,
                delta: left.constrained_utility - right.constrained_utility });
        }
        const utility = twoWayBootstrap(deltas, actorPairs, cellKeys, smoke ? 200 : 5000, runId);
        const intrinsicRows = rows.filter(row => row.policy === "intrinsic_four");
        const centeredRows = rows.filter(row => row.policy === "centered_five");
        const intrinsicDecisions = decisions.filter(row => row.policy === "intrinsic_four");
        const centeredDecisions = decisions.filter(row => row.policy === "centered_five");
        const auditFiles = intrinsic.map(item => path.join(path.dirname(item.file), "intrinsic-action-audit.json"));
        const audits = auditFiles.map(file => JSON.parse(fs.readFileSync(file, "utf8")));
        const criteria = {
            basisInvariant: basisDiagnostics().identityError < 1e-12
                && basisDiagnostics().zeroSumError < 1e-12,
            noCommonMode: Math.max(...intrinsicDecisions.map(row =>
                Math.abs(Number(row.centered_common_mode)))) < 1e-12,
            criticAndReplayIntrinsic: intrinsic.every(item =>
                item.model.actionSemantics.criticAndReplayAction === "four_dimensional_intrinsic_squashed_action"),
            utilityPilotNonInferior: utility.mean >= -0.003,
            actorDoesNotCollapseToHold: mean(intrinsicRows.map(row => row.mean_accepted_delta_l1)) >= 0.25,
            finite: rows.every(row => Object.values(row).every(value =>
                typeof value !== "number" || Number.isFinite(value))),
        };
        const passed = Object.values(criteria).every(Boolean);
        const report = { schemaVersion: 1, protocolVersion: config.protocolVersion,
            status: "development-pilot-not-validation-or-final", runId, smoke,
            architecture: { actorOutputUnits: 8, criticActionDimension: 4,
                executedDisplacementDimension: 5, basis: basisDiagnostics(),
                tanhJacobianCorrection: true, projectionAndGateRemainEnvironmentFacing: true },
            seedGovernance: { intrinsicTrainingSeeds: intrinsicSeeds,
                pairedFrozenCenteredFiveSeeds: centeredSeeds, environmentSeeds,
                validationSeedsTouched: false, finalSeedsTouched: false },
            utilityIntrinsicMinusCenteredFive: utility,
            absolute: {
                intrinsicFourMeanUtility: mean(intrinsicRows.map(row => row.constrained_utility)),
                centeredFiveMeanUtility: mean(centeredRows.map(row => row.constrained_utility)),
                intrinsicFourGateRate: mean(intrinsicRows.map(row => row.gate_rate)),
                centeredFiveGateRate: mean(centeredRows.map(row => row.gate_rate)),
                intrinsicFourAcceptedDeltaL1: mean(intrinsicRows.map(row => row.mean_accepted_delta_l1)),
                centeredFiveAcceptedDeltaL1: mean(centeredRows.map(row => row.mean_accepted_delta_l1)),
            },
            diagnostics: {
                intrinsicCommonModeMaximumAbsolute: Math.max(...intrinsicDecisions.map(row =>
                    Math.abs(Number(row.centered_common_mode)))),
                centeredFiveLatentCommonModeMeanAbsolute: mean(centeredDecisions.map(row =>
                    Math.abs(Number(row.centered_common_mode)))),
                trainingActionAudits: audits,
            },
            criteria, decision: smoke ? "INTRINSIC_FOUR_SMOKE_PIPELINE_COMPLETE_NOT_A_GATE"
                : passed ? "INTRINSIC_FOUR_PILOT_PASS_REVIEW_BEFORE_FEDERATION"
                : "INTRINSIC_FOUR_PILOT_FAIL_REVIEW_BEFORE_FEDERATION",
            interpretation: smoke
                ? "Smoke execution validates shapes, mappings, logging, checkpointing, and comparison plumbing only. Its short-trained actor and utility delta are not an advancement gate."
                : "This development pilot tests action-space correctness and empirical non-inferiority only. It does not authorize validation/final reuse, a formal safe-RL claim, or a production routing claim." };
        csv(path.join(outputDir, "endpoint-cells.csv"), rows);
        csv(path.join(outputDir, "decision-trace.csv"), decisions);
        csv(path.join(outputDir, "paired-deltas.csv"), deltas);
        fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify(report, null, 2));
        writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review_intrinsic_four_action_pilot",
            seed: `${intrinsicSeeds.join("-")}_${environmentSeeds.join("-")}`,
            config: { runId, protocolVersion: config.protocolVersion, smoke,
                validationSeedsTouched: false, finalSeedsTouched: false,
                commonRandomNumbers: true },
            files: ["endpoint-cells.csv", "decision-trace.csv", "paired-deltas.csv", "gate.json"] });
        console.log(`Intrinsic-four pilot evidence written to ${outputDir}`);
        console.log(`  Intrinsic-four - centered-five: ${utility.mean.toFixed(6)} [${utility.low.toFixed(6)}, ${utility.high.toFixed(6)}]`);
        console.log(`  Common-mode maximum: ${report.diagnostics.intrinsicCommonModeMaximumAbsolute.toExponential(3)}`);
        console.log(`  Decision: ${report.decision}`);
    } finally { [...intrinsic, ...centered].forEach(item => item.agent.dispose()); }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
