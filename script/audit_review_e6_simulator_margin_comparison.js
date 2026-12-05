#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const csvParser = require("csv-parser");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { rankEligibleRelaysV2, chooseRelayV2, executeRouteV2 } = require("./lib/scenario1-v2");
const { aggregateBuckets, fitCalibration, scoreTelemetry, updateEwma } = require("./lib/external-trace-replay");
const { summarizeMargins } = require("./lib/measured-trace-competitiveness");
const { argValue, writeRunManifest } = require("./lib/experiment");

const ROOT = path.resolve(__dirname, "..");

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function sha256(value) {
    return crypto.createHash("sha256").update(value).digest("hex");
}

function hashFile(file) {
    return sha256(fs.readFileSync(file));
}

function deepMerge(base, overlay) {
    if (Array.isArray(overlay) || overlay === null || typeof overlay !== "object") return overlay;
    const result = { ...(base ?? {}) };
    for (const [key, value] of Object.entries(overlay)) result[key] = value && typeof value === "object" && !Array.isArray(value)
        ? deepMerge(result[key], value) : value;
    return result;
}

function loadExtendedConfig(file, extendsKey) {
    const overlay = readJson(file);
    if (!overlay[extendsKey]) return overlay;
    return deepMerge(loadExtendedConfig(path.resolve(ROOT, overlay[extendsKey]), extendsKey), overlay);
}

function writeAtomic(file, value) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temporary, typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n");
    fs.renameSync(temporary, file);
}

function writeCsv(file, rows) {
    if (!rows.length) return writeAtomic(file, "");
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const rendered = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(rendered) ? `"${rendered.replace(/"/g, '""')}"` : rendered;
    };
    writeAtomic(file, [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))].join("\n") + "\n");
}

function parseWeights(text, label) {
    const weights = typeof text === "string" ? JSON.parse(text) : text;
    if (!Array.isArray(weights) || weights.length !== 5 || !weights.every(Number.isFinite)
        || Math.abs(weights.reduce((sum, value) => sum + value, 0) - 100) > 1e-7) {
        throw new Error(`Invalid five-weight vector for ${label}`);
    }
    return weights;
}

function cellKey(workloadSeed, schedule, profile) {
    return `${workloadSeed}|${schedule}|${profile}`;
}

function charonKey(actorSeed, workloadSeed, schedule, profile) {
    return `${actorSeed}|${cellKey(workloadSeed, schedule, profile)}`;
}

async function readCsvRows(file, onRow) {
    await new Promise((resolve, reject) => {
        const stream = fs.createReadStream(file).pipe(csvParser());
        stream.on("data", row => {
            try { onRow(row); } catch (error) { stream.destroy(error); }
        });
        stream.on("error", reject);
        stream.on("end", resolve);
    });
}

function validateFrozenFiles(config) {
    const measuredConfig = readJson(path.resolve(ROOT, config.measured.sourceConfig));
    const phase7Replay = path.resolve(ROOT, measuredConfig.sourceReplayDirectory);
    const phase7Trace = path.resolve(ROOT, measuredConfig.sourceTraceDirectory);
    for (const [name, expected] of Object.entries(measuredConfig.sourceFilesSha256)) {
        const file = name === "canonical-records.jsonl" ? path.join(phase7Trace, name) : path.join(phase7Replay, name);
        if (hashFile(file) !== expected) throw new Error(`Frozen measured E6 source changed: ${name}`);
    }
    if (hashFile(path.resolve(ROOT, config.measured.sourceResult)) !== config.measured.sourceResultSha256) {
        throw new Error("Measured-only E6 result changed");
    }
    for (const [fileKey, hashKey] of [["phase11Config", "phase11ConfigSha256"],
        ["runtimeConfig", "runtimeConfigSha256"], ["causalConfig", "causalConfigSha256"]]) {
        if (hashFile(path.resolve(ROOT, config.simulator[fileKey])) !== config.simulator[hashKey]) {
            throw new Error(`Frozen simulator config changed: ${config.simulator[fileKey]}`);
        }
    }
    const simulatorDir = path.resolve(ROOT, config.simulator.sourceDirectory);
    for (const [name, expected] of Object.entries(config.simulator.sourceFilesSha256)) {
        if (hashFile(path.join(simulatorDir, name)) !== expected) throw new Error(`Frozen Phase-11 source changed: ${name}`);
    }
    const phase11Gate = readJson(path.join(simulatorDir, "gate.json"));
    if (phase11Gate.smoke !== false
        || phase11Gate.decision !== "PHASE11_FINAL_STATISTICAL_EXPANSION_REPORT_AND_NARROW_NO_RETUNING"
        || phase11Gate.seeds?.canonicalSeedsTouched !== true) {
        throw new Error("Phase-11 canonical final evidence is not complete and reportable");
    }
    return { measuredConfig, phase7Replay, phase7Trace, simulatorDir, phase11Gate };
}

