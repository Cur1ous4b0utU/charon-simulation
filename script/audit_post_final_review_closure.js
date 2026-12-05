#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload, simulateV27Policy } = require("./lib/v27-governance-gate0");
const { protocolWithActionRate, runFrozenV28ActorEpisode } = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.resolve(__dirname, "..");
const closurePath = path.resolve(argValue("config", path.join(ROOT, "configs", "post-final-review-closure-v1.json")));
const closure = JSON.parse(fs.readFileSync(closurePath, "utf8").replace(/^\uFEFF/, ""));
const runtime = loadProtocolConfig(path.resolve(ROOT, closure.sourceRuntimeConfig), ROOT);
const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, runtime.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
const sourceGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, runtime.sourcePassedGate), "utf8").replace(/^\uFEFF/, ""));
const trainingRoot = path.resolve(ROOT, "evidence", runtime.outputDefaults.trainingFolder,
    runtime.outputDefaults.trainingRunId);
const smoke = process.argv.includes("--smoke");
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const runId = String(argValue("run-id", smoke ? closure.outputDefaults.smokeRunId : closure.outputDefaults.runId));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", closure.outputDefaults.folder, runId)));
const algorithmSeeds = runtime.seedGovernance.canonicalAlgorithmAndTrainingSeeds;
const environmentSeeds = smoke ? [closure.environmentSeeds[0]] : closure.environmentSeeds;
const transactions = smoke ? 200 : closure.transactions;

