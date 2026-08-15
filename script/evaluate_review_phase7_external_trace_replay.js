"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { residualActionToUpdate } = require("./lib/v28-cumulative-sac-environment");
const {
    sha256, mean, quantile, aggregateBuckets, fitCalibration, scoreTelemetry,
    weightedUtility, realizedReportingUtility, updateEwma, applyPerturbation, selectCandidate,
    buildActorState, pairwiseTransferOptimize
} = require("./lib/external-trace-replay");

const ROOT = path.join(__dirname, "..");
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");
function deepMerge(base, overlay) {
    if (Array.isArray(overlay) || overlay === null || typeof overlay !== "object") return overlay;
    const result = { ...(base ?? {}) };
    for (const [key, value] of Object.entries(overlay)) result[key] = value && typeof value === "object" && !Array.isArray(value)
        ? deepMerge(result[key], value) : value;
    return result;
}
function loadPhase7Config(file) {
    const overlay = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!overlay.extendsPhase7Config) return overlay;
    const base = loadPhase7Config(path.resolve(ROOT, overlay.extendsPhase7Config));
    return deepMerge(base, overlay);
}
const configPath = path.resolve(argValue("config", path.join(ROOT, "configs", "review-phase7-external-trace-replay-r3.json")));
const config = loadPhase7Config(configPath); const configText = JSON.stringify(config);
const intrinsicConfig = loadProtocolConfig(path.resolve(ROOT, config.sourceIntrinsicFourProtocol), ROOT);
const runId = String(argValue("run-id", config.outputDefaults.replayRunId));
const traceDir = path.resolve(argValue("trace-dir", path.join(ROOT, "evidence", config.outputDefaults.folder, config.outputDefaults.rawRunId)));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", config.outputDefaults.folder, runId)));
const actorDir = path.resolve(ROOT, config.sourceIntrinsicFourTrainingDirectory);

function writeAtomic(file, value) {
    const temp = `${file}.tmp-${process.pid}`; fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n");
    fs.renameSync(temp, file);
}
function csv(file, rows) {
    if (!rows.length) return writeAtomic(file, ""); const columns = Object.keys(rows[0]);
    const encode = value => { const text = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    writeAtomic(file, [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))].join("\n") + "\n");
}
function actorSha(flat) { return crypto.createHash("sha256").update(Buffer.from(Float64Array.from(flat).buffer)).digest("hex"); }

function loadActor(seed) {
    const file = path.join(actorDir, `algorithm-seed-${seed}`, "frozen-actor.json");
    if (!fs.existsSync(file)) return { seed, missing: file };
    const model = JSON.parse(fs.readFileSync(file, "utf8"));
    if (model.protocolVersion !== intrinsicConfig.protocolVersion || model.algorithmSeed !== seed
        || model.actionSemantics?.residualActionDimension !== 4 || actorSha(model.flatActor) !== model.actorSha256) {
        throw new Error(`Invalid frozen intrinsic-four actor ${file}`);
    }
    const hidden = model.actorArchitecture.slice(1, -1);
    const agent = new SACResidualAgentV28({ seed: `PHASE7:${seed}`, stateSize: intrinsicConfig.environment.stateDimension,
        actionDimension: 4, actorHiddenUnits: hidden, criticHiddenUnits: hidden,
        batchSize: 8, replayCapacity: 64, warmupTransitions: 8, targetEntropy: -4,
        logStdMin: intrinsicConfig.training.logStdBounds[0], logStdMax: intrinsicConfig.training.logStdBounds[1] });
    agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
    return { seed, file, model, agent };
}

function validate(traceManifest, traceGate) {
    if (config.protocolVersion !== "review-phase7-external-trace-replay-r3") throw new Error("Phase-7 R3 protocol changed");
    if (traceGate.decision !== "PHASE7_INDEPENDENT_PUBLIC_TRACE_ACQUISITION_COMPLETE" || traceGate.complete !== true) throw new Error("External trace acquisition is incomplete");
    const jsonl = fs.readFileSync(path.join(traceDir, "canonical-records.jsonl"), "utf8");
    if (sha256(jsonl) !== traceManifest.canonicalJsonlSha256 || traceGate.canonicalJsonlSha256 !== traceManifest.canonicalJsonlSha256) throw new Error("External trace checksum mismatch");
    if (config.methodologicalCorrection.traceSha256 !== traceManifest.canonicalJsonlSha256
        || config.traceObjective.realizedReportingWeights.join(",") !== config.policies.strongestStatic.weights.join(",")) {
        throw new Error("Phase-7 R2 fixed reporting objective or trace identity changed");
    }
    if (config.policies.charon.empiricalGateEpsilon !== -0.005 || config.policies.charon.formalSafetyGuarantee !== false) throw new Error("Empirical gate scope changed");
    if (config.strategicTelemetryPerturbations.realizedOutcomesRemainUnmodified !== true) throw new Error("Attack may not alter realized outcomes");
    return jsonl.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}