function prepareMeasuredEpochs(buckets, phase7) {
    const byKey = new Map(buckets.map(row => [`${row.path_id}|${row.bucket_start_utc}|${row.provider_id}`, row]));
    const epochs = [];
    for (const pathSpec of phase7.acquisition.paths) {
        const times = [...new Set(buckets.filter(row => row.path_id === pathSpec.id).map(row => row.bucket_start_utc))].sort();
        const ewma = new Map();
        for (const time of times) {
            const prior = new Map([...ewma.entries()].map(([key, value]) => [key, { ...value }]));
            const current = ["hyperlane", "layerzero"].map(providerId => byKey.get(`${pathSpec.id}|${time}|${providerId}`)).filter(Boolean);
            const heldout = time >= phase7.acquisition.calibrationEndUtc && time < phase7.acquisition.windowEndUtc;
            if (heldout && current.length === 2 && prior.size === 2
                && current.every(row => row.message_count >= phase7.alignment.minimumMessagesPerProviderPathBucket)) {
                epochs.push({ epoch_id: `${pathSpec.id}|${time}`, path_id: pathSpec.id,
                    bucket_start_utc: time, calendar_day: time.slice(0, 10), prior });
            }
            for (const row of current) ewma.set(row.provider_id,
                updateEwma(ewma.get(row.provider_id), row, phase7.alignment.ewmaAlpha));
        }
    }
    return epochs.sort((a, b) => a.bucket_start_utc.localeCompare(b.bucket_start_utc) || a.path_id.localeCompare(b.path_id));
}

function commonMeasuredRank(epoch, calibration, weights, phase7) {
    return ["hyperlane", "layerzero"].map(provider => {
        const score = scoreTelemetry(epoch.prior.get(provider), calibration, epoch.path_id,
            phase7.traceObjective.securityScore);
        const maut = phase7.traceObjective.attributes.reduce((sum, attribute, index) =>
            sum + weights[index] / 100 * score[attribute], 0);
        return { candidate: provider, score: maut };
    }).sort((left, right) => right.score - left.score || left.candidate.localeCompare(right.candidate));
}

async function measuredRows(config, frozen, phase7) {
    const recordsText = fs.readFileSync(path.join(frozen.phase7Trace, "canonical-records.jsonl"), "utf8");
    const records = recordsText.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    const buckets = aggregateBuckets(records, phase7);
    const calibration = fitCalibration(buckets, phase7);
    const epochs = prepareMeasuredEpochs(buckets, phase7);
    const epochMap = new Map(epochs.map(epoch => [epoch.epoch_id, epoch]));
    const rows = [];
    await readCsvRows(path.join(frozen.phase7Replay, "policy-decisions.csv"), decision => {
        const policy = config.measured.policies[decision.policy];
        if (!policy || decision.condition !== "clean") return;
        const epoch = epochMap.get(decision.epoch_id);
        if (!epoch) throw new Error(`Missing measured epoch ${decision.epoch_id}`);
        const weights = parseWeights(decision.weights_after, `measured/${policy}/${decision.epoch_id}`);
        const ranked = commonMeasuredRank(epoch, calibration, weights, phase7);
        rows.push({ dataset: "measured_trace", policy,
            actor_seed: decision.actor_seed ? Number(decision.actor_seed) : null,
            state_id: decision.epoch_id, workload_seed: null, schedule: null,
            profile: null, decision_state_epoch: null, path_id: decision.path_id,
            bucket_start_utc: decision.bucket_start_utc, eligible_candidates: ranked.length,
            top1_candidate: ranked[0].candidate, top1_score: ranked[0].score,
            top2_candidate: ranked[1].candidate, top2_score: ranked[1].score,
            score_margin: ranked[0].score - ranked[1].score, weights });
    });
    return { rows, records: records.length, buckets: buckets.length, epochs: epochs.length };
}

