"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, mean } = require("./lib/scenario1-frozen");
const { buildAuditWorkload, enumerateBoundedSimplex } = require("./lib/scenario1-v2-audit");
const { simulateStaticPreferenceContexts } = require("./lib/v23-feasibility");

const ROOT = path.join(__dirname, "..");
const protocol = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "v23-feasibility-audit.json"), "utf8"));
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "protocol-v2.2-development-candidate.json"), "utf8"));
const seeds = parseSeedList(argValue("evaluation-seeds", protocol.allowedSeeds.join(","))).map(Number);
const transactions = numericArg("transactions", 1000);
const contextNames = String(argValue("contexts", Object.keys(protocol.contexts).join(",")))
    .split(",").map(value => value.trim()).filter(Boolean);
const gridStep = numericArg("grid-step", protocol.weightSpace.gridStep);
const runId = String(argValue("run-id", "v23-preference-regime-ceiling-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "v23-feasibility", runId)));
const shouldRun = process.argv.includes("--run");
const resume = process.argv.includes("--resume");

function csvEscape(value) {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(key => csvEscape(row[key])).join(","))].join("\n") + "\n");
}
function weightKey(weights) { return weights.map(value => Number(value).toFixed(12)).join("|"); }
function weightsFromRow(row) { return [row.w_security, row.w_latency, row.w_cost, row.w_load, row.w_reliability]; }
function distance(left, right) { return Math.sqrt(left.reduce((sum, value, index) => sum + (value - right[index]) ** 2, 0)); }

function validate() {
    if (!Number.isInteger(transactions) || transactions <= 0) throw new RangeError("--transactions must be positive");
    if (seeds.some(seed => !protocol.allowedSeeds.includes(seed))) {
        throw new Error("V2.3 feasibility audit permits only development seeds 21--40; validation 61--80 and final 41--60 are blocked");
    }
    for (const name of contextNames) if (!protocol.contexts[name]) throw new RangeError(`Unknown preference context ${name}`);
}

