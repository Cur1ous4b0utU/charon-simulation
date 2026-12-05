# Review Package Map

Date: 2026-07-26

The review submission should be split so a reviewer can download source without first downloading more than 1 GiB of raw Scenario 1 rows.

| Package | Contents | Notes |
|---|---|---|
| Source ZIP | Solidity, Circom source, FRL/DQN, experiment/deployment/plot scripts, tests, configs, reports, root and isolated ZK-TLS lockfiles | Excludes `.env`, `.run`, `node_modules`, scratch and raw evidence |
| Cryptographic material ZIP | R1CS, Powers-of-Tau, final zkeys, verification keys and witness-generator WASM/JS, including robust aggregation and metrics aggregation | Kept separate because the proving material is large; the robust-aggregation zkey alone is about 210 MB |
| Scenario 3 robust aggregation | 30-client commitment-bound coordinate-median circuit, verifier, benchmark raw rows and hardware/setup manifests | One challenged DQN coordinate plus all five MAUT coordinates; optimistic DA assumption stated |
| Scenario 3 integrated Fast Loop | Base Sepolia deployments, challenge/submission receipts, Reclaim packages, metrics Groth16 proofs, Wesolowski proofs and common-statement records | Atomic common-statement composition; not one recursive SNARK |
| Scenario 1 model bundle | 20 final frozen FRL globals and export manifest | Revised robust bundle `scenario1-frl-frozen-ensemble-robust-v1` is complete |
| Scenario 1 nominal raw | 20 held-out CSVs plus crossed summaries/analysis | 20 models x 20 workloads x 1,000 requests |
| Scenario 1 load raw | Loads 1, 2, 5, 10, 20, 40, 50, 60, 80 | Canonical robust-model sweep; preserve each offered-load label |
| Scenario 2 negative tests | Deterministic/fuzzed signed-fixture replay and summary | Controlled-local security evidence |
| Local and hybrid E2E | 1,000-message controlled-local benchmark and three-record public-chain pilot | Keep measurement domains separate |
| Standalone VDF and ZK-TLS | Thirty-trial component benchmarks and small Base Sepolia receipt pilots | Sequential-work and third-party integration claims only |
| Scenario 4 paired | Twenty-seed raw paired simulation, analysis and plots | Aggregation delay remains a sensitivity parameter |
| Scenario 5 | Twenty-seed raw training/checkpoint/attack files plus derived summaries and plots | Packaged as a derived-results ZIP and a raw-metrics ZIP |
| Scenario 6 ablation | 140 raw runs, analysis, contrasts and two publication plots | Synthetic Non-IID shift, not Byzantine robustness |

Generate a hash inventory without copying or compressing canonical evidence:

```powershell
.\script\package-review-artifacts.ps1 -Label publication-freeze-v1-check
```

After checking free disk space, create the source ZIP and separately compressed evidence roots:

```powershell
.\script\package-review-artifacts.ps1 -CreateArchives -Label publication-freeze-v1
```

The completed local freeze is indexed by
`archive/publication-freeze-v1-20260726-062613.manifest.json`: 18 ZIP files,
178 source files, 31 cryptographic-material files, and 1,171 evidence files
(2.004 GiB before compression). All archive hashes were recomputed and matched
the manifest. The script refuses missing canonical roots and excludes secrets.
It does not include `.env`; provide only a redacted `.env.example` if
configuration documentation is needed. Because the worktree contains author
changes not represented by an immutable commit, create and cite an immutable
commit before public release, then regenerate the package manifest so the
archive and cited source state agree.
