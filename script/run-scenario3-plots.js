const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const candidates = [];
if (process.env.CHARON_PYTHON) candidates.push(process.env.CHARON_PYTHON);
if (process.env.CONDA_PREFIX) {
    candidates.push(path.join(
        process.env.CONDA_PREFIX,
        process.platform === "win32" ? "python.exe" : "bin/python",
    ));
}
if (process.platform === "win32" && process.env.USERPROFILE) {
    candidates.push(path.join(
        process.env.USERPROFILE,
        ".cache",
        "codex-runtimes",
        "codex-primary-runtime",
        "dependencies",
        "python",
        "python.exe",
    ));
}
candidates.push("python");

let selected = null;
for (const executable of [...new Set(candidates)]) {
    if (path.isAbsolute(executable) && !fs.existsSync(executable)) continue;
    const check = spawnSync(
        executable,
        ["-c", "import numpy,pandas,matplotlib,seaborn"],
        { cwd: root, encoding: "utf8" },
    );
    if (!check.error && check.status === 0) {
        selected = executable;
        break;
    }
}

if (!selected) {
    console.error("No Python runtime with numpy, pandas, matplotlib, and seaborn was found.");
    console.error("Activate the Anaconda environment or set CHARON_PYTHON.");
    process.exit(1);
}

console.log(`Scenario 3 publication Python: ${selected}`);
const matplotlibConfig = path.join(root, ".run", "matplotlib-scenario3");
fs.mkdirSync(matplotlibConfig, { recursive: true });
const childEnv = {
    ...process.env,
    MPLCONFIGDIR: matplotlibConfig,
    MPLBACKEND: "Agg",
    PYTHONUTF8: "1",
};
const run = spawnSync(
    selected,
    [path.join("metrics", "scenario3_zkml_gas", "gen.py")],
    {
        cwd: root,
        stdio: "inherit",
        env: childEnv,
    },
);
if (run.error) throw run.error;
process.exit(run.status ?? 1);
