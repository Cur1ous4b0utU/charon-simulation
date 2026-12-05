"use strict";

const fs = require("fs");
const path = require("path");
const {
    sha256, aggregateBuckets, fitCalibration, scoreTelemetry, weightedUtility, updateEwma
} = require("./lib/external-trace-replay");
const { parseCsv, summarizeMargins, buildCompetitiveWindows } = require("./lib/measured-trace-competitiveness");
const { argValue, writeRunManifest } = require("./lib/experiment");

const ROOT = path.join(__dirname, "..");
const shouldRun = process.argv.includes("--run");

function deepMerge(base, overlay) {
    if (Array.isArray(overlay) || overlay === null || typeof overlay !== "object") return overlay;
    const result = { ...(base ?? {}) };
    for (const [key, value] of Object.entries(overlay)) result[key] = value && typeof value === "object" && !Array.isArray(value)
        ? deepMerge(result[key], value) : value;
    return result;
}

function loadExtendedConfig(file, extendsKey) {
    const overlay = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!overlay[extendsKey]) return overlay;
    return deepMerge(loadExtendedConfig(path.resolve(ROOT, overlay[extendsKey]), extendsKey), overlay);
}

function writeAtomic(file, value) {
    const temp = `${file}.tmp-${process.pid}`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n");
    fs.renameSync(temp, file);
}

function csv(file, rows) {
    if (!rows.length) return writeAtomic(file, "");
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const rendered = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(rendered) ? `"${rendered.replace(/"/g, '""')}"` : rendered;
    };
    writeAtomic(file, [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))].join("\n") + "\n");
}

function prepareEpochs(buckets, phase7) {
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
                    bucket_start_utc: time, calendar_day: time.slice(0, 10), current, prior });
            }
            for (const row of current) ewma.set(row.provider_id,
                updateEwma(ewma.get(row.provider_id), row, phase7.alignment.ewmaAlpha));
        }
    }
    return epochs.sort((a, b) => a.bucket_start_utc.localeCompare(b.bucket_start_utc) || a.path_id.localeCompare(b.path_id));
}

function scoreCandidates(epoch, calibration, weights, phase7) {
    return ["hyperlane", "layerzero"].map(providerId => {
        const telemetry = epoch.prior.get(providerId);
        const predictedScore = scoreTelemetry(telemetry, calibration, epoch.path_id, phase7.traceObjective.securityScore);
        return { provider_id: providerId, score: weightedUtility(predictedScore, weights, phase7.traceObjective) };
    }).sort((a, b) => b.score - a.score || a.provider_id.localeCompare(b.provider_id));
}

function hashFile(file) {
    return sha256(fs.readFileSync(file));
}

function validateSources(config, replayDir, traceDir) {
    for (const [name, expected] of Object.entries(config.sourceFilesSha256)) {
        const file = name === "canonical-records.jsonl" ? path.join(traceDir, name) : path.join(replayDir, name);
        if (!fs.existsSync(file)) throw new Error(`Missing frozen E6 source: ${file}`);
        const observed = hashFile(file);
        if (observed !== expected) throw new Error(`Frozen E6 source changed: ${name}; expected=${expected}; observed=${observed}`);
    }
    const gate = JSON.parse(fs.readFileSync(path.join(replayDir, "gate.json"), "utf8"));
    const summary = JSON.parse(fs.readFileSync(path.join(replayDir, "summary.json"), "utf8"));
    if (gate.complete !== true || gate.decision !== "PHASE7_R3_EXTERNAL_TRACE_REPLAY_COMPLETE_RESULTS_REPORTABLE") {
        throw new Error("Phase-7 R3 replay is not complete and reportable");
    }
    if (summary.eligibleHeldoutEpochs !== 48 || summary.records !== 7624 || summary.paths !== 6) {
        throw new Error("Phase-7 R3 evidence dimensions changed");
    }
    return { gate, summary };
}

function parseWeights(text, rowLabel) {
    const weights = JSON.parse(text);
    if (!Array.isArray(weights) || weights.length !== 5 || !weights.every(Number.isFinite)
        || Math.abs(weights.reduce((sum, value) => sum + value, 0) - 100) > 1e-8) {
        throw new Error(`Invalid weights_after for ${rowLabel}`);
    }
    return weights;
}

