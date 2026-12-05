"use strict";
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const candidates = [];
if (process.env.CHARON_PYTHON) candidates.push(process.env.CHARON_PYTHON);
if (process.env.CONDA_PREFIX) candidates.push(path.join(process.env.CONDA_PREFIX,
    process.platform === "win32" ? "python.exe" : "bin/python"));
if (process.platform === "win32" && process.env.USERPROFILE) {
    const list = path.join(process.env.USERPROFILE, ".conda", "environments.txt");
    if (fs.existsSync(list)) for (const value of fs.readFileSync(list, "utf8").split(/\r?\n/).filter(Boolean)) {
        candidates.push(path.join(value.trim(), "python.exe"));
    }
}
candidates.push("python");
let selected = null;
for (const executable of [...new Set(candidates)]) {
    if (path.isAbsolute(executable) && !fs.existsSync(executable)) continue;
    const check = spawnSync(executable, ["-c", "import numpy,pandas,matplotlib"],
        { cwd: root, encoding: "utf8" });
    if (!check.error && check.status === 0) { selected = executable; break; }
}
if (!selected) {
    console.error("No Python runtime with numpy, pandas, and matplotlib was found.");
    console.error("Run from Anaconda or set CHARON_PYTHON."); process.exit(1);
}
const config = path.join(root, ".run", "matplotlib-e2c-public"); fs.mkdirSync(config, { recursive: true });
const run = spawnSync(selected, [path.join("script", "generate_e2c_public_benchmark_plot.py")],
    { cwd: root, stdio: "inherit", env: { ...process.env, MPLCONFIGDIR: config,
        MPLBACKEND: "Agg", PYTHONUTF8: "1" } });
if (run.error) throw run.error;
process.exit(run.status ?? 1);