const METRICS = ["constrainedUtility", "meanBaseUtility", "aggregateOperationalViolation",
    "costBudgetOvershoot", "riskBudgetExcess", "meanLatencyViolation", "meanCostViolation",
    "meanLoadViolation", "meanReliabilityShortfall", "meanSecurityShortfall", "latencyViolationRate",
    "costViolationRate", "loadViolationRate", "reliabilityShortfallRate", "securityShortfallRate",
    "successRate", "failureRate", "unservedRate", "meanCostGwei", "meanE2eMs", "p50E2eMs",
    "p95E2eMs", "p99E2eMs", "maxE2eMs"];

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function readJsonLines(file) { return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse); }
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const escape = value => { const text = Array.isArray(value) || (value && typeof value === "object")
        ? JSON.stringify(value) : String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function metricFields(result) { return Object.fromEntries(METRICS.map(metric => [metric, Number(result[metric])])); }
function agentOptions(model, algorithmSeed) {
    const t = runtime.training;
    return { seed: `POST-FINAL-REVIEW:${algorithmSeed}`, stateSize: runtime.environment.stateDimension,
        actorHiddenUnits: model.actorArchitecture.slice(1, -1), criticHiddenUnits: model.actorArchitecture.slice(1, -1),
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: t.batchSize, replayCapacity: t.replayCapacity,
        warmupTransitions: t.replayWarmupTransitions, targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning, initialAlpha: t.initialTemperatureAlpha,
        targetEntropy: t.targetEntropy, alphaLearningRate: t.alphaLearningRate,
        logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] };
}
function loadActors() {
    return algorithmSeeds.map(algorithmSeed => {
        const relative = `clean/algorithm-seed-${algorithmSeed}/frozen-actor.json`;
        const file = path.join(trainingRoot, relative);
        if (!fs.existsSync(file)) throw new Error(`Missing frozen actor ${file}`);
        const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
        const expected = runtime.validationGate.frozenActorSha256[relative];
        if (!expected || expected !== hash) throw new Error(`Frozen actor checksum mismatch ${relative}`);
        const model = JSON.parse(fs.readFileSync(file, "utf8"));
        const agent = new SACResidualAgentV28(agentOptions(model, algorithmSeed));
        agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
        return { algorithmSeed, hash, agent };
    });
}
function comparatorCandidates() {
    const rows = readJsonLines(path.join(path.dirname(path.resolve(ROOT, runtime.sourcePassedGate)),
        "static-tuning-checkpoint.jsonl")).sort((a, b) => b.meanConstrainedUtility - a.meanConstrainedUtility);
    const unique = new Map();
    for (const row of rows.slice(0, v27.governance.candidateShortlist)) unique.set(row.weights.join("|"), row.weights);
    unique.set(sourceGate.bestStatic.weights.join("|"), sourceGate.bestStatic.weights);
    for (const row of sourceGate.regimeOptima) unique.set(row.weights.join("|"), row.weights);
    return [...unique.values()];
}
function protocolFor(profile) {
    const protocol = structuredClone(v27);
    protocol.governance.onlineMirrorDescentEta = closure.onlineMirrorDescentEta;
    if (profile.componentWeights) protocol.evaluation.componentWeights = { ...profile.componentWeights };
    const total = Object.values(protocol.evaluation.componentWeights).reduce((sum, value) => sum + value, 0);
    if (Math.abs(total - 1) > 1e-9) throw new Error(`Objective profile ${profile.id} does not sum to one`);
    if (profile.terminalPenaltyScale) for (const key of Object.keys(protocol.evaluation.terminalPenalties)) {
        protocol.evaluation.terminalPenalties[key] *= profile.terminalPenaltyScale;
    }
    return protocol;
}
function twoWayBootstrap(deltaRows, label) {
    const models = algorithmSeeds; const cells = [...new Set(deltaRows.map(row => row.cell_key))];
    const lookup = new Map(deltaRows.map(row => [`${row.algorithm_seed}|${row.cell_key}`, row.delta]));
    const rng = seedrandom(`POST-FINAL-REVIEW-BOOTSTRAP:${label}:V1`); const estimates = [];
    const replicates = smoke ? 200 : closure.bootstrapReplicates;
    for (let r = 0; r < replicates; r++) {
        const sampledModels = models.map(() => models[Math.floor(rng() * models.length)]);
        const sampledCells = cells.map(() => cells[Math.floor(rng() * cells.length)]); const values = [];
        for (const model of sampledModels) for (const cell of sampledCells) values.push(lookup.get(`${model}|${cell}`));
        estimates.push(mean(values));
    }
    estimates.sort((a, b) => a - b);
    return { mean: mean(deltaRows.map(row => row.delta)), low: estimates[Math.floor(replicates * 0.025)],
        high: estimates[Math.floor(replicates * 0.975)], models: models.length, cells: cells.length };
}
function summarize(rows) {
    const groups = new Map();
    for (const row of rows) {
        const key = `${row.objective_profile}|${row.policy}`;
        if (!groups.has(key)) groups.set(key, []); groups.get(key).push(row);
    }
    return [...groups.entries()].map(([key, selected]) => {
        const [objective_profile, policy] = key.split("|");
        return { objective_profile, policy, observations: selected.length,
            ...Object.fromEntries(METRICS.map(metric => [`mean_${metric}`, mean(selected.map(row => row[metric]))])) };
    });
}
function validate() {
    if (closure.protocolVersion !== "post-final-review-closure-v1") throw new Error("Unexpected closure protocol");
    const locked = new Set([...closure.governance.lockedFinalSeeds, ...closure.governance.lockedValidationSeeds]);
    if (environmentSeeds.some(seed => locked.has(seed)) || algorithmSeeds.join(",") !== "351,352,353,354,355") {
        throw new Error("Post-final seed firewall or frozen actor set changed");
    }
    if (!smoke && environmentSeeds.join(",") !== Array.from({ length: 20 }, (_, i) => i + 741).join(",")) {
        throw new Error("Canonical closure requires exactly fresh seeds 741--760");
    }
}

