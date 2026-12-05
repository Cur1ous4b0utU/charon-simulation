"use strict";

const fs = require("fs");
const path = require("path");
const { argValue, numericArg, writeRunManifest } = require("./lib/experiment");
const { parseSeedList, mean } = require("./lib/scenario1-frozen");
const { applySignedAction, feasibleSignedActions } = require("./lib/maut");
const { chooseRelayV2, executeObservedChoiceV2 } = require("./lib/scenario1-v2");
const { observationAt } = require("./lib/scenario1-v2-workload");
const { buildAuditWorkload, rolloutExpectedAction } = require("./lib/scenario1-v2-audit");

const ROOT = path.join(__dirname, "..");
const auditConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "representational-ceiling-audit.json"), "utf8"));
const controllerConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "protocol-v2.2-development-candidate.json"), "utf8"));
const seeds = parseSeedList(argValue("evaluation-seeds", auditConfig.allowedSeeds.join(","))).map(Number);
const transactions = numericArg("transactions", 1000);
const cells = String(argValue("cells", "nominal,latency,capacity,reliability,cost,eligibility,security"))
    .split(",").map(value => value.trim()).filter(Boolean);
const runId = String(argValue("run-id", "counterfactual-action-ceiling-01"));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence", "representational-audit", runId)));
const shouldRun = process.argv.includes("--run");
const cadence = controllerConfig.controller.updateCadenceRequests;
const activationDelay = auditConfig.counterfactual.activationDelayRequests;
const horizon = auditConfig.counterfactual.affectedHorizonRequests;
const initialWeights = controllerConfig.baselines.acheronWeights;

if (!Number.isInteger(transactions) || transactions <= cadence + activationDelay) throw new RangeError("--transactions is too small");
if (seeds.some(seed => !auditConfig.allowedSeeds.includes(seed))) {
    throw new Error("Counterfactual audit permits only development/debug seeds 21--40");
}
for (const cell of cells) if (cell !== "nominal" && !controllerConfig.disturbances[cell]) throw new RangeError(`Unknown cell ${cell}`);