function analysisRows(decisions, epochMap, calibration, phase7, config) {
    const rows = [];
    let providerMismatches = 0;
    let utilityMismatches = 0;
    let maximumUtilityDelta = 0;
    for (const decision of decisions) {
        const epoch = epochMap.get(decision.epoch_id);
        if (!epoch) throw new Error(`Missing measured epoch ${decision.epoch_id}`);
        const weights = parseWeights(decision.weights_after, `${decision.policy}/${decision.actor_seed || "none"}/${decision.epoch_id}`);
        const ranked = scoreCandidates(epoch, calibration, weights, phase7);
        const utilityDelta = Math.abs(ranked[0].score - Number(decision.predicted_utility));
        maximumUtilityDelta = Math.max(maximumUtilityDelta, utilityDelta);
        if (ranked[0].provider_id !== decision.selected_provider) providerMismatches++;
        if (utilityDelta > config.analysis.utilityReproductionTolerance) utilityMismatches++;
        const margin = ranked[0].score - ranked[1].score;
        const row = {
            policy: decision.policy,
            actor_seed: decision.actor_seed ? Number(decision.actor_seed) : null,
            epoch_id: decision.epoch_id,
            calendar_day: decision.calendar_day,
            path_id: decision.path_id,
            bucket_start_utc: decision.bucket_start_utc,
            weights_after: weights,
            top1_provider: ranked[0].provider_id,
            top1_score: ranked[0].score,
            top2_provider: ranked[1].provider_id,
            top2_score: ranked[1].score,
            score_margin: margin
        };
        for (const threshold of config.analysis.descriptiveThresholds) {
            const suffix = String(threshold).replace(/^0\./, "").padEnd(2, "0");
            row[`margin_lt_${suffix}`] = margin < threshold;
        }
        rows.push(row);
    }
    if (config.analysis.requireEveryRecomputedTop1ToMatchPhase7 && providerMismatches !== 0) {
        throw new Error(`E6 provider lineage mismatch: ${providerMismatches} recomputed top-1 choices differ from Phase 7`);
    }
    if (config.analysis.requireEveryRecomputedUtilityToMatchPhase7 && utilityMismatches !== 0) {
        throw new Error(`E6 utility lineage mismatch: ${utilityMismatches} rows exceed tolerance ${config.analysis.utilityReproductionTolerance}`);
    }
    return { rows, providerMismatches, utilityMismatches, maximumUtilityDelta };
}

function summarizeByPolicy(rows, thresholds) {
    return [...new Set(rows.map(row => row.policy))].map(policy => {
        const subset = rows.filter(row => row.policy === policy);
        return { policy, actor_count: new Set(subset.map(row => row.actor_seed).filter(Number.isFinite)).size || 1,
            unique_epochs: new Set(subset.map(row => row.epoch_id)).size,
            ...summarizeMargins(subset, thresholds) };
    });
}

function summarizeByPath(rows, thresholds) {
    const keys = [...new Set(rows.map(row => `${row.policy}|${row.path_id}`))];
    return keys.map(key => {
        const [policy, pathId] = key.split("|");
        const subset = rows.filter(row => row.policy === policy && row.path_id === pathId);
        return { policy, path_id: pathId, ...summarizeMargins(subset, thresholds) };
    });
}

function markdownReport(summary, sourcePaths) {
    const number = value => Number(value).toFixed(6);
    const percent = value => `${(100 * Number(value)).toFixed(2)}%`;
    const policies = Object.fromEntries(summary.policyMarginSummary.map(row => [row.policy, row]));
    const label = name => ({ strongest_static: "Refined static", charon: "CHARON", objective_matched_causal: "Objective-matched causal" }[name] ?? name);
    const lines = [
        "# E6 measured-trace competitiveness diagnostic",
        "",
        "## Scope",
        "",
        "This is a post-hoc descriptive diagnostic over the frozen Phase-7 temporal replay. It does not retrain a controller, rerun federation, send testnet transactions, or change a canonical statistical result.",
        "",
        `- Measured records: ${summary.source.records.toLocaleString("en-US")}`,
        `- Held-out eligible epochs: ${summary.source.eligibleHeldoutEpochs}`,
        `- Paths: ${summary.source.paths}`,
        `- Candidate providers per epoch: 2 (Hyperlane and LayerZero)`,
        `- Margin: selection-time MAUT(top-1) minus MAUT(top-2), computed from causal telemetry through t-1`,
        `- Primary competitive-window threshold: margin < ${summary.protocol.primaryCompetitiveThreshold}`,
        "",
        "## Margin distribution",
        "",
        "| Policy | Decisions | P25 | Median | P75 | P95 | <0.01 | <0.02 | <0.05 |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|"
    ];
    for (const name of ["strongest_static", "charon", "objective_matched_causal"]) {
        const row = policies[name];
        lines.push(`| ${label(name)} | ${row.observations} | ${number(row.p25)} | ${number(row.median)} | ${number(row.p75)} | ${number(row.p95)} | ${percent(row.rate_lt_01)} | ${percent(row.rate_lt_02)} | ${percent(row.rate_lt_05)} |`);
    }
    lines.push("", "## Competitive windows", "",
        `Using the single frozen refined-static reference series, ${summary.competitiveWindows.primaryCompetitiveEpochs}/${summary.competitiveWindows.totalEpochs} epochs (${percent(summary.competitiveWindows.primaryCompetitiveRate)}) have margin < ${summary.protocol.primaryCompetitiveThreshold}.`,
        `${summary.competitiveWindows.divergentPrimaryCompetitiveEpochs} of those windows produce a provider-choice difference across the evaluated policies/actors.`,
        "",
        "## Provenance checks", "",
        `- Recomputed provider mismatches: ${summary.reproduction.providerMismatches}`,
        `- Recomputed predicted-utility mismatches: ${summary.reproduction.utilityMismatches}`,
        `- Maximum absolute predicted-utility difference: ${summary.reproduction.maximumUtilityDelta}`,
        "",
        "## Interpretation", "",
        summary.interpretation,
        "",
        "The result supports only a descriptive statement about this two-provider, six-path, two-day held-out measured replay. It does not establish prospective production switching or causal performance benefit.",
        "",
        "## Evidence", "",
        `- Source Phase-7 decisions: \`${sourcePaths.decisions}\``,
        `- Row-level score margins: \`score-margins.csv\``,
        `- Policy summary: \`policy-margin-summary.csv\``,
        `- Path summary: \`path-margin-summary.csv\``,
        `- Competitive windows: \`competitive-windows.csv\``,
        `- Machine-readable summary: \`summary.json\``
    );
    return lines.join("\n") + "\n";
}