async function loadSimulatorWeightSchedules(config, frozen, phase11) {
    const charon = new Map();
    const causal = new Map();
    const causalDuplicates = new Map();
    const file = path.join(frozen.simulatorDir, "policy-decisions.csv");
    await readCsvRows(file, row => {
        if (row.policy === "charon") {
            const key = charonKey(Number(row.actor_seed), Number(row.workload_seed), row.schedule, row.profile);
            if (!charon.has(key)) charon.set(key, new Map());
            charon.get(key).set(Number(row.epoch), parseWeights(row.accepted_weights, `simulator/charon/${key}/${row.epoch}`));
        } else if (row.policy === "objective_equal_transitions") {
            const key = cellKey(Number(row.workload_seed), row.schedule, row.profile);
            const epoch = Number(row.epoch);
            const weights = parseWeights(row.accepted_weights, `simulator/causal/${key}/${epoch}`);
            const signature = JSON.stringify(weights);
            const duplicateKey = `${key}|${epoch}`;
            if (causalDuplicates.has(duplicateKey) && causalDuplicates.get(duplicateKey) !== signature) {
                throw new Error(`Phase-11 duplicated causal decision changed across actor rows: ${duplicateKey}`);
            }
            causalDuplicates.set(duplicateKey, signature);
            if (Number(row.actor_seed) === phase11.seedGovernance.federationSeeds[0]) {
                if (!causal.has(key)) causal.set(key, new Map());
                causal.get(key).set(epoch, weights);
            }
        }
    });
    const expectedCharon = phase11.seedGovernance.federationSeeds.length
        * phase11.seedGovernance.evaluationSeeds.length * phase11.evaluation.scheduleFamilies.length
        * phase11.evaluation.relayProfiles.length;
    const expectedCausal = phase11.seedGovernance.evaluationSeeds.length
        * phase11.evaluation.scheduleFamilies.length * phase11.evaluation.relayProfiles.length;
    if (charon.size !== expectedCharon || causal.size !== expectedCausal) {
        throw new Error(`Incomplete simulator schedules: charon=${charon.size}/${expectedCharon}; causal=${causal.size}/${expectedCausal}`);
    }
    for (const [key, epochs] of charon) if (epochs.size !== 15 || ![...epochs.keys()].every(epoch => epoch >= 1 && epoch <= 15)) {
        throw new Error(`Incomplete CHARON epoch weights: ${key}`);
    }
    for (const [key, epochs] of causal) if (epochs.size !== 15 || ![...epochs.keys()].every(epoch => epoch >= 0 && epoch <= 14)) {
        throw new Error(`Incomplete causal epoch weights: ${key}`);
    }
    return { charon, causal };
}

function relaySequenceSha(sequence) {
    return sha256(JSON.stringify(sequence));
}

function simulateDecisionStates({ workload, protocol, weightsByEpoch, dataset, policy, actorSeed,
    workloadSeed, schedule, profile, normalizeBy }) {
    const queue = {};
    const relaySequence = [];
    const rows = [];
    for (let epoch = 0; epoch < workload.contexts.length; epoch++) {
        const weights = weightsByEpoch[epoch];
        if (!weights) throw new Error(`Missing routed weights for ${policy}/${actorSeed ?? "none"}/${workloadSeed}/${schedule}/${profile}/epoch-${epoch}`);
        const start = epoch * workload.epochRequests;
        const end = Math.min(workload.requests.length, start + workload.epochRequests);
        for (let index = start; index < end; index++) {
            const request = workload.requests[index];
            const choice = chooseRelayV2(request, weights, queue,
                { routing: protocol.routing, telemetryStalenessMs: 10000 });
            relaySequence.push(choice.relay?.name ?? "UNSERVED");
            const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
            executeRouteV2(request, choice, queue, draw);
        }
        if (epoch + 1 >= workload.contexts.length) continue;
        const request = workload.requests[end - 1];
        const ranked = rankEligibleRelaysV2(request, weights, queue,
            { routing: protocol.routing, telemetryStalenessMs: 10000 }).ranked;
        const paired = ranked.length >= 2;
        rows.push({ dataset, policy, actor_seed: actorSeed ?? null,
            state_id: `${workloadSeed}|${schedule}|${profile}|${epoch}`,
            workload_seed: workloadSeed, schedule, profile, decision_state_epoch: epoch,
            path_id: null, bucket_start_utc: null, eligible_candidates: ranked.length,
            top1_candidate: ranked[0]?.relay?.name ?? null,
            top1_score: ranked[0] ? ranked[0].score / normalizeBy : null,
            top2_candidate: paired ? ranked[1].relay.name : null,
            top2_score: paired ? ranked[1].score / normalizeBy : null,
            score_margin: paired ? (ranked[0].score - ranked[1].score) / normalizeBy : null,
            weights });
    }
    return { rows, relaySequenceSha256: relaySequenceSha(relaySequence) };
}