function prepareEpochs(buckets) {
    const byKey = new Map(buckets.map(row => [`${row.path_id}|${row.bucket_start_utc}|${row.provider_id}`, row]));
    const epochs = [];
    for (const pathSpec of config.acquisition.paths) {
        const times = [...new Set(buckets.filter(row => row.path_id === pathSpec.id).map(row => row.bucket_start_utc))].sort();
        const ewma = new Map(); const snapshots = new Map([["hyperlane", []], ["layerzero", []]]);
        for (const time of times) {
            const prior = new Map([...ewma.entries()].map(([key, value]) => [key, { ...value }]));
            for (const providerId of ["hyperlane", "layerzero"]) snapshots.get(providerId).push(prior.get(providerId) ? { ...prior.get(providerId) } : null);
            const current = ["hyperlane", "layerzero"].map(providerId => byKey.get(`${pathSpec.id}|${time}|${providerId}`)).filter(Boolean);
            const heldout = time >= config.acquisition.calibrationEndUtc && time < config.acquisition.windowEndUtc;
            if (heldout && current.length === 2 && prior.size === 2
                && current.every(row => row.message_count >= config.alignment.minimumMessagesPerProviderPathBucket)) {
                const snapshotIndex = snapshots.get("hyperlane").length - 1;
                epochs.push({ epoch_id: `${pathSpec.id}|${time}`, path_id: pathSpec.id, bucket_start_utc: time,
                    calendar_day: time.slice(0, 10), current, prior,
                    historicalSnapshot(providerId, lag) {
                        const index = snapshotIndex - lag; return index >= 0 ? snapshots.get(providerId)[index] : null;
                    } });
            }
            for (const row of current) ewma.set(row.provider_id, updateEwma(ewma.get(row.provider_id), row, config.alignment.ewmaAlpha));
        }
    }
    return epochs.sort((a, b) => a.bucket_start_utc.localeCompare(b.bucket_start_utc) || a.path_id.localeCompare(b.path_id));
}

function scenarioCandidates(epoch, calibration, conditionName, targetProvider) {
    const base = ["hyperlane", "layerzero"].map(providerId => ({ provider_id: providerId,
        telemetry: { ...epoch.prior.get(providerId) }, realized: epoch.current.find(row => row.provider_id === providerId) }));
    const spec = config.strategicTelemetryPerturbations.conditions[conditionName];
    const attacked = applyPerturbation(base, spec, targetProvider,
        (providerId, lag) => epoch.historicalSnapshot(providerId, lag));
    return attacked.map(item => ({ ...item,
        predicted_score: scoreTelemetry(item.telemetry, calibration, epoch.path_id, config.traceObjective.securityScore),
        realized_score: scoreTelemetry(item.realized, calibration, epoch.path_id, config.traceObjective.securityScore) }));
}

