"""Fail-closed publication plot entry point.

This script never creates synthetic replacement data. It validates canonical inputs,
sets CHARON_PUBLICATION_MODE, then invokes the scenario plotters.
"""
from pathlib import Path
import os
import subprocess
import sys
import json

ROOT = Path(__file__).resolve().parents[1]
METRICS = ROOT / "metrics"

REQUIRED_EVIDENCE = [
    "evidence/scenario2/scenario2-negative-canonical-01/scenario2_negative_tests.csv",
    "evidence/scenario2/scenario2-negative-canonical-01/scenario2_summary.json",
    "evidence/scenario3/scenario3-robust-aggregation-canonical-01/trials.csv",
    "evidence/scenario3/scenario3-robust-aggregation-canonical-01/summary.json",
    "evidence/scenario3/scenario3-integrated-fast-loop-canonical-01/trials.json",
    "evidence/scenario3/scenario3-integrated-fast-loop-canonical-01/summary.json",
    "evidence/scenario3/scenario3-vdfv2-optimized-canonical-01/vdf_trials.csv",
    "evidence/scenario3/scenario3-vdfv2-optimized-canonical-01/vdf_publication_summary.json",
    "evidence/scenario3/scenario3-testnet-vdfv2-gas-01/testnet_gas_receipts.csv",
    "evidence/zktls/reclaim-zktls-canonical-02/trials.csv",
    "evidence/zktls/reclaim-zktls-testnet-01/trials.csv",
    "evidence/scenario1-training/scenario1-frl-frozen-ensemble-robust-v1/frozen-frl-models.json",
    "evidence/scenario1-training/scenario1-frl-frozen-ensemble-robust-v1/export-manifest.json",
    "evidence/scenario1-heldout/scenario1-frl-heldout-robust-v1/scenario1_frl_heldout_cell_summary.csv",
    "evidence/scenario1-heldout/scenario1-frl-heldout-robust-v1/scenario1_frl_heldout_analysis.json",
    "evidence/scenario1-heldout/scenario1-frl-load-sweep-robust-v1/scenario1_frl_heldout_cell_summary.csv",
    "evidence/scenario1-heldout/scenario1-frl-load-sweep-robust-v1/scenario1_frl_heldout_analysis.json",
]

def require_inputs():
    plan = json.loads((ROOT / "configs" / "analysis-plan.json").read_text(encoding="utf-8"))
    if not plan.get("publicationReady", False):
        blockers = plan.get("publicationBlockers", ["canonical experiment matrix is incomplete"])
        raise SystemExit("Publication plots are intentionally blocked:\n- " + "\n- ".join(blockers))
    missing = [str(ROOT / rel) for rel in REQUIRED_EVIDENCE if not (ROOT / rel).exists()]
    frozen = plan["scenario1FrozenFrl"]
    for run_id in filter(None, (frozen["nominalRunId"], frozen["canonicalLoadRunId"], frozen.get("exploratoryLoadRunId"))):
        run_dir = ROOT / "evidence" / "scenario1-heldout" / run_id
        for seed in frozen["evaluationSeeds"]:
            path = run_dir / f"scenario1_frl_heldout_eval_seed{seed}.csv"
            if not path.exists(): missing.append(str(path))
    for seed in plan["scenario1"]["seeds"]:
        for policy in ("charon", "acheron"):
            for kind in ("routing", "weights"):
                path = METRICS / f"scenario1_{policy}_{kind}_seed{seed}.csv"
                if not path.exists(): missing.append(str(path))
        for policy in ("random", "oracle", "layerzero_static", "layerzero_reconfigured", "zkbridge", "contextual_bandit"):
            path = METRICS / f"scenario1_{policy}_routing_seed{seed}.csv"
            if not path.exists(): missing.append(str(path))
    paired = plan["scenario4Paired"]
    paired_dir = ROOT / "evidence" / "scenario4-paired" / paired["runId"]
    for name in ("scenario4_paired_aggregate.csv", "scenario4_paired_effects.csv",
                 "scenario4_paired_capacity.csv", "scenario4_paired_analysis.json"):
        path = paired_dir / name
        if not path.exists(): missing.append(str(path))
    for seed in paired["seeds"]:
        for name in (f"scenario4_paired_transactions_seed{seed}.csv",
                     f"scenario4_paired_summary_seed{seed}.csv",
                     f"scenario4_paired_aggregation_windows_seed{seed}.csv"):
            path = paired_dir / name
            if not path.exists(): missing.append(str(path))
    for seed in plan["scenario6"]["seeds"]:
        for scope in ("local", "swarm"):
            for kind in ("routing", "weights"):
                path = METRICS / f"scenario6_{scope}_{kind}_seed{seed}.csv"
                if not path.exists(): missing.append(str(path))
    for seed in plan["scenario5"]["seeds"]:
        for name in (
            f"scenario5_dqn_sensitivity_seed{seed}.csv",
            f"scenario5_aggregation_robustness_seed{seed}.csv",
            f"scenario5_frl_convergence_seed{seed}.csv",
            f"scenario5_worker_trace_seed{seed}.csv",
            f"scenario5_tensor_robustness_seed{seed}.csv",
            f"scenario5_frl_checkpoints_seed{seed}.json",
            f"scenario5_summary_seed{seed}.json",
            f"scenario5_convergence_sensitivity_{seed}_manifest.json",
        ):
            path = METRICS / name
            if not path.exists(): missing.append(str(path))
    if missing:
        raise SystemExit("Publication inputs are incomplete:\n- " + "\n- ".join(missing))

