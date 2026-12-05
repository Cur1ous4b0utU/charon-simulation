"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, mean } = require("./lib/scenario1-frozen");
const { buildAuditWorkload } = require("./lib/scenario1-v2-audit");
const { simulateWeightSchedule, summarize, projectBoundedSimplex } = require("./lib/v23-feasibility");

const ROOT = path.join(__dirname, "..");
const protocol = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "v23-feasibility-audit.json"), "utf8"));
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "protocol-v2.2-development-candidate.json"), "utf8"));
const seeds = parseSeedList(argValue("evaluation-seeds", protocol.allowedSeeds.join(","))).map(Number);
const transactions = numericArg("transactions", 1000);
const emergencyContexts = String(argValue("contexts", Object.keys(protocol.contexts).filter(name => name !== "nominal").join(",")))
    .split(",").map(value => value.trim()).filter(Boolean);
const sourceDir = path.resolve(argValue("preference-audit-dir", path.join(ROOT, "evidence", "v23-feasibility", "v23-preference-regime-ceiling-canonical-01")));
const runId = String(argValue("run-id", "v23-preference-simple-switch-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "v23-feasibility", runId)));
const shouldRun = process.argv.includes("--run");

function csvEscape(value) { const text = String(value ?? ""); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; }
function writeCsv(file, rows) {
    if (!rows.length) throw new Error(`Cannot write empty CSV ${file}`);
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(key => csvEscape(row[key])).join(","))].join("\n") + "\n");
}
function rowWeights(row) { return [row.w_security, row.w_latency, row.w_cost, row.w_load, row.w_reliability]; }
function selectedWeights(audit, context) {
    const entry = audit.contextBest.find(item => item.context === context);
    if (!entry) throw new Error(`Preference audit has no selected vector for ${context}`);
    return rowWeights(entry.best);
}

function validate() {
    if (!Number.isInteger(transactions) || transactions < 2) throw new RangeError("--transactions must be at least 2");
    if (seeds.some(seed => !protocol.allowedSeeds.includes(seed))) {
        throw new Error("Simple-switch audit permits only development seeds 21--40; validation 61--80 and final 41--60 are blocked");
    }
    for (const name of emergencyContexts) if (name === "nominal" || !protocol.contexts[name]) throw new RangeError(`Invalid emergency context ${name}`);
}

