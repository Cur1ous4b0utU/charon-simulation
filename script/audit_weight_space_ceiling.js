"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, mean } = require("./lib/scenario1-frozen");
const { buildAuditWorkload, simulateStaticWeights, enumerateBoundedSimplex } = require("./lib/scenario1-v2-audit");

const ROOT = path.join(__dirname, "..");
const auditConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "representational-ceiling-audit.json"), "utf8"));
const controllerConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "protocol-v2.2-development-candidate.json"), "utf8"));
const seeds = parseSeedList(argValue("evaluation-seeds", auditConfig.allowedSeeds.join(","))).map(Number);
const transactions = numericArg("transactions", 1000);
const gridStep = numericArg("grid-step", auditConfig.weightSpace.canonicalGridStep);
const cells = String(argValue("cells", "nominal,latency,capacity,reliability,cost,eligibility,security"))
    .split(",").map(value => value.trim()).filter(Boolean);
const runId = String(argValue("run-id", "weight-space-ceiling-coarse-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "representational-audit", runId)));
const shouldRun = process.argv.includes("--run");

if (!Number.isInteger(transactions) || transactions <= 0) throw new RangeError("--transactions must be positive");
if (!(gridStep > 0)) throw new RangeError("--grid-step must be positive");
if (seeds.some(seed => !auditConfig.allowedSeeds.includes(seed))) {
    throw new Error("Representational audit permits only development/debug seeds 21--40; seeds 41--60 and 61--80 are blocked");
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
function key(weights) { return weights.join("-"); }

async function main() {
    const grid = enumerateBoundedSimplex({ ...auditConfig.weightSpace, step: gridStep });
    const acheron = controllerConfig.baselines.acheronWeights;
    const candidates = [...grid];
    if (!candidates.some(weights => weights.every((value, i) => Math.abs(value - acheron[i]) < 1e-9))) candidates.push([...acheron]);
    if (candidates.length > auditConfig.weightSpace.maximumCandidates) {
        throw new Error(`${candidates.length} candidates exceed the fail-closed limit ${auditConfig.weightSpace.maximumCandidates}`);
    }
    console.log("CHARON bounded weight-space ceiling preflight");
    console.log(`  Seeds:       ${seeds.join(",")}`);
    console.log(`  Cells:       ${cells.join(",")}`);
    console.log(`  Workload:    ${transactions} requests/cell/seed`);
    console.log(`  Grid:        step=${gridStep}, ${grid.length} simplex vectors + tuned ACHERON if off-grid`);
    console.log(`  Simulations: ${(candidates.length * seeds.length * cells.length).toLocaleString("en-US")}`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  debug seeds 21-40 only; validation 61-80 and final 41-60 untouched");
    if (!shouldRun) { console.log("Preflight passed. No audit was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const cellRows = []; const globalByWeight = new Map();
    for (const cell of cells) {
        const workloads = seeds.map(seed => buildAuditWorkload(controllerConfig, seed, transactions, cell));
        for (let index = 0; index < candidates.length; index++) {
            const weights = candidates[index];
            const outcomes = workloads.map(workload => simulateStaticWeights(workload, weights, controllerConfig));
            const row = {
                disturbance_cell: cell,
                candidate_id: index,
                is_tuned_acheron: Number(key(weights) === key(acheron)),
                w_security: weights[0], w_latency: weights[1], w_cost: weights[2], w_load: weights[3], w_reliability: weights[4],
                workload_seeds: seeds.length,
                mean_reward: mean(outcomes.map(value => value.meanReward)),
                mean_success_rate: mean(outcomes.map(value => value.successRate)),
                mean_unserved_rate: mean(outcomes.map(value => value.unservedRate)),
            };
            cellRows.push(row);
            const aggregate = globalByWeight.get(key(weights)) ?? { weights, rewards: [] };
            aggregate.rewards.push(row.mean_reward); globalByWeight.set(key(weights), aggregate);
        }
        const best = cellRows.filter(row => row.disturbance_cell === cell).sort((a, b) => b.mean_reward - a.mean_reward)[0];
        console.log(`  ${cell}: best=${best.mean_reward.toFixed(6)} weights=[${[best.w_security,best.w_latency,best.w_cost,best.w_load,best.w_reliability].join(",")}]`);
    }
    const globalRows = [...globalByWeight.values()].map((entry, index) => ({
        candidate_id: index,
        is_tuned_acheron: Number(key(entry.weights) === key(acheron)),
        w_security: entry.weights[0], w_latency: entry.weights[1], w_cost: entry.weights[2], w_load: entry.weights[3], w_reliability: entry.weights[4],
        cells: entry.rewards.length,
        mean_reward_across_cells: mean(entry.rewards),
    })).sort((a, b) => b.mean_reward_across_cells - a.mean_reward_across_cells);
    const cellBest = cells.map(cell => {
        const rows = cellRows.filter(row => row.disturbance_cell === cell);
        const best = [...rows].sort((a, b) => b.mean_reward - a.mean_reward)[0];
        const baseline = rows.find(row => row.is_tuned_acheron === 1);
        return { cell, best, tunedAcheron: baseline, headroom: best.mean_reward - baseline.mean_reward };
    });
    const globalBest = globalRows[0]; const globalAcheron = globalRows.find(row => row.is_tuned_acheron === 1);
    const audit = {
        schemaVersion: 1, status: "diagnostic-not-advancement-evidence", seeds, transactions, cells, gridStep,
        candidates: candidates.length, globalBest, globalAcheron,
        globalHeadroom: globalBest.mean_reward_across_cells - globalAcheron.mean_reward_across_cells,
        cellBest,
        reservedValidationSeedsUntouched: true, finalSeedsUntouched: true,
    };
    writeCsv(path.join(outputDir, "weight_space_cell_summary.csv"), cellRows);
    writeCsv(path.join(outputDir, "weight_space_global_summary.csv"), globalRows);
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify(audit, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "representational_weight_space_ceiling", seed: seeds.join("-"),
        config: { runId, seeds, transactions, cells, gridStep, candidates: candidates.length,
            reservedValidationSeedsUntouched: true, finalSeedsUntouched: true },
        files: ["weight_space_cell_summary.csv", "weight_space_global_summary.csv", "audit.json"] });
    console.log(`Weight-space ceiling evidence written to ${outputDir}`);
    console.log(`  Global headroom over tuned ACHERON: ${audit.globalHeadroom.toFixed(6)}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