function writeCsv(file, rows) {
    const columns = Object.keys(rows[0]);
    const esc = value => /[",\r\n]/.test(String(value ?? "")) ? `"${String(value).replace(/"/g, '""')}"` : String(value ?? "");
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(key => esc(row[key])).join(","))].join("\n") + "\n");
}
function sameSequence(left, right) { return left.length === right.length && left.every((value, i) => value === right[i]); }

async function main() {
    const decisionsPerCellSeed = Math.floor((transactions - 1) / cadence) + 1;
    console.log("CHARON delayed-horizon counterfactual action audit preflight");
    console.log(`  Seeds:       ${seeds.join(",")}`);
    console.log(`  Cells:       ${cells.join(",")}`);
    console.log(`  Decisions:   about ${decisionsPerCellSeed}/cell/seed`);
    console.log(`  Rollout:     delay=${activationDelay}, affected horizon=${horizon}, expected reliability loss`);
    console.log(`  Initial:     tuned ACHERON [${initialWeights.join(",")}]`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Governance:  debug seeds 21-40 only; validation 61-80 and final 41-60 untouched");
    if (!shouldRun) { console.log("Preflight passed. No audit was run (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const rows = [];
    for (const cell of cells) for (const seed of seeds) {
        const workload = buildAuditWorkload(controllerConfig, seed, transactions, cell);
        const availability = {};
        for (let index = 0; index < workload.requests.length; index++) {
            const request = workload.requests[index];
            if ((request.step - 1) % cadence === 0 && index + activationDelay < workload.requests.length) {
                const actions = feasibleSignedActions(initialWeights, controllerConfig.controller.actionDelta);
                const candidates = actions.map(action => {
                    const weights = applySignedAction(initialWeights, action, controllerConfig.controller.actionDelta);
                    return { action, weights, ...rolloutExpectedAction({ workload, decisionIndex: index,
                        baseWeights: initialWeights, candidateWeights: weights, availability,
                        config: controllerConfig, activationDelay, horizon }) };
                }).sort((a, b) => b.cumulativeReward - a.cumulativeReward || a.action - b.action);
                const best = candidates[0]; const second = candidates[1];
                const hold = candidates.find(value => value.action === 10);
                const nonHold = candidates.filter(value => value.action !== 10);
                const switchRate = mean(nonHold.map(value => Number(!sameSequence(value.selectedRelays, hold.selectedRelays))));
                const equivalenceClasses = new Set(candidates.map(value => `${value.selectedRelays.join("|")}:${value.cumulativeReward.toFixed(12)}`)).size;
                rows.push({ evaluation_seed: seed, disturbance_cell: cell, decision_step: request.step,
                    feasible_actions: candidates.length, affected_requests: best.affectedRequests,
                    best_action: best.action, hold_is_best: Number(best.action === 10),
                    reward_range: best.cumulativeReward - candidates.at(-1).cumulativeReward,
                    best_vs_second_margin: best.cumulativeReward - second.cumulativeReward,
                    best_vs_hold_advantage: best.cumulativeReward - hold.cumulativeReward,
                    relay_switch_rate_vs_hold: switchRate,
                    behavioral_equivalence_classes: equivalenceClasses,
                    meaningful_reward_range: Number(best.cumulativeReward - candidates.at(-1).cumulativeReward >= auditConfig.counterfactual.meaningfulReturnRange),
                    meaningful_best_vs_hold: Number(best.cumulativeReward - hold.cumulativeReward >= auditConfig.counterfactual.meaningfulBestVsHoldAdvantage),
                    best_relay_sequence: best.selectedRelays.join("|"), hold_relay_sequence: hold.selectedRelays.join("|") });
            }
            const observed = observationAt(workload, index, controllerConfig.telemetryLagSteps);
            const choice = chooseRelayV2(observed, initialWeights, availability, {
                routing: controllerConfig.routing, telemetryStalenessMs: controllerConfig.telemetryStalenessMs,
            });
            const draw = choice.relay ? request.successDrawByRelay[choice.relay.name] : 0;
            executeObservedChoiceV2(request, choice, availability, draw, {
                routing: controllerConfig.routing, telemetryStalenessMs: controllerConfig.telemetryStalenessMs,
            });
        }
        console.log(`  ${cell}/seed${seed}: complete`);
    }
    const summaries = cells.map(cell => {
        const selected = rows.filter(row => row.disturbance_cell === cell);
        return { disturbance_cell: cell, decisions: selected.length,
            mean_reward_range: mean(selected.map(row => row.reward_range)),
            mean_best_vs_second_margin: mean(selected.map(row => row.best_vs_second_margin)),
            mean_best_vs_hold_advantage: mean(selected.map(row => row.best_vs_hold_advantage)),
            hold_best_rate: mean(selected.map(row => row.hold_is_best)),
            mean_relay_switch_rate_vs_hold: mean(selected.map(row => row.relay_switch_rate_vs_hold)),
            mean_behavioral_equivalence_classes: mean(selected.map(row => row.behavioral_equivalence_classes)),
            meaningful_reward_range_rate: mean(selected.map(row => row.meaningful_reward_range)),
            meaningful_best_vs_hold_rate: mean(selected.map(row => row.meaningful_best_vs_hold)),
        };
    });
    writeCsv(path.join(outputDir, "counterfactual_decisions.csv"), rows);
    writeCsv(path.join(outputDir, "counterfactual_summary.csv"), summaries);
    fs.writeFileSync(path.join(outputDir, "audit.json"), JSON.stringify({ schemaVersion: 1,
        status: "diagnostic-not-advancement-evidence", seeds, transactions, cells, cadence, activationDelay, horizon,
        initialWeights, summaries, reservedValidationSeedsUntouched: true, finalSeedsUntouched: true }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "representational_counterfactual_action_ceiling", seed: seeds.join("-"),
        config: { runId, seeds, transactions, cells, cadence, activationDelay, horizon, initialWeights,
            reservedValidationSeedsUntouched: true, finalSeedsUntouched: true },
        files: ["counterfactual_decisions.csv", "counterfactual_summary.csv", "audit.json"] });
    console.log(`Counterfactual action evidence written to ${outputDir}`);
    for (const row of summaries) console.log(`  ${row.disturbance_cell}: range=${row.mean_reward_range.toFixed(6)}, best-hold=${row.mean_best_vs_hold_advantage.toFixed(6)}, meaningful=${row.meaningful_best_vs_hold_rate.toFixed(3)}`);
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

