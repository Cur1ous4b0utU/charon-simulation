"use strict";

const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { SACAgentV26 } = require("./SACAgentV26");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { generateV25Workload, simulateV25Policy, continuousSlaRuleTarget,
    v25PrimalDualTarget, v25CausalMpcTarget, v25ExpectedWitnessTarget } = require("./lib/v25-application-objectives");
const { validateV26Config, runFrozenActorEpisode } = require("./lib/v26-sac-environment");

const ROOT = path.join(__dirname, "..");
const configPath = path.resolve(argValue("config", path.join(ROOT, "configs", "protocol-v2.6-centralized-sac-characterization.json")));
const config = JSON.parse(fs.readFileSync(configPath, "utf8").replace(/^\uFEFF/, ""));
const v25 = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourceObjectiveProtocol), "utf8").replace(/^\uFEFF/, ""));
const sourceGateDir = path.dirname(path.resolve(ROOT, config.sourceNegativeGate));
const sourceGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourceNegativeGate), "utf8"));
validateV26Config(config, v25);

const smoke = process.argv.includes("--smoke");
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
const skipWitness = process.argv.includes("--skip-witness");
const runId = String(argValue("run-id", smoke ? "v26-centralized-sac-gate-smoke-01" : "v26-centralized-sac-gate-01"));
const trainingDir = path.resolve(argValue("training-dir", path.join(ROOT, "evidence", "scenario5-v26", smoke
    ? "v26-centralized-sac-smoke-01" : "v26-centralized-sac-training-01")));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "scenario1-v26", runId)));

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function percentile(values, p) {
    const sorted = [...values].sort((a, b) => a - b); if (!sorted.length) return Number.NaN;
    const position = (sorted.length - 1) * p; const low = Math.floor(position); const high = Math.ceil(position);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}
function correlation(left, right) {
    if (left.length !== right.length || left.length < 2) return 0;
    const ml = mean(left), mr = mean(right); let numerator = 0, dl = 0, dr = 0;
    for (let i = 0; i < left.length; i++) { const x = left[i] - ml, y = right[i] - mr;
        numerator += x * y; dl += x * x; dr += y * y; }
    return dl > 0 && dr > 0 ? numerator / Math.sqrt(dl * dr) : 0;
}
function standardDeviation(values) {
    if (values.length < 2) return 0; const average = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}
