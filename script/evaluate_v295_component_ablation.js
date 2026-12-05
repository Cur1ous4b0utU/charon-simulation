"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");
const { argValue, writeRunManifest } = require("./lib/experiment");
const { loadProtocolConfig } = require("./lib/protocol-config");
const { generateV27Workload } = require("./lib/v27-governance-gate0");
const { validateV28Config, runFrozenV28ActorEpisode }
    = require("./lib/v28-cumulative-sac-environment");

const ROOT = path.join(__dirname, "..");
const configPath = path.resolve(argValue("config", path.join(ROOT,
    "configs", "protocol-v2.9.5-component-ablation.json")));
const config = loadProtocolConfig(configPath, ROOT);
const v27 = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourceGateProtocol), "utf8").replace(/^\uFEFF/, ""));
const sourceGate = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.sourcePassedGate), "utf8").replace(/^\uFEFF/, ""));
const finalConfig = loadProtocolConfig(path.resolve(ROOT, config.sourceLockedFinalConfig), ROOT);
validateV28Config(config, v27, sourceGate);

const shouldRun = process.argv.includes("--run");
const pilot = process.argv.includes("--pilot") || process.argv.includes("--smoke");
const resume = process.argv.includes("--resume");
const declaredAlgorithmSeeds = config.componentAblation.algorithmSeeds.map(Number);
const declaredEnvironmentSeeds = config.componentAblation.evaluationSeeds.map(Number);
const algorithmSeeds = pilot ? declaredAlgorithmSeeds.slice(0, 1) : declaredAlgorithmSeeds;
const environmentSeeds = pilot ? declaredEnvironmentSeeds.slice(0, 1) : declaredEnvironmentSeeds;
const transactions = pilot ? 400 : config.environment.transactions;
const runId = String(argValue("run-id", pilot
    ? config.outputDefaults.smokeEvaluationRunId : config.outputDefaults.evaluationRunId));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "evidence",
    config.outputDefaults.evaluationFolder, runId)));
const fullTrainingRoot = path.resolve(argValue("full-training-dir",
    path.resolve(ROOT, config.componentAblation.fullTrainingRoot)));
const ablationTrainingRoot = path.resolve(argValue("ablation-training-dir",
    path.resolve(ROOT, config.componentAblation.ablationTrainingRoot)));
const variants = config.componentAblation.variants;
const bootstrapReplicates = pilot ? 500 : config.componentAblation.bootstrapReplicates;
const cellsFile = path.join(outputDir, "ablation-cells.jsonl");