async function main() {
    validate();
    const grid = enumerateBoundedSimplex({
        min: protocol.weightSpace.min, max: protocol.weightSpace.max,
        total: protocol.weightSpace.total, step: gridStep,
    });
    const acheron = config.baselines.acheronWeights;
    const candidates = [...grid];
    if (!candidates.some(weights => weightKey(weights) === weightKey(acheron))) candidates.push([...acheron]);
    if (candidates.length > protocol.weightSpace.maximumCandidates) throw new Error("Candidate ceiling exceeds fail-closed limit");

    console.log("CHARON V2.3 contextual-preference ceiling preflight");
    console.log(`  Seeds:       ${seeds.join(",")}`);
    console.log(`  Contexts:    ${contextNames.join(",")}`);
    console.log(`  Workload:    ${transactions} nominal requests/context/seed`);
    console.log(`  Grid:        step=${gridStep}, ${candidates.length} candidate vectors`);
    console.log(`  Routing simulations: ${(seeds.length * candidates.length).toLocaleString("en-US")} (each scored under ${contextNames.length} contexts)`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  development seeds 21--40 only; validation 61--80 and final 41--60 untouched");
    if (!shouldRun) { console.log("Preflight passed. No audit was run (add --run)."); return; }
    const checkpointFile = path.join(outputDir, "candidate-checkpoint.jsonl");
    const checkpointMetaFile = path.join(outputDir, "checkpoint-meta.json");
    const checkpointMeta = { schemaVersion: 1, seeds, transactions, contextNames, gridStep, candidates: candidates.length };
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite ${outputDir}; add --resume only for a matching incomplete checkpoint`);
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
    if (resume) {
        if (fs.existsSync(path.join(outputDir, "audit.json"))) throw new Error(`Audit is already complete at ${outputDir}`);
        if (!fs.existsSync(checkpointMetaFile) || !fs.existsSync(checkpointFile)) throw new Error(`No resumable checkpoint exists at ${outputDir}`);
        const existingMeta = JSON.parse(fs.readFileSync(checkpointMetaFile, "utf8").replace(/^\uFEFF/, ""));
        if (JSON.stringify(existingMeta) !== JSON.stringify(checkpointMeta)) throw new Error("Checkpoint arguments do not match this invocation");
    } else {
        fs.writeFileSync(checkpointMetaFile, JSON.stringify(checkpointMeta, null, 2));
        fs.writeFileSync(checkpointFile, "");
    }

    const seedRows = []; const summaryRows = []; const global = new Map(); const outcomesByCell = new Map();
    const registerSeedRow = row => {
        seedRows.push(row);
        const outcomeKey = `${row.context}|${row.candidate_id}`;
        const outcomes = outcomesByCell.get(outcomeKey) ?? [];
        outcomes.push({
            meanReward: row.mean_reward, failedRequestRate: row.failed_request_rate,
            p95E2eLatencyMs: row.p95_e2e_ms, meanCostGwei: row.mean_cost_gwei,
            relayChurnRate: row.relay_churn_rate,
        });
        outcomesByCell.set(outcomeKey, outcomes);
    };
    const completedCandidates = new Set();
    if (resume) {
        for (const line of fs.readFileSync(checkpointFile, "utf8").split(/\r?\n/).filter(Boolean)) {
            const checkpoint = JSON.parse(line);
            if (completedCandidates.has(checkpoint.candidateId)) throw new Error(`Duplicate checkpoint candidate ${checkpoint.candidateId}`);
            completedCandidates.add(checkpoint.candidateId);
            for (const row of checkpoint.rows) registerSeedRow(row);
        }
        console.log(`  Resume:      ${completedCandidates.size}/${candidates.length} candidate(s) checkpointed`);
    }
    const workloads = seeds.map(seed => ({ seed, workload: buildAuditWorkload(config, seed, transactions, "nominal") }));
    const evaluationByContext = Object.fromEntries(contextNames.map(name => [name, protocol.contexts[name].evaluationUtilityWeights]));
    const startedAt = Date.now(); let completedThisRun = 0;
    for (let candidateId = 0; candidateId < candidates.length; candidateId++) {
        if (completedCandidates.has(candidateId)) continue;
        const weights = candidates[candidateId];
        const candidateRows = [];
        for (const { seed, workload } of workloads) {
            const results = simulateStaticPreferenceContexts(workload, weights, evaluationByContext, config);
            for (const contextName of contextNames) {
                const result = results[contextName];
                const row = {
                    context: contextName, candidate_id: candidateId,
                    is_tuned_acheron: Number(weightKey(weights) === weightKey(acheron)), seed,
                    w_security: weights[0], w_latency: weights[1], w_cost: weights[2], w_load: weights[3], w_reliability: weights[4],
                    mean_reward: result.meanReward, failed_request_rate: result.failedRequestRate,
                    p95_e2e_ms: result.p95E2eLatencyMs, mean_cost_gwei: result.meanCostGwei,
                    relay_churn_rate: result.relayChurnRate,
                };
                candidateRows.push(row); registerSeedRow(row);
            }
        }
        fs.appendFileSync(checkpointFile, JSON.stringify({ candidateId, rows: candidateRows }) + "\n");
        completedCandidates.add(candidateId); completedThisRun++;
        if (completedThisRun === 1 || completedThisRun % 10 === 0 || completedCandidates.size === candidates.length) {
            const elapsedSeconds = (Date.now() - startedAt) / 1000;
            const rate = completedThisRun / Math.max(elapsedSeconds, 1e-9);
            const remaining = candidates.length - completedCandidates.size;
            const etaMinutes = remaining / Math.max(rate, 1e-9) / 60;
            console.log(`  Progress:    ${completedCandidates.size}/${candidates.length} candidates; elapsed=${(elapsedSeconds / 60).toFixed(1)}m; ETA=${etaMinutes.toFixed(1)}m`);
        }
    }
    for (const contextName of contextNames) {
        for (let candidateId = 0; candidateId < candidates.length; candidateId++) {
            const weights = candidates[candidateId];
            const outcomes = outcomesByCell.get(`${contextName}|${candidateId}`);
            const row = {
                context: contextName, candidate_id: candidateId,
                is_tuned_acheron: Number(weightKey(weights) === weightKey(acheron)),
                w_security: weights[0], w_latency: weights[1], w_cost: weights[2], w_load: weights[3], w_reliability: weights[4],
                n_seeds: seeds.length,
                mean_reward: mean(outcomes.map(item => item.meanReward)),
                mean_failed_request_rate: mean(outcomes.map(item => item.failedRequestRate)),
                mean_p95_e2e_ms: mean(outcomes.map(item => item.p95E2eLatencyMs)),
                mean_cost_gwei: mean(outcomes.map(item => item.meanCostGwei)),
                mean_relay_churn_rate: mean(outcomes.map(item => item.relayChurnRate)),
            };
            summaryRows.push(row);
            const aggregate = global.get(weightKey(weights)) ?? { weights, candidateId, rewards: [] };
            aggregate.rewards.push(row.mean_reward); global.set(weightKey(weights), aggregate);
        }
        const rows = summaryRows.filter(row => row.context === contextName);
        const best = [...rows].sort((a, b) => b.mean_reward - a.mean_reward || a.candidate_id - b.candidate_id)[0];
        console.log(`  ${contextName}: best=${best.mean_reward.toFixed(6)} weights=[${weightsFromRow(best).join(",")}]`);
    }

    const globalRows = [...global.values()].map(entry => ({
        candidate_id: entry.candidateId,
        is_tuned_acheron: Number(weightKey(entry.weights) === weightKey(acheron)),
        w_security: entry.weights[0], w_latency: entry.weights[1], w_cost: entry.weights[2], w_load: entry.weights[3], w_reliability: entry.weights[4],
        contexts: entry.rewards.length, mean_reward_across_contexts: mean(entry.rewards),
    })).sort((a, b) => b.mean_reward_across_contexts - a.mean_reward_across_contexts || a.candidate_id - b.candidate_id);
    const contextBest = contextNames.map(contextName => {
        const rows = summaryRows.filter(row => row.context === contextName);
        const best = [...rows].sort((a, b) => b.mean_reward - a.mean_reward || a.candidate_id - b.candidate_id)[0];
        const baseline = rows.find(row => row.is_tuned_acheron === 1);
        return { context: contextName, evaluationUtilityWeights: protocol.contexts[contextName].evaluationUtilityWeights,
            best, tunedAcheron: baseline, headroomOverTunedAcheron: best.mean_reward - baseline.mean_reward };
    });
    const pairwiseDistances = [];
    for (let left = 0; left < contextBest.length; left++) for (let right = left + 1; right < contextBest.length; right++) {
        pairwiseDistances.push({ left: contextBest[left].context, right: contextBest[right].context,
            l2Distance: distance(weightsFromRow(contextBest[left].best), weightsFromRow(contextBest[right].best)) });
    }
    const globalBest = globalRows[0]; const globalAcheron = globalRows.find(row => row.is_tuned_acheron === 1);
    const audit = {
        schemaVersion: 1, status: "selected-development-ceiling-not-confirmatory-evidence",
        seeds, transactions, contexts: contextNames, contextProvenance: protocol.contextProvenance,
        candidates: candidates.length, gridStep, tunedAcheronWeights: acheron,
        bestFixedCompromise: globalBest, tunedAcheronAcrossContexts: globalAcheron,
        globalHeadroomOverTunedAcheron: globalBest.mean_reward_across_contexts - globalAcheron.mean_reward_across_contexts,
        contextBest, pairwiseDistances, practicalEffectThreshold: protocol.practicalEffect.minimumMeanRewardGain,
        reservedValidationSeedsUntouched: true, finalSeedsUntouched: true,
    };
    writeCsv(path.join(outputDir, "preference_candidate_seed.csv"), seedRows);
    writeCsv(path.join(outputDir, "preference_context_summary.csv"), summaryRows);
    writeCsv(path.join(outputDir, "preference_global_summary.csv"), globalRows);
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(audit, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v23_contextual_preference_ceiling", seed: seeds.join("-"),
        config: { runId, seeds, transactions, contextNames, gridStep, candidates: candidates.length,
            status: audit.status, reservedValidationSeedsUntouched: true, finalSeedsUntouched: true },
        files: ["preference_candidate_seed.csv", "preference_context_summary.csv", "preference_global_summary.csv", "audit.json"] });
    console.log(`Preference-ceiling evidence written to ${outputDir}`);
    console.log(`  Global headroom over tuned ACHERON: ${audit.globalHeadroomOverTunedAcheron.toFixed(6)}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
