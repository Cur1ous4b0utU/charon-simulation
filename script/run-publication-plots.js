const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const candidates = [];
if (process.env.CHARON_PYTHON) candidates.push(process.env.CHARON_PYTHON);
if (process.platform === 'win32' && process.env.USERPROFILE) {
  candidates.push(path.join(process.env.USERPROFILE, '.cache', 'codex-runtimes',
    'codex-primary-runtime', 'dependencies', 'python', 'python.exe'));
}
candidates.push('python');

let selected = null;
for (const executable of [...new Set(candidates)]) {
  if (path.isAbsolute(executable) && !fs.existsSync(executable)) continue;
  const check = spawnSync(executable,
    ['-c', 'import numpy,pandas,matplotlib,seaborn'],
    { cwd: root, encoding: 'utf8' });
  if (!check.error && check.status === 0) {
    selected = executable;
    break;
  }
}

if (!selected) {
  console.error('No Python runtime with numpy, pandas, matplotlib, and seaborn was found.');
  console.error('Install requirements, or set CHARON_PYTHON to a compatible Python executable.');
  process.exit(1);
}

console.log(`Publication Python: ${selected}`);
const matplotlibConfig = path.join(root, '.run', 'matplotlib');
fs.mkdirSync(matplotlibConfig, { recursive: true });
const childEnv = { ...process.env, MPLCONFIGDIR: matplotlibConfig, MPLBACKEND: 'Agg', PYTHONUTF8: '1' };
const run = spawnSync(selected, [path.join('script', 'generate_publication_plots.py')], {
  cwd: root,
  stdio: 'inherit',
  env: childEnv,
});
if (run.error) throw run.error;
process.exit(run.status ?? 1);