function runPolicyScenario(policy, actor, epochs, calibration, conditionName, targetProvider) {
    let weights = [...config.policies.strongestStatic.weights]; const rows = []; const lastByPath = new Map();
    for (let index = 0; index < epochs.length; index++) {
        const epoch = epochs[index]; const candidates = scenarioCandidates(epoch, calibration, conditionName, targetProvider);
        const oldWeights = [...weights]; let gateAccepted = null; let optimizerEvaluations = null;
        if (policy === "charon") {
            const state = buildActorState(candidates, weights, index, epochs.length, config.traceObjective);
            if (state.length !== 26 || !state.every(Number.isFinite)) throw new Error(`Invalid Phase-7 actor state at ${epoch.epoch_id}`);
            const action = actor.agent.act(state, { deterministic: true }).residualAction;
            const proposal = residualActionToUpdate(weights, action, intrinsicConfig).proposedWeights;
            const currentPredicted = selectCandidate(candidates, weights, config.traceObjective).predicted_utility;
            const proposedPredicted = selectCandidate(candidates, proposal, config.traceObjective).predicted_utility;
            gateAccepted = proposedPredicted - currentPredicted >= config.policies.charon.empiricalGateEpsilon;
            if (gateAccepted) weights = proposal;
        } else if (policy === "objective_matched_causal") {
            const optimized = pairwiseTransferOptimize(weights, candidates, config);
            weights = optimized.weights; optimizerEvaluations = optimized.evaluations;
        }
        const selected = selectCandidate(candidates, weights, config.traceObjective);
        const realizedUtility = realizedReportingUtility(selected.realized_score, config);
        const realizedOracle = Math.max(...candidates.map(item => realizedReportingUtility(item.realized_score, config)));
        const previous = lastByPath.get(epoch.path_id); const switched = previous !== undefined && previous !== selected.provider_id;
        lastByPath.set(epoch.path_id, selected.provider_id);
        rows.push({ policy, actor_seed: actor?.seed ?? null, condition: conditionName, target_provider: targetProvider,
            epoch_id: epoch.epoch_id, calendar_day: epoch.calendar_day, path_id: epoch.path_id,
            bucket_start_utc: epoch.bucket_start_utc, selected_provider: selected.provider_id,
            previous_provider: previous ?? null, switched, gate_accepted: gateAccepted,
            optimizer_evaluations: optimizerEvaluations, weights_before: oldWeights, weights_after: [...weights],
            predicted_utility: selected.predicted_utility, realized_operational_utility: realizedUtility,
            realized_oracle_utility: realizedOracle, realized_oracle_regret: realizedOracle - realizedUtility,
            success_rate: selected.realized_score.success_rate,
            availability_rate: selected.realized_score.availability_rate,
            latency_seconds: selected.realized.latency_seconds,
            fee_native: selected.realized.fee_native, source_chain_id: selected.realized.source_chain_id,
            destination_chain_id: selected.realized.destination_chain_id,
            message_count: selected.realized.message_count });
    }
    return rows;
}

function bootstrapDelta(rows, actorSeeds, clusters, replicates, label) {
    const lookup = new Map(rows.map(row => [`${row.actor_seed}|${row.cluster}`, row.delta]));
    const rng = seedrandom(`PHASE7_EXTERNAL_TRACE_BOOTSTRAP:${label}:V1`); const estimates = [];
    for (let replicate = 0; replicate < replicates; replicate++) {
        const sampledActors = actorSeeds.map(() => actorSeeds[Math.floor(rng() * actorSeeds.length)]);
        const sampledClusters = clusters.map(() => clusters[Math.floor(rng() * clusters.length)]); const values = [];
        for (const actorSeed of sampledActors) for (const cluster of sampledClusters) {
            const value = lookup.get(`${actorSeed}|${cluster}`); if (Number.isFinite(value)) values.push(value);
        }
        estimates.push(mean(values) ?? 0);
    }
    estimates.sort((a, b) => a - b);
    return { mean: mean(rows.map(row => row.delta)), low: quantile(estimates, 0.025), high: quantile(estimates, 0.975),
        actorSeeds: actorSeeds.length, clusters: clusters.length, bootstrapReplicates: replicates };
}

