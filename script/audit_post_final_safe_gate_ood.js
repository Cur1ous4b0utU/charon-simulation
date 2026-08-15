"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload, evaluateCandidateRequests } = require("./lib/v27-governance-gate0");
const { validateV28Config, residualActionToUpdate, V28CumulativeSacEnvironment,
    runFrozenV28ActorEpisode } = require("./lib/v28-cumulative-sac-environment");
const { writeRunManifest } = require("./lib/experiment");

const ROOT = path.resolve(__dirname, "..");
function arg(name, fallback = null) { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; }
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function writeJson(file, value) { fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function quantile(values, probability) {
    if (!values.length) throw new Error("Cannot compute a quantile from an empty calibration set");
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(probability * sorted.length) - 1))];
}
function splitConformalUpperQuantile(values, coverage) {
    if (!values.length) throw new Error("Cannot calibrate an empty residual set");
    if (!(coverage > 0 && coverage < 1)) throw new Error("One-sided conformal coverage must be in (0, 1)");
    const sorted = [...values].map(Number).sort((a, b) => a - b);
    if (sorted.some(value => !Number.isFinite(value))) throw new Error("Calibration residuals must be finite");
    const rank = Math.min(sorted.length, Math.ceil((sorted.length + 1) * coverage));
    return { value: sorted[rank - 1], rank, observations: sorted.length,
        finiteSampleCoverage: rank / (sorted.length + 1) };
}
function readSimpleCsv(file) {
    const [header, ...lines] = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
    const columns = header.split(",");
    return lines.map(line => Object.fromEntries(line.split(",").map((value, index) => [columns[index],
        /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(value) ? Number(value) : value])));
}
function sha256(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]); const encode = value => {
        const text = Array.isArray(value) || (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))].join("\n") + "\n");
}
function clone(value) { return structuredClone(value); }
function sameNumbers(left, right) {
    return left.length === right.length && left.map(Number).every((value, index) => value === Number(right[index]));
}
function validateProtocolSources(protocol, evaluation) {
    const actors = protocol.source.algorithmSeeds.map(Number);
    const campaignSeeds = protocol.campaign.freshSeeds.map(Number);
    if (!actors.length || new Set(actors).size !== actors.length) throw new Error("Actor seeds must be non-empty and unique");
    if (!campaignSeeds.length || new Set(campaignSeeds).size !== campaignSeeds.length) {
        throw new Error("Campaign seeds must be non-empty and unique");
    }
    if (seedsOverlap(actors, campaignSeeds)) throw new Error("Actor/training seeds cannot be reused as OOD environment seeds");
    if (protocol.evaluationPhase === "one_time_validation") {
        const freezeFile = path.resolve(ROOT, protocol.validationFreeze.path);
        const freeze = readJson(freezeFile);
        const expected = Array.from({ length: 20 }, (_, index) => 901 + index);
        if (sha256(freezeFile) !== protocol.validationFreeze.sha256
            || freeze.decision !== protocol.validationFreeze.requiredDecision
            || !sameNumbers(campaignSeeds, expected)
            || protocol.governance.oneTimeEvaluation !== true
            || protocol.governance.noRetuningAfterValidation !== true
            || !sameNumbers(protocol.governance.forbiddenSeeds,
                Array.from({ length: 20 }, (_, index) => 921 + index))) {
            throw new Error("Centered-five OOD validation freeze or seed firewall changed");
        }
    }
    if (protocol.evaluationPhase === "locked_final") {
        const freezeFile = path.resolve(ROOT, protocol.finalFreeze.path);
        const freeze = readJson(freezeFile);
        const expected = Array.from({ length: 20 }, (_, index) => 921 + index);
        if (sha256(freezeFile) !== protocol.finalFreeze.sha256
            || freeze.decision !== protocol.finalFreeze.requiredDecision
            || !sameNumbers(campaignSeeds, expected)
            || protocol.governance.oneTimeEvaluation !== true
            || protocol.governance.noRetuningAfterFinal !== true
            || protocol.governance.forbiddenSeeds.length !== 0) {
            throw new Error("Centered-five OOD final freeze or seed firewall changed");
        }
    }
    if (new Set(protocol.campaign.oodCells.map(cell => cell.id)).size !== protocol.campaign.oodCells.length) {
        throw new Error("OOD cell identifiers must be unique");
    }
    if (protocol.source.architectureGate) {
        const gate = readJson(path.resolve(ROOT, protocol.source.architectureGate));
        if (gate.canonical !== true || gate.pilot !== false) throw new Error("The source architecture gate must be a canonical non-pilot gate");
        if (gate.decision !== protocol.source.requiredArchitectureDecision) {
            throw new Error(`Unexpected source architecture decision: ${gate.decision}`);
        }
        if (gate.protocolVersion !== evaluation.protocolVersion) throw new Error("Architecture gate/evaluation protocol mismatch");
        if (!sameNumbers(gate.seedGovernance?.algorithmAndTrainingSeeds ?? [], actors)) {
            throw new Error("Architecture gate actor seeds do not match the safe-gate/OOD source ensemble");
        }
        if (gate.seedGovernance?.validationSeedsUntouched !== true || gate.seedGovernance?.finalSeedsUntouched !== true) {
            throw new Error("Source architecture gate did not preserve locked validation/final seed roles");
        }
    }
    for (const actorSeed of actors) {
        const modelFile = path.join(ROOT, protocol.source.trainingDirectory, `algorithm-seed-${actorSeed}`, "frozen-actor.json");
        if (!fs.existsSync(modelFile)) throw new Error(`Missing frozen actor ${actorSeed}: ${modelFile}`);
        const model = readJson(modelFile);
        if (model.protocolVersion !== evaluation.protocolVersion || model.algorithmSeed !== actorSeed) {
            throw new Error(`Frozen actor ${actorSeed} protocol/seed mismatch`);
        }
        if (model.actorArchitecture?.[0] !== evaluation.environment.stateDimension
            || model.actorArchitecture?.at(-1) !== 10
            || model.actionSemantics?.residualActionDimension !== 5
            || model.actionSemantics?.mappingId !== "centered_five") {
            throw new Error(`Frozen actor ${actorSeed} is not the centered-five 26D -> 10D actor`);
        }
    }
}
function transformWorkload(workload, cell) {
    const output = clone(workload); output.oodCell = cell.id;
    if (cell.kind === "nominal") return output;
    const onset = Math.floor(output.requests.length * (cell.onsetFraction ?? 0));
    for (let requestIndex = 0; requestIndex < output.requests.length; requestIndex++) {
        if (requestIndex < onset) continue;
        const request = output.requests[requestIndex];
        for (let relayIndex = 0; relayIndex < request.relays.length; relayIndex++) {
            const relay = request.relays[relayIndex];
            if (cell.kind === "latency_scale" || cell.kind === "joint_unannounced") relay.latencyMs *= cell.factor ?? 1.75;
            if (cell.kind === "fee_scale" || cell.kind === "joint_unannounced") relay.gasGwei *= cell.factor ?? 1.75;
            if (cell.kind === "disable_relays" && relayIndex < cell.count) {
                relay.registered = false; relay.administrativelyEnabled = false; relay.telemetryAvailable = false;
            }
            if (cell.kind === "telemetry_dropout" && (requestIndex * 17 + relayIndex * 13) % 100 < cell.fraction * 100) {
                relay.telemetryAvailable = false;
            }
            if (cell.kind === "load_stress" || cell.kind === "joint_unannounced") {
                relay.load = Math.min(1, relay.load * (cell.loadScale ?? 1.35));
                relay.capacity = Math.max(0.05, relay.capacity * (cell.capacityScale ?? 0.75));
            }
        }
    }
    if (cell.kind === "load_stress" || cell.kind === "joint_unannounced") {
        const scale = cell.arrivalScale ?? 0.65; let previous = 0; let transformed = 0;
        for (const request of output.requests) {
            const delta = request.arrivalTimeMs - previous; previous = request.arrivalTimeMs;
            transformed += Math.max(1, delta * scale); request.arrivalTimeMs = transformed;
        }
    }
    return output;
}
function agentOptions(config, model, seed) {
    const t = config.training;
    return { seed: `POST-FINAL-SAFE-GATE:${seed}`, stateSize: config.environment.stateDimension,
        actionDimension: model.actionSemantics?.residualActionDimension ?? config.action?.stochasticDimension
            ?? (model.actorArchitecture.at(-1) / 2),
        actorHiddenUnits: model.actorArchitecture.slice(1, -1), criticHiddenUnits: model.actorArchitecture.slice(1, -1),
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: t.batchSize, replayCapacity: t.replayCapacity,
        warmupTransitions: t.replayWarmupTransitions, targetPolyakTau: t.targetPolyakTau,
        automaticEntropyTuning: t.automaticEntropyTuning, initialAlpha: t.initialTemperatureAlpha,
        targetEntropy: t.targetEntropy, alphaLearningRate: t.alphaLearningRate,
        logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] };
}
function calibrationBins(rows, count) {
    if (!rows.length) return [];
    const sorted = [...rows].sort((a, b) => a.predicted_delta - b.predicted_delta);
    const size = Math.ceil(sorted.length / count); const bins = [];
    for (let start = 0; start < sorted.length; start += size) {
        const selected = sorted.slice(start, start + size);
        bins.push({ bin: bins.length + 1, n: selected.length,
            predicted_mean: mean(selected.map(row => row.predicted_delta)),
            realized_mean: mean(selected.map(row => row.realized_delta)),
            accepted_rate: mean(selected.map(row => row.accepted)),
            harmful_acceptance_rate: mean(selected.filter(row => row.accepted).map(row => row.realized_delta < 0 ? 1 : 0)) });
    }
    return bins;
}
function runInstrumented({ evaluation, v27, sourceGate, workload, agent, metadata, harmThreshold }) {
    const environment = new V28CumulativeSacEnvironment({ config: evaluation, v27Protocol: v27, sourceGate, workload });
    let state = environment.reset().state; const rows = [];
    while (true) {
        const action = agent.act(state, { deterministic: true });
        const previousWeights = [...environment.weights];
        const mapped = residualActionToUpdate(previousWeights, action.residualAction, evaluation);
        const nextEpoch = environment.completedEpoch + 1;
        const prototypes = environment._prototypeRequests(workload.contexts[nextEpoch]);
        const actual = workload.requests.slice(nextEpoch * workload.epochRequests, (nextEpoch + 1) * workload.epochRequests);
        const predictedHold = evaluateCandidateRequests({ requests: prototypes, currentWeights: previousWeights,
            targetWeights: previousWeights, queue: environment.queue, protocol: v27, expected: true });
        const predictedProposed = evaluateCandidateRequests({ requests: prototypes, currentWeights: previousWeights,
            targetWeights: mapped.proposedWeights, queue: environment.queue, protocol: v27, expected: true });
        const realizedHold = evaluateCandidateRequests({ requests: actual, currentWeights: previousWeights,
            targetWeights: previousWeights, queue: environment.queue, protocol: v27, expected: false });
        const realizedProposed = evaluateCandidateRequests({ requests: actual, currentWeights: previousWeights,
            targetWeights: mapped.proposedWeights, queue: environment.queue, protocol: v27, expected: false });
        const transition = environment.step(action); const accepted = Number(transition.diagnostics.accepted);
        const predictedDelta = predictedProposed - predictedHold; const realizedDelta = realizedProposed - realizedHold;
        rows.push({ ...metadata, decision: rows.length + 1, predicted_delta: predictedDelta,
            realized_delta: realizedDelta, absolute_calibration_error: Math.abs(predictedDelta - realizedDelta),
            sign_correct: Number(Math.sign(predictedDelta) === Math.sign(realizedDelta)), accepted,
            harmful_accepted: Number(accepted && realizedDelta < 0),
            materially_harmful_accepted: Number(accepted && realizedDelta < harmThreshold),
            beneficial_rejected: Number(!accepted && realizedDelta > 0), safety_vetoed: Number(!accepted) });
        state = transition.nextState; if (transition.done) break;
    }
    return { result: environment.result(), rows };
}

