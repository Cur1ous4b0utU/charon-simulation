"use strict";

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { argValue, numericArg } = require("./lib/experiment");
const { parseSeedList } = require("./lib/scenario1-frozen");

const ROOT = path.join(__dirname, "..");
const config = String(argValue("config",
    "configs/post-final-centered-five-geometric-feedback-development-multiseed-v1.json"));
const trainingRunId = String(argValue("training-run-id",
    "centered-five-geometric-feedback-development-training-canonical-01"));
const seeds = parseSeedList(argValue("seeds", "861,862,863,864,865")).map(Number);
const parallelism = numericArg("parallelism", 2);
const smoke = process.argv.includes("--smoke");
const resume = process.argv.includes("--resume");
const canonicalSeeds = [861,862,863,864,865];
const conditions = ["clean", "sign_flip", "model_replacement", "alie",
    "normalized", "low_norm_collusion", "min_max", "min_sum"];
const outputRoot = path.join(ROOT, "evidence",
    "post-final-centered-five-geometric-feedback-development-training", trainingRunId);
const logDir = path.join(ROOT, ".run", "centered-five-geometric-feedback-development", trainingRunId);

function validate() {
    if (!Number.isInteger(parallelism) || parallelism < 1 || parallelism > 2) {
        throw new RangeError("Parallelism must be 1 or 2");
    }
    if (!seeds.length || new Set(seeds).size !== seeds.length
        || seeds.some(seed => !canonicalSeeds.includes(seed))) {
        throw new Error("Training seeds must be unique fresh development roles from 861-865");
    }
    if ((!smoke && seeds.join(",") !== canonicalSeeds.join(","))
        || (smoke && seeds.length !== 1)) {
        throw new Error(smoke ? "Smoke requires exactly one training seed"
            : "Canonical training requires the ordered seed list 861-865");
    }
}

function completionFile(seed, condition) {
    return path.join(outputRoot, condition, `algorithm-seed-${seed}`, "complete.json");
}

function conditionComplete(seed, condition) {
    const file = completionFile(seed, condition);
    if (!fs.existsSync(file)) return false;
    try {
        const completion = JSON.parse(fs.readFileSync(file, "utf8"));
        const budgetValid = smoke
            ? completion.workers === 6 && completion.rounds === 2
            : completion.canonicalModelBudget === true;
        return completion.protocolVersion
                === "post-final-centered-five-geometric-feedback-development-multiseed-v1"
            && completion.algorithmSeed === seed
            && completion.poisonCondition === condition
            && completion.nonFinite === false
            && completion.validationSeedsTouched === false
            && completion.finalSeedsTouched === false
            && budgetValid;
    } catch { return false; }
}

function tail(file, lines = 30) {
    if (!fs.existsSync(file)) return "(missing)";
    return fs.readFileSync(file, "utf8").split(/\r?\n/).slice(-lines).join("\n");
}

function spawnNode(args, { stdoutFile, stderrFile, inherit = false } = {}) {
    return new Promise((resolve, reject) => {
        let stdout = "inherit"; let stderr = "inherit";
        if (!inherit) {
            stdout = fs.openSync(stdoutFile, "w"); stderr = fs.openSync(stderrFile, "w");
        }
        const child = spawn(process.execPath, args, {
            cwd: ROOT, windowsHide: true,
            stdio: ["ignore", stdout, stderr]
        });
        child.once("error", reject);
        child.once("close", code => {
            if (!inherit) { fs.closeSync(stdout); fs.closeSync(stderr); }
            resolve(code);
        });
    });
}

async function runCondition(seed, condition) {
    if (conditionComplete(seed, condition)) {
        console.log(`Seed ${seed} condition ${condition}: already checkpointed; skipping`);
        return;
    }
    const stdoutFile = path.join(logDir, `seed-${seed}-${condition}.stdout.log`);
    const stderrFile = path.join(logDir, `seed-${seed}-${condition}.stderr.log`);
    const args = ["script/train_v286_federated_sac.js", "--config", config,
        "--run", "--ensemble-shard", "--federation-seeds", String(seed),
        "--poison-condition", condition, "--run-id", trainingRunId];
    if (resume) args.push("--resume");
    if (smoke) args.push("--smoke", "--workers", "6", "--rounds", "2", "--transactions", "400");
    console.log(`Started seed ${seed} condition ${condition}`);
    const code = await spawnNode(args, { stdoutFile, stderrFile });
    if (code !== 0 || !conditionComplete(seed, condition)) {
        throw new Error(`Seed ${seed} condition ${condition} failed (exit ${code})\n`
            + `stderr tail:\n${tail(stderrFile)}\nstdout tail:\n${tail(stdoutFile)}`);
    }
    console.log(`Seed ${seed} condition ${condition}: complete`);
}

async function runSeed(seed) {
    for (const condition of conditions) await runCondition(seed, condition);
    console.log(`Seed ${seed}: all eight conditions complete`);
}

async function finalizeCondition(condition) {
    const args = ["script/train_v286_federated_sac.js", "--config", config,
        "--run", "--resume", "--federation-seeds", seeds.join(","),
        "--poison-condition", condition, "--run-id", trainingRunId];
    if (smoke) args.push("--smoke", "--workers", "6", "--rounds", "2", "--transactions", "400");
    const code = await spawnNode(args, { inherit: true });
    if (code !== 0) throw new Error(`Training index finalization failed for ${condition} (exit ${code})`);
}

async function main() {
    validate(); fs.mkdirSync(logDir, { recursive: true });
    console.log("Centered-five geometric-feedback development parallel training");
    console.log(`  Parallel training seeds: ${parallelism}`);
    console.log("  Conditions within each seed: sequential");
    console.log(`  Training seeds: ${seeds.join(",")}`);
    console.log("  Protected: fixed-point 881-885; validation 901-920; final 921-940");
    console.log(`  Output: ${outputRoot}`); console.log(`  Logs: ${logDir}`);
    let next = 0;
    async function worker() {
        while (next < seeds.length) {
            const seed = seeds[next++];
            await runSeed(seed);
        }
    }
    await Promise.all(Array.from({ length: Math.min(parallelism, seeds.length) }, () => worker()));
    console.log("All training shards complete; writing one condition index at a time...");
    for (const condition of conditions) await finalizeCondition(condition);
    console.log("Centered-five geometric-feedback development training complete");
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