function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}
function sha256File(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}
function readJsonLines(file) {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse);
}
function csv(file, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    const escape = value => {
        const text = Array.isArray(value) || (value && typeof value === "object")
            ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    fs.writeFileSync(file, [columns.join(","), ...rows.map(row =>
        columns.map(column => escape(row[column])).join(","))].join("\n") + "\n");
}
function rowKey(row) {
    return [row.variant, row.condition, row.algorithm_seed, row.environment_seed,
        row.schedule_family, row.relay_profile].join("|");
}
function actorPath(variant, condition, algorithmSeed) {
    const definition = variants[variant];
    const sourceVariant = definition.sourceVariant ?? variant;
    const root = definition.source === "full" ? fullTrainingRoot
        : path.join(ablationTrainingRoot, sourceVariant);
    return path.join(root, condition, `algorithm-seed-${algorithmSeed}`, "frozen-actor.json");
}
function validateCanonicalFullHash(file, condition, algorithmSeed) {
    const relative = `${condition}/algorithm-seed-${algorithmSeed}/frozen-actor.json`;
    const expected = finalConfig.validationGate?.frozenActorSha256?.[relative];
    if (!expected || sha256File(file) !== expected) {
        throw new Error(`Canonical Full CHARON actor hash mismatch: ${relative}`);
    }
}
function loadActor(variant, condition, algorithmSeed) {
    const definition = variants[variant];
    const file = actorPath(variant, condition, algorithmSeed);
    if (!fs.existsSync(file)) throw new Error(`Missing ${variant}/${condition} actor: ${file}`);
    if (definition.source === "full") validateCanonicalFullHash(file, condition, algorithmSeed);
    const model = readJson(file);
    if (!String(model.protocolVersion).startsWith(definition.expectedProtocolPrefix)
        || model.algorithmSeed !== algorithmSeed || !model.flatActor?.length) {
        throw new Error(`Invalid ${variant}/${condition} frozen actor: ${file}`);
    }
    if (definition.source === "ablation") {
        const completeFile = path.join(path.dirname(file), "complete.json");
        const completion = readJson(completeFile);
        if (completion.nonFinite !== false || completion.actorSha256 !== model.actorSha256
            || model.federation?.componentAblationVariant !== variant
            || model.federation?.poisonCondition !== condition) {
            throw new Error(`Ablation actor provenance mismatch: ${file}`);
        }
    }
    const t = config.training;
    const agent = new SACResidualAgentV28({ seed: `V295-FROZEN:${variant}:${condition}:${algorithmSeed}`,
        stateSize: config.environment.stateDimension,
        actorHiddenUnits: model.actorArchitecture.slice(1, -1),
        criticHiddenUnits: model.actorArchitecture.slice(1, -1),
        actorLearningRate: t.actorLearningRate, criticLearningRate: t.criticLearningRate,
        discountFactor: t.discountFactorPerEpoch, batchSize: t.batchSize,
        replayCapacity: t.replayCapacity, warmupTransitions: t.replayWarmupTransitions,
        targetPolyakTau: t.targetPolyakTau, automaticEntropyTuning: t.automaticEntropyTuning,
        initialAlpha: t.initialTemperatureAlpha, targetEntropy: t.targetEntropy,
        alphaLearningRate: t.alphaLearningRate, logStdMin: t.logStdBounds[0], logStdMax: t.logStdBounds[1] });
    agent.restoreActorParameters(Float64Array.from(model.flatActor), model.actorShapes);
    return { agent, model, file };
}
function runtimeConfigFor(variant) {
    const runtime = JSON.parse(JSON.stringify(config));
    runtime.safetyShield.enabled = variants[variant].runtimeShieldEnabled !== false;
    return runtime;
}
function evaluateOne({ variant, condition, algorithmSeed, environmentSeed, schedule, profile, agent }) {
    const workload = generateV27Workload(v27,
        `V295-ABLATION-EVAL:${environmentSeed}:${schedule}:${profile}`,
        schedule, profile, transactions, config.environment.epochRequests);
    const result = runFrozenV28ActorEpisode({ config: runtimeConfigFor(variant),
        v27Protocol: v27, sourceGate, workload, agent });
    const decisions = result.decisions;
    const accepted = decisions.filter(row => row.accepted);
    return { variant, variant_label: variants[variant].label, condition,
        algorithm_seed: algorithmSeed, environment_seed: environmentSeed,
        schedule_family: schedule, relay_profile: profile,
        cell_key: `${environmentSeed}|${schedule}|${profile}`,
        workload_seed: workload.seed, transactions,
        constrained_utility: result.constrainedUtility,
        aggregate_operational_violation: result.aggregateOperationalViolation,
        cost_budget_overshoot: result.costBudgetOvershoot,
        risk_budget_excess: result.riskBudgetExcess,
        mean_latency_violation: result.meanLatencyViolation,
        mean_cost_violation: result.meanCostViolation,
        mean_load_violation: result.meanLoadViolation,
        success_rate: result.successRate, p95_e2e_ms: result.p95E2eMs,
        safety_veto_rate: mean(decisions.map(row => Number(row.vetoed))),
        accepted_weight_churn_l1: accepted.reduce((sum, row) => sum + row.acceptedDeltaL1, 0),
        mean_accepted_delta_l1: mean(accepted.map(row => row.acceptedDeltaL1)),
        final_weight_l1_from_initial: result.finalWeights.reduce((sum, value, index) =>
            sum + Math.abs(value - sourceGate.bestStatic.weights[index]), 0) };
}
function twoWayBootstrap(rows, label) {
    const models = [...new Set(rows.map(row => row.algorithm_seed))].sort((a, b) => a - b);
    const cells = [...new Set(rows.map(row => row.cell_key))].sort();
    const lookup = new Map(rows.map(row => [`${row.algorithm_seed}|${row.cell_key}`, row.delta]));
    const rng = seedrandom(`V295-TWO-WAY:${label}:V1`); const estimates = [];
    for (let replicate = 0; replicate < bootstrapReplicates; replicate++) {
        const sampledModels = models.map(() => models[Math.floor(rng() * models.length)]);
        const sampledCells = cells.map(() => cells[Math.floor(rng() * cells.length)]);
        let sum = 0; let count = 0;
        for (const model of sampledModels) for (const cell of sampledCells) {
            const value = lookup.get(`${model}|${cell}`);
            if (!Number.isFinite(value)) throw new Error(`Incomplete crossed cell ${model}/${cell}/${label}`);
            sum += value; count++;
        }
        estimates.push(sum / count);
    }
    estimates.sort((left, right) => left - right);
    return { mean: mean(rows.map(row => row.delta)),
        ci95Low: estimates[Math.floor(0.025 * bootstrapReplicates)],
        ci95High: estimates[Math.floor(0.975 * bootstrapReplicates)],
        modelSeeds: models.length, workloadCells: cells.length, bootstrapReplicates };
}
function derive(rows) {
    const byKey = new Map(rows.map(row => [rowKey(row), row]));
    const cleanPaired = [];
    for (const row of rows.filter(item => item.condition === "clean" && item.variant !== "a0_full")) {
        const full = byKey.get(rowKey({ ...row, variant: "a0_full" }));
        if (!full) throw new Error(`Missing paired Full CHARON cell for ${rowKey(row)}`);
        cleanPaired.push({ variant: row.variant, algorithm_seed: row.algorithm_seed,
            environment_seed: row.environment_seed, schedule_family: row.schedule_family,
            relay_profile: row.relay_profile, cell_key: row.cell_key,
            delta: row.constrained_utility - full.constrained_utility,
            violation_delta: row.aggregate_operational_violation - full.aggregate_operational_violation,
            veto_rate_delta: row.safety_veto_rate - full.safety_veto_rate,
            churn_delta: row.accepted_weight_churn_l1 - full.accepted_weight_churn_l1 });
    }
    const attackPaired = [];
    for (const row of rows.filter(item => item.condition !== "clean")) {
        const clean = byKey.get(rowKey({ ...row, condition: "clean" }));
        if (!clean) throw new Error(`Missing same-variant clean cell for ${rowKey(row)}`);
        attackPaired.push({ variant: row.variant, condition: row.condition,
            algorithm_seed: row.algorithm_seed, environment_seed: row.environment_seed,
            schedule_family: row.schedule_family, relay_profile: row.relay_profile,
            cell_key: row.cell_key, delta: row.constrained_utility - clean.constrained_utility });
    }
    const attackLookup = new Map(attackPaired.map(row =>
        [`${row.variant}|${row.condition}|${row.algorithm_seed}|${row.cell_key}`, row.delta]));
    const robustnessContrasts = attackPaired.filter(row => row.variant !== "a0_full").map(row => {
        const full = attackLookup.get(`a0_full|${row.condition}|${row.algorithm_seed}|${row.cell_key}`);
        if (!Number.isFinite(full)) throw new Error(`Missing Full attack contrast for ${rowKey(row)}`);
        return { ...row, delta: row.delta - full, variant_attack_delta: row.delta, full_attack_delta: full };
    });
    const cleanSummary = Object.keys(variants).filter(variant => variant !== "a0_full").map(variant => ({
        variant, label: variants[variant].label,
        ...twoWayBootstrap(cleanPaired.filter(row => row.variant === variant), `clean:${variant}`) }));
    const attackSummary = [];
    const contrastSummary = [];
    for (const variant of ["a0_full","a2_no_shared_coverage","a3_fedavg"]) {
        for (const condition of ["sign_flip","model_replacement","alie"]) {
            attackSummary.push({ variant, condition,
                ...twoWayBootstrap(attackPaired.filter(row => row.variant === variant
                    && row.condition === condition), `attack:${variant}:${condition}`) });
            if (variant !== "a0_full") contrastSummary.push({ variant, condition,
                ...twoWayBootstrap(robustnessContrasts.filter(row => row.variant === variant
                    && row.condition === condition), `contrast:${variant}:${condition}`) });
        }
    }
    return { cleanPaired, attackPaired, robustnessContrasts,
        summary: { schemaVersion: 1, runId, pilot,
            interpretation: "post-final secondary explanatory evidence; V2.9.4 final claims remain frozen",
            cleanPrimaryEstimand: "J_variant - J_full",
            attackPrimaryEstimand: "J_attack - J_clean within each variant",
            robustnessContrast: "(J_attack-J_clean)_variant - (J_attack-J_clean)_full",
            cleanSummary, attackSummary, contrastSummary } };
}
function validateGovernance() {
    if (config.protocolVersion !== "2.9.5-secondary-component-ablation"
        || config.componentAblation.secondaryExplanatoryEvidence !== true) {
        throw new Error("Unexpected or non-explanatory V2.9.5 ablation config");
    }
    const forbidden = new Set([...(finalConfig.finalGate?.evaluationSeeds ?? []),
        ...(finalConfig.seedGovernance?.consumedValidationSeeds ?? [])]);
    if (declaredEnvironmentSeeds.some(seed => forbidden.has(seed))
        || declaredEnvironmentSeeds.length !== 20
        || declaredEnvironmentSeeds.join(",") !== Array.from({ length: 20 }, (_, index) => 421 + index).join(",")) {
        throw new Error("Ablation evaluation must use fresh seeds 421--440 and never reopen final/validation seeds");
    }
    if (declaredAlgorithmSeeds.join(",") !== "351,352,353,354,355") {
        throw new Error("Ablation must pair to the five canonical model seeds 351--355");
    }
}
async function main() {
    validateGovernance();
    const requested = [];
    for (const [variant, definition] of Object.entries(variants)) {
        for (const condition of definition.conditions) for (const algorithmSeed of algorithmSeeds) {
            requested.push({ variant, condition, algorithmSeed });
        }
    }
    console.log("CHARON V2.9.5 component-ablation preflight");
    console.log(`  Model seeds: ${algorithmSeeds.join(",")}`);
    console.log(`  Evaluation seeds: ${environmentSeeds.join(",")}`);
    console.log(`  Frozen actors: ${requested.length}; workload cells/actor: ${environmentSeeds.length * 6}`);
    console.log(`  Output: ${outputDir}`);
    console.log("  Governance: secondary explanatory evidence; seeds 41--80 remain untouched");
    const loaded = requested.map(item => ({ ...item, ...loadActor(item.variant, item.condition, item.algorithmSeed) }));
    if (!shouldRun) {
        for (const item of loaded) item.agent.dispose();
        console.log("Preflight passed. No evaluation was run (add --run)."); return;
    }
    fs.mkdirSync(outputDir, { recursive: true });
    const completeFile = path.join(outputDir, "complete.json");
    if (fs.existsSync(completeFile)) {
        for (const item of loaded) item.agent.dispose();
        if (!resume) throw new Error("Refusing to overwrite completed ablation evaluation; use --resume or a new run ID");
        console.log("Ablation evaluation is already complete."); return;
    }
    const existingRows = readJsonLines(cellsFile); const seen = new Set(existingRows.map(rowKey));
    try {
        for (const environmentSeed of environmentSeeds) {
            for (const item of loaded) {
                for (const schedule of config.environment.scheduleFamilies) {
                    for (const profile of config.environment.relayProfiles) {
                        const key = [item.variant, item.condition, item.algorithmSeed,
                            environmentSeed, schedule, profile].join("|");
                        if (seen.has(key)) continue;
                        const row = evaluateOne({ ...item, environmentSeed, schedule, profile });
                        fs.appendFileSync(cellsFile, JSON.stringify(row) + "\n"); seen.add(key);
                    }
                }
            }
            console.log(`  Evaluation seed ${environmentSeed}: complete`);
        }
    } finally { for (const item of loaded) item.agent.dispose(); }
    const rows = readJsonLines(cellsFile);
    const expectedRows = requested.length * environmentSeeds.length * 6;
    if (rows.length !== expectedRows || new Set(rows.map(rowKey)).size !== expectedRows) {
        throw new Error(`Incomplete ablation cross: ${rows.length}/${expectedRows}`);
    }
    const derived = derive(rows);
    csv(path.join(outputDir, "ablation-cells.csv"), rows);
    csv(path.join(outputDir, "clean-paired-differences.csv"), derived.cleanPaired);
    csv(path.join(outputDir, "attack-minus-clean.csv"), derived.attackPaired);
    csv(path.join(outputDir, "robustness-contrasts.csv"), derived.robustnessContrasts);
    fs.writeFileSync(path.join(outputDir, "summary.json"), JSON.stringify(derived.summary, null, 2));
    fs.writeFileSync(completeFile, JSON.stringify({ schemaVersion: 1, runId, pilot,
        rows: rows.length, algorithmSeeds, environmentSeeds, transactions,
        validationSeedsTouched: false, finalSeedsTouched: false,
        architectureRetuned: false, completedAtUtc: new Date().toISOString() }, null, 2));
    writeRunManifest({ projectRoot: ROOT, outputDir,
        scenario: config.outputDefaults.evaluationScenario,
        seed: `${algorithmSeeds.join("-")}_${environmentSeeds.join("-")}`,
        config: { runId, pilot, algorithmSeeds, environmentSeeds, transactions,
            secondaryExplanatoryEvidence: true, validationSeedsTouched: false,
            finalSeedsTouched: false, proofStackTouched: false },
        files: ["complete.json","summary.json","ablation-cells.csv",
            "clean-paired-differences.csv","attack-minus-clean.csv","robustness-contrasts.csv"] });
    console.log(`V2.9.5 ablation evidence written to ${outputDir}`);
    for (const row of derived.summary.cleanSummary) {
        console.log(`  ${row.variant} - Full: ${row.mean.toFixed(6)} [${row.ci95Low.toFixed(6)}, ${row.ci95High.toFixed(6)}]`);
    }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
