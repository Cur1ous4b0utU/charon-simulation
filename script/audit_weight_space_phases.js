"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, mean } = require("./lib/scenario1-frozen");
const { buildAuditWorkload, simulateStaticWeightsPhases } = require("./lib/scenario1-v2-audit");

const ROOT = path.join(__dirname, "..");
const auditConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "representational-ceiling-audit.json"), "utf8"));
const controllerConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "protocol-v2.2-development-candidate.json"), "utf8"));
const seeds = parseSeedList(argValue("evaluation-seeds", auditConfig.allowedSeeds.join(","))).map(Number);
const transactions = numericArg("transactions", 1000);
const cells = String(argValue("cells", "nominal,latency,capacity,reliability,cost,eligibility,security"))
    .split(",").map(value => value.trim()).filter(Boolean);
const sourceDir = path.resolve(argValue("source-dir", path.join(ROOT, "evidence", "representational-audit", "weight-space-ceiling-coarse-canonical-01")));
const runId = String(argValue("run-id", "weight-space-phase-ceiling-canonical-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "representational-audit", runId)));
const shouldRun = process.argv.includes("--run");

if (!Number.isInteger(transactions) || transactions < 2) throw new RangeError("--transactions must be at least 2");
if (seeds.some(seed => !auditConfig.allowedSeeds.includes(seed))) {
    throw new Error("Phase audit permits only development/debug seeds 21--40; seeds 41--60 and 61--80 are blocked");
}
for (const cell of cells) if (cell !== "nominal" && !controllerConfig.disturbances[cell]) throw new RangeError(`Unknown cell ${cell}`);

function csvEscape(value) {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function writeCsv(file, rows) {
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(key => csvEscape(row[key])).join(","))].join("\n") + "\n");
}
function key(weights) { return weights.map(value => Number(value).toFixed(12)).join("|"); }
function sd(values) {
    if (values.length < 2) return 0;
    const center = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1));
}
function interval(values) {
    const center = mean(values); const spread = sd(values); const halfWidth = 1.96 * spread / Math.sqrt(values.length);
    return { mean: center, sd: spread, ci95Low: center - halfWidth, ci95High: center + halfWidth };
}
function weightsFrom(record) {
    return [record.w_security, record.w_latency, record.w_cost, record.w_load, record.w_reliability].map(Number);
}