async function verifyRouteLineage(checkpointFile, reconstructed) {
    let checked = 0;
    let mismatches = 0;
    const input = fs.createReadStream(checkpointFile);
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    for await (const line of lines) {
        if (!line) continue;
        const row = JSON.parse(line);
        if (String(row.key).startsWith("comparators|")) {
            const key = `causal|${cellKey(row.workload_seed, row.schedule, row.profile)}`;
            const expected = reconstructed.get(key);
            if (!expected) throw new Error(`Missing reconstructed causal route sequence: ${key}`);
            checked++;
            if (relaySequenceSha(row.objectiveRelay) !== expected) mismatches++;
        } else if (String(row.key).startsWith("policies|")) {
            const key = `charon|${charonKey(row.actor_seed, row.workload_seed, row.schedule, row.profile)}`;
            const expected = reconstructed.get(key);
            if (!expected) throw new Error(`Missing reconstructed CHARON route sequence: ${key}`);
            checked++;
            if (relaySequenceSha(row.charonRelay) !== expected) mismatches++;
        }
    }
    if (checked !== reconstructed.size || mismatches !== 0) {
        throw new Error(`Simulator route lineage mismatch: checked=${checked}/${reconstructed.size}; mismatches=${mismatches}`);
    }
    return { checked, mismatches };
}

async function simulatorRows(config, frozen, phase11, runtime, v27, causalConfig) {
    const schedules = await loadSimulatorWeightSchedules(config, frozen, phase11);
    const rows = [];
    const routeDigests = new Map();
    const initialCharon = readJson(path.resolve(ROOT, runtime.sourcePassedGate)).bestStatic.weights;
    const staticWeights = phase11.comparators.static.weights;
    for (const workloadSeed of phase11.seedGovernance.evaluationSeeds) {
        for (const schedule of phase11.evaluation.scheduleFamilies) {
            for (const profile of phase11.evaluation.relayProfiles) {
                const key = cellKey(workloadSeed, schedule, profile);
                const workload = generateV27Workload(v27, workloadSeed, schedule, profile,
                    phase11.evaluation.transactionsPerCell, phase11.evaluation.epochRequests);
                const staticResult = simulateDecisionStates({ workload, protocol: v27,
                    weightsByEpoch: Array(workload.contexts.length).fill(staticWeights), dataset: "simulator",
                    policy: "refined_static", actorSeed: null, workloadSeed, schedule, profile,
                    normalizeBy: config.simulator.normalizeRawMautBy });
                rows.push(...staticResult.rows);
                const causalByEpoch = [causalConfig.initialWeights];
                for (let epoch = 0; epoch < 15; epoch++) causalByEpoch[epoch + 1] = schedules.causal.get(key).get(epoch);
                const causalResult = simulateDecisionStates({ workload, protocol: v27, weightsByEpoch: causalByEpoch,
                    dataset: "simulator", policy: "causal", actorSeed: null, workloadSeed, schedule, profile,
                    normalizeBy: config.simulator.normalizeRawMautBy });
                rows.push(...causalResult.rows);
                routeDigests.set(`causal|${key}`, causalResult.relaySequenceSha256);
                for (const actorSeed of phase11.seedGovernance.federationSeeds) {
                    const actorKey = charonKey(actorSeed, workloadSeed, schedule, profile);
                    const charonByEpoch = [initialCharon];
                    for (let epoch = 1; epoch <= 15; epoch++) charonByEpoch[epoch] = schedules.charon.get(actorKey).get(epoch);
                    const charonResult = simulateDecisionStates({ workload, protocol: v27, weightsByEpoch: charonByEpoch,
                        dataset: "simulator", policy: "charon", actorSeed, workloadSeed, schedule, profile,
                        normalizeBy: config.simulator.normalizeRawMautBy });
                    rows.push(...charonResult.rows);
                    routeDigests.set(`charon|${actorKey}`, charonResult.relaySequenceSha256);
                }
                console.log(`  simulator ${key}: complete`);
            }
        }
    }
    const routeLineage = await verifyRouteLineage(path.join(frozen.simulatorDir, "cell-checkpoint.jsonl"), routeDigests);
    return { rows, routeLineage };
}

