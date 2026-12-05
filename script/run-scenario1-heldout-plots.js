"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const candidates = [];
if (process.env.CHARON_PYTHON) candidates.push(process.env.CHARON_PYTHON);
if (process.platform === "win32" && process.env.USERPROFILE) {
    candidates.push(path.join(process.env.USERPROFILE, ".cache", "codex-runtimes",
        "codex-primary-runtime", "dependencies", "python", "python.exe"));
}
candidates.push("python");

let selected = null;
for (const executable of [...new Set(candidates)]) {
    if (path.isAbsolute(executable) && !fs.existsSync(executable)) continue;
    const check = spawnSync(executable, ["-c", "import numpy,pandas,matplotlib"], { cwd: root, encoding: "utf8" });
    if (!check.error && check.status === 0) { selected = executable; break; }
}
if (!selected) {
    console.error("No Python runtime with numpy, pandas, and matplotlib was found.");
    console.error("Run from the configured Anaconda prompt or set CHARON_PYTHON to its python.exe.");
    process.exit(1);
}
const matplotlibConfig = path.join(root, ".run", "matplotlib");
fs.mkdirSync(matplotlibConfig, { recursive: true });
const forwarded = process.argv.slice(2);
const frlIndex = forwarded.indexOf("--frl");
const plotter = frlIndex >= 0 ? "plot_scenario1_frl_heldout.py" : "plot_scenario1_heldout.py";
if (frlIndex >= 0) forwarded.splice(frlIndex, 1);
console.log(`Scenario 1 plot Python: ${selected}`);
const run = spawnSync(selected, [path.join("script", plotter), ...forwarded], {
    cwd: root, stdio: "inherit",
    env: { ...process.env, MPLCONFIGDIR: matplotlibConfig, MPLBACKEND: "Agg", PYTHONUTF8: "1" },
});
if (run.error) throw run.error;
process.exit(run.status ?? 1);
