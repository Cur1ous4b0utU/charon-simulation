#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const seedrandom = require("seedrandom");
const { generateV27Workload, requestEvaluation, emptyAccounting, addEvaluation, endpoint } =
    require("./lib/v27-governance-gate0");
const { executeRouteV2 } = require("./lib/scenario1-v2");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-b9-penalty-sensitivity-v1.json");

function arg(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index < 0 ? fallback : process.argv[index + 1];
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function quantile(sorted, p) {
    if (!sorted.length) return NaN;
    const position = (sorted.length - 1) * p;
    const low = Math.floor(position), high = Math.ceil(position);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}
function writeJson(file, value) { fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); }
function csv(file, rows) {
    if (!rows.length) { fs.writeFileSync(file, ""); return; }
    const columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
    const escape = value => {
        const text = Array.isArray(value) || (value && typeof value === "object") ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(key => escape(row[key])).join(","))].join("\n") + "\n");
}
async function readJsonLines(file, visit) {
    const stream = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
    for await (const line of stream) if (line.trim()) await visit(JSON.parse(line));
}
function cellKey(row) { return `${row.workload_seed}|${row.schedule}|${row.profile}`; }

function replayRelaySequence({ workload, protocol, relaySequence }) {
    if (!Array.isArray(relaySequence) || relaySequence.length !== workload.requests.length) {
        throw new Error(`Frozen relay sequence length ${relaySequence?.length} does not match ${workload.requests.length}`);
    }
    const accounting = emptyAccounting(workload), queue = {};
    for (let index = 0; index < workload.requests.length; index++) {
        const request = workload.requests[index], relayName = relaySequence[index];
        const relay = relayName === "UNSERVED" ? null : request.relays.find(candidate => candidate.name === relayName);
        if (relayName !== "UNSERVED" && !relay) throw new Error(`Missing frozen relay ${relayName} at request ${index}`);
        const choice = { relay };
        const draw = relay ? request.successDrawByRelay[relay.name] : 0;
        const outcome = executeRouteV2(request, choice, queue, draw);
        addEvaluation(accounting, request, choice, outcome,
            requestEvaluation(request, choice, outcome, protocol, false));
    }
    return endpoint(accounting, workload, protocol);
}

function rawComponents(result) {
    return {
        mean_base_utility: result.meanBaseUtility,
        cost_budget_overshoot: result.costBudgetOvershoot,
        risk_budget_excess: result.riskBudgetExcess,
        soft_violation_area: result.meanLatencyViolation + result.meanCostViolation + result.meanLoadViolation,
        hard_shortfall_area: result.meanReliabilityShortfall + result.meanSecurityShortfall,
        latency_violation_area: result.meanLatencyViolation,
        cost_violation_area: result.meanCostViolation,
        load_violation_area: result.meanLoadViolation,
        reliability_shortfall_area: result.meanReliabilityShortfall,
        security_shortfall_area: result.meanSecurityShortfall,
        canonical_constrained_utility: result.constrainedUtility,
    };
}

function rescore(components, coefficients) {
    return components.mean_base_utility
        - coefficients.lambda_c * components.cost_budget_overshoot
        - coefficients.lambda_r * components.risk_budget_excess
        - coefficients.lambda_soft * components.soft_violation_area
        - coefficients.lambda_hard * components.hard_shortfall_area;
}

function bootstrapTwoWay(rows, actorSeeds, workloadSeeds, left, right, confidence, replicates, label) {
    const cells = [...new Set(rows.map(row => `${row.workload_seed}|${row.schedule}|${row.profile}`))];
    const lookup = new Map(rows.map(row => [
        `${row.policy}|${row.actor_seed}|${row.workload_seed}|${row.schedule}|${row.profile}`,
        row.constrainedUtility,
    ]));
    const matrix = actorSeeds.map(actor => workloadSeeds.map(workload => {
        const selected = cells.filter(key => key.startsWith(`${workload}|`));
        return mean(selected.map(key => {
            const [, schedule, profile] = key.split("|");
            const l = lookup.get(`${left}|${actor}|${workload}|${schedule}|${profile}`);
            const r = lookup.get(`${right}|${actor}|${workload}|${schedule}|${profile}`);
            if (!Number.isFinite(l) || !Number.isFinite(r)) throw new Error(`Incomplete contrast ${left}-${right}`);
            return l - r;
        }));
    }));
    const rng = seedrandom(`PHASE11-BOOT:${label}`), estimates = [];
    for (let iteration = 0; iteration < replicates; iteration++) {
        let total = 0;
        for (let actor = 0; actor < actorSeeds.length; actor++) {
            const sampledActor = Math.floor(rng() * actorSeeds.length);
            for (let workload = 0; workload < workloadSeeds.length; workload++) {
                total += matrix[sampledActor][Math.floor(rng() * workloadSeeds.length)];
            }
        }
        estimates.push(total / (actorSeeds.length * workloadSeeds.length));
    }
    estimates.sort((a, b) => a - b);
    const alpha = (1 - confidence) / 2;
    return { estimate: mean(matrix.flat()), lower: quantile(estimates, alpha),
        upper: quantile(estimates, 1 - alpha), confidence };
}