function csv(file, rows) {
    if (!rows.length) return; const columns = Object.keys(rows[0]);
    const escape = value => { const text = Array.isArray(value) || (value && typeof value === "object")
        ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function row(policy, algorithmSeed, environmentSeed, family, result) {
    return { policy, algorithm_seed: algorithmSeed ?? "", environment_seed: environmentSeed, family,
        constrained_utility: result.constrainedUtility,
        aggregate_operational_violation: result.aggregateOperationalViolation,
        success_rate: result.successRate, mean_cost_gwei: result.meanCostGwei, p95_e2e_ms: result.p95E2eMs };
}
function agentConfig(seed) {
    const t = config.training, a = config.action;
    return { seed: `V26_FROZEN_EVALUATOR:${seed}`, stateSize: config.environment.stateDimension,
        currentWeightOffset: config.environment.stateDimension - 5, bounds: a.bounds,
        smoothingBeta: a.smoothingBeta, maxCoordinateDelta: a.maxCoordinateDeltaPerEpoch,
        actorHiddenUnits: t.actorHiddenUnits, criticHiddenUnits: t.criticHiddenUnits,
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: t.batchSize,
        replayCapacity: t.replayCapacity, warmupTransitions: t.replayWarmupTransitions,
        targetPolyakTau: t.targetPolyakTau, automaticEntropyTuning: t.automaticEntropyTuning,
        initialAlpha: t.initialTemperatureAlpha, targetEntropy: t.targetEntropy,
        alphaLearningRate: t.alphaLearningRate, logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] };
}

function loadModels() {
    const indexPath = path.join(trainingDir, "training-index.json");
    if (!fs.existsSync(indexPath)) throw new Error(`Missing training index ${indexPath}`);
    const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
    if (index.protocolVersion !== config.protocolVersion) throw new Error("Training bundle protocol mismatch");
    if (!smoke && (!index.canonical || index.completedModels !== config.seedGovernance.canonicalAlgorithmSeeds.length)) {
        throw new Error("Canonical V2.6 evaluation requires all 20 canonical fixed-budget models");
    }
    const seeds = smoke ? index.algorithmSeeds.slice(0, 1) : config.seedGovernance.canonicalAlgorithmSeeds;
    return seeds.map(algorithmSeed => {
        const file = path.join(trainingDir, `algorithm-seed-${algorithmSeed}`, "frozen-actor.json");
        const model = JSON.parse(fs.readFileSync(file, "utf8"));
        if (model.protocolVersion !== config.protocolVersion || model.algorithmSeed !== algorithmSeed) {
            throw new Error(`Frozen actor metadata mismatch for algorithm seed ${algorithmSeed}`);
        }
        const agent = new SACAgentV26(agentConfig(algorithmSeed));
        if (agent.actorParameterCount() !== model.actorParameterCount) throw new Error("Frozen actor parameter count mismatch");
        agent.restoreActorParameters(model.flatActor, model.actorShapes);
        return { algorithmSeed, model, agent };
    });
}

function loadCandidates() {
    const lines = fs.readFileSync(path.join(sourceGateDir, "static-tuning-checkpoint.jsonl"), "utf8")
        .split(/\r?\n/).filter(Boolean).map(JSON.parse)
        .sort((a, b) => b.meanConstrainedUtility - a.meanConstrainedUtility || a.candidateId - b.candidateId);
    return { all: lines.map(item => item.weights), shortlist: lines.slice(0,
        smoke ? 8 : v25.comparatorTuning.causalMpcCandidateShortlist).map(item => item.weights) };
}

function twoWayBootstrap(deltaRows, algorithmSeeds, environmentSeeds, replicates, bootstrapSeed) {
    const lookup = new Map(deltaRows.map(item => [`${item.algorithm_seed}|${item.environment_seed}|${item.family}`, item.delta]));
    const rng = seedrandom(bootstrapSeed); const samples = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        const sampledAlgorithms = Array.from({ length: algorithmSeeds.length }, () =>
            algorithmSeeds[Math.floor(rng() * algorithmSeeds.length)]);
        const sampledEnvironments = Array.from({ length: environmentSeeds.length }, () =>
            environmentSeeds[Math.floor(rng() * environmentSeeds.length)]);
        const values = [];
        for (const algorithmSeed of sampledAlgorithms) for (const environmentSeed of sampledEnvironments)
            for (const family of config.training.families) values.push(lookup.get(`${algorithmSeed}|${environmentSeed}|${family}`));
        samples.push(mean(values));
    }
    return { mean: mean(deltaRows.map(item => item.delta)), low: percentile(samples, 0.025),
        high: percentile(samples, 0.975), replicates };
}