function summarizeDomains(rows, thresholds) {
    const order = ["measured_trace|refined_static", "simulator|refined_static",
        "measured_trace|charon", "simulator|charon", "measured_trace|causal", "simulator|causal"];
    return order.map(key => {
        const [dataset, policy] = key.split("|");
        const all = rows.filter(row => row.dataset === dataset && row.policy === policy);
        const paired = all.filter(row => Number.isFinite(row.score_margin));
        return { dataset, policy, total_states: all.length, paired_candidate_states: paired.length,
            paired_candidate_coverage: paired.length / all.length,
            actor_count: new Set(all.map(row => row.actor_seed).filter(Number.isFinite)).size || 1,
            unique_state_ids: new Set(all.map(row => row.state_id)).size,
            ...summarizeMargins(paired, thresholds) };
    });
}

function summarizeCompetitiveStates(rows, dataset, referencePolicy, threshold) {
    const selected = rows.filter(row => row.dataset === dataset);
    const byState = new Map();
    for (const row of selected) {
        if (!byState.has(row.state_id)) byState.set(row.state_id, []);
        byState.get(row.state_id).push(row);
    }
    let referencePairedStates = 0;
    let competitiveStates = 0;
    let competitiveDivergentStates = 0;
    let anyDivergentStates = 0;
    for (const [stateId, stateRows] of byState) {
        const references = stateRows.filter(row => row.policy === referencePolicy);
        if (references.length !== 1) throw new Error(`Expected one ${referencePolicy} reference for ${dataset}/${stateId}`);
        const reference = references[0];
        const choices = new Set(stateRows.map(row => row.top1_candidate).filter(Boolean));
        const divergent = choices.size > 1;
        if (divergent) anyDivergentStates++;
        if (!Number.isFinite(reference.score_margin)) continue;
        referencePairedStates++;
        if (reference.score_margin < threshold) {
            competitiveStates++;
            if (divergent) competitiveDivergentStates++;
        }
    }
    return { dataset, totalStateIds: byState.size, referencePairedStates, competitiveStates,
        competitiveRate: competitiveStates / referencePairedStates,
        competitiveDivergentStates,
        anyDivergentStates };
}

function resultInterpretation(summary) {
    const measured = summary.domainMarginSummary.find(row => row.dataset === "measured_trace" && row.policy === "refined_static");
    const simulator = summary.domainMarginSummary.find(row => row.dataset === "simulator" && row.policy === "refined_static");
    const threshold = summary.protocol.primaryCompetitiveThreshold;
    const moreCompetitive = simulator[`rate_lt_02`] > measured[`rate_lt_02`];
    if (moreCompetitive) {
        return `Under the common normalized MAUT definition, the simulator contains a larger share of close top-two states at the primary ${threshold} threshold than the measured trace. This supports a bounded external-validity explanation: the simulator exercises more ranking-competitive states, whereas the measured two-provider trace usually presents a clearer winner. It does not establish that the simulated state distribution is representative of production.`;
    }
    return `Under the common normalized MAUT definition, the simulator does not contain a larger share of close top-two states at the primary ${threshold} threshold than the measured trace. The clean measured no-switch result therefore cannot be explained by a simple simulator-versus-trace competitiveness gap at this threshold.`;
}