function summarize(decisions, actors, epochs) {
    const clean = decisions.filter(row => row.condition === "clean");
    const cleanSummary = ["strongest_static", "charon", "objective_matched_causal"].map(policy => {
        const rows = clean.filter(row => row.policy === policy);
        return { policy, actor_count: new Set(rows.map(row => row.actor_seed).filter(Number.isFinite)).size || 1,
            decisions: rows.length, mean_realized_operational_utility: mean(rows.map(row => row.realized_operational_utility)),
            success_rate: mean(rows.map(row => row.success_rate)), availability_rate: mean(rows.map(row => row.availability_rate)),
            provider_switch_count: rows.filter(row => row.switched).length,
            provider_switch_rate: mean(rows.map(row => row.switched ? 1 : 0)),
            mean_oracle_regret: mean(rows.map(row => row.realized_oracle_regret)) };
    });
    const baselineMaps = {};
    for (const policy of ["strongest_static", "objective_matched_causal"]) baselineMaps[policy] = new Map(clean
        .filter(row => row.policy === policy).map(row => [row.epoch_id, row.realized_operational_utility]));
    const comparisonRows = []; const comparisons = {};
    for (const policy of ["strongest_static", "objective_matched_causal"]) {
        const rows = clean.filter(row => row.policy === "charon").map(row => ({ actor_seed: row.actor_seed,
            cluster: `${row.calendar_day}|${row.path_id}`, epoch_id: row.epoch_id,
            delta: row.realized_operational_utility - baselineMaps[policy].get(row.epoch_id) }));
        comparisonRows.push(...rows.map(row => ({ comparator: policy, ...row })));
        comparisons[`charon_minus_${policy}`] = bootstrapDelta(rows, actors.map(item => item.seed),
            [...new Set(rows.map(row => row.cluster))], config.statistics.bootstrapReplicates, policy);
    }
    const cleanMap = new Map(clean.map(row => [`${row.policy}|${row.actor_seed ?? "none"}|${row.epoch_id}`, row]));
    const attacks = [];
    for (const row of decisions.filter(row => row.condition !== "clean")) {
        const reference = cleanMap.get(`${row.policy}|${row.actor_seed ?? "none"}|${row.epoch_id}`);
        if (!reference) throw new Error(`Missing clean Phase-7 reference for ${row.policy}/${row.epoch_id}`);
        attacks.push({ policy: row.policy, actor_seed: row.actor_seed, condition: row.condition,
            target_provider: row.target_provider, epoch_id: row.epoch_id, calendar_day: row.calendar_day,
            path_id: row.path_id, utility_delta: row.realized_operational_utility - reference.realized_operational_utility,
            choice_changed: row.selected_provider !== reference.selected_provider,
            success_delta: row.success_rate - reference.success_rate,
            availability_delta: row.availability_rate - reference.availability_rate });
    }
    const attackSummary = [];
    for (const key of [...new Set(attacks.map(row => `${row.policy}|${row.condition}|${row.target_provider}`))]) {
        const [policy, condition, target_provider] = key.split("|"); const rows = attacks.filter(row => `${row.policy}|${row.condition}|${row.target_provider}` === key);
        attackSummary.push({ policy, condition, target_provider, observations: rows.length,
            mean_utility_delta: mean(rows.map(row => row.utility_delta)),
            attack_induced_choice_change_rate: mean(rows.map(row => row.choice_changed ? 1 : 0)),
            mean_success_delta: mean(rows.map(row => row.success_delta)),
            mean_availability_delta: mean(rows.map(row => row.availability_delta)) });
    }
    return { cleanSummary, comparisonRows, comparisons, attacks, attackSummary,
        eligibleEpochs: epochs.length, uniqueHeldoutDays: new Set(epochs.map(item => item.calendar_day)).size,
        uniquePaths: new Set(epochs.map(item => item.path_id)).size };
}

