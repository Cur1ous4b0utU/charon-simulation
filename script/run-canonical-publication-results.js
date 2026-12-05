"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const candidates = [];
if (process.env.CHARON_PYTHON) candidates.push(process.env.CHARON_PYTHON);
if (process.env.CONDA_PREFIX) {
    candidates.push(path.join(process.env.CONDA_PREFIX, process.platform === "win32" ? "python.exe" : "bin/python"));
}
if (process.platform === "win32" && process.env.USERPROFILE) {
    const condaEnvironments = path.join(process.env.USERPROFILE, ".conda", "environments.txt");
    if (fs.existsSync(condaEnvironments)) {
        for (const environment of fs.readFileSync(condaEnvironments, "utf8").split(/\r?\n/).filter(Boolean)) {
            candidates.push(path.join(environment.trim(), "python.exe"));
        }
    }
}
if (process.platform === "win32" && process.env.USERPROFILE) {
    candidates.push(path.join(process.env.USERPROFILE, ".cache", "codex-runtimes",
        "codex-primary-runtime", "dependencies", "python", "python.exe"));
}
candidates.push("python");

let selected = null;
for (const executable of [...new Set(candidates)]) {
    if (path.isAbsolute(executable) && !fs.existsSync(executable)) continue;
    const check = spawnSync(executable, ["-c", "import numpy,pandas,matplotlib"], {
        cwd: root,
        encoding: "utf8",
    });
    if (!check.error && check.status === 0) {
        selected = executable;
        break;
    }
}
if (!selected) {
    console.error("No Python runtime with numpy, pandas, and matplotlib was found.");
    console.error("Run from Anaconda or set CHARON_PYTHON to a compatible Python executable.");
    process.exit(1);
}

console.log(`Canonical publication Python: ${selected}`);
const matplotlibConfig = path.join(root, ".run", "matplotlib");
fs.mkdirSync(matplotlibConfig, { recursive: true });
const run = spawnSync(selected, [path.join("script", "generate_canonical_publication_results.py")], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, MPLCONFIGDIR: matplotlibConfig, MPLBACKEND: "Agg", PYTHONUTF8: "1" },
});
if (run.error) throw run.error;
process.exit(run.status ?? 1);