function main() {
    const configPath = path.resolve(argValue("config", path.join(ROOT, "configs", "review-e6-measured-trace-competitiveness-v1.json")));
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const phase7Path = path.resolve(ROOT, config.sourcePhase7Config);
    const phase7 = loadExtendedConfig(phase7Path, "extendsPhase7Config");
    const replayDir = path.resolve(ROOT, config.sourceReplayDirectory);
    const traceDir = path.resolve(ROOT, config.sourceTraceDirectory);
    const runId = String(argValue("run-id", config.outputDefaults.runId));
    const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", config.outputDefaults.folder, runId)));
    console.log(`CHARON E6 measured-trace competitiveness diagnostic preflight`);
    console.log(`  Source:      ${replayDir}`);
    console.log(`  Trace:       ${traceDir}`);
    console.log(`  Policies:    ${config.analysis.policies.join(", ")}`);
    console.log(`  Thresholds:  ${config.analysis.descriptiveThresholds.join(", ")}; primary=${config.analysis.primaryCompetitiveThreshold}`);
    console.log(`  Governance:  descriptive only; no retraining, federation, testnet, or canonical-result change`);
    console.log(`  Output:      ${outputDir}`);
    const sources = validateSources(config, replayDir, traceDir);
    const decisionsText = fs.readFileSync(path.join(replayDir, "policy-decisions.csv"), "utf8");
    const decisions = parseCsv(decisionsText).filter(row => row.condition === config.analysis.condition
        && config.analysis.policies.includes(row.policy));
    const recordsText = fs.readFileSync(path.join(traceDir, "canonical-records.jsonl"), "utf8");
    const records = recordsText.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    const buckets = aggregateBuckets(records, phase7);
    const calibration = fitCalibration(buckets, phase7);
    const epochs = prepareEpochs(buckets, phase7);
    const epochMap = new Map(epochs.map(epoch => [epoch.epoch_id, epoch]));
    console.log(`  Inputs:      ${records.length} records; ${epochs.length} held-out epochs; ${decisions.length} clean decisions`);
    if (!shouldRun) {
        console.log("Preflight passed. No diagnostic evidence was written (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}; use a fresh --run-id`);
    const analysis = analysisRows(decisions, epochMap, calibration, phase7, config);
    const policyMarginSummary = summarizeByPolicy(analysis.rows, config.analysis.descriptiveThresholds);
    const pathMarginSummary = summarizeByPath(analysis.rows, config.analysis.descriptiveThresholds);
    const windows = buildCompetitiveWindows(analysis.rows, config.analysis.primaryWindowReference,
        config.analysis.primaryCompetitiveThreshold);
    const primaryWindows = windows.filter(row => row.primary_competitive);
    const divergentPrimary = primaryWindows.filter(row => row.provider_choice_divergence);
    const primaryRate = primaryWindows.length / windows.length;
    let conclusion;
    let interpretation;
    if (primaryWindows.length === 0) {
        conclusion = "NO_PRIMARY_COMPETITIVE_WINDOWS_ON_FROZEN_MEASURED_TRACE";
        interpretation = "The frozen refined-static reference never places the two measured providers within the primary 0.02 score margin. The clean no-switch result is therefore consistent with candidate separation on this trace rather than evidence that adaptation was exercised.";
    } else if (divergentPrimary.length === 0) {
        conclusion = "COMPETITIVE_WINDOWS_OBSERVED_WITHOUT_POLICY_DIVERGENCE";
        interpretation = "Some measured epochs place the two candidates within the primary score margin, but the frozen policies still select the same provider in those windows. This characterizes a limited measured opportunity for adaptive switching without demonstrating a switching benefit.";
    } else {
        conclusion = "COMPETITIVE_WINDOWS_REVEAL_POLICY_DIVERGENCE";
        interpretation = "The frozen measured trace contains close-score epochs in which at least one evaluated policy or actor selects a different provider. These windows may be reported descriptively, without a causal performance claim.";
    }
    const summary = {
        protocolVersion: config.protocolVersion,
        runId,
        completedAtUtc: new Date().toISOString(),
        protocol: {
            marginDefinition: config.analysis.marginDefinition,
            descriptiveThresholds: config.analysis.descriptiveThresholds,
            primaryCompetitiveThreshold: config.analysis.primaryCompetitiveThreshold,
            primaryWindowReference: config.analysis.primaryWindowReference,
            inferentialRole: config.governance.inferentialRole
        },
        source: {
            records: records.length,
            buckets: buckets.length,
            eligibleHeldoutEpochs: epochs.length,
            heldoutDays: sources.summary.heldoutDays,
            paths: sources.summary.paths,
            cleanDecisionRows: decisions.length,
            sourceFilesSha256: config.sourceFilesSha256
        },
        reproduction: {
            providerMismatches: analysis.providerMismatches,
            utilityMismatches: analysis.utilityMismatches,
            tolerance: config.analysis.utilityReproductionTolerance,
            maximumUtilityDelta: analysis.maximumUtilityDelta
        },
        policyMarginSummary,
        pathMarginSummary,
        competitiveWindows: {
            totalEpochs: windows.length,
            primaryCompetitiveEpochs: primaryWindows.length,
            primaryCompetitiveRate: primaryRate,
            divergentPrimaryCompetitiveEpochs: divergentPrimary.length,
            anyPolicyDivergentEpochs: windows.filter(row => row.provider_choice_divergence).length
        },
        conclusion,
        interpretation,
        claimBoundary: config.claimBoundary
    };
    fs.mkdirSync(outputDir, { recursive: true });
    csv(path.join(outputDir, "score-margins.csv"), analysis.rows);
    csv(path.join(outputDir, "policy-margin-summary.csv"), policyMarginSummary);
    csv(path.join(outputDir, "path-margin-summary.csv"), pathMarginSummary);
    csv(path.join(outputDir, "competitive-windows.csv"), windows);
    writeAtomic(path.join(outputDir, "summary.json"), summary);
    writeAtomic(path.join(outputDir, "gate.json"), {
        protocolVersion: config.protocolVersion,
        decision: "E6_MEASURED_TRACE_COMPETITIVENESS_DIAGNOSTIC_COMPLETE",
        complete: true,
        descriptiveOnly: true,
        sourcePhase7Reproduced: analysis.providerMismatches === 0 && analysis.utilityMismatches === 0,
        conclusion
    });
    writeAtomic(path.join(outputDir, "REPORT.md"), markdownReport(summary, {
        decisions: path.relative(ROOT, path.join(replayDir, "policy-decisions.csv")).replace(/\\/g, "/")
    }));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review_e6_measured_trace_competitiveness",
        seed: "frozen-phase7-r3-decisions", config: {
            provenance: "FROZEN_PHASE7_R3_MEASURED_TRACE_DIAGNOSTIC",
            protocolVersion: config.protocolVersion,
            runId,
            command: process.argv.join(" "),
            configPath: path.relative(ROOT, configPath),
            configSha256: sha256(JSON.stringify(config))
        }, files: ["score-margins.csv", "policy-margin-summary.csv", "path-margin-summary.csv",
            "competitive-windows.csv", "summary.json", "gate.json", "REPORT.md"] });
    console.log(`E6 measured-trace competitiveness evidence written to ${outputDir}`);
    for (const row of policyMarginSummary) console.log(`  ${row.policy}: median=${row.median.toFixed(6)} P25=${row.p25.toFixed(6)} P75=${row.p75.toFixed(6)} P95=${row.p95.toFixed(6)} <0.02=${(100 * row.rate_lt_02).toFixed(2)}%`);
    console.log(`  Primary competitive windows: ${primaryWindows.length}/${windows.length}; divergent=${divergentPrimary.length}`);
    console.log(`  Reproduction: provider mismatch=${analysis.providerMismatches}; utility mismatch=${analysis.utilityMismatches}; max delta=${analysis.maximumUtilityDelta}`);
    console.log(`  Conclusion: ${conclusion}`);
    console.log(`  Decision: E6_MEASURED_TRACE_COMPETITIVENESS_DIAGNOSTIC_COMPLETE`);
}

try { main(); } catch (error) { console.error(error.stack || error); process.exitCode = 1; }