async function main() {
    const sourceAuditFile = path.join(sourceDir, "audit.json");
    if (!fs.existsSync(sourceAuditFile)) throw new Error(`Missing source coarse-grid audit ${sourceAuditFile}`);
    const sourceAudit = JSON.parse(fs.readFileSync(sourceAuditFile, "utf8"));
    const candidates = new Map();
    const addCandidate = (weights, role) => {
        const id = key(weights); const current = candidates.get(id) ?? { id, weights, roles: [] };
        if (!current.roles.includes(role)) current.roles.push(role);
        candidates.set(id, current);
    };
    addCandidate(weightsFrom(sourceAudit.globalAcheron), "tuned_acheron");
    addCandidate(weightsFrom(sourceAudit.globalBest), "global_best");
    for (const entry of sourceAudit.cellBest) addCandidate(weightsFrom(entry.best), `cell_best:${entry.cell}`);
    const candidateList = [...candidates.values()];

    console.log("CHARON focused pre/post weight-space audit preflight");
    console.log(`  Source:      ${sourceAuditFile}`);
    console.log(`  Seeds:       ${seeds.join(",")}`);
    console.log(`  Cells:       ${cells.join(",")}`);
    console.log(`  Candidates:  ${candidateList.length} unique vectors (ACHERON + global/cell optima)`);
    console.log(`  Simulations: ${(candidateList.length * seeds.length * cells.length).toLocaleString("en-US")}`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  diagnostic seeds 21-40 only; validation 61-80 and final 41-60 untouched");
    if (!shouldRun) { console.log("Preflight passed. No audit was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const rawRows = [];
    for (const cell of cells) {
        const startFraction = cell === "nominal" ? 0.5 : controllerConfig.disturbances[cell].startFraction;
        const splitStep = Math.max(1, Math.min(transactions - 1, Math.floor(transactions * startFraction)));
        for (const seed of seeds) {
            const workload = buildAuditWorkload(controllerConfig, seed, transactions, cell);
            for (const candidate of candidateList) {
                const result = simulateStaticWeightsPhases(workload, candidate.weights, controllerConfig, splitStep);
                rawRows.push({
                    disturbance_cell: cell, evaluation_seed: seed, candidate_id: candidate.id,
                    candidate_roles: candidate.roles.join(";"), is_tuned_acheron: Number(candidate.roles.includes("tuned_acheron")),
                    w_security: candidate.weights[0], w_latency: candidate.weights[1], w_cost: candidate.weights[2],
                    w_load: candidate.weights[3], w_reliability: candidate.weights[4], split_step: splitStep,
                    pre_mean_reward: result.pre.meanReward, post_mean_reward: result.post.meanReward,
                    pre_success_rate: result.pre.successRate, post_success_rate: result.post.successRate,
                    pre_unserved_rate: result.pre.unservedRate, post_unserved_rate: result.post.unservedRate,
                });
            }
        }
        console.log(`  ${cell}: complete`);
    }

    const summaryRows = [];
    for (const cell of cells) for (const candidate of candidateList) {
        const rows = rawRows.filter(row => row.disturbance_cell === cell && row.candidate_id === candidate.id);
        for (const phase of ["pre", "post"]) {
            const reward = interval(rows.map(row => Number(row[`${phase}_mean_reward`])));
            summaryRows.push({
                disturbance_cell: cell, phase, candidate_id: candidate.id, candidate_roles: candidate.roles.join(";"),
                is_tuned_acheron: Number(candidate.roles.includes("tuned_acheron")), seeds: rows.length,
                mean_reward: reward.mean, reward_sd: reward.sd, reward_ci95_low_normal: reward.ci95Low,
                reward_ci95_high_normal: reward.ci95High,
                mean_success_rate: mean(rows.map(row => Number(row[`${phase}_success_rate`]))),
                mean_unserved_rate: mean(rows.map(row => Number(row[`${phase}_unserved_rate`]))),
            });
        }
    }

    const ceilingRows = [];
    for (const cell of cells) for (const phase of ["pre", "post"]) {
        const rows = summaryRows.filter(row => row.disturbance_cell === cell && row.phase === phase);
        const best = [...rows].sort((a, b) => b.mean_reward - a.mean_reward)[0];
        const baseline = rows.find(row => row.is_tuned_acheron === 1);
        const bestRaw = rawRows.filter(row => row.disturbance_cell === cell && row.candidate_id === best.candidate_id);
        const baselineRaw = rawRows.filter(row => row.disturbance_cell === cell && row.is_tuned_acheron === 1);
        const baselineBySeed = new Map(baselineRaw.map(row => [Number(row.evaluation_seed), Number(row[`${phase}_mean_reward`])]));
        const paired = bestRaw.map(row => Number(row[`${phase}_mean_reward`]) - baselineBySeed.get(Number(row.evaluation_seed)));
        const headroom = interval(paired);
        ceilingRows.push({
            disturbance_cell: cell, phase, best_candidate_id: best.candidate_id, best_candidate_roles: best.candidate_roles,
            best_mean_reward: best.mean_reward, acheron_mean_reward: baseline.mean_reward,
            paired_headroom_mean: headroom.mean, paired_headroom_sd: headroom.sd,
            paired_headroom_ci95_low_normal: headroom.ci95Low, paired_headroom_ci95_high_normal: headroom.ci95High,
        });
    }

    const audit = {
        schemaVersion: 1, status: "diagnostic-not-advancement-evidence", sourceAuditFile,
        seeds, transactions, cells, candidates: candidateList, ceiling: ceilingRows,
        reservedValidationSeedsUntouched: true, finalSeedsUntouched: true,
    };
    writeCsv(path.join(outputDir, "phase_candidate_seed.csv"), rawRows);
    writeCsv(path.join(outputDir, "phase_candidate_summary.csv"), summaryRows);
    writeCsv(path.join(outputDir, "phase_ceiling_summary.csv"), ceilingRows);
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(audit, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "representational_weight_space_phase_ceiling",
        seed: seeds.join("-"), config: { runId, sourceAuditFile, seeds, transactions, cells,
            candidates: candidateList.length, reservedValidationSeedsUntouched: true, finalSeedsUntouched: true },
        files: ["phase_candidate_seed.csv", "phase_candidate_summary.csv", "phase_ceiling_summary.csv", "audit.json"] });
    console.log(`Phase ceiling evidence written to ${outputDir}`);
    for (const row of ceilingRows.filter(row => row.phase === "post")) {
        console.log(`  ${row.disturbance_cell}: post headroom=${row.paired_headroom_mean.toFixed(6)} (${row.best_candidate_roles})`);
    }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