function markdown(summary) {
    const fmt = value => Number(value).toFixed(6);
    const pct = value => `${(100 * Number(value)).toFixed(2)}%`;
    const labels = { refined_static: "Refined static", charon: "CHARON", causal: "Causal optimizer" };
    const lines = [
        "# E6 measured-trace versus simulator margin comparison",
        "",
        "## Result",
        "",
        summary.interpretation,
        "",
        "## Common-score comparison",
        "",
        "| Policy | Dataset | States with >=2 candidates | Median | P25 | P75 | P95 | <0.01 | <0.02 | <0.05 |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|"
    ];
    for (const row of summary.domainMarginSummary) lines.push(`| ${labels[row.policy]} | ${row.dataset === "measured_trace" ? "Measured trace" : "Simulator"} | ${row.paired_candidate_states}/${row.total_states} | ${fmt(row.median)} | ${fmt(row.p25)} | ${fmt(row.p75)} | ${fmt(row.p95)} | ${pct(row.rate_lt_01)} | ${pct(row.rate_lt_02)} | ${pct(row.rate_lt_05)} |`);
    lines.push("", "## Competitive-state divergence", "",
        "| Dataset | Reference states with >=2 candidates | Reference margin <0.02 | Policy-divergent competitive states | Any policy-divergent states |",
        "|---|---:|---:|---:|---:|");
    for (const row of summary.competitiveStateSummary) lines.push(`| ${row.dataset === "measured_trace" ? "Measured trace" : "Simulator"} | ${row.referencePairedStates} | ${row.competitiveStates} (${pct(row.competitiveRate)}) | ${row.competitiveDivergentStates} | ${row.anyDivergentStates} |`);
    lines.push("", "## Lineage and scope", "",
        `- Reconstructed Phase-11 route sequences checked: ${summary.simulator.routeLineage.checked}`,
        `- Route-sequence mismatches: ${summary.simulator.routeLineage.mismatches}`,
        `- Simulator state sampling: ${summary.protocol.simulatorStateSampling}`,
        `- Margin endpoint: ${summary.protocol.commonMarginDefinition}`,
        "- This is a post-hoc descriptive external-validity comparison, not a confirmatory test.",
        "- The result does not prove production representativeness or a causal adaptive benefit on the measured trace.",
        "");
    return lines.join("\n");
}

