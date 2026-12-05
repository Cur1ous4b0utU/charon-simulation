"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");

function argValue(name, fallback = undefined, argv = process.argv.slice(2)) {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
}

function numericArg(name, fallback, argv = process.argv.slice(2)) {
    const value = Number(argValue(name, fallback, argv));
    if (!Number.isFinite(value)) throw new TypeError(`--${name} must be numeric`);
    return value;
}

function gitState(projectRoot) {
    try {
        const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: projectRoot, encoding: "utf8" }).trim();
        const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: projectRoot, encoding: "utf8" }).trim().length > 0;
        return { commit, dirty };
    } catch { return { commit: null, dirty: null }; }
}

function createRunContext({ projectRoot, scenario, seed, config, outputRoot }) {
    const startedAt = new Date().toISOString();
    const runId = argValue("run-id", `${scenario}_${seed}_${startedAt.replace(/[:.]/g, "-")}`);
    const root = path.resolve(outputRoot || path.join(projectRoot, "raw-results"));
    const runDir = path.join(root, scenario, runId);
    fs.mkdirSync(runDir, { recursive: true });
    const manifest = {
        schemaVersion: 1,
        runId,
        scenario,
        seed: String(seed),
        provenance: config.provenance || "SYNTHETIC",
        startedAtUtc: startedAt,
        config,
        git: gitState(projectRoot),
        environment: {
            hostname: os.hostname(), platform: os.platform(), release: os.release(), arch: os.arch(),
            cpu: os.cpus()[0]?.model || null, logicalCpus: os.cpus().length,
            totalRamBytes: os.totalmem(), node: process.version,
        },
    };
    fs.writeFileSync(path.join(runDir, "run-manifest.json"), JSON.stringify(manifest, null, 2));
    return { runId, runDir, manifest };
}

function writeRunManifest({ projectRoot, outputDir, scenario, seed, config, files = [] }) {
    fs.mkdirSync(outputDir, { recursive: true });
    const runId = argValue("run-id", `${scenario}_${seed}`);
    const manifest = {
        schemaVersion: 1, runId, scenario, seed: String(seed),
        provenance: config.provenance || "SYNTHETIC",
        createdAtUtc: new Date().toISOString(), config, files,
        git: gitState(projectRoot),
        environment: {
            hostname: os.hostname(), platform: os.platform(), release: os.release(), arch: os.arch(),
            cpu: os.cpus()[0]?.model || null, logicalCpus: os.cpus().length,
            totalRamBytes: os.totalmem(), node: process.version,
        },
    };
    const manifestPath = path.join(outputDir, `${runId}_manifest.json`);
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    return manifestPath;
}

module.exports = { argValue, numericArg, createRunContext, writeRunManifest };
