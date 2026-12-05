"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ethers } = require("ethers");

const { SCALE, inferFixed, quantize } = require("./lib/canonical-fixed-actor");
const {
    normalizeFrozenActor, liftIntrinsic, projectMappedWeights,
} = require("./lib/intrinsic-four-fixed-runtime");
const {
    DOMAINS, vectorHash, buildModelBinding, candidateSnapshotRoot,
    canonicalInferenceHash, contextualInferenceHash, applyPolicyGate,
} = require("./lib/intrinsic-four-trust-v1");

const ROOT = path.join(__dirname, "..");
const ABI = ethers.AbiCoder.defaultAbiCoder();
const REQUEST_DOMAIN = ethers.id("CHARON_INTRINSIC_FOUR_LOCAL_REQUEST_V1");
const PAYLOAD_DOMAIN = ethers.id("CHARON_INTRINSIC_FOUR_LOCAL_PAYLOAD_V1");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "intrinsic-four-local-latency-microbenchmark-v1.json");

function parseArgs(argv) {
    const options = { config: DEFAULT_CONFIG, run: false, smoke: false, runId: null };
    for (let index = 0; index < argv.length; index++) {
        const arg = argv[index];
        if (arg === "--config") options.config = path.resolve(argv[++index]);
        else if (arg === "--run") options.run = true;
        else if (arg === "--smoke") options.smoke = true;
        else if (arg === "--run-id") options.runId = argv[++index];
        else throw new Error(`Unknown argument: ${arg}`);
    }
    if (!options.runId) throw new Error("--run-id is required");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,127}$/.test(options.runId)) throw new Error("Invalid --run-id");
    return options;
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function nowNs() { return process.hrtime.bigint(); }
function elapsedMs(start, end = nowNs()) { return Number(end - start) / 1e6; }