async function main() {
    const shouldRun = process.argv.includes("--run");
    const configPath = path.resolve(argValue("config", path.join(ROOT, "configs", "review-e6-simulator-margin-comparison-v1.json")));
    const config = readJson(configPath);
    const runId = String(argValue("run-id", config.outputDefaults.runId));
    const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", config.outputDefaults.folder, runId)));
    console.log("CHARON E6 measured-trace versus simulator margin audit preflight");
    console.log(`  Endpoint:    ${config.commonMargin.definition}; scale=${config.commonMargin.scale}`);
    console.log(`  Thresholds:  ${config.commonMargin.descriptiveThresholds.join(", ")}; primary=${config.commonMargin.primaryCompetitiveThreshold}`);
    console.log("  Measured:    Phase-7 R3; 7,624 records; 48 held-out epochs; three frozen policies");
    console.log("  Simulator:   Phase-11; seeds 7091--7110; 3 schedules x 2 profiles; 20 CHARON actors");
    console.log("  Governance:  descriptive only; no retraining or canonical-result changes");
    console.log(`  Output:      ${outputDir}`);
    const frozen = validateFrozenFiles(config);
    if (!shouldRun) {
        console.log("Preflight passed. No simulator replay or evidence write was performed (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}; use a fresh --run-id`);
    const phase7ConfigPath = path.resolve(ROOT, frozen.measuredConfig.sourcePhase7Config);
    const phase7 = loadExtendedConfig(phase7ConfigPath, "extendsPhase7Config");
    const phase11 = readJson(path.resolve(ROOT, config.simulator.phase11Config));
    const runtime = loadProtocolConfig(path.resolve(ROOT, config.simulator.runtimeConfig), ROOT);
    const v27 = readJson(path.resolve(ROOT, runtime.sourceGateProtocol));
    const causalConfig = readJson(path.resolve(ROOT, config.simulator.causalConfig));
    const measured = await measuredRows(config, frozen, phase7);
    console.log(`  measured common-score rows: ${measured.rows.length}`);
    const simulator = await simulatorRows(config, frozen, phase11, runtime, v27, causalConfig);
    const rows = [...measured.rows, ...simulator.rows];
    const domainMarginSummary = summarizeDomains(rows, config.commonMargin.descriptiveThresholds);
    const competitiveStateSummary = ["measured_trace", "simulator"].map(dataset => summarizeCompetitiveStates(
        rows, dataset, config.commonMargin.primaryReferencePolicy, config.commonMargin.primaryCompetitiveThreshold));
    const summary = {
        protocolVersion: config.protocolVersion,
        runId,
        completedAtUtc: new Date().toISOString(),
        protocol: {
            commonMarginDefinition: config.commonMargin.definition,
            commonMarginScale: config.commonMargin.scale,
            phase7OnlyEndpointPenaltiesExcluded: config.commonMargin.failureAndAvailabilityPenaltiesExcluded,
            descriptiveThresholds: config.commonMargin.descriptiveThresholds,
            primaryCompetitiveThreshold: config.commonMargin.primaryCompetitiveThreshold,
            primaryReferencePolicy: config.commonMargin.primaryReferencePolicy,
            simulatorStateSampling: config.simulator.stateSampling,
            inferentialRole: config.governance.inferentialRole
        },
        measured: { records: measured.records, buckets: measured.buckets, epochs: measured.epochs,
            rows: measured.rows.length },
        simulator: { rows: simulator.rows.length, routeLineage: simulator.routeLineage,
            workloadSeeds: phase11.seedGovernance.evaluationSeeds.length,
            schedules: phase11.evaluation.scheduleFamilies.length,
            profiles: phase11.evaluation.relayProfiles.length,
            charonActors: phase11.seedGovernance.federationSeeds.length },
        domainMarginSummary,
        competitiveStateSummary,
        interpretation: null,
        decision: "E6_MEASURED_VS_SIMULATOR_MARGIN_COMPARISON_COMPLETE_RESULTS_REPORTABLE",
        claimBoundary: config.claimBoundary
    };
    summary.interpretation = resultInterpretation(summary);
    fs.mkdirSync(outputDir, { recursive: true });
    writeCsv(path.join(outputDir, "common-margin-observations.csv"), rows);
    writeCsv(path.join(outputDir, "domain-margin-summary.csv"), domainMarginSummary);
    writeCsv(path.join(outputDir, "competitive-state-summary.csv"), competitiveStateSummary);
    writeAtomic(path.join(outputDir, "summary.json"), summary);
    writeAtomic(path.join(outputDir, "gate.json"), {
        protocolVersion: config.protocolVersion,
        complete: true,
        decision: summary.decision,
        descriptiveOnly: true,
        routeLineageReproduced: simulator.routeLineage.mismatches === 0,
        measuredAndSimulatorUseCommonMautScale: true
    });
    writeAtomic(path.join(outputDir, "REPORT.md"), markdown(summary));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review_e6_measured_vs_simulator_margin",
        seed: "phase7-r3-and-phase11-7091-7110", config: {
            provenance: "FROZEN_PHASE7_AND_PHASE11_COMMON_MARGIN_DIAGNOSTIC",
            protocolVersion: config.protocolVersion, runId, command: process.argv.join(" "),
            configPath: path.relative(ROOT, configPath), configSha256: hashFile(configPath)
        }, files: ["common-margin-observations.csv", "domain-margin-summary.csv",
            "competitive-state-summary.csv", "summary.json", "gate.json", "REPORT.md"] });
    console.log(`E6 cross-domain margin evidence written to ${outputDir}`);
    for (const row of domainMarginSummary) console.log(`  ${row.dataset}/${row.policy}: paired=${row.paired_candidate_states}/${row.total_states} median=${row.median.toFixed(6)} <0.02=${(100 * row.rate_lt_02).toFixed(2)}% <0.05=${(100 * row.rate_lt_05).toFixed(2)}%`);
    for (const row of competitiveStateSummary) console.log(`  ${row.dataset}: competitive=${row.competitiveStates}/${row.referencePairedStates}; divergent competitive=${row.competitiveDivergentStates}`);
    console.log(`  Route lineage: ${simulator.routeLineage.checked} checked; ${simulator.routeLineage.mismatches} mismatch`);
    console.log(`  Decision: ${summary.decision}`);
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
