#!/usr/bin/env node
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { validateV28Config } = require("./lib/v28-cumulative-sac-environment");
const { transformWorkload, agentOptions, runInstrumented } = require("./audit_post_final_safe_gate_ood");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-phase6-gate-triage-v1.json");
const DECISION = "PHASE6_GATE_TRIAGE_ACTOR_COMPLETE_AWAIT_ANALYSIS";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : 0; }
function writeJson(file, value) { fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); }
function csv(file, rows) {
    if (!rows.length) { fs.writeFileSync(file, ""); return; }
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, `${columns.join(",")}\n${rows.map(row => columns.map(column => row[column]).join(",")).join("\n")}\n`);
}
function readCsv(file) {
    const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/); const columns = lines.shift().split(",");
    return lines.filter(Boolean).map(line => Object.fromEntries(line.split(",")
        .map((value, index) => [columns[index], value])));
}
function readF64(record) {
    const file = path.resolve(ROOT, record.file); const buffer = fs.readFileSync(file);
    if (buffer.length !== 21000 * Float64Array.BYTES_PER_ELEMENT || sha256(file) !== record.sha256) {
        throw new Error(`Frozen Phase-6 actor integrity failure: ${record.seed}`);
    }
    const copy = Uint8Array.from(buffer);
    return Float64Array.from(new Float64Array(copy.buffer));
}

function validate(config, baseConfig, phase5Gate) {
    if (config.protocolVersion !== "review-phase6-intrinsic-four-gate-triage-v1"
        || config.status !== "predeclared-after-phase5-before-run") throw new Error("Unexpected Phase-6 protocol");
    if (sha256(path.resolve(ROOT, config.sourcePhase5Gate)) !== config.sourcePhase5GateSha256
        || sha256(path.resolve(ROOT, config.sourceShapeModel.file)) !== config.sourceShapeModel.sha256) {
        throw new Error("Phase-6 predecessor or shape-model hash changed");
    }
    if (phase5Gate.decision !== config.requiredPhase5Decision
        || phase5Gate.analysis?.continuityConclusion !== config.requiredPhase5Conclusion
        || phase5Gate.validationSeedsTouched !== false || phase5Gate.finalSeedsTouched !== false) {
        throw new Error("Phase-5 gate is not eligible for Phase 6");
    }
    if (baseConfig.action.mappingId !== "intrinsic_four" || baseConfig.action.stochasticDimension !== 4
        || config.sourceShapeModel.parameters !== 21000 || config.frozenActors.length !== 4) {
        throw new Error("Phase-6 intrinsic-four actor binding changed");
    }
    for (const actor of config.frozenActors) readF64(actor);
    const variants = new Map(config.variants.map(row => [row.id, row]));
    if (variants.size !== 3 || variants.get("no_gate")?.shieldEnabled !== false
        || variants.get("current_gate")?.minimumExpectedScoreImprovementVersusHold !== -0.005
        || variants.get("explicit_hold")?.minimumExpectedScoreImprovementVersusHold !== 0) {
        throw new Error("Phase-6 gate variants changed");
    }
    const protectedSeeds = new Set([...config.seedFirewall.protectedValidationSeeds,
        ...config.seedFirewall.protectedFinalSeeds]);
    if (config.campaign.evaluationSeeds.some(seed => protectedSeeds.has(seed))
        || protectedSeeds.has(config.campaign.smokeSeed)) throw new Error("Phase-6 seed firewall failed");
}

function variantConfig(baseConfig, variant) {
    const output = clone(baseConfig);
    output.safetyShield.enabled = variant.shieldEnabled;
    if (variant.minimumExpectedScoreImprovementVersusHold === null) {
        delete output.safetyShield.minimumExpectedScoreImprovementVersusHold;
    } else output.safetyShield.minimumExpectedScoreImprovementVersusHold
        = variant.minimumExpectedScoreImprovementVersusHold;
    return output;
}