async function main() {
    const traceManifestFile = path.join(traceDir, "acquisition-manifest.json"); const traceGateFile = path.join(traceDir, "gate.json");
    const missingTrace = [traceManifestFile, traceGateFile, path.join(traceDir, "canonical-records.jsonl")].filter(file => !fs.existsSync(file));
    const actors = config.sourceIntrinsicFourActorSeeds.map(loadActor); const missingActors = actors.filter(item => item.missing).map(item => item.missing);
    console.log(`CHARON Phase-7 external trace replay preflight for ${runId}`);
    console.log(`  Trace:       ${traceDir}`);
    console.log(`  Actors:      ${config.sourceIntrinsicFourActorSeeds.join(",")}; missing=${missingActors.length}`);
    console.log(`  Policies:    strongest static, frozen intrinsic-four CHARON, objective-matched causal`);
    console.log(`  Perturb:     clean + ${Object.keys(config.strategicTelemetryPerturbations.conditions).filter(name => name !== "clean").join(",")}`);
    console.log(`  Causality:   t sees EWMA telemetry through t-1; held-out normalization excluded`);
    console.log(`  Output:      ${outputDir}`);
    if (missingTrace.length || missingActors.length) {
        console.log("Preflight blocked by missing artifacts:"); [...missingTrace, ...missingActors].forEach(file => console.log(`    ${file}`));
        actors.filter(item => item.agent).forEach(item => item.agent.dispose()); return;
    }
    const traceManifest = JSON.parse(fs.readFileSync(traceManifestFile, "utf8")); const traceGate = JSON.parse(fs.readFileSync(traceGateFile, "utf8"));
    const records = validate(traceManifest, traceGate); const buckets = aggregateBuckets(records, config);
    const calibration = fitCalibration(buckets, config); const epochs = prepareEpochs(buckets);
    console.log(`  Records:     ${records.length}; buckets=${buckets.length}; eligible held-out epochs=${epochs.length}`);
    if (epochs.length < config.alignment.minimumEligibleHeldoutProviderPathBuckets) throw new Error(`INSUFFICIENT_EXTERNAL_TRACE_COVERAGE: ${epochs.length} < ${config.alignment.minimumEligibleHeldoutProviderPathBuckets}`);
    if (!shouldRun) { console.log("Preflight passed. No policy replay was run (add --run)."); actors.forEach(item => item.agent.dispose()); return; }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; use --resume`);
    fs.mkdirSync(outputDir, { recursive: true });
    const decisions = [];
    const scenarios = [{ condition: "clean", target: "none" }, ...Object.keys(config.strategicTelemetryPerturbations.conditions)
        .filter(name => name !== "clean").flatMap(condition => config.strategicTelemetryPerturbations.targets.map(target => ({ condition, target })))];
    for (const scenario of scenarios) {
        decisions.push(...runPolicyScenario("strongest_static", null, epochs, calibration, scenario.condition, scenario.target));
        decisions.push(...runPolicyScenario("objective_matched_causal", null, epochs, calibration, scenario.condition, scenario.target));
        for (const actor of actors) decisions.push(...runPolicyScenario("charon", actor, epochs, calibration, scenario.condition, scenario.target));
        console.log(`  Replay ${scenario.condition}/${scenario.target}: complete`);
    }
    const result = summarize(decisions, actors, epochs);
    csv(path.join(outputDir, "canonical-buckets.csv"), buckets);
    csv(path.join(outputDir, "policy-decisions.csv"), decisions);
    csv(path.join(outputDir, "clean-policy-summary.csv"), result.cleanSummary);
    csv(path.join(outputDir, "clean-comparisons.csv"), result.comparisonRows);
    csv(path.join(outputDir, "telemetry-attack-observations.csv"), result.attacks);
    csv(path.join(outputDir, "telemetry-attack-summary.csv"), result.attackSummary);
    writeAtomic(path.join(outputDir, "calibration.json"), { fitInterval: [config.acquisition.windowStartUtc, config.acquisition.calibrationEndUtc], fits: calibration });
    const summary = { protocolVersion: config.protocolVersion, runId, traceManifestSha256: sha256(fs.readFileSync(traceManifestFile)),
        configSha256: sha256(configText), records: records.length, buckets: buckets.length,
        eligibleHeldoutEpochs: result.eligibleEpochs, heldoutDays: result.uniqueHeldoutDays,
        paths: result.uniquePaths, cleanPolicySummary: result.cleanSummary,
        cleanComparisons: result.comparisons, telemetryAttackSummary: result.attackSummary,
        claimBoundary: config.claimBoundary };
    writeAtomic(path.join(outputDir, "summary.json"), summary);
    writeAtomic(path.join(outputDir, "gate.json"), { protocolVersion: config.protocolVersion,
        decision: "PHASE7_R3_EXTERNAL_TRACE_REPLAY_COMPLETE_RESULTS_REPORTABLE", complete: true,
        independentMeasuredSources: ["hyperlane_explorer_graphql", "layerzero_scan_api"],
        temporalHoldout: true, eligibleHeldoutEpochs: epochs.length, formalSafetyGuarantee: false,
        comparativeSecurityClaim: false });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review_phase7_external_trace_replay",
        seed: "frozen-actors-1101-1105", config: { provenance: "INDEPENDENT_PUBLIC_EXPLORER_TRACE_REPLAY",
            protocolVersion: config.protocolVersion, runId, command: process.argv.join(" "),
            configPath: path.relative(ROOT, configPath), configSha256: sha256(configText) },
        files: ["policy-decisions.csv", "clean-policy-summary.csv", "clean-comparisons.csv",
            "telemetry-attack-summary.csv", "summary.json", "gate.json"] });
    actors.forEach(item => item.agent.dispose());
    console.log(`Phase-7 external trace replay written to ${outputDir}`);
    for (const [name, estimate] of Object.entries(result.comparisons)) console.log(`  ${name}: ${estimate.mean.toFixed(6)} [${estimate.low.toFixed(6)}, ${estimate.high.toFixed(6)}]`);
    console.log(`  Eligible held-out provider/path buckets: ${epochs.length}`);
    console.log(`  Decision: PHASE7_R3_EXTERNAL_TRACE_REPLAY_COMPLETE_RESULTS_REPORTABLE`);
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