def main():
    require_inputs()
    matplotlib_cache = ROOT / "scratch" / "matplotlib-publication-cache"
    matplotlib_cache.mkdir(parents=True, exist_ok=True)
    env = dict(
        os.environ,
        CHARON_PUBLICATION_MODE="1",
        MPLBACKEND="Agg",
        MPLCONFIGDIR=str(matplotlib_cache),
        PYTHONIOENCODING="utf-8",
    )
    plotters = [
        "scenario1_4system_comparison/gen.py",
        "scenario2_security/gen.py",
        "scenario3_zkml_gas/gen.py",
        "scenario5_convergence/gen.py",
        "scenario6_weight_recovery/gen.py",
    ]
    # Legacy LayerZero/zkBridge and legacy Scenario 2/5 inputs are intentionally not accepted.
    for rel in plotters:
        subprocess.run([sys.executable, str(METRICS / rel)], check=True, cwd=ROOT, env=env)

    frozen = json.loads((ROOT / "configs" / "analysis-plan.json").read_text(encoding="utf-8"))["scenario1FrozenFrl"]
    nominal = ROOT / "evidence" / "scenario1-heldout" / frozen["nominalRunId"]
    combined = ROOT / "evidence" / "scenario1-heldout" / frozen["combinedIndexRunId"]
    subprocess.run([
        sys.executable, str(ROOT / "script" / "plot_scenario1_frl_heldout.py"),
        "--input-dir", str(nominal),
        "--output-dir", str(METRICS / "scenario1_frl_heldout"),
    ], check=True, cwd=ROOT, env=env)
    subprocess.run([
        sys.executable, str(ROOT / "script" / "plot_scenario1_frl_heldout.py"),
        "--input-dir", str(combined),
        "--output-dir", str(METRICS / "scenario1_frl_load"),
    ], check=True, cwd=ROOT, env=env)
    subprocess.run([
        sys.executable, str(ROOT / "script" / "export_scenario1_publication_tables.py"),
    ], check=True, cwd=ROOT, env=env)
    plan = json.loads((ROOT / "configs" / "analysis-plan.json").read_text(encoding="utf-8"))
    paired = plan["scenario4Paired"]
    subprocess.run([
        sys.executable, str(ROOT / "script" / "plot_scenario4_paired.py"),
        "--input-dir", str(ROOT / "evidence" / "scenario4-paired" / paired["runId"]),
        "--output-dir", str(METRICS / "scenario4_paired"),
    ], check=True, cwd=ROOT, env=env)

if __name__ == "__main__":
    main()