async function main() {
    const shouldRun = process.argv.includes("--run"); const smoke = process.argv.includes("--smoke");
    const resume = process.argv.includes("--resume");
    const configPath = path.resolve(arg("config", path.join(ROOT, "configs", "post-final-safe-gate-ood-v1.json")));
    const protocol = loadProtocolConfig(configPath, ROOT);
    const evaluation = loadProtocolConfig(path.resolve(ROOT, protocol.source.evaluationConfig), ROOT);
    validateProtocolSources(protocol, evaluation);
    let calibration = null;
    if (protocol.calibration?.enabled === true) {
        const sourceDirectory = path.resolve(ROOT, protocol.calibration.sourceEvidenceDirectory);
        const sourceFile = path.join(sourceDirectory, "decision-calibration.csv");
        const sourceSummaryFile = path.join(sourceDirectory, "summary.json");
        if (!fs.existsSync(sourceFile) || !fs.existsSync(sourceSummaryFile)) {
            throw new Error(`Calibration evidence is incomplete: ${sourceDirectory}`);
        }
        const sourceSummary = readJson(sourceSummaryFile);
        if (sourceSummary.canonical !== true || sourceSummary.calibration !== null) {
            throw new Error("Calibration source must be a completed canonical uncalibrated stage-one run");
        }
        const sourceRows = readSimpleCsv(sourceFile);
        const calibrationSeeds = new Set(protocol.calibration.calibrationSeeds.map(Number));
        const selected = sourceRows.filter(row => calibrationSeeds.has(Number(row.environment_seed)));
        const observedSeeds = [...new Set(sourceRows.map(row => Number(row.environment_seed)))].sort((a, b) => a - b);
        const expectedSeeds = [...calibrationSeeds].sort((a, b) => a - b);
        if (!sameNumbers(observedSeeds, expectedSeeds)) throw new Error("Stage-one evidence contains missing or non-calibration environment seeds");
        const observedActors = [...new Set(sourceRows.map(row => Number(row.actor_seed)))].sort((a, b) => a - b);
        const expectedActors = protocol.source.algorithmSeeds.map(Number).sort((a, b) => a - b);
        if (!sameNumbers(observedActors, expectedActors)) throw new Error("Stage-one evidence actor ensemble does not match stage two");
        const residuals = selected.map(row => Number(row.predicted_delta) - Number(row.realized_delta));
        const conformal = splitConformalUpperQuantile(residuals, Number(protocol.calibration.oneSidedQuantile));
        const margin = conformal.value;
        evaluation.safetyShield.minimumExpectedScoreImprovementVersusHold = margin;
        calibration = { method: "split_one_sided_finite_sample_residual_quantile", margin, observations: selected.length,
            orderStatisticRank: conformal.rank, finiteSampleCoverage: conformal.finiteSampleCoverage,
            quantile: Number(protocol.calibration.oneSidedQuantile), calibrationSeeds: [...calibrationSeeds],
            sourceEvidenceDirectory: path.relative(ROOT, sourceDirectory).replace(/\\/g, "/"), sourceSha256: sha256(sourceFile) };
        if (seedsOverlap(protocol.campaign.freshSeeds, calibration.calibrationSeeds)) {
            throw new Error("Calibration and evaluation seeds must be disjoint");
        }
    }
    const v27 = readJson(path.resolve(ROOT, evaluation.sourceGateProtocol)); const sourceGate = readJson(path.resolve(ROOT, evaluation.sourcePassedGate));
    validateV28Config(evaluation, v27, sourceGate);
    const seeds = smoke ? protocol.campaign.freshSeeds.slice(0, 1) : protocol.campaign.freshSeeds;
    const actors = smoke ? protocol.source.algorithmSeeds.slice(0, 1) : protocol.source.algorithmSeeds;
    const schedules = smoke ? protocol.campaign.scheduleFamilies.slice(0, 1) : protocol.campaign.scheduleFamilies;
    const profiles = smoke ? protocol.campaign.relayProfiles.slice(0, 1) : protocol.campaign.relayProfiles;
    const cells = smoke ? protocol.campaign.oodCells.slice(0, 2) : protocol.campaign.oodCells;
    const transactions = smoke ? 400 : protocol.campaign.transactionsPerCell;
    if (seeds.some(seed => protocol.governance.forbiddenSeeds.includes(seed))) throw new Error("Fresh OOD seeds overlap locked or consumed seeds");
    const runId = String(arg("run-id", smoke ? "safe-gate-ood-smoke-01" : protocol.output.canonicalRunId));
    const outputDir = path.resolve(arg("output-dir", path.join(ROOT, "evidence", protocol.output.folder, runId)));
    console.log(`CHARON post-final safe-gate/OOD calibration preflight for ${runId}`);
    console.log(`  Actors: ${actors.join(",")}; fresh seeds: ${seeds.join(",")}`);
    console.log(`  OOD cells: ${cells.map(cell => cell.id).join(",")}`);
    console.log(`  Crossed cells: ${actors.length} x ${seeds.length} x ${schedules.length} x ${profiles.length} x ${cells.length}`);
    if (calibration) console.log(`  Calibrated minimum expected improvement: ${calibration.margin.toFixed(6)} (${calibration.quantile} one-sided quantile)`);
    console.log("  Semantics: calibration and comparative risk measurement; not a formal safety guarantee");
    if (!shouldRun) { console.log("Preflight passed. No campaign was run (add --run)."); return; }
    if (fs.existsSync(path.join(outputDir, "summary.json"))) {
        if (!resume) throw new Error(`Refusing to overwrite completed ${outputDir}`);
        console.log(`Canonical safe-gate/OOD output is already complete: ${outputDir}`); return;
    }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite incomplete ${outputDir}; add --resume`);
    fs.mkdirSync(outputDir, { recursive: true }); const decisionRows = []; const outcomeRows = [];
    for (const actorSeed of actors) {
        const actorDecisionFile = path.join(outputDir, `actor-${actorSeed}-decisions.csv`);
        const actorOutcomeFile = path.join(outputDir, `actor-${actorSeed}-outcomes.csv`);
        const actorCheckpoint = path.join(outputDir, `actor-${actorSeed}-complete.json`);
        if (resume && fs.existsSync(actorCheckpoint)) {
            if (!fs.existsSync(actorDecisionFile) || !fs.existsSync(actorOutcomeFile)) {
                throw new Error(`Actor ${actorSeed} checkpoint is missing its CSV payload`);
            }
            decisionRows.push(...readSimpleCsv(actorDecisionFile)); outcomeRows.push(...readSimpleCsv(actorOutcomeFile));
            console.log(`  Actor ${actorSeed}: already checkpointed`); continue;
        }
        const modelFile = path.join(ROOT, protocol.source.trainingDirectory, `algorithm-seed-${actorSeed}`, "frozen-actor.json");
        const model = readJson(modelFile); const agent = new SACResidualAgentV28(agentOptions(evaluation, model, actorSeed));
        const actorDecisions = []; const actorOutcomes = [];
        try {
            agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
            for (const seed of seeds) for (const schedule of schedules) for (const profile of profiles) for (const cell of cells) {
                const base = generateV27Workload(v27, `POST-FINAL-OOD:${seed}:${cell.id}`, schedule, profile,
                    transactions, protocol.campaign.epochRequests);
                const workload = transformWorkload(base, cell); const metadata = { actor_seed: actorSeed, environment_seed: seed,
                    schedule_family: schedule, relay_profile: profile, ood_cell: cell.id };
                const gated = runInstrumented({ evaluation, v27, sourceGate, workload, agent, metadata,
                    harmThreshold: protocol.campaign.materialHarmThreshold });
                const ungatedConfig = clone(evaluation); ungatedConfig.safetyShield.enabled = false;
                const ungated = runFrozenV28ActorEpisode({ config: ungatedConfig, v27Protocol: v27, sourceGate, workload, agent });
                actorDecisions.push(...gated.rows); actorOutcomes.push({ ...metadata,
                    gated_utility: gated.result.constrainedUtility, ungated_utility: ungated.constrainedUtility,
                    utility_delta_gate_minus_no_gate: gated.result.constrainedUtility - ungated.constrainedUtility,
                    gated_violation: gated.result.aggregateOperationalViolation,
                    ungated_violation: ungated.aggregateOperationalViolation,
                    violation_delta_gate_minus_no_gate: gated.result.aggregateOperationalViolation - ungated.aggregateOperationalViolation,
                    safety_veto_rate: mean(gated.result.decisions.map(row => Number(row.vetoed))) });
            }
        } finally { agent.dispose(); }
        csv(actorDecisionFile, actorDecisions); csv(actorOutcomeFile, actorOutcomes);
        writeJson(actorCheckpoint, { schemaVersion: 1, actorSeed, decisions: actorDecisions.length,
            episodes: actorOutcomes.length, actorModelSha256: sha256(modelFile), completedAtUtc: new Date().toISOString() });
        decisionRows.push(...actorDecisions); outcomeRows.push(...actorOutcomes);
        console.log(`  Actor ${actorSeed}: complete`);
    }
    const bins = calibrationBins(decisionRows, protocol.campaign.calibrationBins);
    const accepted = decisionRows.filter(row => row.accepted);
    const harmfulAcceptanceRate = mean(accepted.map(row => row.realized_delta < 0 ? 1 : 0));
    const materialHarmfulAcceptanceRate = mean(accepted.map(row => row.realized_delta < protocol.campaign.materialHarmThreshold ? 1 : 0));
    const empiricalThresholdsMet = harmfulAcceptanceRate <= protocol.campaign.maximumHarmfulAcceptanceRate
        && materialHarmfulAcceptanceRate <= protocol.campaign.maximumMaterialHarmfulAcceptanceRate;
    const summary = {
        schemaVersion: 1, protocolVersion: protocol.protocolVersion, runId, canonical: !smoke,
        observations: decisionRows.length, accepted: accepted.length,
        meanAbsoluteCalibrationError: mean(decisionRows.map(row => row.absolute_calibration_error)),
        rootMeanSquaredCalibrationError: Math.sqrt(mean(decisionRows.map(row => (row.predicted_delta - row.realized_delta) ** 2))),
        signAccuracy: mean(decisionRows.map(row => row.sign_correct)),
        harmfulAcceptanceRate, materialHarmfulAcceptanceRate,
        beneficialRejectionRate: mean(decisionRows.filter(row => !row.accepted).map(row => row.realized_delta > 0 ? 1 : 0)),
        meanUtilityDeltaGateMinusNoGate: mean(outcomeRows.map(row => row.utility_delta_gate_minus_no_gate)),
        meanViolationDeltaGateMinusNoGate: mean(outcomeRows.map(row => row.violation_delta_gate_minus_no_gate)),
        calibrationBins: bins, calibration, thresholds: protocol.campaign, empiricalThresholdsMet,
        decision: calibration
            ? (empiricalThresholdsMet ? "POST_FINAL_CALIBRATED_GATE_MEETS_EMPIRICAL_THRESHOLDS"
                : "POST_FINAL_CALIBRATED_GATE_FAILS_EMPIRICAL_THRESHOLDS")
            : "POST_FINAL_SAFE_GATE_CALIBRATION_REPORTED_NO_RETUNING",
        evaluationPhase: protocol.evaluationPhase === "locked_final"
            ? "locked-one-time-final"
            : protocol.evaluationPhase === "one_time_validation"
                ? "one-time-validation" : "development-diagnostic",
        validationSeedsTouched: protocol.evaluationPhase === "one_time_validation",
        finalSeedsTouched: protocol.evaluationPhase === "locked_final" };
    csv(path.join(outputDir, "decision-calibration.csv"), decisionRows); csv(path.join(outputDir, "episode-outcomes.csv"), outcomeRows);
    csv(path.join(outputDir, "calibration-bins.csv"), bins); writeJson(path.join(outputDir, "summary.json"), summary);
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "post_final_safe_gate_ood", seed: seeds.join("-"),
        config: { runId, smoke, configPath: path.relative(ROOT, configPath), actors, seeds, schedules, profiles,
            oodCells: cells.map(cell => cell.id), noRetuning: true },
        files: ["decision-calibration.csv", "episode-outcomes.csv", "calibration-bins.csv", "summary.json"] });
    writeJson(path.join(outputDir, "SHA256SUMS.json"), { files: fs.readdirSync(outputDir).filter(name => name !== "SHA256SUMS.json")
        .sort().map(name => ({ path: name, sha256: sha256(path.join(outputDir, name)) })) });
    console.log(`Safe-gate/OOD evidence written to ${outputDir}`);
    console.log(`  Sign accuracy: ${summary.signAccuracy.toFixed(3)}; harmful accepted: ${summary.harmfulAcceptanceRate.toFixed(3)}`);
    console.log(`  Gate - no gate utility: ${summary.meanUtilityDeltaGateMinusNoGate.toFixed(6)}`);
}
function seedsOverlap(left, right) { const other = new Set(right.map(Number)); return left.some(value => other.has(Number(value))); }
if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
module.exports = { splitConformalUpperQuantile, validateProtocolSources, transformWorkload,
    agentOptions, runInstrumented };