function episodeRow(metadata, variant, instrumented) {
    const result = instrumented.result; const decisions = instrumented.rows;
    const accepted = decisions.filter(row => Number(row.accepted) === 1);
    const rejected = decisions.filter(row => Number(row.accepted) === 0);
    return { ...metadata, variant: variant.id,
        constrained_utility: result.constrainedUtility,
        aggregate_operational_violation: result.aggregateOperationalViolation,
        failure_rate: result.failureRate, failure_count: result.failureCount,
        unserved_rate: result.unservedRate, unserved_count: result.unservedCount,
        mean_base_utility: result.meanBaseUtility, mean_e2e_ms: result.meanE2eMs,
        p95_e2e_ms: result.p95E2eMs, mean_cost_gwei: result.meanCostGwei,
        rejection_rate: rejected.length / Math.max(1, decisions.length),
        harmful_acceptance_rate: mean(accepted.map(row => Number(row.harmful_accepted))),
        material_harmful_acceptance_rate: mean(accepted.map(row => Number(row.materially_harmful_accepted))),
        beneficial_rejection_rate: mean(rejected.map(row => Number(row.beneficial_rejected))),
        mean_accepted_movement_l1: mean(result.decisions.filter(row => row.accepted)
            .map(row => row.acceptedDeltaL1)),
        total_accepted_movement_l1: result.decisions.reduce((sum, row) => sum + Number(row.acceptedDeltaL1), 0),
        catastrophic_episode: Number(result.failureCount > 0 || result.unservedCount > 0),
        catastrophic_request_count: result.failureCount + result.unservedCount };
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG)); const config = readJson(configPath);
    const run = process.argv.includes("--run"); const resume = process.argv.includes("--resume");
    const smoke = process.argv.includes("--smoke");
    const phase5Gate = readJson(path.resolve(ROOT, config.sourcePhase5Gate));
    const baseConfig = loadProtocolConfig(path.resolve(ROOT, config.sourceBaseProtocol), ROOT);
    const v27 = readJson(path.resolve(ROOT, baseConfig.sourceGateProtocol));
    const sourceGate = readJson(path.resolve(ROOT, baseConfig.sourcePassedGate));
    validateV28Config(baseConfig, v27, sourceGate); validate(config, baseConfig, phase5Gate);
    const actorSeed = Number(argValue("actor-seed", config.frozenActors[0].seed));
    const actorRecord = config.frozenActors.find(row => row.seed === actorSeed);
    if (!actorRecord) throw new Error(`Actor seed ${actorSeed} is outside the frozen Phase-6 set`);
    const evaluationSeeds = smoke ? [config.campaign.smokeSeed] : config.campaign.evaluationSeeds;
    const schedules = smoke ? config.campaign.scheduleFamilies.slice(0, 1) : config.campaign.scheduleFamilies;
    const profiles = smoke ? config.campaign.relayProfiles.slice(0, 1) : config.campaign.relayProfiles;
    const cells = smoke ? config.campaign.oodCells.slice(0, 2) : config.campaign.oodCells;
    const transactions = smoke ? 400 : config.campaign.transactionsPerCell;
    const runId = String(argValue("run-id", smoke ? `intrinsic-four-gate-triage-smoke-${actorSeed}`
        : `${config.output.actorRunIdPrefix}-${actorSeed}`));
    const outputDir = path.join(ROOT, smoke ? "scratch" : "evidence", config.output.folder, runId);
    const shapeModel = readJson(path.resolve(ROOT, config.sourceShapeModel.file));
    const actorParameters = readF64(actorRecord);
    console.log(`CHARON Phase-6 gate-triage actor preflight for ${runId}`);
    console.log(`  Actor:       aggregate seed=${actorSeed}; parameters=${actorParameters.length}; action=4D intrinsic`);
    console.log(`  Variants:    ${config.variants.map(row => `${row.id}:${row.minimumExpectedScoreImprovementVersusHold}`).join(", ")}`);
    console.log(`  Workload:    ${evaluationSeeds.length} seeds x ${schedules.length} schedules x ${profiles.length} profiles x ${cells.length} nominal/OOD cells`);
    console.log(`  Output:      ${outputDir}`);
    console.log("  Claim scope: empirical closed-loop triage; no formal safety guarantee");
    console.log("  Governance:  validation 901--920 and final 921--940 remain untouched");
    if (!run) { console.log("Preflight passed. No evaluation was run (add --run)."); return; }
    if (fs.existsSync(path.join(outputDir, "complete.json"))) {
        if (!resume) throw new Error(`Refusing to overwrite completed ${outputDir}`);
        const complete = readJson(path.join(outputDir, "complete.json"));
        if (complete.decision !== DECISION || complete.actorSeed !== actorSeed) {
            throw new Error("Existing Phase-6 actor completion marker is invalid");
        }
        console.log(`Phase-6 actor already complete: ${outputDir}`); return;
    }
    if (fs.existsSync(outputDir) && !resume) throw new Error(`Refusing to overwrite incomplete ${outputDir}; add --resume`);
    fs.mkdirSync(outputDir, { recursive: true });
    const agent = new SACResidualAgentV28(agentOptions(baseConfig, shapeModel, actorSeed));
    const allDecisions = []; const allEpisodes = [];
    try {
        agent.restoreActorParameters(actorParameters, shapeModel.actorShapes);
        for (const evaluationSeed of evaluationSeeds) {
            const decisionFile = path.join(outputDir, `seed-${evaluationSeed}-decisions.csv`);
            const episodeFile = path.join(outputDir, `seed-${evaluationSeed}-episodes.csv`);
            const checkpointFile = path.join(outputDir, `seed-${evaluationSeed}-complete.json`);
            if (resume && fs.existsSync(checkpointFile)) {
                const checkpoint = readJson(checkpointFile);
                if (checkpoint.actorSeed !== actorSeed || checkpoint.evaluationSeed !== evaluationSeed
                    || checkpoint.complete !== true || !fs.existsSync(decisionFile) || !fs.existsSync(episodeFile)) {
                    throw new Error(`Invalid Phase-6 seed checkpoint ${evaluationSeed}`);
                }
                allDecisions.push(...readCsv(decisionFile)); allEpisodes.push(...readCsv(episodeFile));
                console.log(`  Evaluation seed ${evaluationSeed}: checkpointed`); continue;
            }
            const seedDecisions = []; const seedEpisodes = [];
            for (const schedule of schedules) for (const profile of profiles) for (const cell of cells) {
                const base = generateV27Workload(v27, `REVIEW-PHASE6:${evaluationSeed}:${cell.id}`,
                    schedule, profile, transactions, config.campaign.epochRequests);
                for (const variant of config.variants) {
                    const evaluationConfig = variantConfig(baseConfig, variant);
                    const workload = transformWorkload(base, cell);
                    const metadata = { actor_seed: actorSeed, evaluation_seed: evaluationSeed,
                        schedule_family: schedule, relay_profile: profile, ood_cell: cell.id,
                        variant: variant.id };
                    const instrumented = runInstrumented({ evaluation: evaluationConfig, v27, sourceGate,
                        workload, agent, metadata, harmThreshold: config.campaign.materialHarmThreshold });
                    seedDecisions.push(...instrumented.rows.map(row => ({ ...row, variant: variant.id })));
                    seedEpisodes.push(episodeRow(metadata, variant, instrumented));
                }
            }
            csv(decisionFile, seedDecisions); csv(episodeFile, seedEpisodes);
            writeJson(checkpointFile, { schemaVersion: 1, protocolVersion: config.protocolVersion,
                actorSeed, evaluationSeed, decisionRows: seedDecisions.length,
                episodeRows: seedEpisodes.length, actorSha256: actorRecord.sha256,
                validationSeedsTouched: false, finalSeedsTouched: false, complete: true });
            allDecisions.push(...seedDecisions); allEpisodes.push(...seedEpisodes);
            console.log(`  Evaluation seed ${evaluationSeed}: complete`);
        }
    } finally { agent.dispose(); }
    csv(path.join(outputDir, "decision-outcomes.csv"), allDecisions);
    csv(path.join(outputDir, "episode-outcomes.csv"), allEpisodes);
    const gate = { schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        status: "frozen-actor-gate-triage", predeclarationCommit: "d73dbd8", actorSeed,
        actorSha256: actorRecord.sha256, evaluationSeeds, variants: config.variants,
        decisionRows: allDecisions.length, episodeRows: allEpisodes.length,
        validationSeedsTouched: false, finalSeedsTouched: false, decision: DECISION };
    writeJson(path.join(outputDir, "gate.json"), gate);
    writeJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, actorSeed,
        decision: DECISION, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-phase6-gate-triage-actor",
        seed: actorSeed, config: { ...config, configPath, smoke }, files: ["decision-outcomes.csv",
            "episode-outcomes.csv", "gate.json", "complete.json",
            ...evaluationSeeds.flatMap(seed => [`seed-${seed}-decisions.csv`, `seed-${seed}-episodes.csv`,
                `seed-${seed}-complete.json`])] });
    console.log(`Phase-6 actor evidence written to ${outputDir}`);
    console.log(`  Decisions: ${allDecisions.length}; episodes: ${allEpisodes.length}`);
    console.log(`  Decision:  ${DECISION}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { validate, variantConfig, episodeRow, readF64 };