async function main() {
    validate();
    const sourceFile = path.join(sourceDir, "audit.json");
    if (!fs.existsSync(sourceFile)) throw new Error(`Missing preference ceiling audit ${sourceFile}`);
    const preferenceAudit = JSON.parse(fs.readFileSync(sourceFile, "utf8").replace(/^\uFEFF/, ""));
    if (preferenceAudit.seeds.join(",") !== seeds.join(",")) throw new Error("Switch seeds must match the selected preference-ceiling seeds");
    const nominalWeights = selectedWeights(preferenceAudit, "nominal");
    const compromiseWeights = rowWeights(preferenceAudit.bestFixedCompromise);
    const nominalEvaluation = protocol.contexts.nominal.evaluationUtilityWeights;
    const splitIndex = Math.floor(transactions * protocol.switching.shiftFraction);
    const delay = protocol.switching.activationDelayRequests;

    console.log("CHARON V2.3 simple preference-switch preflight");
    console.log(`  Source:      ${sourceFile}`);
    console.log(`  Seeds:       ${seeds.join(",")}`);
    console.log(`  Contexts:    ${emergencyContexts.join(",")}`);
    console.log(`  Shift:       request index ${splitIndex}; causal activation delay=${delay}`);
    console.log(`  Workload:    ${transactions} nominal network requests/context/seed`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  selected development diagnostic; validation 61--80 and final 41--60 untouched");
    if (!shouldRun) { console.log("Preflight passed. No audit was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const seedRows = [];
    for (const context of emergencyContexts) {
        const emergencyWeights = selectedWeights(preferenceAudit, context);
        const emergencyEvaluation = protocol.contexts[context].evaluationUtilityWeights;
        const projected = projectBoundedSimplex(emergencyEvaluation, protocol.weightSpace.min, protocol.weightSpace.max, protocol.weightSpace.total);
        const policies = [
            { name: "fixed_compromise", at: () => compromiseWeights },
            { name: "fixed_nominal_best", at: () => nominalWeights },
            { name: "projected_context_direct", at: index => index >= splitIndex ? projected : nominalWeights },
            { name: "causal_selected_switch", at: index => index >= splitIndex + delay ? emergencyWeights : nominalWeights },
            { name: "immediate_selected_switch_ceiling", at: index => index >= splitIndex ? emergencyWeights : nominalWeights },
        ];
        for (const seed of seeds) {
            const workload = buildAuditWorkload(config, seed, transactions, "nominal");
            const evaluationAt = index => index >= splitIndex ? emergencyEvaluation : nominalEvaluation;
            for (const policy of policies) {
                const result = simulateWeightSchedule({ workload, config, routingWeightsAt: policy.at, evaluationWeightsAt: evaluationAt });
                const post = summarize(result.trace.slice(splitIndex));
                seedRows.push({
                    context, policy: policy.name, seed, split_index: splitIndex, activation_delay_requests: delay,
                    mean_reward: result.meanReward, post_mean_reward: post.meanReward,
                    post_failed_request_rate: post.failedRequestRate, post_p95_e2e_ms: post.p95E2eLatencyMs,
                    post_mean_cost_gwei: post.meanCostGwei, post_relay_churn_rate: post.relayChurnRate,
                });
            }
        }
        console.log(`  ${context}: complete`);
    }

    const summaryRows = [];
    for (const context of emergencyContexts) {
        for (const policy of [...new Set(seedRows.filter(row => row.context === context).map(row => row.policy))]) {
            const rows = seedRows.filter(row => row.context === context && row.policy === policy);
            summaryRows.push({
                context, policy, n_seeds: rows.length,
                mean_reward: mean(rows.map(row => row.mean_reward)),
                post_mean_reward: mean(rows.map(row => row.post_mean_reward)),
                post_failed_request_rate: mean(rows.map(row => row.post_failed_request_rate)),
                post_p95_e2e_ms: mean(rows.map(row => row.post_p95_e2e_ms)),
                post_mean_cost_gwei: mean(rows.map(row => row.post_mean_cost_gwei)),
                post_relay_churn_rate: mean(rows.map(row => row.post_relay_churn_rate)),
            });
        }
    }
    const decisions = emergencyContexts.map(context => {
        const get = policy => summaryRows.find(row => row.context === context && row.policy === policy);
        const fixed = get("fixed_compromise"); const causal = get("causal_selected_switch");
        const immediate = get("immediate_selected_switch_ceiling"); const direct = get("projected_context_direct");
        const causalGain = causal.post_mean_reward - fixed.post_mean_reward;
        const immediateGain = immediate.post_mean_reward - fixed.post_mean_reward;
        const capture = immediateGain > 1e-12 ? causalGain / immediateGain : null;
        const failureReductionPp = 100 * (fixed.post_failed_request_rate - causal.post_failed_request_rate);
        const latencyReductionFraction = fixed.post_p95_e2e_ms > 0 ? (fixed.post_p95_e2e_ms - causal.post_p95_e2e_ms) / fixed.post_p95_e2e_ms : null;
        const costIncreaseFraction = fixed.post_mean_cost_gwei > 0 ? (causal.post_mean_cost_gwei - fixed.post_mean_cost_gwei) / fixed.post_mean_cost_gwei : null;
        return {
            context, fixedCompromise: fixed, projectedDirect: direct, causalSelectedSwitch: causal, immediateSelectedSwitchCeiling: immediate,
            causalPostRewardGainOverFixedCompromise: causalGain,
            immediatePostRewardGainOverFixedCompromise: immediateGain,
            causalCaptureRatio: capture,
            causalPassesRewardGate: causalGain >= protocol.practicalEffect.minimumMeanRewardGain,
            causalPassesSecondaryGate: failureReductionPp >= protocol.practicalEffect.minimumFailureExposureReductionPercentagePoints
                || (latencyReductionFraction >= protocol.practicalEffect.minimumP95LatencyReductionFraction
                    && costIncreaseFraction <= protocol.practicalEffect.maximumCostIncreaseFraction),
            failureExposureReductionPercentagePoints: failureReductionPp,
            p95LatencyReductionFraction: latencyReductionFraction,
            costIncreaseFraction,
            simpleRuleMakesDqnRedundant: capture !== null && capture >= protocol.switching.simpleSwitchOracleCaptureThreshold,
        };
    });
    const audit = {
        schemaVersion: 1, status: "selection-biased-development-switch-diagnostic",
        sourcePreferenceAudit: sourceFile, seeds, transactions, splitIndex, activationDelayRequests: delay,
        contexts: emergencyContexts, nominalSelectedWeights: nominalWeights, bestFixedCompromiseWeights: compromiseWeights,
        decisions, practicalEffect: protocol.practicalEffect,
        selectedOnSameDevelopmentSeeds: true, reservedValidationSeedsUntouched: true, finalSeedsUntouched: true,
    };
    writeCsv(path.join(outputDir, "switch_seed_summary.csv"), seedRows);
    writeCsv(path.join(outputDir, "switch_policy_summary.csv"), summaryRows);
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(audit, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "v23_preference_simple_switch", seed: seeds.join("-"),
        config: { runId, sourceDir, seeds, transactions, emergencyContexts, splitIndex, delay,
            selectedOnSameDevelopmentSeeds: true, reservedValidationSeedsUntouched: true, finalSeedsUntouched: true },
        files: ["switch_seed_summary.csv", "switch_policy_summary.csv", "audit.json"] });
    console.log(`Simple-switch evidence written to ${outputDir}`);
    for (const item of decisions) console.log(`  ${item.context}: post gain=${item.causalPostRewardGainOverFixedCompromise.toFixed(6)}, capture=${item.causalCaptureRatio === null ? "n/a" : item.causalCaptureRatio.toFixed(3)}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