function analyze(rows, decisions, models, environmentSeeds, witnessIncluded) {
    const baselines = new Map(rows.filter(item => item.policy !== "centralized_sac")
        .map(item => [`${item.policy}|${item.environment_seed}|${item.family}`, item]));
    const sac = rows.filter(item => item.policy === "centralized_sac");
    const deltas = comparator => sac.map(item => ({ algorithm_seed: item.algorithm_seed,
        environment_seed: item.environment_seed, family: item.family,
        delta: item.constrained_utility - baselines.get(`${comparator}|${item.environment_seed}|${item.family}`).constrained_utility }));
    const staticDeltas = deltas("retuned_best_static"); const mpcDeltas = deltas("causal_mpc");
    const bootstrapCount = smoke ? 200 : config.decisionRules.bootstrapReplicates;
    const staticBootstrap = twoWayBootstrap(staticDeltas, models.map(item => item.algorithmSeed), environmentSeeds,
        bootstrapCount, `${runId}:static-bootstrap`);
    const mpcBootstrap = twoWayBootstrap(mpcDeltas, models.map(item => item.algorithmSeed), environmentSeeds,
        bootstrapCount, `${runId}:mpc-bootstrap`);
    const familySummary = config.training.families.map(family => ({ family,
        sac_minus_static: mean(staticDeltas.filter(item => item.family === family).map(item => item.delta)),
        sac_minus_causal_mpc: mean(mpcDeltas.filter(item => item.family === family).map(item => item.delta)) }));
    const flatWeights = decisions.flatMap(item => item.effective_applied_weights);
    const bounds = config.action.bounds;
    const saturationRate = flatWeights.filter(value => Math.abs(value - bounds.min) < 1e-5
        || Math.abs(value - bounds.max) < 1e-5).length / Math.max(1, flatWeights.length);
    const meanMovement = mean(decisions.map(item => item.action_l1_movement));
    const targetCoordinateStdDev = Array.from({ length: 5 }, (_, coordinate) =>
        standardDeviation(decisions.map(item => item.target_weights[coordinate])));
    const meanTargetCoordinateStdDev = mean(targetCoordinateStdDev);
    const matchedCorrelations = {
        security: correlation(decisions.map(item => item.security_urgency), decisions.map(item => item.effective_applied_weights[0])),
        latency: correlation(decisions.map(item => item.latency_urgency), decisions.map(item => item.effective_applied_weights[1])),
        cost: correlation(decisions.map(item => item.cost_urgency), decisions.map(item => item.effective_applied_weights[2])),
        reliability: correlation(decisions.map(item => item.reliability_urgency), decisions.map(item => item.effective_applied_weights[4])),
    };
    const finite = rows.every(item => Object.values(item).every(value => typeof value !== "number" || Number.isFinite(value)))
        && decisions.every(item => item.effective_applied_weights.every(Number.isFinite));
    const margin = config.decisionRules.nonInferiorityMargin;
    const criteria = {
        primaryNonInferiorToStatic: staticBootstrap.low > -margin,
        secondaryNonInferiorToCausalMpc: mpcBootstrap.low > -margin,
        noSevereFamilyDegradation: familySummary.every(item => item.sac_minus_static
            >= -config.decisionRules.maximumMeanFamilyDegradation),
        finiteTrainingAndEvaluation: finite,
        actionDoesNotExactlyCollapse: meanMovement >= config.decisionRules.minimumMeanActionL1Movement
            && meanTargetCoordinateStdDev >= config.decisionRules.minimumMeanTargetCoordinateStdDev,
        boundSaturationAcceptable: saturationRate <= config.decisionRules.maximumBoundSaturationRate,
    };
    const performancePass = criteria.primaryNonInferiorToStatic && criteria.secondaryNonInferiorToCausalMpc;
    const stable = criteria.finiteTrainingAndEvaluation && criteria.boundSaturationAcceptable;
    const advance = Object.values(criteria).every(Boolean);
    let decision = advance ? "ADVANCE_TO_FEDERATED_SAC"
        : !stable ? "CENTRALIZED_SAC_UNSTABLE_STOP"
            : !performancePass ? "CENTRALIZED_SAC_INFERIOR_STOP" : "CENTRALIZED_SAC_NON_INFERIOR";
    const aggregates = [...new Set(rows.map(item => item.policy))].map(policy => ({ policy,
        observations: rows.filter(item => item.policy === policy).length,
        mean_constrained_utility: mean(rows.filter(item => item.policy === policy).map(item => item.constrained_utility)) }));
    let headroomCaptured = null;
    if (witnessIncluded) {
        const staticMean = aggregates.find(item => item.policy === "retuned_best_static").mean_constrained_utility;
        const sacMean = aggregates.find(item => item.policy === "centralized_sac").mean_constrained_utility;
        const witnessMean = aggregates.find(item => item.policy === "expected_dynamic_witness").mean_constrained_utility;
        const denominator = witnessMean - staticMean;
        headroomCaptured = { numerator: sacMean - staticMean, denominator,
            ratio: Math.abs(denominator) < 1e-6 ? null : (sacMean - staticMean) / denominator,
            caution: Math.abs(denominator) < 0.002 ? "Structural headroom is small; do not over-interpret the ratio." : null };
    }
    return { schemaVersion: 1, protocolVersion: config.protocolVersion, status: "development-characterization-not-final-evidence",
        nonInferiorityMargin: margin, primaryBootstrapSacMinusStatic: staticBootstrap,
        secondaryBootstrapSacMinusCausalMpc: mpcBootstrap, familySummary, aggregates,
        behavior: { meanActionL1Movement: meanMovement, targetCoordinateStdDev, meanTargetCoordinateStdDev,
            boundSaturationRate: saturationRate, matchedContextWeightCorrelations: matchedCorrelations,
            correlationsAreDiagnosticNotMonotonicityGates: true }, headroomCaptured, criteria, decision,
        interpretation: advance ? "Centralized SAC passed the predeclared development non-inferiority and behavior gates; federation requires a separate advancement review."
            : "Centralized SAC did not satisfy every predeclared development advancement criterion; do not start federation automatically." };
}