async function main() {
    const started = process.hrtime.bigint();
    validate(); const actors = loadActors(); const candidates = comparatorCandidates();
    console.log("CHARON post-final reviewer-concern closure preflight");
    console.log(`  Frozen actors: ${algorithmSeeds.join(",")} (checksum verified)`);
    console.log(`  Fresh seeds:   ${environmentSeeds.join(",")}`);
    console.log(`  Profiles:      ${closure.objectiveProfiles.map(item => item.id).join(", ")}`);
    console.log("  Policies:      CHARON, tuned static, causal MPC, online mirror descent, periodic/event DAO(d=5)");
    console.log(`  Workload:      ${transactions} requests; common random numbers; 3 schedules x 2 relay profiles`);
    console.log(`  Output:        ${outputDir}`);
    console.log("  Governance:    post-final only; locked seeds 41--80 and frozen actors are not modified");
    if (!shouldRun) { console.log("Preflight passed. No simulation was run (add --run)."); actors.forEach(a => a.agent.dispose()); return; }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume`);
    fs.mkdirSync(outputDir, { recursive: true }); const rows = [];
    try {
        for (const environmentSeed of environmentSeeds) {
            const checkpoint = path.join(outputDir, `seed-${environmentSeed}.json`);
            if (fs.existsSync(checkpoint)) { rows.push(...JSON.parse(fs.readFileSync(checkpoint, "utf8")).rows);
                console.log(`  Seed ${environmentSeed}: already checkpointed`); continue; }
            const seedRows = [];
            for (const profileName of runtime.environment.relayProfiles) for (const schedule of runtime.environment.scheduleFamilies) {
                const cellKey = `${environmentSeed}|${profileName}|${schedule}`;
                const workload = generateV27Workload(v27, `POST-FINAL-REVIEW-${cellKey}`, schedule, profileName,
                    transactions, smoke ? 50 : closure.epochRequests);
                for (const objective of closure.objectiveProfiles) {
                    const protocol = protocolFor(objective);
                    const aligned = protocolWithActionRate(protocol, runtime.action.maximumCoordinateDeltaPerEpoch);
                    const baselineResults = [
                        ["retuned_static", simulateV27Policy({ protocol, workload, policyName: "retuned_static",
                            initialWeights: sourceGate.bestStatic.weights })],
                        ["causal_mpc", simulateV27Policy({ protocol: aligned, workload, policyName: "causal_mpc",
                            initialWeights: sourceGate.bestStatic.weights, controllerType: "causal_mpc", candidates })],
                        ["online_mirror_descent", simulateV27Policy({ protocol: aligned, workload,
                            policyName: "online_mirror_descent", initialWeights: sourceGate.bestStatic.weights,
                            controllerType: "online_mirror_descent" })],
                        ["periodic_dao_delay_5", simulateV27Policy({ protocol: aligned, workload,
                            policyName: "periodic_dao_delay_5", initialWeights: sourceGate.bestStatic.weights,
                            controllerType: "periodic_governance", delayEpochs: 5, candidates })],
                        ["event_dao_delay_5", simulateV27Policy({ protocol: aligned, workload,
                            policyName: "event_dao_delay_5", initialWeights: sourceGate.bestStatic.weights,
                            controllerType: "event_governance", delayEpochs: 5, candidates })]
                    ];
                    for (const [policy, result] of baselineResults) seedRows.push({ algorithm_seed: 0,
                        environment_seed: environmentSeed, relay_profile: profileName, schedule_family: schedule,
                        cell_key: cellKey, objective_profile: objective.id, policy, ...metricFields(result) });
                    for (const actor of actors) {
                        const result = runFrozenV28ActorEpisode({ config: runtime, v27Protocol: protocol,
                            sourceGate, workload, agent: actor.agent });
                        seedRows.push({ algorithm_seed: actor.algorithmSeed, environment_seed: environmentSeed,
                            relay_profile: profileName, schedule_family: schedule, cell_key: cellKey,
                            objective_profile: objective.id, policy: "CHARON", ...metricFields(result) });
                    }
                }
            }
            fs.writeFileSync(checkpoint, JSON.stringify({ schemaVersion: 1, environmentSeed, rows: seedRows }));
            rows.push(...seedRows); console.log(`  Seed ${environmentSeed}: complete`);
        }
        const summary = summarize(rows); const comparisons = {};
        for (const objective of closure.objectiveProfiles) {
            const actorRows = rows.filter(row => row.objective_profile === objective.id && row.policy === "CHARON");
            for (const baseline of ["retuned_static", "causal_mpc", "online_mirror_descent",
                "periodic_dao_delay_5", "event_dao_delay_5"]) {
                const baselineMap = new Map(rows.filter(row => row.objective_profile === objective.id
                    && row.policy === baseline).map(row => [row.cell_key, row]));
                const deltas = actorRows.map(row => ({ algorithm_seed: row.algorithm_seed, cell_key: row.cell_key,
                    delta: row.constrainedUtility - baselineMap.get(row.cell_key).constrainedUtility }));
                comparisons[`${objective.id}:CHARON-minus-${baseline}`] = twoWayBootstrap(deltas,
                    `${objective.id}:${baseline}`);
            }
        }
        const report = { schemaVersion: 1, protocolVersion: closure.protocolVersion,
            status: "post-final-frozen-actor-reviewer-concern-closure", canonical: !smoke,
            frozenActors: algorithmSeeds, environmentSeeds, objectiveProfiles: closure.objectiveProfiles,
            policies: { CHARON: "checksum-verified frozen V2.9.4 clean actors",
                retuned_static: "frozen tuned ACHERON-style MAUT weights",
                causal_mpc: "same-information causal optimizer and one-epoch activation",
                online_mirror_descent: "causal one-epoch feedback baseline on observed per-objective deficits",
                periodic_dao_delay_5: "causal optimizer with periodic proposals and five-epoch governance delay",
                event_dao_delay_5: "causal optimizer with event proposals and five-epoch governance delay" },
            commonRandomNumbers: true, detailedMetrics: METRICS, policySummary: summary,
            pairedTwoWayBootstrap95: comparisons, lockedFinalEvidenceModified: false,
            artifactProvenance: {
                closureConfig: path.relative(ROOT, closurePath).replace(/\\/g, "/"),
                closureConfigSha256: crypto.createHash("sha256").update(fs.readFileSync(closurePath)).digest("hex"),
                runtimeConfig: closure.sourceRuntimeConfig,
                frozenActorSha256: Object.fromEntries(actors.map(actor => [actor.algorithmSeed, actor.hash])),
                node: process.version, platform: `${process.platform}/${process.arch}`,
                operatingSystem: `${os.type()} ${os.release()}`,
                cpuModel: os.cpus()[0]?.model ?? "unknown", logicalCpus: os.cpus().length,
                totalMemoryBytes: os.totalmem(), elapsedSeconds: Number(process.hrtime.bigint() - started) / 1e9
            },
            interpretationBoundary: "This controlled post-final simulation measures disaggregated outcomes and objective sensitivity. It does not convert empirical safe-gate behavior into a formal safety guarantee or production-chain evidence." };
        csv(path.join(outputDir, "cell-results.csv"), rows);
        csv(path.join(outputDir, "policy-objective-summary.csv"), summary);
        fs.writeFileSync(path.join(outputDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
        writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "post_final_review_closure",
            seed: environmentSeeds.join("-"), config: { runId, closurePath, algorithmSeeds, environmentSeeds,
                commonRandomNumbers: true, lockedFinalEvidenceModified: false },
            files: ["cell-results.csv", "policy-objective-summary.csv", "report.json"] });
        console.log(`Post-final review-closure evidence written to ${outputDir}`);
        for (const [key, result] of Object.entries(comparisons).filter(([key]) => key.startsWith("reference:"))) {
            console.log(`  ${key}: ${result.mean.toFixed(6)} (95% [${result.low.toFixed(6)}, ${result.high.toFixed(6)}])`);
        }
    } finally { actors.forEach(actor => actor.agent.dispose()); }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