function rankPolicies(summaryRows) {
    return [...summaryRows].sort((left, right) => right.mean_constrained_utility - left.mean_constrained_utility
        || left.policy.localeCompare(right.policy)).map(row => row.policy);
}

function markdownReport(report) {
    const lines = [
        "# B9 penalty-sensitivity audit",
        "",
        "This is a frozen-trajectory re-scoring audit. It does not retrain CHARON, rerun a policy, or retune a comparator.",
        "",
        "## Reproduction gate",
        "",
        `- Maximum canonical cell error: ${report.reproduction.maximumAbsoluteCanonicalCellError.toExponential(3)}`,
        `- Replayed trajectories: ${report.reproduction.trajectories}; requests: ${report.reproduction.requests}`,
        `- Decision: ${report.reproduction.pass ? "PASS" : "FAIL"}`,
        "",
        "## Sensitivity results",
        "",
        "| Setting | CHARON | Refined static | MPC rate 4 | MPC rate 8 | Objective equal transitions | ByzPG-inspired | CHARON-static | CHARON-MPC4 |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ];
    for (const setting of report.settings) {
        const value = policy => setting.means[policy];
        lines.push(`| ${setting.id} | ${value("charon").toFixed(6)} | ${value("continuous_refined_static").toFixed(6)} | ${value("finite_mpc_rate4_matched_authority").toFixed(6)} | ${value("finite_mpc_rate8_sensitivity").toFixed(6)} | ${value("objective_equal_transitions").toFixed(6)} | ${value("byzpg_inspired").toFixed(6)} | ${setting.primaryContrasts.charon_minus_continuous_refined_static.estimate.toFixed(6)} | ${setting.primaryContrasts.charon_minus_finite_mpc_rate4_matched_authority.estimate.toFixed(6)} |`);
    }
    lines.push("", "## Conclusions", "",
        `- CHARON exceeds refined static in every setting: **${report.conclusions.charonAboveStaticAllSettings}**.`,
        `- MPC rate 4 exceeds CHARON in every setting: **${report.conclusions.mpcRate4AboveCharonAllSettings}**.`,
        `- Full six-policy point-estimate ranking is identical to canonical in every setting: **${report.conclusions.fullRankingStableAllSettings}**.`,
        "- `lambda_move` is excluded because it is a training regularizer; changing it requires retraining.",
        "", "See `penalty-setting-summary.csv`, `paired-contrasts.csv`, and `raw-trajectory-components.csv` for exact values and intervals.", "");
    return lines.join("\n");
}

async function main() {
    const shouldRun = process.argv.includes("--run"), smoke = process.argv.includes("--smoke");
    const configPath = path.resolve(arg("config", DEFAULT_CONFIG));
    const config = readJson(configPath);
    for (const binding of Object.values(config.sourceBindings)) {
        const file = path.resolve(ROOT, binding.file);
        if (sha256File(file) !== binding.sha256) throw new Error(`B9 source binding changed: ${binding.file}`);
    }
    const domain = config.frozenDomain;
    const actorSeeds = smoke ? domain.actorSeeds.slice(0, 1) : domain.actorSeeds;
    const workloadSeeds = smoke ? domain.workloadSeeds.slice(0, 1) : domain.workloadSeeds;
    const schedules = smoke ? domain.scheduleFamilies.slice(0, 1) : domain.scheduleFamilies;
    const profiles = smoke ? domain.relayProfiles.slice(0, 1) : domain.relayProfiles;
    const selectedCells = new Set(workloadSeeds.flatMap(seed => schedules.flatMap(schedule =>
        profiles.map(profile => `${seed}|${schedule}|${profile}`))));
    const v27 = readJson(path.resolve(ROOT, config.sourceBindings.v27Protocol.file));
    const workloads = new Map();
    for (const seed of workloadSeeds) for (const schedule of schedules) for (const profile of profiles) {
        workloads.set(`${seed}|${schedule}|${profile}`, generateV27Workload(v27, seed, schedule, profile,
            domain.transactionsPerCell, domain.epochRequests));
    }
    const runId = arg("run-id", smoke ? config.output.smokeRunId : config.output.runId);
    const outputDir = path.resolve(arg("output-dir", path.join(ROOT, "evidence", config.output.folder, runId)));
    console.log(`CHARON B9 frozen-trajectory penalty-sensitivity ${smoke ? "smoke" : "audit"} preflight`);
    console.log(`  Cells:       ${selectedCells.size}; actor rows=${actorSeeds.length * selectedCells.size}`);
    console.log(`  Settings:    ${config.settings.map(setting => setting.id).join(", ")}`);
    console.log("  Policies:    refined static, CHARON, MPC rate 4, MPC rate 8, objective equal transitions, ByzPG-inspired");
    console.log("  Method:      replay preserved relay choices; reconstruct raw Eq. (9) components; re-score only");
    console.log("  Excluded:    lambda_move (training regularizer; requires retraining)");
    console.log(`  Output:      ${outputDir}`);
    if (!shouldRun) { console.log("Preflight passed. No trajectories were re-scored (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);

    const phase11File = path.resolve(ROOT, config.sourceBindings.phase11Checkpoint.file);
    const rawRows = [], comparatorComponents = new Map(), policyComponents = [];
    let maximumAbsoluteCanonicalCellError = 0, phase11Cells = 0, phase11PolicyRows = 0, requests = 0;
    const addReplayed = (metadata, workload, sequence, canonicalUtility) => {
        const result = replayRelaySequence({ workload, protocol: v27, relaySequence: sequence });
        const error = Math.abs(result.constrainedUtility - canonicalUtility);
        maximumAbsoluteCanonicalCellError = Math.max(maximumAbsoluteCanonicalCellError, error);
        requests += sequence.length;
        const row = { ...metadata, ...rawComponents(result), source_canonical_utility: canonicalUtility,
            canonical_reproduction_error: error };
        rawRows.push(row);
        return row;
    };
    await readJsonLines(phase11File, row => {
        const key = cellKey(row);
        if (!selectedCells.has(key)) return;
        const workload = workloads.get(key);
        if (row.key.startsWith("comparators|")) {
            phase11Cells++;
            for (const [policy, result, sequence] of [
                ["continuous_refined_static", row.static, null],
                ["finite_mpc_rate8_sensitivity", row.finite, row.finiteRelay],
                ["objective_equal_transitions", row.objective, row.objectiveRelay],
            ]) {
                let replaySequence = sequence;
                if (policy === "continuous_refined_static") {
                    const simulated = require("./lib/v27-governance-gate0").simulateStaticV27Endpoint({
                        protocol: v27, workload, weights: readJson(path.resolve(ROOT,
                            config.sourceBindings.phase11Config.file)).comparators.static.weights });
                    maximumAbsoluteCanonicalCellError = Math.max(maximumAbsoluteCanonicalCellError,
                        Math.abs(simulated.constrainedUtility - result.constrainedUtility));
                    const components = { policy, actor_seed: "", workload_seed: row.workload_seed,
                        schedule: row.schedule, profile: row.profile, ...rawComponents(simulated),
                        source_canonical_utility: result.constrainedUtility,
                        canonical_reproduction_error: Math.abs(simulated.constrainedUtility - result.constrainedUtility) };
                    rawRows.push(components); comparatorComponents.set(`${policy}|${key}`, components);
                    requests += workload.requests.length;
                    continue;
                }
                const components = addReplayed({ policy, actor_seed: "", workload_seed: row.workload_seed,
                    schedule: row.schedule, profile: row.profile }, workload, replaySequence, result.constrainedUtility);
                comparatorComponents.set(`${policy}|${key}`, components);
            }
        } else if (row.key.startsWith("policies|") && actorSeeds.includes(row.actor_seed)) {
            phase11PolicyRows++;
            for (const [policy, result, sequence] of [
                ["charon", row.charon, row.charonRelay],
                ["byzpg_inspired", row.learned, row.learnedRelay],
            ]) {
                const components = addReplayed({ policy, actor_seed: row.actor_seed,
                    learned_seed: row.learned_seed, workload_seed: row.workload_seed,
                    schedule: row.schedule, profile: row.profile }, workload, sequence, result.constrainedUtility);
                policyComponents.push(components);
            }
        }
    });

    let phase11aBranchBCells = 0;
    await readJsonLines(path.resolve(ROOT, config.sourceBindings.phase11aCheckpoint.file), row => {
        if (row.branch !== domain.phase11aMpcBranch || !selectedCells.has(cellKey(row))) return;
        phase11aBranchBCells++;
        const key = cellKey(row), workload = workloads.get(key);
        const components = addReplayed({ policy: "finite_mpc_rate4_matched_authority", actor_seed: "",
            workload_seed: row.workload_seed, schedule: row.schedule, profile: row.profile },
        workload, row.relay_sequence, row.constrained_utility);
        comparatorComponents.set(`finite_mpc_rate4_matched_authority|${key}`, components);
    });

    const expectedCells = smoke ? 1 : config.reproductionGate.expectedPhase11Cells;
    const expectedPolicyRows = smoke ? 1 : config.reproductionGate.expectedPhase11PolicyRows;
    const expectedBranchB = smoke ? 1 : config.reproductionGate.expectedPhase11aBranchBCells;
    const reproductionPass = phase11Cells === expectedCells && phase11PolicyRows === expectedPolicyRows
        && phase11aBranchBCells === expectedBranchB
        && maximumAbsoluteCanonicalCellError <= config.reproductionGate.maximumAbsoluteCanonicalCellError;
    if (!reproductionPass) throw new Error(`B9 canonical reproduction failed: cells=${phase11Cells}, policies=${phase11PolicyRows}, B=${phase11aBranchBCells}, maxError=${maximumAbsoluteCanonicalCellError}`);

    const expanded = [...policyComponents];
    for (const actor of actorSeeds) for (const key of selectedCells) for (const policy of [
        "continuous_refined_static", "finite_mpc_rate4_matched_authority",
        "finite_mpc_rate8_sensitivity", "objective_equal_transitions",
    ]) expanded.push({ ...comparatorComponents.get(`${policy}|${key}`), actor_seed: actor });

    const summaryRows = [], contrastRows = [], settingReports = [];
    for (const setting of config.settings) {
        const scored = expanded.map(row => ({ ...row, constrainedUtility: rescore(row, setting) }));
        const means = Object.fromEntries(config.policies.map(policy => [policy,
            mean(scored.filter(row => row.policy === policy).map(row => row.constrainedUtility))]));
        const rowsForSetting = config.policies.map(policy => ({ setting: setting.id, policy,
            mean_constrained_utility: means[policy], rank: 0 }));
        const ranking = rankPolicies(rowsForSetting);
        for (const row of rowsForSetting) { row.rank = ranking.indexOf(row.policy) + 1; summaryRows.push(row); }
        const pairs = {
            charon_minus_continuous_refined_static: ["charon", "continuous_refined_static"],
            charon_minus_finite_mpc_rate4_matched_authority: ["charon", "finite_mpc_rate4_matched_authority"],
            charon_minus_finite_mpc_rate8_sensitivity: ["charon", "finite_mpc_rate8_sensitivity"],
            charon_minus_objective_equal_transitions: ["charon", "objective_equal_transitions"],
            charon_minus_byzpg_inspired: ["charon", "byzpg_inspired"],
        };
        const contrasts = {};
        for (const [name, [left, right]] of Object.entries(pairs)) {
            const baseLabel = setting.id === "canonical"
                ? name.includes("continuous_refined_static") ? "static"
                    : name.includes("rate4") ? "phase11a-B"
                        : name.includes("rate8") ? "finite"
                            : name.includes("objective") ? "objective" : "learned"
                : `B9:${setting.id}:${name}`;
            const adjusted = bootstrapTwoWay(scored, actorSeeds, workloadSeeds, left, right,
                config.statistics.phase11FamilyConfidenceLevel, smoke ? 500 : config.statistics.replicates, baseLabel);
            const descriptive = bootstrapTwoWay(scored, actorSeeds, workloadSeeds, left, right,
                config.statistics.descriptiveConfidenceLevel, smoke ? 500 : config.statistics.replicates,
                `${baseLabel}:95`);
            contrasts[name] = adjusted;
            contrastRows.push({ setting: setting.id, contrast: name, estimate: adjusted.estimate,
                adjusted_lower: adjusted.lower, adjusted_upper: adjusted.upper,
                adjusted_confidence: adjusted.confidence, descriptive_lower: descriptive.lower,
                descriptive_upper: descriptive.upper, descriptive_confidence: descriptive.confidence });
        }
        settingReports.push({ id: setting.id, coefficients: setting, means, ranking,
            primaryContrasts: {
                charon_minus_continuous_refined_static: contrasts.charon_minus_continuous_refined_static,
                charon_minus_finite_mpc_rate4_matched_authority: contrasts.charon_minus_finite_mpc_rate4_matched_authority,
            }, contrasts });
    }
    const canonicalRanking = settingReports.find(setting => setting.id === "canonical").ranking;
    const conclusions = {
        charonAboveStaticAllSettings: settingReports.every(setting =>
            setting.means.charon > setting.means.continuous_refined_static),
        mpcRate4AboveCharonAllSettings: settingReports.every(setting =>
            setting.means.finite_mpc_rate4_matched_authority > setting.means.charon),
        fullRankingStableAllSettings: settingReports.every(setting =>
            JSON.stringify(setting.ranking) === JSON.stringify(canonicalRanking)),
        settingsWithRankingChange: settingReports.filter(setting =>
            JSON.stringify(setting.ranking) !== JSON.stringify(canonicalRanking)).map(setting => setting.id),
    };
    const report = {
        schemaVersion: 1, protocolVersion: config.protocolVersion, smoke,
        scope: config.scope,
        reproduction: { phase11Cells, phase11PolicyRows, phase11aBranchBCells,
            trajectories: rawRows.length, requests, maximumAbsoluteCanonicalCellError,
            threshold: config.reproductionGate.maximumAbsoluteCanonicalCellError, pass: reproductionPass },
        coefficientSemantics: config.coefficientSemantics,
        lambdaMove: { included: false, reason: config.governance.lambdaMoveReason },
        settings: settingReports, conclusions,
        decision: conclusions.charonAboveStaticAllSettings && conclusions.mpcRate4AboveCharonAllSettings
            && conclusions.fullRankingStableAllSettings
            ? "B9_PENALTY_SENSITIVITY_RANKING_STABLE_ACROSS_HALF_DOUBLE_SETTINGS"
            : "B9_PENALTY_SENSITIVITY_RANK_REVERSAL_OBSERVED_REPORT_WITHOUT_RETUNING",
        noRetraining: true, noPolicyRerun: true, noRetuning: true,
    };
    fs.mkdirSync(outputDir, { recursive: true });
    csv(path.join(outputDir, "raw-trajectory-components.csv"), rawRows);
    csv(path.join(outputDir, "penalty-setting-summary.csv"), summaryRows);
    csv(path.join(outputDir, "paired-contrasts.csv"), contrastRows);
    writeJson(path.join(outputDir, "gate.json"), report);
    fs.writeFileSync(path.join(outputDir, "RESULTS.md"), markdownReport(report));
    const files = fs.readdirSync(outputDir).filter(name => name !== "SHA256SUMS.json");
    writeJson(path.join(outputDir, "SHA256SUMS.json"), Object.fromEntries(files.map(name => [name,
        sha256File(path.join(outputDir, name))])));
    console.log(`B9 penalty-sensitivity evidence written to ${outputDir}`);
    for (const setting of settingReports) {
        console.log(`  ${setting.id}: CHARON=${setting.means.charon.toFixed(6)} static=${setting.means.continuous_refined_static.toFixed(6)} MPC4=${setting.means.finite_mpc_rate4_matched_authority.toFixed(6)} C-S=${setting.primaryContrasts.charon_minus_continuous_refined_static.estimate.toFixed(6)} C-MPC4=${setting.primaryContrasts.charon_minus_finite_mpc_rate4_matched_authority.estimate.toFixed(6)}`);
    }
    console.log(`  Ranking stable: ${conclusions.fullRankingStableAllSettings}`);
    console.log(`  Decision: ${report.decision}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
module.exports = { replayRelaySequence, rawComponents, rescore, bootstrapTwoWay, rankPolicies };