async function main() {
    const models = loadModels(); const candidates = loadCandidates();
    const environmentSeeds = smoke ? config.seedGovernance.frozenDevelopmentGateSeeds.slice(0, 1)
        : config.seedGovernance.frozenDevelopmentGateSeeds;
    const canonical = !smoke && !skipWitness && models.length === 20 && environmentSeeds.length === 10;
    console.log(`CHARON V2.6 frozen centralized SAC gate ${smoke ? "smoke" : "preflight"}`);
    console.log(`  Frozen actors: ${models.length}; algorithm seeds ${models.map(item => item.algorithmSeed).join(",")}`);
    console.log(`  Gate workloads: ${environmentSeeds.join(",")} x ${config.training.families.length} families`);
    console.log("  Comparators: retuned static, SLA rule, primal-dual, causal MPC, centralized SAC");
    console.log(`  Witness: ${skipWitness ? "skipped (non-canonical)" : "expected-telemetry opportunity reference"}`);
    console.log(`  Output: ${outputDir}`); console.log(`  Canonical: ${canonical}`);
    console.log("  Governance: validation 61--80 and final 41--60 remain untouched; no online evaluation updates");
    if (!shouldRun) { console.log("Preflight passed. No evaluation was run (add --run)."); models.forEach(item => item.agent.dispose()); return; }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume or a fresh run ID`);
    fs.mkdirSync(outputDir, { recursive: true });
    const rows = []; const decisions = []; const checkpointFiles = [];
    try {
        for (const environmentSeed of environmentSeeds) {
            const checkpoint = path.join(outputDir, `environment-seed-${environmentSeed}.json`);
            if (fs.existsSync(checkpoint)) {
                if (!resume) throw new Error(`Checkpoint exists for environment seed ${environmentSeed}`);
                const saved = JSON.parse(fs.readFileSync(checkpoint, "utf8")); rows.push(...saved.rows); decisions.push(...saved.decisions);
                checkpointFiles.push(path.basename(checkpoint)); console.log(`  Environment seed ${environmentSeed}: already checkpointed`); continue;
            }
            const seedRows = []; const seedDecisions = [];
            for (const family of config.training.families) {
                const workload = generateV25Workload(v25, environmentSeed, family);
                const initial = config.environment.initialWeights;
                const staticResult = simulateV25Policy({ protocol: v25, workload,
                    policyName: "retuned_best_static", initialWeights: initial });
                const ruleResult = simulateV25Policy({ protocol: v25, workload, policyName: "continuous_sla_rule",
                    initialWeights: initial, decideTarget: continuousSlaRuleTarget,
                    initialControllerState: sourceGate.selectedComparators.rule.config });
                const pdResult = simulateV25Policy({ protocol: v25, workload, policyName: "primal_dual",
                    initialWeights: initial, decideTarget: v25PrimalDualTarget,
                    initialControllerState: { primalDualConfig: sourceGate.selectedComparators.primal_dual.config,
                        baseWeights: initial } });
                const mpcResult = simulateV25Policy({ protocol: v25, workload, policyName: "causal_mpc",
                    initialWeights: initial, decideTarget: v25CausalMpcTarget, candidates: candidates.shortlist,
                    initialControllerState: { mpcConfig: sourceGate.selectedComparators.causal_mpc.config } });
                seedRows.push(row("retuned_best_static", null, environmentSeed, family, staticResult),
                    row("continuous_sla_rule", null, environmentSeed, family, ruleResult),
                    row("primal_dual", null, environmentSeed, family, pdResult),
                    row("causal_mpc", null, environmentSeed, family, mpcResult));
                if (!skipWitness) {
                    const witness = simulateV25Policy({ protocol: v25, workload,
                        policyName: "expected_dynamic_witness", initialWeights: initial,
                        decideTarget: v25ExpectedWitnessTarget, candidates: smoke ? candidates.all.slice(0, 8) : candidates.all,
                        initialControllerState: {} });
                    seedRows.push(row("expected_dynamic_witness", null, environmentSeed, family, witness));
                }
                for (const model of models) {
                    const result = runFrozenActorEpisode({ config, v25Protocol: v25, workload, agent: model.agent });
                    seedRows.push(row("centralized_sac", model.algorithmSeed, environmentSeed, family, result));
                    for (const decision of result.decisions) {
                        const context = workload.contexts[decision.epoch]; const ranges = v25.workload.contextRanges;
                        seedDecisions.push({ algorithm_seed: model.algorithmSeed, environment_seed: environmentSeed,
                            family, epoch: decision.epoch, target_weights: decision.targetWeights,
                            effective_applied_weights: decision.effectiveWeights,
                            action_l1_movement: decision.effectiveWeights.reduce((sum, value, index) =>
                                sum + Math.abs(value - decision.previousWeights[index]), 0),
                            security_urgency: (context.requiredSecurity - ranges.requiredSecurity[0])
                                / (ranges.requiredSecurity[1] - ranges.requiredSecurity[0]),
                            latency_urgency: 1 - (context.deadlineMs - ranges.deadlineMs[0])
                                / (ranges.deadlineMs[1] - ranges.deadlineMs[0]),
                            cost_urgency: 1 - (context.maxCostGwei - ranges.maxCostGwei[0])
                                / (ranges.maxCostGwei[1] - ranges.maxCostGwei[0]),
                            reliability_urgency: (context.requiredReliability - ranges.requiredReliability[0])
                                / (ranges.requiredReliability[1] - ranges.requiredReliability[0]) });
                    }
                }
                console.log(`  environment=${environmentSeed} family=${family}: complete`);
            }
            fs.writeFileSync(checkpoint, JSON.stringify({ schemaVersion: 1, environmentSeed,
                rows: seedRows, decisions: seedDecisions }));
            rows.push(...seedRows); decisions.push(...seedDecisions); checkpointFiles.push(path.basename(checkpoint));
        }
        const analysis = analyze(rows, decisions, models, environmentSeeds, !skipWitness);
        csv(path.join(outputDir, "cell-summary.csv"), rows);
        csv(path.join(outputDir, "sac-decision-trace.csv"), decisions);
        csv(path.join(outputDir, "aggregate-summary.csv"), analysis.aggregates);
        csv(path.join(outputDir, "family-summary.csv"), analysis.familySummary);
        fs.writeFileSync(path.join(outputDir, "gate.json"), JSON.stringify({ ...analysis, canonical, smoke,
            seedGovernance: { algorithmSeeds: models.map(item => item.algorithmSeed), environmentGateSeeds: environmentSeeds,
                validationSeedsUntouched: true, finalSeedsUntouched: true }, witnessIncluded: !skipWitness }, null, 2));
        writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v26_centralized_sac_frozen_gate",
            seed: `${models.map(item => item.algorithmSeed).join("-")}_${environmentSeeds.join("-")}`,
            config: { runId, protocolVersion: config.protocolVersion, canonical, smoke,
                algorithmSeeds: models.map(item => item.algorithmSeed), environmentSeeds,
                comparators: config.evaluation.comparators, witnessIncluded: !skipWitness,
                actorDeterministic: true, onlineUpdates: false, commonRandomNumbers: true,
                validationSeedsTouched: false, finalSeedsTouched: false, proofStackTouched: false },
            files: [...checkpointFiles, "cell-summary.csv", "sac-decision-trace.csv", "aggregate-summary.csv", "family-summary.csv", "gate.json"] });
        console.log(`V2.6 centralized SAC gate evidence written to ${outputDir}`);
        console.log(`  SAC - static LCB95: ${analysis.primaryBootstrapSacMinusStatic.low.toFixed(6)}`);
        console.log(`  SAC - causal MPC LCB95: ${analysis.secondaryBootstrapSacMinusCausalMpc.low.toFixed(6)}`);
        console.log(`  Decision: ${analysis.decision}`);
    } finally { models.forEach(item => item.agent.dispose()); }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
