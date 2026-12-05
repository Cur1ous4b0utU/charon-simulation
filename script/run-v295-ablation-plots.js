"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const candidates = [];
if (process.env.CHARON_PYTHON) candidates.push(process.env.CHARON_PYTHON);
if (process.env.CONDA_PREFIX) candidates.push(path.join(process.env.CONDA_PREFIX, "python.exe"));
candidates.push("E:\\Miniconda\\python.exe");
if (process.platform === "win32" && process.env.USERPROFILE) {
    candidates.push(path.join(process.env.USERPROFILE, ".cache", "codex-runtimes",
        "codex-primary-runtime", "dependencies", "python", "python.exe"));
}
candidates.push("python");
let selected = null;
for (const executable of [...new Set(candidates)]) {
    if (path.isAbsolute(executable) && !fs.existsSync(executable)) continue;
    const check = spawnSync(executable, ["-c", "import numpy,matplotlib"], { cwd: root, encoding: "utf8" });
    if (!check.error && check.status === 0) { selected = executable; break; }
}
if (!selected) {
    console.error("No Python runtime with numpy and matplotlib was found. Run from Anaconda or set CHARON_PYTHON.");
    process.exit(1);
}
const inputDefault = path.join(root, "evidence", "component-ablation",
    "v295-component-ablation-evaluation-canonical-01");
const args = process.argv.slice(2);
if (!args.includes("--input-dir")) args.push("--input-dir", inputDefault);
const inputIndex = args.indexOf("--input-dir");
if (!args.includes("--output-dir")) args.push("--output-dir", path.join(args[inputIndex + 1], "plots"));
const matplotlibConfig = path.join(root, ".run", "matplotlib");
fs.mkdirSync(matplotlibConfig, { recursive: true });
const run = spawnSync(selected, [path.join("script", "generate_v295_ablation_plots.py"), ...args], {
    cwd: root, stdio: "inherit",
    env: { ...process.env, MPLCONFIGDIR: matplotlibConfig, MPLBACKEND: "Agg", PYTHONUTF8: "1" },
});
if (run.error) throw run.error;
process.exit(run.status ?? 1);