function percentile(values, probability) {
    const sorted = [...values].sort((left, right) => left - right);
    if (!sorted.length) return null;
    const position = (sorted.length - 1) * probability;
    const lower = Math.floor(position); const upper = Math.ceil(position);
    if (lower === upper) return sorted[lower];
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function summarize(values) {
    const total = values.reduce((sum, value) => sum + value, 0);
    return {
        n: values.length,
        meanMs: total / values.length,
        medianMs: percentile(values, 0.5),
        p95Ms: percentile(values, 0.95),
        p99Ms: percentile(values, 0.99),
        minMs: values.reduce((minimum, value) => value < minimum ? value : minimum, Infinity),
        maxMs: values.reduce((maximum, value) => value > maximum ? value : maximum, -Infinity),
    };
}

function csvValue(value) {
    const text = value == null ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function toCsv(rows, columns) {
    return [columns.join(","), ...rows.map(row => columns.map(column => csvValue(row[column])).join(","))].join("\n") + "\n";
}

function writeJson(file, value) {
    fs.writeFileSync(file, `${JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item, 2)}\n`);
}

function buildCandidates(count, adapterId, routeEpoch) {
    const base = [
        { relayId: ethers.id("INTRINSIC4:PUBLIC:RELAY:A"), adapterId, securityBps: 9200,
            latencyMs: 170, costGwei: 32, loadBps: 2600, reliabilityBps: 9820, metricEpoch: routeEpoch - 1, eligible: true },
        { relayId: ethers.id("INTRINSIC4:PUBLIC:RELAY:B"), adapterId, securityBps: 8600,
            latencyMs: 95, costGwei: 44, loadBps: 1900, reliabilityBps: 9680, metricEpoch: routeEpoch - 1, eligible: true },
        { relayId: ethers.id("INTRINSIC4:PUBLIC:RELAY:C"), adapterId, securityBps: 9750,
            latencyMs: 430, costGwei: 18, loadBps: 4300, reliabilityBps: 9930, metricEpoch: routeEpoch - 1, eligible: true },
    ];
    for (let index = base.length; index < count; index++) {
        base.push({
            relayId: ethers.id(`INTRINSIC4:MICROBENCH:RELAY:${index}`), adapterId,
            securityBps: 8200 + ((index * 331) % 1701),
            latencyMs: 70 + ((index * 47) % 731),
            costGwei: 12 + ((index * 13) % 69),
            loadBps: 1200 + ((index * 719) % 7001),
            reliabilityBps: 9500 + ((index * 83) % 491),
            metricEpoch: routeEpoch - 1 - (index % 3), eligible: true,
        });
    }
    return base.sort((left, right) => BigInt(left.relayId) < BigInt(right.relayId) ? -1 : 1);
}

function buildObservation(candidates) {
    const mean = key => candidates.reduce((sum, item) => sum + Number(item[key]), 0) / candidates.length;
    const observation = [
        mean("securityBps") / 10_000, mean("latencyMs") / 2_000, 0.16,
        mean("loadBps") / 10_000, 0, mean("costGwei") / 200,
        mean("reliabilityBps") / 10_000, 0.75, 1, 0.08,
        0.2, 0.28, 0.28, 0.12, 0.12,
        0.15, 0.2, 0.05, 0.9, 0.4, 0.1, 0.7, 0.3, 0.2, 0.6, 0.5,
    ];
    if (observation.length !== 26 || observation.some(value => !Number.isFinite(value))) {
        throw new Error("Invalid benchmark observation");
    }
    return observation;
}

function utility(candidate, index) {
    if (index === 0) return BigInt(candidate.securityBps);
    if (index === 1) return 10_000n - BigInt(Math.min(10_000, candidate.latencyMs * 5));
    if (index === 2) return 10_000n - BigInt(Math.min(10_000, candidate.costGwei * 50));
    if (index === 3) return 10_000n - BigInt(candidate.loadBps);
    return BigInt(candidate.reliabilityBps);
}

function scoreCandidate(candidate, weights) {
    if (weights.length !== 5) throw new RangeError("Expected five MAUT weights");
    let result = 0n; let total = 0n;
    for (let index = 0; index < 5; index++) {
        const weight = BigInt(weights[index]);
        if (weight < 12n * SCALE || weight > 38n * SCALE) throw new RangeError("Weight outside public router bounds");
        total += weight; result += weight * utility(candidate, index);
    }
    if (total !== 100n * SCALE) throw new RangeError("MAUT weights must sum to 100");
    return result / 1_000_000n;
}

function rankCandidates(candidates, weights, routeEpoch, maximumStaleness) {
    let selected = null;
    for (const candidate of candidates) {
        if (!candidate.eligible || candidate.metricEpoch > routeEpoch
            || routeEpoch - candidate.metricEpoch > maximumStaleness) continue;
        const score = scoreCandidate(candidate, weights);
        if (!selected || score > selected.score
            || (score === selected.score && BigInt(candidate.relayId) < BigInt(selected.candidate.relayId))) {
            selected = { candidate, score };
        }
    }
    if (!selected) throw new Error("No eligible benchmark candidate");
    return selected;
}

function routeHash(fields) {
    return ethers.sha256(ABI.encode(
        ["bytes32", "bytes32", "bytes32", "bytes32", "bytes32", "bytes32", "address", "int256", "uint64"],
        [DOMAINS.route, fields.proposalId, fields.snapshotId, fields.acceptedWeightHash,
            fields.relayId, fields.adapterId, fields.adapterAddress, fields.selectedScore, fields.routeEpoch],
    ));
}

function contextNonce(iteration, candidateCount, label) {
    return ethers.sha256(ABI.encode(["bytes32", "uint64", "uint32", "string"],
        [REQUEST_DOMAIN, iteration, candidateCount, label]));
}

function requestPath(context, weights, iteration, label) {
    const rankingStarted = nowNs();
    const selected = rankCandidates(context.candidates, weights, context.routeEpoch, context.metadata.maximumStaleness);
    const rankingEnded = nowNs();
    const bindingStarted = rankingEnded;
    const acceptedWeightHash = vectorHash(weights);
    const nonce = contextNonce(iteration, context.candidates.length, label);
    const proposalId = ethers.sha256(ABI.encode(["bytes32", "bytes32"], [REQUEST_DOMAIN, nonce]));
    const snapshotId = ethers.sha256(ABI.encode(["bytes32", "bytes32"], [REQUEST_DOMAIN, context.snapshot.root]));
    const decisionHash = routeHash({ proposalId, snapshotId, acceptedWeightHash,
        relayId: selected.candidate.relayId, adapterId: selected.candidate.adapterId,
        adapterAddress: context.adapterAddress, selectedScore: selected.score, routeEpoch: context.routeEpoch });
    const payloadHash = ethers.sha256(ABI.encode(["bytes32", "bytes32", "bytes32"],
        [PAYLOAD_DOMAIN, nonce, decisionHash]));
    const bindingEnded = nowNs();
    return {
        rankingMs: elapsedMs(rankingStarted, rankingEnded),
        bindingMs: elapsedMs(bindingStarted, bindingEnded),
        totalMs: elapsedMs(rankingStarted, bindingEnded),
        checksum: `${decisionHash}:${payloadHash}:${selected.candidate.relayId}`,
    };
}

function controlEpochUpdate(context, modelTree, currentWeights, iteration, maximumDegradation) {
    const totalStarted = nowNs();
    const actorStarted = totalStarted;
    const inference = inferFixed(context.model.inferenceModel, context.observation);
    const actorEnded = nowNs();
    const mappingStarted = actorEnded;
    const intrinsicAction = inference.quantizedResidualAction;
    const mappedAction = liftIntrinsic(intrinsicAction);
    const mappingEnded = nowNs();
    const projectionStarted = mappingEnded;
    const projection = projectMappedWeights(currentWeights.map(value => Number(value) / Number(SCALE)), mappedAction);
    const projectionEnded = nowNs();
    const snapshotStarted = projectionEnded;
    const snapshot = candidateSnapshotRoot(context.candidates, context.metadata);
    const snapshotEnded = nowNs();
    const gateStarted = snapshotEnded;
    const hold = rankCandidates(context.candidates, currentWeights, context.routeEpoch, context.metadata.maximumStaleness);
    const proposed = rankCandidates(context.candidates, projection.quantizedWeights,
        context.routeEpoch, context.metadata.maximumStaleness);
    const decision = applyPolicyGate(currentWeights, projection.quantizedWeights,
        { holdExpectedScore: hold.score, proposedExpectedScore: proposed.score, maximumDegradation }, snapshot.root);
    const gateEnded = nowNs();
    const bindingStarted = gateEnded;
    const fields = {
        canonicalModelCommitment: modelTree.canonicalModelCommitment,
        modelBindingHash: modelTree.modelBindingHash,
        observationHash: vectorHash(inference.quantizedObservation),
        layerOutputHashes: inference.quantizedLayerOutputs.map(vectorHash),
        rawActionHash: vectorHash(intrinsicAction), centeredActionHash: vectorHash(mappedAction),
        currentWeightHash: vectorHash(decision.currentWeights),
        projectedWeightHash: vectorHash(decision.projectedWeights),
        acceptedWeightHash: vectorHash(decision.acceptedWeights),
        holdExpectedScore: decision.holdExpectedScore,
        proposedExpectedScore: decision.proposedExpectedScore,
        maximumDegradation: decision.maximumDegradation, accepted: decision.accepted,
        candidateSnapshotRoot: snapshot.root, routeEpoch: context.routeEpoch,
    };
    const canonicalHash = canonicalInferenceHash(fields);
    const contextualHash = contextualInferenceHash(canonicalHash, 84532n, context.registryAddress,
        contextNonce(iteration, context.candidates.length, "epoch"));
    const bindingEnded = nowNs();
    return {
        actorInferenceMs: elapsedMs(actorStarted, actorEnded),
        basisMappingMs: elapsedMs(mappingStarted, mappingEnded),
        projectionMs: elapsedMs(projectionStarted, projectionEnded),
        candidateSnapshotBindingMs: elapsedMs(snapshotStarted, snapshotEnded),
        gateScoringDecisionMs: elapsedMs(gateStarted, gateEnded),
        acceptedPolicyBindingMs: elapsedMs(bindingStarted, bindingEnded),
        bindingHashTotalMs: elapsedMs(snapshotStarted, snapshotEnded) + elapsedMs(bindingStarted, bindingEnded),
        totalMs: elapsedMs(totalStarted, bindingEnded),
        acceptedWeights: decision.acceptedWeights,
        checksum: `${canonicalHash}:${contextualHash}:${snapshot.root}`,
    };
}

function timerSamples(iterations) {
    const values = [];
    for (let index = 0; index < iterations; index++) {
        const start = nowNs(); const end = nowNs(); values.push(elapsedMs(start, end));
    }
    return values;
}

function hardwareRecord() {
    const cpus = os.cpus();
    return {
        hostname: os.hostname(), platform: os.platform(), release: os.release(), architecture: os.arch(),
        cpuModel: cpus[0]?.model ?? null, logicalCores: cpus.length,
        totalMemoryBytes: os.totalmem(), nodeVersion: process.version,
        v8Version: process.versions.v8, ethersVersion: ethers.version,
        processId: process.pid,
    };
}

function checksumFiles(directory, excluded = new Set(["SHA256SUMS.json"])) {
    const files = fs.readdirSync(directory).filter(name => !excluded.has(name))
        .map(name => path.join(directory, name)).filter(file => fs.statSync(file).isFile()).sort();
    writeJson(path.join(directory, "SHA256SUMS.json"), { schemaVersion: 1,
        files: files.map(file => ({ path: path.basename(file), bytes: fs.statSync(file).size, sha256: sha256File(file) })) });
}

function summaryRows(candidateCount, samples) {
    const mappings = [
        ["control_epoch", "actor_inference", "actorInferenceMs"],
        ["control_epoch", "helmert_basis_mapping", "basisMappingMs"],
        ["control_epoch", "feasible_projection", "projectionMs"],
        ["control_epoch", "candidate_snapshot_binding", "candidateSnapshotBindingMs"],
        ["control_epoch", "empirical_gate_scoring_and_decision", "gateScoringDecisionMs"],
        ["control_epoch", "accepted_policy_binding_update", "acceptedPolicyBindingMs"],
        ["control_epoch", "binding_hash_total", "bindingHashTotalMs"],
        ["control_epoch", "control_epoch_update_total", "controlTotalMs"],
        ["static_request", "candidate_ranking", "staticRankingMs"],
        ["static_request", "request_binding_hash", "staticBindingMs"],
        ["static_request", "static_maut_request_latency", "staticRequestTotalMs"],
        ["charon_request", "candidate_ranking", "charonRankingMs"],
        ["charon_request", "request_binding_hash", "charonBindingMs"],
        ["charon_request", "charon_request_latency", "charonRequestTotalMs"],
        ["paired_derived", "incremental_request_overhead", "incrementalRequestMs"],
        ["paired_derived", "charon_amortized_latency_per_request", "charonAmortizedMs"],
        ["paired_derived", "incremental_amortized_overhead_vs_static", "incrementalAmortizedMs"],
    ];
    return mappings.map(([scope, metric, key]) => ({ candidateCount, scope, metric, ...summarize(samples.map(row => row[key])) }));
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const config = readJson(options.config); const settings = { ...config.benchmark };
    if (options.smoke) {
        settings.warmupIterations = 20; settings.measuredIterations = 50;
        settings.timerIterations = 1000; settings.coldSetupWarmupIterations = 1;
        settings.coldSetupMeasuredIterations = 3;
    }
    const actorFile = path.resolve(ROOT, config.actor.frozenActor);
    if (!fs.existsSync(actorFile)) throw new Error(`Frozen actor missing: ${actorFile}`);
    const frozen = readJson(actorFile);
    if (frozen.actorSha256 !== config.actor.requiredActorSha256) throw new Error("Frozen actor identity changed");
    const model = normalizeFrozenActor(frozen);
    const routeEpoch = settings.routeEpoch;
    const adapterId = ethers.id("CHARON_INTRINSIC_FOUR_V1_HYPERLANE_BASE_TO_ETHEREUM_V1");
    const adapterAddress = "0x7EA27EadD26a01762F3958f77391E92cd9c5fC48";
    const registryAddress = "0x803705185Ab889466EC688f7270Cf8f73Fb67441";
    const currentWeights = settings.currentWeights.map(quantize);
    const staticWeights = settings.staticWeights.map(quantize);
    const outputDir = path.resolve(ROOT, config.outputRoot, options.runId);

    console.log(`CHARON intrinsic-four local latency microbenchmark preflight for ${options.runId}`);
    console.log(`  Actor:       seed=${config.actor.algorithmSeed}; 21,000 parameters; 4D intrinsic action`);
    console.log(`  Candidates:  ${settings.candidateCounts.join(",")}`);
    console.log(`  Sampling:    ${settings.warmupIterations} warm-up + ${settings.measuredIterations} measured/count`);
    console.log(`  Epoch:       ${settings.epochRequests} requests; primary= request + epoch-update/${settings.epochRequests}`);
    console.log("  Comparator:  refined static MAUT with identical request ranking/binding path");
    console.log("  Cold setup:  model commitment/Merkle binding reported separately");
    console.log(`  Output:      ${outputDir}`);
    console.log("  Claim scope: local CPU processing only; public lifecycle spans and telemetry references are not transport latency");
    if (!options.run) { console.log("Preflight passed. No benchmark was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const startedAtUtc = new Date().toISOString(); const wallStarted = Date.now();

    const timer = timerSamples(settings.timerIterations);
    let coldChecksum = null;
    for (let index = 0; index < settings.coldSetupWarmupIterations; index++) {
        coldChecksum = buildModelBinding(model).modelBindingHash;
    }
    const coldValues = [];
    for (let index = 0; index < settings.coldSetupMeasuredIterations; index++) {
        const started = nowNs(); const binding = buildModelBinding(model); const ended = nowNs();
        coldValues.push(elapsedMs(started, ended)); coldChecksum = binding.modelBindingHash;
    }
    const modelTree = buildModelBinding(model);
    if (modelTree.modelBindingHash !== coldChecksum) throw new Error("Cold model binding is nondeterministic");

    const rawRows = []; const summaries = [];
    let globalChecksum = coldChecksum;
    const benchmarkContexts = settings.candidateCounts.map(candidateCount => {
        const candidates = buildCandidates(candidateCount, adapterId, routeEpoch);
        const metadata = { substrateAdapterId: adapterId, version: 1,
            sourceChainId: 84532, destinationChainId: 11155111,
            validFrom: routeEpoch - 10, validUntil: routeEpoch + 14_400, maximumStaleness: 30 };
        const context = { model, candidates, observation: buildObservation(candidates), metadata,
            routeEpoch, adapterAddress, registryAddress, snapshot: candidateSnapshotRoot(candidates, metadata) };
        return { candidateCount, context, samples: [] };
    });
    for (const entry of benchmarkContexts) {
        for (let index = 0; index < settings.warmupIterations; index++) {
            const control = controlEpochUpdate(entry.context, modelTree, currentWeights, index,
                BigInt(settings.maximumDegradationQ1e9Score));
            requestPath(entry.context, staticWeights, index, "static-warmup");
            requestPath(entry.context, control.acceptedWeights, index, "charon-warmup");
            globalChecksum = control.checksum;
        }
    }
    console.log("  Warm-up complete for all candidate-set sizes; starting interleaved measurement...");
    for (let index = 0; index < settings.measuredIterations; index++) {
        const ordered = index % 2 === 0 ? benchmarkContexts : [...benchmarkContexts].reverse();
        for (const entry of ordered) {
            const control = controlEpochUpdate(entry.context, modelTree, currentWeights,
                settings.warmupIterations + index, BigInt(settings.maximumDegradationQ1e9Score));
            let staticPath; let charonPath;
            if (index % 2 === 0) {
                staticPath = requestPath(entry.context, staticWeights, index, "static");
                charonPath = requestPath(entry.context, control.acceptedWeights, index, "charon");
            } else {
                charonPath = requestPath(entry.context, control.acceptedWeights, index, "charon");
                staticPath = requestPath(entry.context, staticWeights, index, "static");
            }
            const row = {
                candidateCount: entry.candidateCount, iteration: index,
                actorInferenceMs: control.actorInferenceMs,
                basisMappingMs: control.basisMappingMs,
                projectionMs: control.projectionMs,
                candidateSnapshotBindingMs: control.candidateSnapshotBindingMs,
                gateScoringDecisionMs: control.gateScoringDecisionMs,
                acceptedPolicyBindingMs: control.acceptedPolicyBindingMs,
                bindingHashTotalMs: control.bindingHashTotalMs,
                controlTotalMs: control.totalMs,
                staticRankingMs: staticPath.rankingMs,
                staticBindingMs: staticPath.bindingMs,
                staticRequestTotalMs: staticPath.totalMs,
                charonRankingMs: charonPath.rankingMs,
                charonBindingMs: charonPath.bindingMs,
                charonRequestTotalMs: charonPath.totalMs,
            };
            row.incrementalRequestMs = row.charonRequestTotalMs - row.staticRequestTotalMs;
            row.charonAmortizedMs = row.charonRequestTotalMs + row.controlTotalMs / settings.epochRequests;
            row.incrementalAmortizedMs = row.charonAmortizedMs - row.staticRequestTotalMs;
            entry.samples.push(row); rawRows.push(row);
            globalChecksum = `${control.checksum}:${staticPath.checksum}:${charonPath.checksum}`;
        }
        if ((index + 1) % Math.max(1, Math.floor(settings.measuredIterations / 4)) === 0) {
            console.log(`  Interleaved measurement ${index + 1}/${settings.measuredIterations}: complete`);
        }
    }
    for (const entry of benchmarkContexts) {
        summaries.push(...summaryRows(entry.candidateCount, entry.samples));
        const primary = summaries.find(row => row.candidateCount === entry.candidateCount
            && row.metric === "charon_amortized_latency_per_request");
        console.log(`  candidates=${entry.candidateCount}: amortized median=${primary.medianMs.toFixed(6)}ms p95=${primary.p95Ms.toFixed(6)}ms p99=${primary.p99Ms.toFixed(6)}ms`);
    }

    summaries.push({ candidateCount: null, scope: "cold_setup", metric: "cold_model_binding_setup", ...summarize(coldValues) });
    summaries.push({ candidateCount: null, scope: "timer", metric: "hrtime_pair_overhead", ...summarize(timer) });
    const rawColumns = ["candidateCount", "iteration", "actorInferenceMs", "basisMappingMs", "projectionMs",
        "candidateSnapshotBindingMs", "gateScoringDecisionMs", "acceptedPolicyBindingMs", "bindingHashTotalMs",
        "controlTotalMs", "staticRankingMs", "staticBindingMs", "staticRequestTotalMs", "charonRankingMs",
        "charonBindingMs", "charonRequestTotalMs", "incrementalRequestMs", "charonAmortizedMs", "incrementalAmortizedMs"];
    const summaryColumns = ["candidateCount", "scope", "metric", "n", "meanMs", "medianMs", "p95Ms", "p99Ms", "minMs", "maxMs"];
    fs.writeFileSync(path.join(outputDir, "raw_samples.csv"), toCsv(rawRows, rawColumns));
    fs.writeFileSync(path.join(outputDir, "latency_summary.csv"), toCsv(summaries, summaryColumns));
    writeJson(path.join(outputDir, "latency_summary.json"), summaries);
    writeJson(path.join(outputDir, "environment.json"), hardwareRecord());
    fs.copyFileSync(options.config, path.join(outputDir, "config.snapshot.json"));
    const completedAtUtc = new Date().toISOString();
    const gate = {
        schemaVersion: 1, runId: options.runId,
        decision: "INTRINSIC_FOUR_LOCAL_LATENCY_MICROBENCHMARK_RESULTS_REPORTABLE",
        inferentialStatus: "descriptive_no_pass_threshold",
        startedAtUtc, completedAtUtc, wallTimeSeconds: (Date.now() - wallStarted) / 1000,
        candidateCounts: settings.candidateCounts, epochRequests: settings.epochRequests,
        warmupIterations: settings.warmupIterations, measuredIterations: settings.measuredIterations,
        staticWeights: settings.staticWeights, transportTelemetryReferenceMs: settings.transportTelemetryReferenceMs,
        primaryMetric: "charon_amortized_latency_per_request",
        coldModelBindingExcludedFromHotPath: true,
        publicLifecycleSpansAreNotTransportLatency: true,
        configuredTransportValuesAreReferencesNotMeasurements: true,
        checksumSinkSha256: crypto.createHash("sha256").update(globalChecksum).digest("hex"),
        frozenActorFileSha256: sha256File(actorFile),
        results: summaries,
    };
    writeJson(path.join(outputDir, "gate.json"), gate);
    writeJson(path.join(outputDir, "complete.json"), { runId: options.runId, decision: gate.decision, completedAtUtc });
    checksumFiles(outputDir);
    console.log(`Intrinsic-four local latency evidence written to ${outputDir}`);
    console.log(`  Cold model binding median: ${summaries.find(row => row.metric === "cold_model_binding_setup").medianMs.toFixed(3)}ms (excluded)`);
    console.log(`  Decision: ${gate.decision}`);
}

if (require.main === module) {
    try { main(); } catch (error) { console.error(error.stack || error.message); process.exitCode = 1; }
}

module.exports = { buildCandidates, buildObservation, scoreCandidate, rankCandidates, routeHash };
