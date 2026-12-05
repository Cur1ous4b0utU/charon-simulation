"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const childProcess = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const LOCK = path.join(ROOT, "configs", "byzpg-authors-upstream-lock-v1.json");

function argValue(name, fallback) {
    const flag = `--${name}`; const index = process.argv.indexOf(flag);
    return index >= 0 ? process.argv[index + 1] : fallback;
}

function sha256(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function main() {
    const lock = JSON.parse(fs.readFileSync(LOCK, "utf8"));
    const checkout = path.resolve(ROOT, argValue("checkout", "external/byzpg-authors"));
    if (!fs.existsSync(path.join(checkout, ".git"))) {
        throw new Error(`Missing local upstream checkout: ${checkout}`);
    }
    const commit = childProcess.execFileSync("git", ["-C", checkout, "rev-parse", "HEAD"],
        { encoding: "utf8" }).trim();
    if (commit !== lock.commit) throw new Error(`ByzPG commit mismatch: ${commit}`);
    const mismatches = [];
    for (const [relative, expected] of Object.entries(lock.sha256)) {
        const file = path.join(checkout, relative);
        const actual = fs.existsSync(file) ? sha256(file) : "MISSING";
        if (actual !== expected) mismatches.push({ file: relative, expected, actual });
    }
    if (mismatches.length) throw new Error(`ByzPG source hash mismatch: ${JSON.stringify(mismatches)}`);
    const aggregation = fs.readFileSync(path.join(checkout, "aggregation.py"), "utf8");
    const agent = fs.readFileSync(path.join(checkout, "agent.py"), "utf8");
    const options = fs.readFileSync(path.join(checkout, "options.py"), "utf8");
    const invariants = {
        looplessLargeSmallBranch: /np\.random\.choice\(\[True, False\].*self\.opts\.p/.test(agent),
        varianceReducedSmallStep: /sample_grads_small/.test(agent),
        centralizedAgreementAvailable: /agreement_type != 'none'/.test(agent),
        rfaEightIterations: /def rfa_aggregate\(grads, T=8, nu=0\.1\)/.test(aggregation),
        cartPoleLargeSmallBatches: /opts\.N = 50/.test(options) && /opts\.B = 4/.test(options),
        lunarLargeSmallBatches: /opts\.N = 96/.test(options) && /opts\.B = 32/.test(options),
        largeBatchProbability: /opts\.p = 0\.2/.test(options),
    };
    if (Object.values(invariants).some(value => !value)) {
        throw new Error(`ByzPG semantic invariant mismatch: ${JSON.stringify(invariants)}`);
    }
    const result = {
        schemaVersion: 1, decision: "BYZPG_AUTHORS_UPSTREAM_COMMIT_AND_SEMANTICS_VERIFIED",
        repository: lock.repository, commit, checkout, redistributed: false, invariants,
        claimBoundary: lock.upstreamAlgorithmFacts.charonCompatibilityBoundary,
    };
    const output = argValue("output", "");
    if (output) {
        const target = path.resolve(ROOT, output); fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, JSON.stringify(result, null, 2));
    }
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) main();
module.exports = { main };
